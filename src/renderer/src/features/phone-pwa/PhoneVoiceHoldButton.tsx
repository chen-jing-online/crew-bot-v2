import { DUPLEX_FRAME_TYPE, type DuplexFrame, type DuplexStream } from "@crewbot/phone-e2e";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  ArrowUp,
  Button,
  LoaderCircle,
  Mic,
  TriangleAlert,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import "./phone-pocket.css";
import {
  type ActivePcmAudioCapture,
  PCM_TARGET_SAMPLE_RATE,
  type StartPcmAudioCaptureOptions,
  startPcmAudioCapture,
} from "./pcm-recorder.worklet";

/** Duplex endpoint path opened for mobile hold-to-talk PCM transcription. */
export const PHONE_VOICE_DUPLEX_PATH = "/api/phone-remote/voice/transcribe";

/** Upward drag threshold in CSS pixels (`deltaY < -48`) that arms slide-to-cancel. */
export const PHONE_VOICE_SLIDE_CANCEL_PX = -48;

/** Hard 60-second recording limit in milliseconds (~1.92 MB at 16 kHz mono Int16). */
export const PHONE_VOICE_LIMIT_MS = 60_000;

/** Maximum PCM byte budget per 60-second recording (`1_920_000` bytes). */
export const PHONE_VOICE_MAX_PCM_BYTES = 1_920_000;

type VoiceHoldPhase = "idle" | "recording" | "cancelling" | "transcribing" | "limit";
type VoiceErrorKind = "modelUnavailable" | "micDenied" | "failed";

type ParsedTranscribeReply =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: string };

export interface PhoneVoiceHoldButtonProps {
  readonly openDuplexStream: (path: string) => Promise<DuplexStream>;
  readonly onTranscript: (text: string) => void;
  readonly disabled?: boolean;
  readonly getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  readonly startCapture?: (options: StartPcmAudioCaptureOptions) => Promise<ActivePcmAudioCapture>;
}

function parseTranscribeReply(raw: unknown): ParsedTranscribeReply {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "transcription_failed" };
  }
  if ("ok" in raw && raw.ok === true && "text" in raw && typeof raw.text === "string") {
    return { ok: true, text: raw.text };
  }
  const code = "error" in raw && typeof raw.error === "string" ? raw.error : "transcription_failed";
  return { ok: false, error: code };
}

function isMicDeniedError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return true;
  }
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return /permission|denied|not allowed/iu.test(message);
}

interface ActiveRecordingSession {
  readonly id: number;
  readonly pointerId: number | null;
  readonly startY: number;
  pointerReleased: boolean;
  cancelArmed: boolean;
  finishing: boolean;
  sentBytes: number;
  mediaStream: MediaStream | null;
  duplex: DuplexStream | null;
  capture: ActivePcmAudioCapture | null;
  replyPromise: Promise<DuplexFrame | null> | null;
  sendChain: Promise<void>;
  limitTimer: ReturnType<typeof setTimeout> | null;
}

function stopTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export function PhoneVoiceHoldButton(props: PhoneVoiceHoldButtonProps) {
  const { t } = useText();
  const [phase, setPhase] = createSignal<VoiceHoldPhase>("idle");
  const [errorKind, setErrorKind] = createSignal<VoiceErrorKind | null>(null);

  let disposed = false;
  let nextSessionId = 1;
  let activeSession: ActiveRecordingSession | null = null;

  const clearLimitTimer = (session: ActiveRecordingSession): void => {
    if (session.limitTimer !== null) {
      clearTimeout(session.limitTimer);
      session.limitTimer = null;
    }
  };

  const abortSessionSilently = (session: ActiveRecordingSession): void => {
    clearLimitTimer(session);
    if (activeSession === session) {
      activeSession = null;
    }
    if (session.capture) {
      void session.capture.cancel().catch(() => undefined);
    } else {
      stopTracks(session.mediaStream);
    }
    if (session.duplex) {
      void session.duplex
        .sendJson({ type: "cancel" })
        .catch(() => undefined)
        .finally(() => {
          session.duplex?.close();
        });
    }
  };

  onSettled(() => {
    return () => {
      disposed = true;
      if (activeSession) {
        abortSessionSilently(activeSession);
      }
    };
  });

  const applyServerReply = (frame: DuplexFrame | null): void => {
    if (disposed) return;
    if (!frame || frame.type !== DUPLEX_FRAME_TYPE.json) {
      setErrorKind("failed");
      setPhase("idle");
      return;
    }
    const parsed = parseTranscribeReply(frame.json);
    if (parsed.ok) {
      setPhase("idle");
      const trimmed = parsed.text.trim();
      if (trimmed.length > 0) {
        props.onTranscript(trimmed);
      }
      return;
    }
    if (parsed.error === "voice_model_unavailable") {
      setErrorKind("modelUnavailable");
    } else {
      setErrorKind("failed");
    }
    setPhase("idle");
  };

  const finishAndTranscribe = async (session: ActiveRecordingSession, hitLimit: boolean): Promise<void> => {
    if (session.finishing) return;
    session.finishing = true;
    clearLimitTimer(session);
    if (activeSession === session) {
      activeSession = null;
    }
    if (!disposed) {
      setPhase(hitLimit ? "limit" : "transcribing");
    }

    try {
      if (session.capture) {
        await session.capture.stopAndFlush();
      } else {
        stopTracks(session.mediaStream);
      }
      await session.sendChain;
      if (!session.duplex || !session.replyPromise) {
        if (!disposed) setPhase("idle");
        return;
      }
      await session.duplex.sendJson({ type: "end" }).catch(() => undefined);
      const replyFrame = await session.replyPromise;
      session.duplex.close();
      applyServerReply(replyFrame);
    } catch {
      session.duplex?.close();
      if (!disposed) {
        setErrorKind("failed");
        setPhase("idle");
      }
    }
  };

  const cancelSession = async (session: ActiveRecordingSession): Promise<void> => {
    if (session.finishing) return;
    session.finishing = true;
    clearLimitTimer(session);
    if (activeSession === session) {
      activeSession = null;
    }
    if (!disposed) {
      setPhase("idle");
    }
    try {
      if (session.capture) {
        await session.capture.cancel();
      } else {
        stopTracks(session.mediaStream);
      }
      await session.sendChain.catch(() => undefined);
      if (session.duplex) {
        await session.duplex.sendJson({ type: "cancel" }).catch(() => undefined);
        session.duplex.close();
      }
    } catch {
      session.duplex?.close();
    }
  };

  const beginHoldSession = async (session: ActiveRecordingSession): Promise<void> => {
    const requestMic =
      props.getUserMedia ??
      (typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function"
        ? (constraints: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(constraints)
        : null);

    if (!requestMic) {
      if (activeSession === session) activeSession = null;
      if (!disposed) {
        setErrorKind("micDenied");
        setPhase("idle");
      }
      return;
    }

    let mediaStream: MediaStream;
    try {
      mediaStream = await requestMic({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
    } catch (error) {
      if (activeSession === session) activeSession = null;
      if (!disposed) {
        setErrorKind(isMicDeniedError(error) ? "micDenied" : "failed");
        setPhase("idle");
      }
      return;
    }

    session.mediaStream = mediaStream;
    if (disposed || activeSession !== session || session.pointerReleased) {
      stopTracks(mediaStream);
      if (activeSession === session) activeSession = null;
      if (!disposed) setPhase("idle");
      return;
    }

    try {
      const duplex = await props.openDuplexStream(PHONE_VOICE_DUPLEX_PATH);
      session.duplex = duplex;

      if (disposed || activeSession !== session || (session.pointerReleased && session.cancelArmed)) {
        await cancelSession(session);
        return;
      }

      session.replyPromise = duplex.receive();
      await duplex.sendJson({
        type: "start",
        sampleRate: PCM_TARGET_SAMPLE_RATE,
        channels: 1,
      });

      void session.replyPromise.then((earlyFrame) => {
        if (disposed || activeSession !== session || session.finishing) return;
        session.finishing = true;
        clearLimitTimer(session);
        activeSession = null;
        if (session.capture) {
          void session.capture.cancel().catch(() => undefined);
        } else {
          stopTracks(session.mediaStream);
        }
        duplex.close();
        applyServerReply(earlyFrame);
      });

      const captureStarter = props.startCapture ?? startPcmAudioCapture;
      const capture = await captureStarter({
        mediaStream,
        onChunk: (chunk: Uint8Array) => {
          if (session.cancelArmed && session.pointerReleased) return;
          const remainingBudget = PHONE_VOICE_MAX_PCM_BYTES - session.sentBytes;
          if (remainingBudget <= 0) return;
          const evenBudget = remainingBudget - (remainingBudget % 2);
          const bounded = chunk.byteLength <= evenBudget ? chunk : chunk.subarray(0, evenBudget);
          if (bounded.byteLength === 0) return;
          session.sentBytes += bounded.byteLength;
          session.sendChain = session.sendChain.then(() => duplex.sendBinary(bounded).catch(() => undefined));
        },
      });
      session.capture = capture;

      if (disposed || activeSession !== session) {
        await capture.cancel();
        duplex.close();
        return;
      }

      if (session.pointerReleased) {
        if (session.cancelArmed) {
          await cancelSession(session);
        } else {
          await finishAndTranscribe(session, false);
        }
        return;
      }

      session.limitTimer = setTimeout(() => {
        if (activeSession === session && !session.finishing) {
          void finishAndTranscribe(session, true);
        }
      }, PHONE_VOICE_LIMIT_MS);
    } catch {
      stopTracks(session.mediaStream);
      session.duplex?.close();
      if (activeSession === session) activeSession = null;
      if (!disposed) {
        setErrorKind("failed");
        setPhase("idle");
      }
    }
  };

  const handlePointerDown = (event: PointerEvent): void => {
    if (props.disabled || phase() !== "idle" || activeSession !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;

    const target = event.currentTarget;
    if (target instanceof HTMLElement && typeof target.setPointerCapture === "function") {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic test pointer events may not correspond to an active browser pointer id.
      }
    }

    setErrorKind(null);
    setPhase("recording");

    const session: ActiveRecordingSession = {
      id: nextSessionId++,
      pointerId: Number.isFinite(event.pointerId) ? event.pointerId : null,
      startY: event.clientY ?? 0,
      pointerReleased: false,
      cancelArmed: false,
      finishing: false,
      sentBytes: 0,
      mediaStream: null,
      duplex: null,
      capture: null,
      replyPromise: null,
      sendChain: Promise.resolve(),
      limitTimer: null,
    };
    activeSession = session;
    void beginHoldSession(session);
  };

  const matchesPointer = (session: ActiveRecordingSession, event: PointerEvent): boolean =>
    session.pointerId === null || !Number.isFinite(event.pointerId) || event.pointerId === session.pointerId;

  const handlePointerMove = (event: PointerEvent): void => {
    const session = activeSession;
    if (!session || session.finishing || !matchesPointer(session, event)) return;
    const deltaY = (event.clientY ?? session.startY) - session.startY;
    const shouldCancel = deltaY < PHONE_VOICE_SLIDE_CANCEL_PX;
    if (shouldCancel !== session.cancelArmed) {
      session.cancelArmed = shouldCancel;
      setPhase(shouldCancel ? "cancelling" : "recording");
    }
  };

  const handlePointerUp = (event: PointerEvent): void => {
    const session = activeSession;
    if (!session || session.finishing || !matchesPointer(session, event)) return;
    session.pointerReleased = true;
    const deltaY = (event.clientY ?? session.startY) - session.startY;
    if (deltaY < PHONE_VOICE_SLIDE_CANCEL_PX) {
      session.cancelArmed = true;
    }
    if (!session.capture) {
      return;
    }
    if (session.cancelArmed) {
      void cancelSession(session);
    } else {
      void finishAndTranscribe(session, false);
    }
  };

  const handlePointerCancel = (event: PointerEvent): void => {
    const session = activeSession;
    if (!session || session.finishing || !matchesPointer(session, event)) return;
    session.pointerReleased = true;
    session.cancelArmed = true;
    if (session.capture || session.duplex) {
      void cancelSession(session);
    }
  };

  const isBusy = createMemo(() => phase() === "transcribing" || phase() === "limit");

  const buttonLabel = createMemo(() => {
    switch (phase()) {
      case "cancelling":
        return t("phonePwa.voice.cancelling");
      case "transcribing":
        return t("phonePwa.voice.transcribing");
      case "limit":
        return t("phonePwa.voice.limitReached");
      default:
        return t("phonePwa.voice.holdToTalk");
    }
  });

  const hintMessage = createMemo(() => {
    switch (phase()) {
      case "recording":
        return t("phonePwa.voice.recording");
      case "cancelling":
        return t("phonePwa.voice.cancelling");
      case "transcribing":
        return t("phonePwa.voice.transcribing");
      case "limit":
        return t("phonePwa.voice.limitReached");
      default:
        return null;
    }
  });

  const errorMessage = createMemo(() => {
    const kind = errorKind();
    if (!kind) return null;
    switch (kind) {
      case "modelUnavailable":
        return t("phonePwa.voice.modelUnavailable");
      case "micDenied":
        return t("phonePwa.voice.micDenied");
      default:
        return t("phonePwa.voice.failed");
    }
  });

  return (
    <div class="phone-voice-hold">
      <Button
        type="button"
        variant="secondary"
        class="phone-voice-hold-btn"
        data-state={phase()}
        disabled={Boolean(props.disabled) || isBusy()}
        aria-label={t("phonePwa.voice.holdToTalk")}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      >
        <span
          class="phone-voice-hold-pulse"
          data-active={phase() === "recording" ? "true" : "false"}
          aria-hidden="true"
        >
          <Show when={!isBusy()} fallback={<LoaderCircle class="phone-pocket-working-spin" />}>
            <Show when={phase() !== "cancelling"} fallback={<ArrowUp />}>
              <Mic />
            </Show>
          </Show>
        </span>
        <span>{buttonLabel()}</span>
      </Button>

      <Show when={hintMessage()}>
        {(hint) => (
          <p
            role="status"
            aria-live="polite"
            class="phone-voice-hold-hint"
            data-tone={phase() === "cancelling" ? "danger" : "neutral"}
          >
            {hint()}
          </p>
        )}
      </Show>

      <Show when={errorMessage()}>
        {(message) => (
          <Alert
            tone={errorKind() === "modelUnavailable" ? "warning" : "danger"}
            report={false}
            role="alert"
            class="phone-voice-hold-alert"
          >
            <AlertIcon>
              <TriangleAlert />
            </AlertIcon>
            <AlertContent>
              <AlertDescription>{message()}</AlertDescription>
            </AlertContent>
          </Alert>
        )}
      </Show>
    </div>
  );
}
