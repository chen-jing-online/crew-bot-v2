/** Target sample rate in Hz for mobile streaming PCM capture. */
export const PCM_TARGET_SAMPLE_RATE = 16_000;

/** Duration in milliseconds of each emitted PCM binary frame. */
export const PCM_CHUNK_DURATION_MS = 200;

/** Exact number of 16 kHz mono Int16 samples per 200ms chunk (16_000 * 0.2 = 3_200). */
export const PCM_CHUNK_SAMPLES = 3_200;

/** Exact byte length of each 200ms `Int16LE` chunk (3_200 * 2 = 6_400 bytes). */
export const PCM_CHUNK_BYTES = PCM_CHUNK_SAMPLES * 2;

/** Registered Web Audio `AudioWorkletProcessor` name. */
export const PCM_RECORDER_WORKLET_NAME = "crewbot-pcm-recorder";

/** Clamps a normalized `[-1, 1]` floating-point audio sample to signed 16-bit PCM range `[-32768, 32767]`. */
export function clampFloatToInt16(sample: number): number {
  if (!Number.isFinite(sample)) return 0;
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
}

/** Encodes an `Int16Array` into an explicit little-endian `Uint8Array` (`Int16LE`). */
export function encodeInt16LeBytes(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(i * 2, samples[i] ?? 0, true);
  }
  return out;
}

function mixChannelsToMono(channels: readonly Float32Array[]): Float32Array {
  const channelCount = channels.length;
  const first = channels[0];
  if (channelCount === 0 || !first || first.length === 0) {
    return new Float32Array(0);
  }
  if (channelCount === 1) {
    return first;
  }
  let frameCount = first.length;
  for (let c = 1; c < channelCount; c += 1) {
    const ch = channels[c];
    if (ch && ch.length < frameCount) {
      frameCount = ch.length;
    }
  }
  if (frameCount === 0) {
    return new Float32Array(0);
  }
  const mono = new Float32Array(frameCount);
  const scale = 1 / channelCount;
  for (let c = 0; c < channelCount; c += 1) {
    const ch = channels[c];
    if (!ch) continue;
    for (let i = 0; i < frameCount; i += 1) {
      mono[i] = (mono[i] ?? 0) + (ch[i] ?? 0) * scale;
    }
  }
  return mono;
}

/**
 * Deterministically mixes arbitrary N-channel `Float32Array` audio to mono and resamples
 * from `inputSampleRate` (e.g. 48000 Hz or 44100 Hz) to 16 kHz signed 16-bit PCM.
 */
export function downsampleTo16kMonoInt16(channels: readonly Float32Array[], inputSampleRate: number): Int16Array {
  if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0) {
    return new Int16Array(0);
  }
  const mono = mixChannelsToMono(channels);
  if (mono.length === 0) {
    return new Int16Array(0);
  }
  if (inputSampleRate === PCM_TARGET_SAMPLE_RATE) {
    const direct = new Int16Array(mono.length);
    for (let i = 0; i < mono.length; i += 1) {
      direct[i] = clampFloatToInt16(mono[i] ?? 0);
    }
    return direct;
  }

  const outputLength = Math.floor((mono.length * PCM_TARGET_SAMPLE_RATE) / inputSampleRate);
  if (outputLength <= 0) {
    return new Int16Array(0);
  }
  const out = new Int16Array(outputLength);
  const ratio = inputSampleRate / PCM_TARGET_SAMPLE_RATE;
  const lastIndex = mono.length - 1;

  for (let i = 0; i < outputLength; i += 1) {
    const position = i * ratio;
    const lower = Math.floor(position);
    const upper = Math.min(lower + 1, lastIndex);
    const fraction = position - lower;
    const interpolated = (mono[lower] ?? 0) * (1 - fraction) + (mono[upper] ?? 0) * fraction;
    out[i] = clampFloatToInt16(interpolated);
  }
  return out;
}

/**
 * Stateful block-by-block 16 kHz mono Int16 resampler preserving fractional sample phase across
 * 128-frame `AudioWorklet` quanta and `ScriptProcessorNode` buffers without sample drift.
 */
export class StreamingPcmResampler16k {
  readonly #ratio: number;
  #position = 0;
  #prevSample = 0;
  #hasPrev = false;

  constructor(inputSampleRate: number) {
    this.#ratio =
      Number.isFinite(inputSampleRate) && inputSampleRate > 0 ? inputSampleRate / PCM_TARGET_SAMPLE_RATE : 1;
  }

  process(channels: readonly Float32Array[]): Int16Array {
    const mono = mixChannelsToMono(channels);
    const length = mono.length;
    if (length === 0) return new Int16Array(0);

    if (this.#ratio === 1) {
      const out = new Int16Array(length);
      for (let i = 0; i < length; i += 1) {
        out[i] = clampFloatToInt16(mono[i] ?? 0);
      }
      this.#prevSample = mono[length - 1] ?? 0;
      this.#hasPrev = true;
      return out;
    }

    const maxOut = Math.ceil((length + 1) / this.#ratio) + 2;
    const scratch = new Int16Array(maxOut);
    let written = 0;

    if (!this.#hasPrev) {
      this.#prevSample = mono[0] ?? 0;
      this.#hasPrev = true;
    }

    const sampleAt = (idx: number): number => {
      if (idx < 0) return this.#prevSample;
      const clampedIdx = Math.min(idx, length - 1);
      return mono[clampedIdx] ?? 0;
    };

    while (this.#position <= length - 1) {
      const lower = Math.floor(this.#position);
      const fraction = this.#position - lower;
      const s0 = sampleAt(lower);
      const s1 = sampleAt(lower + 1);
      scratch[written] = clampFloatToInt16(s0 * (1 - fraction) + s1 * fraction);
      written += 1;
      this.#position += this.#ratio;
    }

    this.#prevSample = mono[length - 1] ?? 0;
    this.#position -= length;
    return scratch.slice(0, written);
  }
}

/**
 * Accumulates 16 kHz mono `Int16Array` samples and emits exact 200ms (`3_200` samples = `6_400` bytes
 * `Int16LE`) `Uint8Array` chunks, flushing any trailing partial chunk on stop.
 */
export class PcmChunkAccumulator {
  readonly #chunkSamples: number;
  #buffer: Int16Array;
  #buffered = 0;

  constructor(chunkSamples = PCM_CHUNK_SAMPLES) {
    if (!Number.isInteger(chunkSamples) || chunkSamples <= 0) {
      throw new RangeError("chunkSamples must be a positive integer.");
    }
    this.#chunkSamples = chunkSamples;
    this.#buffer = new Int16Array(chunkSamples * 2);
  }

  get bufferedSamples(): number {
    return this.#buffered;
  }

  push(samples: Int16Array): Uint8Array[] {
    if (samples.length === 0) return [];
    this.#ensureCapacity(this.#buffered + samples.length);
    this.#buffer.set(samples, this.#buffered);
    this.#buffered += samples.length;

    const readyChunks: Uint8Array[] = [];
    let offset = 0;
    while (this.#buffered - offset >= this.#chunkSamples) {
      const slice = this.#buffer.subarray(offset, offset + this.#chunkSamples);
      readyChunks.push(encodeInt16LeBytes(slice));
      offset += this.#chunkSamples;
    }

    if (offset > 0) {
      const remaining = this.#buffered - offset;
      if (remaining > 0) {
        this.#buffer.copyWithin(0, offset, this.#buffered);
      }
      this.#buffered = remaining;
    }
    return readyChunks;
  }

  flush(): Uint8Array | null {
    if (this.#buffered === 0) return null;
    const tail = encodeInt16LeBytes(this.#buffer.subarray(0, this.#buffered));
    this.#buffered = 0;
    return tail;
  }

  reset(): void {
    this.#buffered = 0;
  }

  #ensureCapacity(requiredSamples: number): void {
    if (requiredSamples <= this.#buffer.length) return;
    let nextLength = this.#buffer.length;
    while (nextLength < requiredSamples) {
      nextLength *= 2;
    }
    const grown = new Int16Array(nextLength);
    if (this.#buffered > 0) {
      grown.set(this.#buffer.subarray(0, this.#buffered), 0);
    }
    this.#buffer = grown;
  }
}

/** Self-contained `AudioWorkletProcessor` script loaded via a `Blob` URL when `AudioWorkletNode` is supported. */
export const PCM_RECORDER_WORKLET_SOURCE = `
class CrewBotPcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._ratio = sampleRate > 0 ? sampleRate / 16000 : 1;
    this._position = 0;
    this._prevSample = 0;
    this._hasPrev = false;
  }

  _clampInt16(sample) {
    if (!Number.isFinite(sample)) return 0;
    const c = Math.max(-1, Math.min(1, sample));
    return c < 0 ? Math.round(c * 0x8000) : Math.round(c * 0x7fff);
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }
    const channelCount = input.length;
    const length = input[0].length;
    let mono;
    if (channelCount === 1) {
      mono = input[0];
    } else {
      mono = new Float32Array(length);
      const scale = 1 / channelCount;
      for (let c = 0; c < channelCount; c += 1) {
        const ch = input[c];
        if (!ch) continue;
        for (let i = 0; i < length; i += 1) {
          mono[i] += ch[i] * scale;
        }
      }
    }

    if (this._ratio === 1) {
      const direct = new Int16Array(length);
      for (let i = 0; i < length; i += 1) {
        direct[i] = this._clampInt16(mono[i]);
      }
      this._prevSample = mono[length - 1];
      this._hasPrev = true;
      this.port.postMessage(direct, [direct.buffer]);
      return true;
    }

    if (!this._hasPrev) {
      this._prevSample = mono[0];
      this._hasPrev = true;
    }

    const maxOut = Math.ceil((length + 1) / this._ratio) + 2;
    const scratch = new Int16Array(maxOut);
    let written = 0;

    while (this._position <= length - 1) {
      const lower = Math.floor(this._position);
      const fraction = this._position - lower;
      const s0 = lower < 0 ? this._prevSample : mono[Math.min(lower, length - 1)];
      const s1 = lower + 1 < 0 ? this._prevSample : mono[Math.min(lower + 1, length - 1)];
      scratch[written] = this._clampInt16(s0 * (1 - fraction) + s1 * fraction);
      written += 1;
      this._position += this._ratio;
    }

    this._prevSample = mono[length - 1];
    this._position -= length;
    if (written > 0) {
      const out = scratch.slice(0, written);
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
}
registerProcessor("${PCM_RECORDER_WORKLET_NAME}", CrewBotPcmRecorderProcessor);
`;

/** Creates a `blob:` URL containing `PCM_RECORDER_WORKLET_SOURCE` for `audioWorklet.addModule(...)`. */
export function createPcmRecorderWorkletBlobUrl(): string {
  const blob = new Blob([PCM_RECORDER_WORKLET_SOURCE], { type: "application/javascript" });
  return URL.createObjectURL(blob);
}

/** Loads `PCM_RECORDER_WORKLET_SOURCE` into `audioWorklet` via an ephemeral `Blob` URL and revokes it immediately. */
export async function loadPcmRecorderWorkletModule(audioWorklet: Pick<AudioWorklet, "addModule">): Promise<void> {
  const url = createPcmRecorderWorkletBlobUrl();
  try {
    await audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface StartPcmAudioCaptureOptions {
  readonly mediaStream: MediaStream;
  readonly onChunk: (chunk: Uint8Array) => void;
  readonly createAudioContext?: () => AudioContext;
}

export interface ActivePcmAudioCapture {
  readonly mode: "worklet" | "script-processor";
  stopAndFlush(): Promise<Uint8Array | null>;
  cancel(): Promise<void>;
}

function stopMediaTracks(mediaStream: Pick<MediaStream, "getTracks">): void {
  for (const track of mediaStream.getTracks()) {
    track.stop();
  }
}

/**
 * Starts streaming 16 kHz mono Int16 PCM capture in 200ms (`6_400`-byte) chunks using `AudioWorkletNode`,
 * falling back automatically to `ScriptProcessorNode` when `AudioWorkletNode` is unavailable.
 */
export async function startPcmAudioCapture(options: StartPcmAudioCaptureOptions): Promise<ActivePcmAudioCapture> {
  const context = options.createAudioContext ? options.createAudioContext() : new AudioContext();
  if (context.state === "suspended") {
    await context.resume().catch(() => undefined);
  }

  const accumulator = new PcmChunkAccumulator(PCM_CHUNK_SAMPLES);
  const sourceNode = context.createMediaStreamSource(options.mediaStream);
  const muteGain = context.createGain();
  muteGain.gain.value = 0;
  muteGain.connect(context.destination);

  let closed = false;
  let disconnectNodes = (): void => {
    sourceNode.disconnect();
    muteGain.disconnect();
  };

  const emitReadyChunks = (samples: Int16Array): void => {
    if (closed || samples.length === 0) return;
    const chunks = accumulator.push(samples);
    for (const chunk of chunks) {
      options.onChunk(chunk);
    }
  };

  let mode: "worklet" | "script-processor" = "script-processor";

  if (
    typeof AudioWorkletNode === "function" &&
    context.audioWorklet &&
    typeof context.audioWorklet.addModule === "function"
  ) {
    try {
      await loadPcmRecorderWorkletModule(context.audioWorklet);
      const workletNode = new AudioWorkletNode(context, PCM_RECORDER_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      workletNode.port.onmessage = (event: MessageEvent) => {
        if (event.data instanceof Int16Array) {
          emitReadyChunks(event.data);
        }
      };
      sourceNode.connect(workletNode);
      workletNode.connect(muteGain);
      mode = "worklet";
      disconnectNodes = (): void => {
        workletNode.port.onmessage = null;
        sourceNode.disconnect();
        workletNode.disconnect();
        muteGain.disconnect();
      };
    } catch {
      mode = "script-processor";
    }
  }

  if (mode === "script-processor") {
    const resampler = new StreamingPcmResampler16k(context.sampleRate);
    const processor = context.createScriptProcessor(4_096, 1, 1);
    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (closed) return;
      const inputBuffer = event.inputBuffer;
      const channels: Float32Array[] = [];
      for (let c = 0; c < inputBuffer.numberOfChannels; c += 1) {
        channels.push(inputBuffer.getChannelData(c));
      }
      const samples = resampler.process(channels);
      emitReadyChunks(samples);
    };
    sourceNode.connect(processor);
    processor.connect(muteGain);
    disconnectNodes = (): void => {
      processor.onaudioprocess = null;
      sourceNode.disconnect();
      processor.disconnect();
      muteGain.disconnect();
    };
  }

  const teardownGraph = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    try {
      disconnectNodes();
    } catch {
      // Ignore already-disconnected Web Audio nodes on teardown.
    }
    stopMediaTracks(options.mediaStream);
    await context.close().catch(() => undefined);
  };

  return {
    mode,
    async stopAndFlush(): Promise<Uint8Array | null> {
      await teardownGraph();
      const tail = accumulator.flush();
      if (tail) {
        options.onChunk(tail);
      }
      return tail;
    },
    async cancel(): Promise<void> {
      await teardownGraph();
      accumulator.reset();
    },
  };
}
