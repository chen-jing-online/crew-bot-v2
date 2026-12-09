import type { AgentEvent, TeamRealtimeEvent } from "@crewbot/contracts/ipc";
import { optionalTeamEvent, optionalTeamEventToCurrent } from "@crewbot/contracts/team-protocol/optional-events";
import { addSkillSuggestionNames } from "@crewbot/contracts/team-protocol/skill-learning-v1";
import { addUiBlockAutoAnswers } from "@crewbot/contracts/team-protocol/ui-block-auto-answer-v1";
import { addUiBlockVaultRequests } from "@crewbot/contracts/team-protocol/ui-block-vault-v1";
import { decodeTeamProtocolV8BaseCurrentEvent } from "@crewbot/contracts/team-protocol/v8-base-adapter";
import { attachConversationKnowledgeCitations } from "@crewbot/team-client/team-knowledge-requests";
import { PhoneDeviceRevokedError, type PhoneTransport } from "./phone-transport";

export const PHONE_REMOTE_EVENTS_PATH = "/api/phone-remote/events";

const INITIAL_RECONNECT_MS = 500;
const MAX_RECONNECT_MS = 5_000;
const HEALTHY_STREAM_MS = 5_000;

export type DecodedPhoneEvent = AgentEvent | TeamRealtimeEvent;

/**
 * Decodes one JSON payload delivered inside an SSE `data:` frame from `PhoneRemoteService`
 * into the current renderer event union (`AgentEvent | TeamRealtimeEvent`).
 */
export function decodePhoneSseEvent(raw: unknown): DecodedPhoneEvent | null {
  const optional = optionalTeamEvent(raw);
  const decoded = optional
    ? { kind: "known" as const, event: optionalTeamEventToCurrent(optional) }
    : decodeTeamProtocolV8BaseCurrentEvent(raw);
  if (decoded.kind !== "known") return null;
  const event = decoded.event;
  if (event.type === "machine-alert" || event.type === "live-voice") return null;
  addUiBlockAutoAnswers(event, raw);
  addUiBlockVaultRequests(event, raw);
  addSkillSuggestionNames(event, raw);
  attachConversationKnowledgeCitations(event, raw, true);
  return event;
}

/**
 * Incremental SSE frame parser that handles arbitrary chunk boundaries, CRLF/LF line endings,
 * multi-line `data:` blocks, and `: keepalive` comment frames.
 */
export function createSseParser(onData: (data: string) => void): {
  push(chunk: string): void;
  flush(): void;
} {
  let buffer = "";
  let dataLines: string[] = [];

  function dispatchBlock(): void {
    if (dataLines.length === 0) return;
    const payload = dataLines.join("\n");
    dataLines = [];
    if (payload.trim().length > 0) onData(payload);
  }

  function processLine(rawLine: string): void {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      dispatchBlock();
      return;
    }
    if (line.startsWith(":")) return;
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }

  return {
    push(chunk: string) {
      buffer += chunk;
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex >= 0) {
        processLine(buffer.slice(0, newlineIndex));
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf("\n");
      }
    },
    flush() {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = "";
      }
      dispatchBlock();
    },
  };
}

export interface PhoneSseStreamOptions {
  transport: PhoneTransport;
  path?: string;
  onEvent: (event: DecodedPhoneEvent) => void;
  onConnected?: (resync: boolean) => void;
  onDisconnected?: (reason?: string) => void;
}

/**
 * Keeps an authenticated HTTP Server-Sent Events subscription open over whichever channel
 * (`LAN` or E2EE `RelayLink`) `PhoneTransport` selects, reconnecting automatically with
 * bounded exponential backoff and restarting immediately on channel switch or foreground resume.
 */
export class PhoneSseStream {
  readonly #transport: PhoneTransport;
  readonly #path: string;
  readonly #onEvent: (event: DecodedPhoneEvent) => void;
  readonly #onConnected?: ((resync: boolean) => void) | undefined;
  readonly #onDisconnected?: ((reason?: string) => void) | undefined;

  #running = false;
  #hasConnectedOnce = false;
  #attempt = 0;
  #generation = 0;
  #abort: AbortController | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #unsubscribeReady: (() => void) | null = null;

  constructor(options: PhoneSseStreamOptions) {
    this.#transport = options.transport;
    this.#path = options.path ?? PHONE_REMOTE_EVENTS_PATH;
    this.#onEvent = options.onEvent;
    this.#onConnected = options.onConnected;
    this.#onDisconnected = options.onDisconnected;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#attempt = 0;
    this.#unsubscribeReady = this.#transport.onChannelReady(() => {
      // Only restart if we already opened a previous stream (channel switch / foreground resume)
      // or are waiting on a retry timer; during the initial start(), `#open()` is already awaiting
      // `transport.fetch()` on the newly selected channel.
      if (this.#running && (this.#hasConnectedOnce || this.#retryTimer !== null)) {
        this.restart();
      }
    });
    this.#open();
  }

  restart(): void {
    if (!this.#running) return;
    this.#clearRetry();
    this.#abort?.abort();
    this.#abort = null;
    this.#attempt = 0;
    this.#open();
  }

  stop(): void {
    this.#running = false;
    this.#generation += 1;
    this.#clearRetry();
    this.#abort?.abort();
    this.#abort = null;
    this.#unsubscribeReady?.();
    this.#unsubscribeReady = null;
  }

  #clearRetry(): void {
    if (this.#retryTimer !== null) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
  }

  #open(): void {
    if (!this.#running) return;
    const currentGeneration = ++this.#generation;
    const controller = new AbortController();
    this.#abort = controller;

    void this.#runStream(currentGeneration, controller);
  }

  async #runStream(streamGeneration: number, controller: AbortController): Promise<void> {
    let openedAt = 0;
    let disconnectReason: string | undefined;
    try {
      const response = await this.#transport.fetch(this.#path, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          "Cache-Control": "no-store",
        },
        signal: controller.signal,
      });
      if (!this.#running || streamGeneration !== this.#generation) return;
      if (!response.ok || !response.body) {
        disconnectReason = `SSE HTTP ${response.status}`;
        this.#scheduleRetry(streamGeneration, disconnectReason);
        return;
      }

      openedAt = Date.now();
      const resync = this.#hasConnectedOnce;
      this.#hasConnectedOnce = true;
      this.#attempt = 0;
      this.#onConnected?.(resync);

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      const parser = createSseParser((data) => {
        if (!this.#running || streamGeneration !== this.#generation) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(data);
        } catch {
          return;
        }
        const event = decodePhoneSseEvent(parsed);
        if (event) this.#onEvent(event);
      });

      while (this.#running && streamGeneration === this.#generation) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) parser.push(decoder.decode(value, { stream: true }));
      }
      parser.push(decoder.decode());
      parser.flush();
    } catch (error) {
      if (error instanceof PhoneDeviceRevokedError) {
        this.stop();
        return;
      }
      if (!this.#running || streamGeneration !== this.#generation || controller.signal.aborted) return;
      disconnectReason = error instanceof Error ? error.message : "Stream disconnected";
    } finally {
      if (this.#abort === controller) this.#abort = null;
    }

    if (!this.#running || streamGeneration !== this.#generation) return;
    if (openedAt > 0 && Date.now() - openedAt >= HEALTHY_STREAM_MS) {
      this.#attempt = 0;
    }
    this.#scheduleRetry(streamGeneration, disconnectReason);
  }

  #scheduleRetry(streamGeneration: number, reason?: string): void {
    if (!this.#running || streamGeneration !== this.#generation) return;
    this.#onDisconnected?.(reason);
    const delay = Math.min(MAX_RECONNECT_MS, INITIAL_RECONNECT_MS * 2 ** this.#attempt);
    this.#attempt += 1;
    this.#clearRetry();
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      if (this.#running && streamGeneration === this.#generation) this.#open();
    }, delay);
  }
}
