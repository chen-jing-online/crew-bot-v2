import {
  isLocalVoiceModelId,
  type VoiceModelStatus,
  type VoiceSettings,
  type VoiceTranscriptionResult,
} from "@crewbot/contracts/ipc";
import { DUPLEX_FRAME_TYPE, type DuplexStream } from "@crewbot/phone-e2e";
import { Effect } from "effect";
import type { VoiceOperationError } from "../voice-model-service";
import type { PhoneVoiceTranscribeMount } from "./phone-remote-service";

/** Canonical duplex route for mobile 16 kHz mono Int16 PCM voice transcription. */
export const PHONE_VOICE_TRANSCRIBE_PATH = "/api/phone-remote/voice/transcribe";

/** Required PCM sample rate in Hz for zero-FFmpeg `sherpa-onnx` transcription. */
export const PHONE_VOICE_SAMPLE_RATE = 16_000;

/** Required PCM channel count (mono). */
export const PHONE_VOICE_CHANNELS = 1;

/** Bits per PCM sample (`Int16LE`). */
export const PHONE_VOICE_BITS_PER_SAMPLE = 16;

/** Hard 60-second recording ceiling for mobile hold-to-talk sessions. */
export const PHONE_VOICE_MAX_SECONDS = 60;

/** Maximum raw `Int16LE` PCM payload bytes accepted per session (60s * 16_000 * 2 = 1_920_000 bytes). */
export const PHONE_VOICE_MAX_PCM_BYTES =
  PHONE_VOICE_SAMPLE_RATE * PHONE_VOICE_CHANNELS * (PHONE_VOICE_BITS_PER_SAMPLE / 8) * PHONE_VOICE_MAX_SECONDS;

const WAV_HEADER_BYTES = 44;

/** Return value accepted from injected desktop voice service methods (sync, Promise, or Effect). */
export type VoiceBackendCallResult<A> = A | Promise<A> | Effect.Effect<A, VoiceOperationError | Error>;

/**
 * Injected desktop voice transcription boundary compatible with `VoiceTranscriptionService`.
 * Model readiness is inspected via `getModelStatus()` without triggering automatic model downloads.
 */
export interface VoiceTranscriptionBackend {
  getSettings(): VoiceSettings;
  getModelStatus(): VoiceBackendCallResult<VoiceModelStatus>;
  transcribeWav?(wavBytes: Uint8Array): VoiceBackendCallResult<VoiceTranscriptionResult>;
  transcribe?(wavBytes: Uint8Array): VoiceBackendCallResult<VoiceTranscriptionResult>;
}

/** Optional extension interface for pluggable domestic cloud ASR providers accepting raw 16 kHz PCM. */
export interface DomesticCloudAsrProvider {
  transcribePcm16k?(pcm: Uint8Array, language: string): Promise<{ text: string }>;
}

/** Error codes returned in `{ ok: false, error }` over `/api/phone-remote/voice/transcribe`. */
export type PhoneVoiceTranscribeErrorCode = "voice_model_unavailable" | "voice_too_long" | "transcription_failed";

/** JSON response sent by the desktop host at the end of a voice duplex session. */
export type PhoneVoiceTranscribeResponse =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      readonly error: PhoneVoiceTranscribeErrorCode;
      readonly message?: string;
    };

export interface PhoneVoiceTranscribeBridgeOptions {
  readonly backend: VoiceTranscriptionBackend;
  readonly cloudProvider?: DomesticCloudAsrProvider;
  readonly maxPcmBytes?: number;
}

type ClientControlFrame =
  | { readonly type: "start"; readonly sampleRate: number; readonly channels: number }
  | { readonly type: "end" }
  | { readonly type: "cancel" }
  | { readonly type: "invalid"; readonly reason: string };

type ResolvedAsrRoute =
  | { readonly mode: "local" }
  | {
      readonly mode: "cloud";
      readonly transcribePcm16k: (pcm: Uint8Array, language: string) => Promise<{ text: string }>;
      readonly language: string;
    }
  | { readonly mode: "unavailable" };

function writeAscii4(target: Uint8Array, offset: number, tag: string): void {
  target[offset] = tag.charCodeAt(0);
  target[offset + 1] = tag.charCodeAt(1);
  target[offset + 2] = tag.charCodeAt(2);
  target[offset + 3] = tag.charCodeAt(3);
}

/**
 * Prepends a canonical 44-byte RIFF WAVE header (`16000` Hz, `1` channel, `16` bits/sample `Int16LE`)
 * to raw PCM bytes in memory with zero external transcoding dependencies.
 */
export function encodeWav16kMonoInt16(pcmBytes: Uint8Array): Uint8Array {
  if (pcmBytes.byteLength % 2 !== 0) {
    throw new RangeError("Int16 PCM byte length must be even.");
  }
  const wav = new Uint8Array(WAV_HEADER_BYTES + pcmBytes.byteLength);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const byteRate = PHONE_VOICE_SAMPLE_RATE * PHONE_VOICE_CHANNELS * (PHONE_VOICE_BITS_PER_SAMPLE / 8);
  const blockAlign = PHONE_VOICE_CHANNELS * (PHONE_VOICE_BITS_PER_SAMPLE / 8);

  writeAscii4(wav, 0, "RIFF");
  view.setUint32(4, wav.byteLength - 8, true);
  writeAscii4(wav, 8, "WAVE");
  writeAscii4(wav, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, PHONE_VOICE_CHANNELS, true);
  view.setUint32(24, PHONE_VOICE_SAMPLE_RATE, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, PHONE_VOICE_BITS_PER_SAMPLE, true);
  writeAscii4(wav, 36, "data");
  view.setUint32(40, pcmBytes.byteLength, true);
  wav.set(pcmBytes, WAV_HEADER_BYTES);
  return wav;
}

async function resolveBackendCall<A>(result: VoiceBackendCallResult<A>): Promise<A> {
  if (Effect.isEffect(result)) {
    return Effect.runPromise(result);
  }
  return await result;
}

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function parseControlFrame(raw: unknown): ClientControlFrame {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { type: "invalid", reason: "Control frame must be a JSON object." };
  }
  const typeValue = "type" in raw ? raw.type : undefined;
  if (typeValue === "start") {
    const sampleRate =
      "sampleRate" in raw && typeof raw.sampleRate === "number" ? raw.sampleRate : PHONE_VOICE_SAMPLE_RATE;
    const channels = "channels" in raw && typeof raw.channels === "number" ? raw.channels : PHONE_VOICE_CHANNELS;
    if (sampleRate !== PHONE_VOICE_SAMPLE_RATE || channels !== PHONE_VOICE_CHANNELS) {
      return {
        type: "invalid",
        reason: `Unsupported PCM format (${sampleRate} Hz, ${channels} ch); expected 16000 Hz mono.`,
      };
    }
    return { type: "start", sampleRate, channels };
  }
  if (typeValue === "end") {
    return { type: "end" };
  }
  if (typeValue === "cancel") {
    return { type: "cancel" };
  }
  return { type: "invalid", reason: "Unknown voice control frame type." };
}

function pathnameOf(rawPath: string): string {
  try {
    return new URL(rawPath, "http://crewbot.local").pathname;
  } catch {
    return rawPath;
  }
}

/**
 * Zero-FFmpeg duplex voice transcription bridge between mobile 16 kHz Int16 PCM streams and the
 * desktop `sherpa-onnx` `VoiceTranscriptionService` (or an optional `DomesticCloudAsrProvider`).
 */
export class PhoneVoiceTranscribeBridge implements PhoneVoiceTranscribeMount {
  readonly #backend: VoiceTranscriptionBackend;
  readonly #cloudProvider: DomesticCloudAsrProvider | undefined;
  readonly #maxPcmBytes: number;
  readonly #activeStreams = new Set<DuplexStream>();
  #stopped = false;

  constructor(options: PhoneVoiceTranscribeBridgeOptions) {
    this.#backend = options.backend;
    this.#cloudProvider = options.cloudProvider;
    this.#maxPcmBytes = options.maxPcmBytes ?? PHONE_VOICE_MAX_PCM_BYTES;
  }

  async handleDuplexStream(path: string, stream: DuplexStream, _deviceId: string): Promise<void> {
    if (this.#stopped) {
      stream.close();
      return;
    }

    if (pathnameOf(path) !== PHONE_VOICE_TRANSCRIBE_PATH) {
      await this.#sendAndClose(stream, {
        ok: false,
        error: "transcription_failed",
        message: "Unsupported voice transcription route.",
      });
      return;
    }

    this.#activeStreams.add(stream);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let started = false;
    let routeChecked = false;

    try {
      while (!this.#stopped) {
        const frame = await stream.receive();
        if (frame === null) {
          stream.close();
          return;
        }

        if (frame.type === DUPLEX_FRAME_TYPE.json) {
          const control = parseControlFrame(frame.json);
          if (control.type === "cancel") {
            chunks.length = 0;
            stream.close();
            return;
          }
          if (control.type === "invalid") {
            await this.#sendAndClose(stream, {
              ok: false,
              error: "transcription_failed",
              message: control.reason,
            });
            return;
          }
          if (control.type === "start") {
            if (started) {
              await this.#sendAndClose(stream, {
                ok: false,
                error: "transcription_failed",
                message: "Duplicate start frame.",
              });
              return;
            }
            started = true;
            const route = await this.#resolveRoute();
            routeChecked = true;
            if (route.mode === "unavailable") {
              await this.#sendAndClose(stream, { ok: false, error: "voice_model_unavailable" });
              return;
            }
            continue;
          }
          if (control.type === "end") {
            const response = await this.#transcribeAccumulated(chunks, totalBytes);
            await this.#sendAndClose(stream, response);
            return;
          }
        }

        if (frame.type === DUPLEX_FRAME_TYPE.binary) {
          if (!routeChecked) {
            const route = await this.#resolveRoute();
            routeChecked = true;
            if (route.mode === "unavailable") {
              await this.#sendAndClose(stream, { ok: false, error: "voice_model_unavailable" });
              return;
            }
          }
          if (frame.data.byteLength % 2 !== 0) {
            await this.#sendAndClose(stream, {
              ok: false,
              error: "transcription_failed",
              message: "PCM chunk byte length must be a multiple of 2.",
            });
            return;
          }
          totalBytes += frame.data.byteLength;
          if (totalBytes > this.#maxPcmBytes) {
            chunks.length = 0;
            await this.#sendAndClose(stream, { ok: false, error: "voice_too_long" });
            return;
          }
          if (frame.data.byteLength > 0) {
            chunks.push(frame.data);
          }
        }
      }
      stream.close();
    } catch {
      if (!this.#stopped) {
        await this.#sendAndClose(stream, { ok: false, error: "transcription_failed" });
      } else {
        stream.close();
      }
    } finally {
      this.#activeStreams.delete(stream);
    }
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    for (const active of [...this.#activeStreams]) {
      active.close();
    }
    this.#activeStreams.clear();
  }

  async #resolveRoute(): Promise<ResolvedAsrRoute> {
    const settings = this.#backend.getSettings();
    if (isLocalVoiceModelId(settings.modelId)) {
      const status = await resolveBackendCall(this.#backend.getModelStatus());
      if (status.phase === "ready") {
        return { mode: "local" };
      }
    }
    const cloud = this.#cloudProvider;
    if (cloud && typeof cloud.transcribePcm16k === "function") {
      const transcribeFn = cloud.transcribePcm16k.bind(cloud);
      return {
        mode: "cloud",
        transcribePcm16k: transcribeFn,
        language: settings.language,
      };
    }
    return { mode: "unavailable" };
  }

  async #transcribeAccumulated(
    chunks: readonly Uint8Array[],
    totalBytes: number,
  ): Promise<PhoneVoiceTranscribeResponse> {
    const route = await this.#resolveRoute();
    if (route.mode === "unavailable") {
      return { ok: false, error: "voice_model_unavailable" };
    }
    if (totalBytes === 0) {
      return { ok: true, text: "" };
    }

    const pcmBytes = concatChunks(chunks, totalBytes);
    try {
      if (route.mode === "cloud") {
        const result = await route.transcribePcm16k(pcmBytes, route.language);
        return { ok: true, text: result.text };
      }

      const wavBytes = encodeWav16kMonoInt16(pcmBytes);
      const transcribeFn = this.#backend.transcribeWav
        ? this.#backend.transcribeWav.bind(this.#backend)
        : this.#backend.transcribe
          ? this.#backend.transcribe.bind(this.#backend)
          : null;
      if (!transcribeFn) {
        return { ok: false, error: "transcription_failed", message: "Voice backend has no transcribe entrypoint." };
      }
      const result = await resolveBackendCall(transcribeFn(wavBytes));
      return { ok: true, text: result.text };
    } catch {
      return { ok: false, error: "transcription_failed" };
    }
  }

  async #sendAndClose(stream: DuplexStream, payload: PhoneVoiceTranscribeResponse): Promise<void> {
    try {
      await stream.sendJson(payload);
    } catch {
      // Peer closed or reset the stream before reading the terminal JSON frame.
    } finally {
      stream.close();
    }
  }
}
