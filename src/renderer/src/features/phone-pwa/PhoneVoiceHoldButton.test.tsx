import { loadLocale } from "@crewbot/i18n";
import { DUPLEX_FRAME_TYPE, type DuplexFrame, type DuplexStream } from "@crewbot/phone-e2e";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { PHONE_VOICE_DUPLEX_PATH, PHONE_VOICE_LIMIT_MS, PhoneVoiceHoldButton } from "./PhoneVoiceHoldButton";
import {
  type ActivePcmAudioCapture,
  downsampleTo16kMonoInt16,
  PCM_CHUNK_BYTES,
  PCM_CHUNK_SAMPLES,
  PcmChunkAccumulator,
  type StartPcmAudioCaptureOptions,
  StreamingPcmResampler16k,
} from "./pcm-recorder.worklet";

interface RecordedClientFrames {
  readonly jsonFrames: unknown[];
  readonly binaryFrames: Uint8Array[];
  closed: boolean;
}

function createFakeClientDuplexStream(options: { readonly replyOnEnd?: unknown; readonly immediateReply?: unknown }): {
  stream: DuplexStream;
  recorded: RecordedClientFrames;
  resolveReply: (payload: unknown) => void;
} {
  const recorded: RecordedClientFrames = {
    jsonFrames: [],
    binaryFrames: [],
    closed: false,
  };

  let replyResolver: ((frame: DuplexFrame | null) => void) | null = null;
  let queuedReply: DuplexFrame | null =
    options.immediateReply !== undefined
      ? {
          type: DUPLEX_FRAME_TYPE.json,
          json: options.immediateReply,
          text: JSON.stringify(options.immediateReply),
        }
      : null;

  const deliverReply = (payload: unknown): void => {
    const frame: DuplexFrame = {
      type: DUPLEX_FRAME_TYPE.json,
      json: payload,
      text: JSON.stringify(payload),
    };
    if (replyResolver) {
      const target = replyResolver;
      replyResolver = null;
      target(frame);
    } else {
      queuedReply = frame;
    }
  };

  let resolveClosed: (() => void) | undefined;
  const closedPromise = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const stream: DuplexStream = {
    path: PHONE_VOICE_DUPLEX_PATH,
    closed: closedPromise,
    async sendJson(payload: unknown): Promise<void> {
      recorded.jsonFrames.push(payload);
      if (
        typeof payload === "object" &&
        payload !== null &&
        "type" in payload &&
        payload.type === "end" &&
        options.replyOnEnd !== undefined
      ) {
        deliverReply(options.replyOnEnd);
      }
    },
    async sendBinary(data: Uint8Array): Promise<void> {
      const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
      copy.set(data);
      recorded.binaryFrames.push(copy);
    },
    receive(): Promise<DuplexFrame | null> {
      if (queuedReply !== null) {
        const next = queuedReply;
        queuedReply = null;
        return Promise.resolve(next);
      }
      return new Promise((resolve) => {
        replyResolver = resolve;
      });
    },
    async *frames(): AsyncIterableIterator<DuplexFrame> {
      const single = await stream.receive();
      if (single) yield single;
    },
    close(): void {
      if (recorded.closed) return;
      recorded.closed = true;
      if (replyResolver) {
        const target = replyResolver;
        replyResolver = null;
        target(null);
      }
      resolveClosed?.();
    },
    abort(): void {
      stream.close();
    },
  };

  return { stream, recorded, resolveReply: deliverReply };
}

function createFakeMediaStream(): { mediaStream: MediaStream; trackStopped: () => boolean } {
  let stopped = false;
  const fakeTrack: MediaStreamTrack = Object.assign(new EventTarget(), {
    contentHint: "",
    enabled: true,
    id: "fake-audio-track",
    isolated: false,
    kind: "audio",
    label: "Fake Microphone",
    muted: false,
    onended: null,
    onisolationchange: null,
    onmute: null,
    onunmute: null,
    readyState: "live" as const,
    applyConstraints: async () => undefined,
    clone: () => fakeTrack,
    getCapabilities: () => ({}),
    getConstraints: () => ({}),
    getSettings: () => ({}),
    stop() {
      stopped = true;
    },
  });
  const fakeStream: MediaStream = Object.assign(new EventTarget(), {
    id: "fake-mic-stream",
    active: true,
    getTracks: () => [fakeTrack],
    getAudioTracks: () => [fakeTrack],
    getVideoTracks: (): MediaStreamTrack[] => [],
    getTrackById: () => null,
    addTrack: () => undefined,
    removeTrack: () => undefined,
    clone: () => fakeStream,
    onaddtrack: null,
    onremovetrack: null,
  });
  return {
    mediaStream: fakeStream,
    trackStopped: () => stopped,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("pcm-recorder.worklet DSP helpers", () => {
  it("downsamples 48 kHz stereo and mono Float32 audio to accurate 16 kHz mono Int16 samples", () => {
    const sampleCount48k = 9_600;
    const freqHz = 400;
    const left = new Float32Array(sampleCount48k);
    const right = new Float32Array(sampleCount48k);
    for (let i = 0; i < sampleCount48k; i += 1) {
      const wave = 0.5 * Math.sin((2 * Math.PI * freqHz * i) / 48_000);
      left[i] = wave + 0.1;
      right[i] = wave - 0.1;
    }

    const stereo16k = downsampleTo16kMonoInt16([left, right], 48_000);
    expect(stereo16k.length).toBe(PCM_CHUNK_SAMPLES);

    for (let i = 0; i < stereo16k.length; i += 1) {
      const expected = Math.round(0.5 * Math.sin((2 * Math.PI * freqHz * i) / 16_000) * 0x7fff);
      expect(Math.abs((stereo16k[i] ?? 0) - expected)).toBeLessThanOrEqual(2);
    }

    const mono48k = new Float32Array(4_800).fill(-0.5);
    const mono16k = downsampleTo16kMonoInt16([mono48k], 48_000);
    expect(mono16k.length).toBe(1_600);
    expect(mono16k[0]).toBe(-16_384);
  });

  it("accumulates 128-frame 48 kHz worklet quanta into exact 200ms (6,400-byte) chunks and flushes trailing samples", () => {
    const resampler = new StreamingPcmResampler16k(48_000);
    const accumulator = new PcmChunkAccumulator();
    const emitted: Uint8Array[] = [];

    for (let block = 0; block < 80; block += 1) {
      const quantum = new Float32Array(128).fill(0.25);
      const samples16k = resampler.process([quantum]);
      for (const chunk of accumulator.push(samples16k)) {
        emitted.push(chunk);
      }
    }

    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.byteLength).toBe(PCM_CHUNK_BYTES);

    const tail = accumulator.flush();
    expect(tail).not.toBeNull();
    expect(tail?.byteLength).toBe(428);
    expect(accumulator.flush()).toBeNull();

    const fullSecResampler = new StreamingPcmResampler16k(48_000);
    const fullSecAcc = new PcmChunkAccumulator();
    const fullSecChunks: Uint8Array[] = [];
    for (let block = 0; block < 375; block += 1) {
      for (const chunk of fullSecAcc.push(fullSecResampler.process([new Float32Array(128).fill(0.25)]))) {
        fullSecChunks.push(chunk);
      }
    }
    expect(fullSecChunks).toHaveLength(5);
    expect(fullSecChunks.every((c) => c.byteLength === PCM_CHUNK_BYTES)).toBe(true);
    expect(fullSecAcc.flush()).toBeNull();
  });
});

describe("PhoneVoiceHoldButton", () => {
  it("streams 200ms 16 kHz PCM chunks on hold, flushes tail on release, and invokes onTranscript", async () => {
    const { stream, recorded } = createFakeClientDuplexStream({
      replyOnEnd: { ok: true, text: "deploy wave one now" },
    });
    const { mediaStream, trackStopped } = createFakeMediaStream();
    const onTranscript = vi.fn();

    const chunkSinks: Array<(chunk: Uint8Array) => void> = [];
    const startCapture = async (opts: StartPcmAudioCaptureOptions): Promise<ActivePcmAudioCapture> => {
      chunkSinks.push(opts.onChunk);
      return {
        mode: "worklet",
        async stopAndFlush(): Promise<Uint8Array | null> {
          for (const t of opts.mediaStream.getTracks()) t.stop();
          const tail = new Uint8Array(800);
          opts.onChunk(tail);
          return tail;
        },
        async cancel(): Promise<void> {
          for (const t of opts.mediaStream.getTracks()) t.stop();
        },
      };
    };

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneVoiceHoldButton
          openDuplexStream={async (path) => {
            expect(path).toBe(PHONE_VOICE_DUPLEX_PATH);
            return stream;
          }}
          getUserMedia={async () => mediaStream}
          startCapture={startCapture}
          onTranscript={onTranscript}
        />
      </StaticI18nProvider>
    ));

    const holdBtn = screen.getByRole("button", { name: "Hold to talk" });
    fireEvent.pointerDown(holdBtn, { pointerId: 1, clientY: 300 });

    await screen.findByText("Release to send · Slide up to cancel");
    await waitFor(() => {
      expect(chunkSinks).toHaveLength(1);
    });

    const emitChunk = chunkSinks[0];
    emitChunk?.(new Uint8Array(PCM_CHUNK_BYTES));
    emitChunk?.(new Uint8Array(PCM_CHUNK_BYTES));

    fireEvent.pointerUp(holdBtn, { pointerId: 1, clientY: 295 });

    await waitFor(() => {
      expect(onTranscript).toHaveBeenCalledWith("deploy wave one now");
    });
    expect(trackStopped()).toBe(true);
    expect(recorded.jsonFrames).toEqual([{ type: "start", sampleRate: 16_000, channels: 1 }, { type: "end" }]);
    expect(recorded.binaryFrames.map((b) => b.byteLength)).toEqual([6_400, 6_400, 800]);
  });

  it("cancels and discards audio when sliding up past -48px before release", async () => {
    const { stream, recorded } = createFakeClientDuplexStream({});
    const { mediaStream, trackStopped } = createFakeMediaStream();
    const onTranscript = vi.fn();
    let captureReady = false;

    const startCapture = async (opts: StartPcmAudioCaptureOptions): Promise<ActivePcmAudioCapture> => {
      captureReady = true;
      return {
        mode: "worklet",
        async stopAndFlush(): Promise<Uint8Array | null> {
          return null;
        },
        async cancel(): Promise<void> {
          for (const t of opts.mediaStream.getTracks()) t.stop();
        },
      };
    };

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneVoiceHoldButton
          openDuplexStream={async () => stream}
          getUserMedia={async () => mediaStream}
          startCapture={startCapture}
          onTranscript={onTranscript}
        />
      </StaticI18nProvider>
    ));

    const holdBtn = screen.getByRole("button", { name: "Hold to talk" });
    fireEvent.pointerDown(holdBtn, { pointerId: 2, clientY: 260 });
    await waitFor(() => {
      expect(captureReady).toBe(true);
    });

    fireEvent.pointerMove(holdBtn, { pointerId: 2, clientY: 200 });
    expect(await screen.findByRole("status")).toHaveTextContent("Release to cancel");

    fireEvent.pointerUp(holdBtn, { pointerId: 2, clientY: 200 });

    await waitFor(() => {
      expect(recorded.closed).toBe(true);
    });
    expect(trackStopped()).toBe(true);
    expect(onTranscript).not.toHaveBeenCalled();
    expect(recorded.jsonFrames).toEqual([{ type: "start", sampleRate: 16_000, channels: 1 }, { type: "cancel" }]);
  });

  it("renders offline voice model prompt when host responds with voice_model_unavailable", async () => {
    const { stream } = createFakeClientDuplexStream({
      replyOnEnd: { ok: false, error: "voice_model_unavailable" },
    });
    const { mediaStream } = createFakeMediaStream();
    let ready = false;

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneVoiceHoldButton
          openDuplexStream={async () => stream}
          getUserMedia={async () => mediaStream}
          startCapture={async (opts) => {
            ready = true;
            return {
              mode: "script-processor",
              async stopAndFlush() {
                for (const t of opts.mediaStream.getTracks()) t.stop();
                return null;
              },
              async cancel() {
                for (const t of opts.mediaStream.getTracks()) t.stop();
              },
            };
          }}
          onTranscript={() => undefined}
        />
      </StaticI18nProvider>
    ));

    const holdBtn = screen.getByRole("button", { name: "Hold to talk" });
    fireEvent.pointerDown(holdBtn, { pointerId: 3, clientY: 200 });
    await waitFor(() => {
      expect(ready).toBe(true);
    });
    fireEvent.pointerUp(holdBtn, { pointerId: 3, clientY: 200 });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Download an offline voice model first on your computer in Settings > Voice.");
  });

  it("auto-stops at 60-second limit, displays limitReached status, and completes transcription", async () => {
    vi.useFakeTimers();
    const { stream, recorded, resolveReply } = createFakeClientDuplexStream({});
    const { mediaStream } = createFakeMediaStream();
    const onTranscript = vi.fn();
    let captureStarted = false;

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneVoiceHoldButton
          openDuplexStream={async () => stream}
          getUserMedia={async () => mediaStream}
          startCapture={async (opts) => {
            captureStarted = true;
            opts.onChunk(new Uint8Array(PCM_CHUNK_BYTES));
            return {
              mode: "worklet",
              async stopAndFlush() {
                for (const t of opts.mediaStream.getTracks()) t.stop();
                return null;
              },
              async cancel() {
                for (const t of opts.mediaStream.getTracks()) t.stop();
              },
            };
          }}
          onTranscript={onTranscript}
        />
      </StaticI18nProvider>
    ));

    const holdBtn = screen.getByRole("button", { name: "Hold to talk" });
    fireEvent.pointerDown(holdBtn, { pointerId: 4, clientY: 220 });

    await vi.waitFor(() => {
      expect(captureStarted).toBe(true);
    });

    await vi.advanceTimersByTimeAsync(PHONE_VOICE_LIMIT_MS);

    await vi.waitFor(() => {
      expect(recorded.jsonFrames).toContainEqual({ type: "end" });
      expect(screen.getByRole("status")).toHaveTextContent("60s maximum reached, transcribing…");
    });

    resolveReply({ ok: true, text: "sixty second voice note" });

    await vi.waitFor(() => {
      expect(onTranscript).toHaveBeenCalledWith("sixty second voice note");
    });
  });

  it("renders Chinese offline model prompt on immediate voice_model_unavailable and micDenied on permission error", async () => {
    await loadLocale("zh");
    const { stream } = createFakeClientDuplexStream({
      immediateReply: { ok: false, error: "voice_model_unavailable" },
    });
    const { mediaStream, trackStopped } = createFakeMediaStream();

    const view = render(() => (
      <StaticI18nProvider locale="zh" formatLocale="zh-CN">
        <PhoneVoiceHoldButton
          openDuplexStream={async () => stream}
          getUserMedia={async () => mediaStream}
          startCapture={async (opts) => ({
            mode: "script-processor",
            async stopAndFlush() {
              for (const t of opts.mediaStream.getTracks()) t.stop();
              return null;
            },
            async cancel() {
              for (const t of opts.mediaStream.getTracks()) t.stop();
            },
          })}
          onTranscript={() => undefined}
        />
      </StaticI18nProvider>
    ));

    const holdBtn = screen.getByRole("button", { name: "按住说话" });
    fireEvent.pointerDown(holdBtn, { pointerId: 5, clientY: 180 });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("请先在电脑端 设置 → 语音 下载离线模型");
    expect(trackStopped()).toBe(true);
    view.unmount();

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneVoiceHoldButton
          openDuplexStream={async () => stream}
          getUserMedia={async () => {
            const err = new Error("Permission denied");
            err.name = "NotAllowedError";
            throw err;
          }}
          onTranscript={() => undefined}
        />
      </StaticI18nProvider>
    ));

    fireEvent.pointerDown(screen.getByRole("button", { name: "Hold to talk" }), { pointerId: 6, clientY: 180 });
    expect(await screen.findByRole("alert")).toHaveTextContent("Microphone access was denied.");
  });
});
