import {
  AUTOMATIC_VOICE_LANGUAGE,
  type VoiceModelStatus,
  type VoiceSettings,
  type VoiceTranscriptionResult,
} from "@crewbot/contracts/ipc";
import { DUPLEX_FRAME_TYPE, type DuplexFrame, type DuplexStream } from "@crewbot/phone-e2e";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  type DomesticCloudAsrProvider,
  encodeWav16kMonoInt16,
  PHONE_VOICE_MAX_PCM_BYTES,
  PHONE_VOICE_SAMPLE_RATE,
  PHONE_VOICE_TRANSCRIBE_PATH,
  PhoneVoiceTranscribeBridge,
  type VoiceTranscriptionBackend,
} from "./voice-transcribe-bridge";

class FrameQueue {
  readonly #items: Array<DuplexFrame | null> = [];
  readonly #waiters: Array<(frame: DuplexFrame | null) => void> = [];
  #ended = false;

  push(frame: DuplexFrame): void {
    if (this.#ended) return;
    const waiter = this.#waiters.shift();
    if (waiter) {
      waiter(frame);
      return;
    }
    this.#items.push(frame);
  }

  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    while (this.#waiters.length > 0) {
      const waiter = this.#waiters.shift();
      waiter?.(null);
    }
    this.#items.push(null);
  }

  shift(): Promise<DuplexFrame | null> {
    if (this.#items.length > 0) {
      return Promise.resolve(this.#items.shift() ?? null);
    }
    if (this.#ended) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      this.#waiters.push(resolve);
    });
  }
}

function createConnectedDuplexPair(path = PHONE_VOICE_TRANSCRIBE_PATH): {
  client: DuplexStream;
  server: DuplexStream;
} {
  const clientToServer = new FrameQueue();
  const serverToClient = new FrameQueue();

  const makeEndpoint = (inbound: FrameQueue, outbound: FrameQueue): DuplexStream => {
    let resolveClosed: (() => void) | undefined;
    const closed = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    let isClosed = false;

    const closeEndpoint = (): void => {
      if (isClosed) return;
      isClosed = true;
      outbound.end();
      resolveClosed?.();
    };

    const endpoint: DuplexStream = {
      path,
      closed,
      async sendJson(payload: unknown): Promise<void> {
        const text = JSON.stringify(payload);
        outbound.push({
          type: DUPLEX_FRAME_TYPE.json,
          json: JSON.parse(text),
          text,
        });
      },
      async sendBinary(data: Uint8Array): Promise<void> {
        const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
        copy.set(data);
        outbound.push({
          type: DUPLEX_FRAME_TYPE.binary,
          data: copy,
        });
      },
      receive(): Promise<DuplexFrame | null> {
        return inbound.shift();
      },
      async *frames(): AsyncIterableIterator<DuplexFrame> {
        while (true) {
          const next = await inbound.shift();
          if (next === null) return;
          yield next;
        }
      },
      close: closeEndpoint,
      abort(): void {
        inbound.end();
        closeEndpoint();
      },
    };
    return endpoint;
  };

  return {
    client: makeEndpoint(serverToClient, clientToServer),
    server: makeEndpoint(clientToServer, serverToClient),
  };
}

function makeInt16RampChunk(sampleCount: number, startValue = 0): Uint8Array {
  const bytes = new Uint8Array(sampleCount * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sampleCount; i += 1) {
    view.setInt16(i * 2, ((startValue + i) % 16_000) - 8_000, true);
  }
  return bytes;
}

describe("encodeWav16kMonoInt16", () => {
  it("builds a canonical 44-byte RIFF WAVE 16 kHz mono Int16 header followed by exact PCM bytes", () => {
    const pcm = makeInt16RampChunk(3_200, 42);
    const wav = encodeWav16kMonoInt16(pcm);

    expect(wav.byteLength).toBe(44 + pcm.byteLength);
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const ascii = (start: number, end: number) => String.fromCharCode(...wav.subarray(start, end));

    expect(ascii(0, 4)).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + pcm.byteLength);
    expect(ascii(8, 12)).toBe("WAVE");
    expect(ascii(12, 16)).toBe("fmt ");
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(PHONE_VOICE_SAMPLE_RATE);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 40)).toBe("data");
    expect(view.getUint32(40, true)).toBe(pcm.byteLength);
    expect(wav.subarray(44)).toEqual(pcm);
  });
});

describe("PhoneVoiceTranscribeBridge", () => {
  it("streams 200ms 16 kHz Int16 PCM chunks into Effect-based sherpa-onnx backend without ffmpeg", async () => {
    const capturedWavs: Uint8Array[] = [];
    const settings: VoiceSettings = { modelId: "parakeet-tdt-0.6b-v3", language: AUTOMATIC_VOICE_LANGUAGE };
    const readyStatus: VoiceModelStatus = {
      modelId: "parakeet-tdt-0.6b-v3",
      phase: "ready",
      progress: null,
      message: null,
    };

    const backend: VoiceTranscriptionBackend = {
      getSettings: () => settings,
      getModelStatus: () => Effect.succeed(readyStatus),
      transcribe: (wavBytes): Effect.Effect<VoiceTranscriptionResult> => {
        capturedWavs.push(wavBytes);
        return Effect.succeed({ text: "hello from mobile pocket voice" });
      },
    };

    const bridge = new PhoneVoiceTranscribeBridge({ backend });
    const { client, server } = createConnectedDuplexPair();
    const serverTask = bridge.handleDuplexStream(PHONE_VOICE_TRANSCRIBE_PATH, server, "dev_1");

    const chunk1 = makeInt16RampChunk(3_200, 0);
    const chunk2 = makeInt16RampChunk(3_200, 3_200);
    const tailChunk = makeInt16RampChunk(800, 6_400);

    await client.sendJson({ type: "start", sampleRate: 16_000, channels: 1 });
    await client.sendBinary(chunk1);
    await client.sendBinary(chunk2);
    await client.sendBinary(tailChunk);
    await client.sendJson({ type: "end" });

    const reply = await client.receive();
    await serverTask;

    expect(reply).not.toBeNull();
    expect(reply?.type).toBe(DUPLEX_FRAME_TYPE.json);
    if (reply?.type === DUPLEX_FRAME_TYPE.json) {
      expect(reply.json).toEqual({ ok: true, text: "hello from mobile pocket voice" });
    }

    expect(capturedWavs).toHaveLength(1);
    const capturedWav = capturedWavs[0];
    expect(capturedWav).toBeDefined();
    const expectedPcmLength = chunk1.byteLength + chunk2.byteLength + tailChunk.byteLength;
    expect(capturedWav?.byteLength).toBe(44 + expectedPcmLength);
    expect(capturedWav?.subarray(44, 44 + chunk1.byteLength)).toEqual(chunk1);
    expect(capturedWav?.subarray(44 + chunk1.byteLength, 44 + chunk1.byteLength + chunk2.byteLength)).toEqual(chunk2);
    expect(capturedWav?.subarray(44 + chunk1.byteLength + chunk2.byteLength)).toEqual(tailChunk);
  });

  it("immediately returns voice_model_unavailable without auto-downloading when local model is missing and no cloudProvider exists", async () => {
    const transcribeSpy = vi.fn(async () => ({ text: "should not run" }));
    const backend: VoiceTranscriptionBackend = {
      getSettings: () => ({ modelId: "parakeet-tdt-0.6b-v3", language: "zh" }),
      getModelStatus: () =>
        Effect.succeed({
          modelId: "parakeet-tdt-0.6b-v3",
          phase: "missing",
          progress: null,
          message: null,
        }),
      transcribeWav: transcribeSpy,
    };

    const bridge = new PhoneVoiceTranscribeBridge({ backend });
    const { client, server } = createConnectedDuplexPair();
    const serverTask = bridge.handleDuplexStream(PHONE_VOICE_TRANSCRIBE_PATH, server, "dev_1");

    await client.sendJson({ type: "start", sampleRate: 16_000, channels: 1 });
    const reply = await client.receive();
    await serverTask;

    expect(transcribeSpy).not.toHaveBeenCalled();
    expect(reply?.type).toBe(DUPLEX_FRAME_TYPE.json);
    if (reply?.type === DUPLEX_FRAME_TYPE.json) {
      expect(reply.json).toEqual({ ok: false, error: "voice_model_unavailable" });
    }
  });

  it("falls back to DomesticCloudAsrProvider when local model is not ready", async () => {
    const cloudCalls: Array<{ bytes: number; language: string }> = [];
    const cloudProvider: DomesticCloudAsrProvider = {
      async transcribePcm16k(pcm, language) {
        cloudCalls.push({ bytes: pcm.byteLength, language });
        return { text: "云端识别结果" };
      },
    };
    const backend: VoiceTranscriptionBackend = {
      getSettings: () => ({ modelId: "whisper-turbo", language: "zh" }),
      getModelStatus: () => ({
        modelId: "whisper-turbo",
        phase: "missing",
        progress: null,
        message: null,
      }),
    };

    const bridge = new PhoneVoiceTranscribeBridge({ backend, cloudProvider });
    const { client, server } = createConnectedDuplexPair();
    const serverTask = bridge.handleDuplexStream(PHONE_VOICE_TRANSCRIBE_PATH, server, "dev_2");

    const pcm = makeInt16RampChunk(3_200, 10);
    await client.sendJson({ type: "start", sampleRate: 16_000, channels: 1 });
    await client.sendBinary(pcm);
    await client.sendJson({ type: "end" });

    const reply = await client.receive();
    await serverTask;

    expect(cloudCalls).toEqual([{ bytes: 6_400, language: "zh" }]);
    if (reply?.type === DUPLEX_FRAME_TYPE.json) {
      expect(reply.json).toEqual({ ok: true, text: "云端识别结果" });
    }
  });

  it("discards audio and skips transcription on cancel frame", async () => {
    const transcribeWav = vi.fn(async () => ({ text: "unused" }));
    const backend: VoiceTranscriptionBackend = {
      getSettings: () => ({ modelId: "parakeet-tdt-0.6b-v3", language: "en" }),
      getModelStatus: () => ({
        modelId: "parakeet-tdt-0.6b-v3",
        phase: "ready",
        progress: null,
        message: null,
      }),
      transcribeWav,
    };

    const bridge = new PhoneVoiceTranscribeBridge({ backend });
    const { client, server } = createConnectedDuplexPair();
    const serverTask = bridge.handleDuplexStream(PHONE_VOICE_TRANSCRIBE_PATH, server, "dev_3");

    await client.sendJson({ type: "start", sampleRate: 16_000, channels: 1 });
    await client.sendBinary(makeInt16RampChunk(3_200));
    await client.sendJson({ type: "cancel" });

    const reply = await client.receive();
    await serverTask;

    expect(reply).toBeNull();
    expect(transcribeWav).not.toHaveBeenCalled();
  });

  it("enforces 60-second PCM byte cap (1,920,000 bytes) with voice_too_long", async () => {
    expect(PHONE_VOICE_MAX_PCM_BYTES).toBe(1_920_000);
    const transcribeWav = vi.fn(async () => ({ text: "unused" }));
    const backend: VoiceTranscriptionBackend = {
      getSettings: () => ({ modelId: "parakeet-tdt-0.6b-v3", language: "en" }),
      getModelStatus: () => ({
        modelId: "parakeet-tdt-0.6b-v3",
        phase: "ready",
        progress: null,
        message: null,
      }),
      transcribeWav,
    };

    const bridge = new PhoneVoiceTranscribeBridge({ backend });
    const { client, server } = createConnectedDuplexPair();
    const serverTask = bridge.handleDuplexStream(PHONE_VOICE_TRANSCRIBE_PATH, server, "dev_4");

    await client.sendJson({ type: "start", sampleRate: 16_000, channels: 1 });
    await client.sendBinary(new Uint8Array(1_920_000));
    await client.sendBinary(new Uint8Array(2));

    const reply = await client.receive();
    await serverTask;

    expect(transcribeWav).not.toHaveBeenCalled();
    expect(reply?.type).toBe(DUPLEX_FRAME_TYPE.json);
    if (reply?.type === DUPLEX_FRAME_TYPE.json) {
      expect(reply.json).toEqual({ ok: false, error: "voice_too_long" });
    }
  });
});
