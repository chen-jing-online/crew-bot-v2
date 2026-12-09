import { randomUUID } from "node:crypto";
import { type AgentEvent, agentStepActivity, type PhoneRemoteTestNotificationResult } from "@crewbot/contracts/ipc";
import { generateVAPIDKeys, type PushSubscription, type SendResult, sendNotification, type VapidKeys } from "web-push";
import type { NotifyTurnOutcome } from "./notify-crypto";
import type { PhonePushStreamMount, PhoneSmartPushMount } from "./phone-remote-service";
import type { StoredPhoneRemoteConfig, StoredPhoneRemoteDevice } from "./store";

export const VAPID_KEYS_FILENAME = "vapid-keys.json";
export const WEB_PUSH_SUBSCRIPTIONS_FILENAME = "web-push-subscriptions.json";

export const DEFAULT_COALESCE_WINDOW_MS = 10_000;
export const DEFAULT_PROGRESS_THROTTLE_MS = 5_000;
export const DEFAULT_HOLD_WINDOW_MAX_MS = 5 * 60 * 1_000;
export const DEFAULT_MAX_PENDING_HOLD = 20;
export const DEFAULT_IM_FALLBACK_SSE_DISCONNECT_MS = 60_000;
export const HOURLY_QUOTA_WINDOW_MS = 60 * 60 * 1_000;
export const HOURLY_TOTAL_QUOTA = 60;
export const HOURLY_HIGH_PRIORITY_RESERVED = 20;
export const HOURLY_LOW_PRIORITY_MAX = HOURLY_TOTAL_QUOTA - HOURLY_HIGH_PRIORITY_RESERVED;

const MAX_SUBSCRIPTIONS_PER_DEVICE = 8;
const MAX_URL_LENGTH = 2_048;
const MAX_KEY_LENGTH = 512;
const DEFAULT_VAPID_SUBJECT = "mailto:notifications@crewbot.invalid";

export type HighPriorityAlertKind = "approval" | "question" | "browser-takeover";
export type SmartAlertKind = HighPriorityAlertKind | "turn-completed" | "turn-ended";

/** Persistence and device-lookup surface required by `SmartPushService` (satisfied by `PhoneRemoteStore`). */
export interface SmartPushStorePort {
  readonly config: StoredPhoneRemoteConfig;
  listDevices(): StoredPhoneRemoteDevice[];
  getDevice(deviceId: string): StoredPhoneRemoteDevice | null;
  readSubStateText(filename: string): Promise<string | null>;
  writeSubStateText(filename: string, rawJson: string): Promise<void>;
}

/** Content-free alert payload passed to connected local Feishu / DingTalk bots on offline fallback. */
export interface ImFallbackAlertPayload {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly kind: HighPriorityAlertKind;
  readonly agentId: string;
  readonly agentName: string;
  readonly title: string;
  readonly deepLink: string;
  readonly ts: number;
}

/** Injectable W3C Web Push transport port so tests never need module mocking. */
export interface WebPushTransportPort {
  generateVapidKeys(): VapidKeys;
  sendNotification(
    subscription: PushSubscription,
    payload: string,
    options: {
      readonly vapidDetails: {
        readonly subject: string;
        readonly publicKey: string;
        readonly privateKey: string;
      };
      readonly TTL: number;
      readonly urgency: "normal" | "high";
    },
  ): Promise<SendResult>;
}

/** Injectable HTTP webhook POST function so tests never depend on global `fetch` namespace properties. */
export type WebhookFetchPort = (
  url: string,
  init: {
    readonly method: "POST";
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
  },
) => Promise<Response>;

/** Configuration and boundary hooks for `SmartPushService`. */
export interface SmartPushServiceOptions {
  readonly store: SmartPushStorePort;
  readonly pushStream: PhonePushStreamMount;
  readonly getSystemIdleSeconds?: () => number;
  readonly isDesktopWindowFocused?: () => boolean;
  readonly hasActiveDeviceSession?: (deviceId: string) => boolean;
  readonly sendImFallback?: (payload: ImFallbackAlertPayload) => Promise<boolean | undefined>;
  readonly resolveAgentName?: (agentId: string) => string | null;
  readonly vapidSubject?: string;
  readonly holdDelayMs?: number;
  readonly lowPriorityHoldMs?: number;
  readonly holdWindowMaxMs?: number;
  readonly maxPendingHold?: number;
  readonly coalesceWindowMs?: number;
  readonly progressThrottleMs?: number;
  readonly imFallbackSseDisconnectThresholdMs?: number;
  readonly now?: () => number;
  readonly webPushTransport?: WebPushTransportPort;
  readonly fetchImpl?: WebhookFetchPort;
}

interface StoredWebPushRecord {
  readonly deviceId: string;
  readonly subscription: PushSubscription;
  readonly createdAt: string;
}

interface QuotaEntry {
  readonly ts: number;
  readonly priority: "high" | "low";
}

interface CandidateAlert {
  readonly eventGroupId: string;
  readonly kind: SmartAlertKind;
  readonly agentId: string;
  readonly agentName: string;
  readonly title: string;
  readonly stepSummary?: string;
  readonly outcome?: NotifyTurnOutcome;
  readonly deepLink: string;
  readonly requestId: string | null;
}

interface PendingHeldAlert {
  readonly id: string;
  readonly deviceId: string;
  readonly eventGroupId: string;
  readonly kind: SmartAlertKind;
  readonly agentId: string;
  readonly agentName: string;
  title: string;
  readonly stepSummary?: string;
  outcome?: NotifyTurnOutcome;
  readonly deepLink: string;
  requestId: string | null;
  mergedCount: number;
  readonly createdAt: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface ParsedRecord {
  readonly [key: string]: unknown;
}

function isParsedRecord(value: unknown): value is ParsedRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHighPriorityKind(kind: SmartAlertKind): kind is HighPriorityAlertKind {
  return kind === "approval" || kind === "question" || kind === "browser-takeover";
}

function normalizeTurnOutcome(status: string): NotifyTurnOutcome {
  const normalized = status.trim().toLowerCase();
  if (
    normalized === "failed" ||
    normalized.startsWith("failed") ||
    normalized === "error" ||
    normalized.startsWith("error")
  ) {
    return "failed";
  }
  if (
    normalized === "cancelled" ||
    normalized === "canceled" ||
    normalized === "interrupted" ||
    normalized === "aborted" ||
    normalized.startsWith("cancel") ||
    normalized.startsWith("interrupt") ||
    normalized.startsWith("abort")
  ) {
    return "cancelled";
  }
  return "completed";
}

function parsePushSubscription(value: unknown): PushSubscription | null {
  if (!isParsedRecord(value)) return null;
  if (typeof value.endpoint !== "string" || value.endpoint.length === 0 || value.endpoint.length > MAX_URL_LENGTH) {
    return null;
  }
  try {
    const parsedUrl = new URL(value.endpoint);
    const isLocalHttp =
      parsedUrl.protocol === "http:" &&
      (parsedUrl.hostname === "127.0.0.1" || parsedUrl.hostname === "localhost" || parsedUrl.hostname === "::1");
    if (parsedUrl.protocol !== "https:" && !isLocalHttp) {
      return null;
    }
  } catch {
    return null;
  }

  if (
    value.expirationTime !== undefined &&
    value.expirationTime !== null &&
    (typeof value.expirationTime !== "number" || !Number.isFinite(value.expirationTime))
  ) {
    return null;
  }

  if (!isParsedRecord(value.keys)) return null;
  const p256dh = value.keys.p256dh;
  const auth = value.keys.auth;
  if (
    typeof p256dh !== "string" ||
    p256dh.length === 0 ||
    p256dh.length > MAX_KEY_LENGTH ||
    typeof auth !== "string" ||
    auth.length === 0 ||
    auth.length > MAX_KEY_LENGTH
  ) {
    return null;
  }

  return {
    endpoint: value.endpoint,
    ...(value.expirationTime !== undefined ? { expirationTime: value.expirationTime } : {}),
    keys: { p256dh, auth },
  };
}

function extractWebPushStatusCode(error: unknown): number | null {
  if (!isParsedRecord(error)) return null;
  const code = error.statusCode;
  return typeof code === "number" && Number.isInteger(code) ? code : null;
}

const defaultWebPushTransport: WebPushTransportPort = {
  generateVapidKeys: () => generateVAPIDKeys(),
  sendNotification: (subscription, payload, options) => sendNotification(subscription, payload, options),
};

/**
 * Smart anti-disturb notification orchestrator:
 * - 30s desktop active quiet window (`desktopQuietWindowSec`)
 * - 5min hold/retract window (max 20 pending notifications; cancelled on desktop read or phone foreground return)
 * - Per-device 60/hour quota (20 reserved for high-priority, max 40 for low-priority)
 * - 10s coalesce window per `(agentId, kind)`
 * - Content-free delivery across `push-stream`, W3C Web Push, `ntfy`/`Bark`, and Feishu/DingTalk fallback
 */
export class SmartPushService implements PhoneSmartPushMount {
  readonly #store: SmartPushStorePort;
  readonly #pushStream: PhonePushStreamMount;
  readonly #getSystemIdleSeconds: () => number;
  readonly #isDesktopWindowFocused: () => boolean;
  readonly #hasActiveDeviceSession: (deviceId: string) => boolean;
  readonly #sendImFallback?: (payload: ImFallbackAlertPayload) => Promise<boolean | undefined>;
  readonly #resolveAgentName?: (agentId: string) => string | null;
  readonly #vapidSubject: string;
  readonly #holdDelayMs: number;
  readonly #lowPriorityHoldMs: number;
  readonly #holdWindowMaxMs: number;
  readonly #maxPendingHold: number;
  readonly #coalesceWindowMs: number;
  readonly #progressThrottleMs: number;
  readonly #imFallbackSseDisconnectThresholdMs: number;
  readonly #now: () => number;
  readonly #webPush: WebPushTransportPort;
  readonly #fetch: WebhookFetchPort;

  readonly #agentNames = new Map<string, string>();
  readonly #agentActivities = new Map<string, string>();
  readonly #subscriptionsByDevice = new Map<string, StoredWebPushRecord[]>();
  readonly #quotaByDevice = new Map<string, QuotaEntry[]>();
  readonly #lastCoalesceAt = new Map<string, number>();
  readonly #lastProgressAt = new Map<string, number>();
  readonly #pendingHold = new Map<string, PendingHeldAlert>();
  readonly #inFlightFlushes = new Set<Promise<void>>();
  readonly #webhooksSentGroups = new Set<string>();

  #vapidKeys: VapidKeys | null = null;
  #vapidPromise: Promise<VapidKeys> | null = null;
  #subsLoaded = false;
  #subsLoadPromise: Promise<void> | null = null;
  #stopped = false;

  constructor(options: SmartPushServiceOptions) {
    this.#store = options.store;
    this.#pushStream = options.pushStream;
    this.#getSystemIdleSeconds = options.getSystemIdleSeconds ?? (() => 999_999);
    this.#isDesktopWindowFocused = options.isDesktopWindowFocused ?? (() => false);
    this.#hasActiveDeviceSession = options.hasActiveDeviceSession ?? (() => false);
    this.#sendImFallback = options.sendImFallback;
    this.#resolveAgentName = options.resolveAgentName;
    this.#vapidSubject = options.vapidSubject ?? DEFAULT_VAPID_SUBJECT;
    this.#holdDelayMs = options.holdDelayMs ?? 0;
    this.#lowPriorityHoldMs = options.lowPriorityHoldMs ?? options.holdDelayMs ?? 0;
    this.#holdWindowMaxMs = options.holdWindowMaxMs ?? DEFAULT_HOLD_WINDOW_MAX_MS;
    this.#maxPendingHold = options.maxPendingHold ?? DEFAULT_MAX_PENDING_HOLD;
    this.#coalesceWindowMs = options.coalesceWindowMs ?? DEFAULT_COALESCE_WINDOW_MS;
    this.#progressThrottleMs = options.progressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS;
    this.#imFallbackSseDisconnectThresholdMs =
      options.imFallbackSseDisconnectThresholdMs ?? DEFAULT_IM_FALLBACK_SSE_DISCONNECT_MS;
    this.#now = options.now ?? (() => Date.now());
    this.#webPush = options.webPushTransport ?? defaultWebPushTransport;
    this.#fetch = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
  }

  async getVapidPublicKey(): Promise<string> {
    const keys = await this.#ensureVapidKeys();
    return keys.publicKey;
  }

  async saveWebPushSubscription(deviceId: string, subscription: unknown): Promise<void> {
    if (!deviceId || deviceId.trim().length === 0) {
      throw new Error("Invalid deviceId.");
    }
    const parsed = parsePushSubscription(subscription);
    if (!parsed) {
      throw new Error("Invalid Web Push subscription.");
    }
    await this.#ensureSubscriptionsLoaded();

    const existing = this.#subscriptionsByDevice.get(deviceId) ?? [];
    const filtered = existing.filter((item) => item.subscription.endpoint !== parsed.endpoint);
    filtered.push({
      deviceId,
      subscription: parsed,
      createdAt: new Date(this.#now()).toISOString(),
    });
    while (filtered.length > MAX_SUBSCRIPTIONS_PER_DEVICE) {
      filtered.shift();
    }
    this.#subscriptionsByDevice.set(deviceId, filtered);
    await this.#persistSubscriptions();
  }

  async removeWebPushSubscription(deviceId: string, endpoint?: string): Promise<void> {
    await this.#ensureSubscriptionsLoaded();
    const existing = this.#subscriptionsByDevice.get(deviceId);
    if (!existing || existing.length === 0) return;

    if (endpoint === undefined) {
      this.#subscriptionsByDevice.delete(deviceId);
      await this.#persistSubscriptions();
      return;
    }

    const next = existing.filter((item) => item.subscription.endpoint !== endpoint);
    if (next.length === existing.length) return;
    if (next.length === 0) {
      this.#subscriptionsByDevice.delete(deviceId);
    } else {
      this.#subscriptionsByDevice.set(deviceId, next);
    }
    await this.#persistSubscriptions();
  }

  async revokeDevice(deviceId: string): Promise<void> {
    await this.removeWebPushSubscription(deviceId);
    this.#cancelHeldByPredicate((item) => item.deviceId === deviceId);
    this.#quotaByDevice.delete(deviceId);
    for (const key of [...this.#lastCoalesceAt.keys()]) {
      if (key.startsWith(`${deviceId}:`)) {
        this.#lastCoalesceAt.delete(key);
      }
    }
    for (const key of [...this.#lastProgressAt.keys()]) {
      if (key.startsWith(`${deviceId}:`)) {
        this.#lastProgressAt.delete(key);
      }
    }
  }

  async revokeAllDevices(): Promise<void> {
    await this.#ensureSubscriptionsLoaded();
    const hadSubs = this.#subscriptionsByDevice.size > 0;
    this.#subscriptionsByDevice.clear();
    if (hadSubs) {
      await this.#persistSubscriptions();
    }
    this.#cancelHeldByPredicate(() => true);
    this.#quotaByDevice.clear();
    this.#lastCoalesceAt.clear();
    this.#lastProgressAt.clear();
  }

  /** Retracts held notifications immediately when the user reads or resolves the conversation on desktop. */
  onDesktopRead(agentId?: string): void {
    if (agentId === undefined) {
      this.#cancelHeldByPredicate(() => true);
      return;
    }
    this.#cancelHeldByPredicate((item) => item.agentId === agentId);
  }

  onPhoneForegroundReturned(deviceId: string): void {
    this.#cancelHeldByPredicate((item) => item.deviceId === deviceId);
  }

  /** Number of currently held notifications waiting in the 5-minute hold/cancel queue. */
  getPendingHoldCount(deviceId?: string): number {
    this.#pruneExpiredHeld(this.#now());
    if (deviceId === undefined) return this.#pendingHold.size;
    let count = 0;
    for (const item of this.#pendingHold.values()) {
      if (item.deviceId === deviceId) count += 1;
    }
    return count;
  }

  async handleAgentEvent(event: AgentEvent): Promise<void> {
    if (this.#stopped) return;

    if (event.type === "agents-changed") {
      for (const summary of event.agents) {
        if (summary.name.trim().length > 0) {
          this.#agentNames.set(summary.id, summary.name.trim().slice(0, 64));
        }
      }
      return;
    }

    if (event.type === "turn-progress") {
      const activity = agentStepActivity(event.activity);
      if (activity) {
        this.#agentActivities.set(event.agentId, activity);
      }
      const config = this.#store.config;
      if (!config.enabled || !config.notifications.enabled) {
        return;
      }
      if (this.#isDesktopActive(config.notifications.desktopQuietWindowSec)) {
        return;
      }
      const devices = this.#store.listDevices();
      if (devices.length === 0) {
        return;
      }
      const now = this.#now();
      const agentId = event.agentId;
      const agentName = this.#lookupAgentName(agentId);
      const stepSummary = activity ?? this.#lookupStepSummary(agentId) ?? "working";
      const deepLink = `#/agent/${encodeURIComponent(agentId)}`;
      for (const device of devices) {
        const throttleKey = `${device.id}:${agentId}`;
        const lastSent = this.#lastProgressAt.get(throttleKey);
        if (this.#progressThrottleMs > 0 && lastSent !== undefined && now - lastSent < this.#progressThrottleMs) {
          continue;
        }
        this.#lastProgressAt.set(throttleKey, now);
        await this.#pushStream.publishToDevice(device, {
          kind: "progress",
          agentId,
          agentName,
          title: "Working on task",
          stepSummary,
          deepLink,
        });
      }
      return;
    }

    if (event.type === "turn-started") {
      this.#agentActivities.delete(event.agentId);
      return;
    }

    if (event.type === "agent-input-resolved") {
      const resolvedKind: SmartAlertKind = event.kind === "prompt" ? "question" : "approval";
      const reqId = String(event.requestId);
      this.#cancelHeldByPredicate(
        (item) =>
          item.agentId === event.agentId &&
          item.kind === resolvedKind &&
          (item.requestId === null || item.requestId === reqId),
      );
      return;
    }

    if (event.type === "browser-takeover-resolved") {
      const reqId = String(event.requestId);
      this.#cancelHeldByPredicate(
        (item) =>
          item.agentId === event.agentId &&
          item.kind === "browser-takeover" &&
          (item.requestId === null || item.requestId === reqId),
      );
      return;
    }

    const candidate = this.#toCandidateAlert(event);
    if (!candidate) return;

    const config = this.#store.config;
    if (!config.enabled || !config.notifications.enabled) {
      return;
    }

    if (this.#isDesktopActive(config.notifications.desktopQuietWindowSec)) {
      return;
    }

    const devices = this.#store.listDevices();
    const hasWebhooks = Boolean(config.notifications.ntfyUrl || config.notifications.barkUrl);
    if (devices.length === 0 && !hasWebhooks) {
      return;
    }

    const now = this.#now();
    this.#pruneExpiredHeld(now);

    const delayMs = isHighPriorityKind(candidate.kind) ? this.#holdDelayMs : this.#lowPriorityHoldMs;
    if (devices.length === 0 && hasWebhooks) {
      const hostCoalesceKey = `host:${candidate.agentId}:${candidate.kind}`;
      if (this.#shouldCoalesce(hostCoalesceKey, now)) return;
      if (!this.#consumeDeviceQuota("__host__", candidate.kind, now)) return;
      this.#lastCoalesceAt.set(hostCoalesceKey, now);
      await this.#deliverWebhooksOnce(candidate, config);
      return;
    }

    for (const device of devices) {
      if (delayMs > 0) {
        this.#enqueueHeldForDevice(device.id, candidate, delayMs, now);
      } else {
        await this.#deliverCandidateToDevice(device, candidate, now);
      }
    }
  }

  async sendTestNotification(): Promise<PhoneRemoteTestNotificationResult> {
    await this.#ensureSubscriptionsLoaded();
    const config = this.#store.config;
    const hostTitle = config.hostName?.trim() || "crew bot";
    const devices = this.#store.listDevices();
    const delivered = new Set<string>();
    const errors: string[] = [];

    for (const device of devices) {
      const envelope = await this.#pushStream.publishToDevice(device, {
        kind: "test",
        agentId: "test",
        agentName: hostTitle,
        title: "Test notification",
        deepLink: "#/",
      });
      if (envelope) {
        delivered.add("push-stream");
      }

      const webPushOk = await this.#sendWebPushForDevice(
        device.id,
        {
          kind: "test",
          agentId: "test",
          title: hostTitle,
          body: "Test notification",
          deepLink: "#/",
          ts: this.#now(),
        },
        false,
        errors,
      );
      if (webPushOk) {
        delivered.add("web-push");
      }
    }

    if (config.notifications.ntfyUrl) {
      const ok = await this.#sendNtfyWebhook(
        config.notifications.ntfyUrl,
        config.notifications.ntfyToken,
        hostTitle,
        "Test notification",
        false,
        errors,
      );
      if (ok) delivered.add("ntfy");
    }

    if (config.notifications.barkUrl) {
      const ok = await this.#sendBarkWebhook(
        config.notifications.barkUrl,
        hostTitle,
        "Test notification",
        false,
        errors,
      );
      if (ok) delivered.add("bark");
    }

    const channels = [...delivered];
    if (channels.length === 0 && errors.length > 0) {
      return {
        ok: false,
        deliveredChannels: [],
        error: errors[0] ?? "Test notification failed.",
      };
    }

    return {
      ok: true,
      deliveredChannels: channels,
      error: null,
    };
  }

  /** Awaits any in-flight asynchronous hold-queue deliveries triggered by timer expiration. */
  async drainDeliveries(): Promise<void> {
    while (this.#inFlightFlushes.size > 0) {
      await Promise.allSettled([...this.#inFlightFlushes]);
    }
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#cancelHeldByPredicate(() => true);
    await this.drainDeliveries();
  }

  #toCandidateAlert(event: AgentEvent): CandidateAlert | null {
    if (event.type === "approval") {
      const agentId = event.approval.agentId;
      return {
        eventGroupId: randomUUID(),
        kind: "approval",
        agentId,
        agentName: this.#lookupAgentName(agentId),
        title: "Approval requested",
        ...(this.#lookupStepSummary(agentId) ? { stepSummary: this.#lookupStepSummary(agentId) } : {}),
        deepLink: `#/agent/${encodeURIComponent(agentId)}`,
        requestId: String(event.approval.requestId),
      };
    }

    if (event.type === "prompt") {
      const agentId = event.agentId;
      return {
        eventGroupId: randomUUID(),
        kind: "question",
        agentId,
        agentName: this.#lookupAgentName(agentId),
        title: "Question waiting for your reply",
        ...(this.#lookupStepSummary(agentId) ? { stepSummary: this.#lookupStepSummary(agentId) } : {}),
        deepLink: `#/agent/${encodeURIComponent(agentId)}`,
        requestId: String(event.requestId),
      };
    }

    if (event.type === "browser-takeover-requested") {
      const agentId = event.request.agentId;
      return {
        eventGroupId: randomUUID(),
        kind: "browser-takeover",
        agentId,
        agentName: this.#lookupAgentName(agentId),
        title: "Browser takeover needed",
        stepSummary: "browsing",
        deepLink: `#/agent/${encodeURIComponent(agentId)}`,
        requestId: String(event.request.requestId),
      };
    }

    if (event.type === "turn-completed") {
      if (event.quiet === true || event.continues === true) {
        return null;
      }
      this.#agentActivities.delete(event.agentId);
      const outcome = normalizeTurnOutcome(event.status);
      const title = outcome === "failed" ? "Turn failed" : outcome === "cancelled" ? "Turn cancelled" : "Turn finished";
      const agentId = event.agentId;
      return {
        eventGroupId: randomUUID(),
        kind: "turn-ended",
        outcome,
        agentId,
        agentName: this.#lookupAgentName(agentId),
        title,
        deepLink: `#/agent/${encodeURIComponent(agentId)}`,
        requestId: null,
      };
    }

    return null;
  }

  #lookupAgentName(agentId: string): string {
    const injected = this.#resolveAgentName?.(agentId)?.trim();
    if (injected && injected.length > 0) {
      return injected.slice(0, 64);
    }
    return this.#agentNames.get(agentId) ?? "Agent";
  }

  #lookupStepSummary(agentId: string): string | undefined {
    return this.#agentActivities.get(agentId);
  }

  #isDesktopActive(quietWindowSec: number): boolean {
    if (quietWindowSec <= 0) return false;
    return this.#isDesktopWindowFocused() && this.#getSystemIdleSeconds() < quietWindowSec;
  }

  #shouldCoalesce(coalesceKey: string, now: number): boolean {
    if (this.#coalesceWindowMs <= 0) return false;
    const last = this.#lastCoalesceAt.get(coalesceKey);
    return last !== undefined && now - last < this.#coalesceWindowMs;
  }

  #enqueueHeldForDevice(deviceId: string, candidate: CandidateAlert, delayMs: number, now: number): void {
    const coalesceKey = `${deviceId}:${candidate.agentId}:${candidate.kind}`;
    if (this.#shouldCoalesce(coalesceKey, now)) {
      return;
    }

    for (const existing of this.#pendingHold.values()) {
      if (
        existing.deviceId === deviceId &&
        existing.agentId === candidate.agentId &&
        existing.kind === candidate.kind
      ) {
        existing.mergedCount += 1;
        existing.title = candidate.title;
        existing.outcome = candidate.outcome;
        existing.requestId = candidate.requestId;
        return;
      }
    }

    while (this.#pendingHold.size >= this.#maxPendingHold) {
      let victim: PendingHeldAlert | null = null;
      for (const item of this.#pendingHold.values()) {
        if (!isHighPriorityKind(item.kind)) {
          if (!victim || item.createdAt < victim.createdAt) {
            victim = item;
          }
        }
      }
      if (!victim) {
        for (const item of this.#pendingHold.values()) {
          if (!victim || item.createdAt < victim.createdAt) {
            victim = item;
          }
        }
      }
      if (!victim) break;
      clearTimeout(victim.timer);
      this.#pendingHold.delete(victim.id);
    }

    const boundedDelay = Math.min(delayMs, this.#holdWindowMaxMs);
    const id = randomUUID();
    const timer = setTimeout(() => {
      const task = this.#flushHeldAlert(id).finally(() => {
        this.#inFlightFlushes.delete(task);
      });
      this.#inFlightFlushes.add(task);
    }, boundedDelay);
    timer.unref?.();

    this.#pendingHold.set(id, {
      id,
      deviceId,
      eventGroupId: candidate.eventGroupId,
      kind: candidate.kind,
      agentId: candidate.agentId,
      agentName: candidate.agentName,
      title: candidate.title,
      ...(candidate.stepSummary !== undefined ? { stepSummary: candidate.stepSummary } : {}),
      ...(candidate.outcome !== undefined ? { outcome: candidate.outcome } : {}),
      deepLink: candidate.deepLink,
      requestId: candidate.requestId,
      mergedCount: 1,
      createdAt: now,
      timer,
    });
  }

  async #flushHeldAlert(id: string): Promise<void> {
    const held = this.#pendingHold.get(id);
    if (!held) return;
    this.#pendingHold.delete(id);
    clearTimeout(held.timer);

    if (this.#stopped) return;
    const now = this.#now();
    if (now - held.createdAt > this.#holdWindowMaxMs) {
      return;
    }

    const config = this.#store.config;
    if (!config.enabled || !config.notifications.enabled) return;
    if (this.#isDesktopActive(config.notifications.desktopQuietWindowSec)) return;

    const device = this.#store.getDevice(held.deviceId);
    if (!device) return;

    await this.#deliverCandidateToDevice(
      device,
      {
        eventGroupId: held.eventGroupId,
        kind: held.kind,
        agentId: held.agentId,
        agentName: held.agentName,
        title: held.title,
        ...(held.stepSummary !== undefined ? { stepSummary: held.stepSummary } : {}),
        ...(held.outcome !== undefined ? { outcome: held.outcome } : {}),
        deepLink: held.deepLink,
        requestId: held.requestId,
      },
      now,
    );
  }

  async #deliverCandidateToDevice(
    device: StoredPhoneRemoteDevice,
    candidate: CandidateAlert,
    now: number,
  ): Promise<void> {
    const coalesceKey = `${device.id}:${candidate.agentId}:${candidate.kind}`;
    if (this.#shouldCoalesce(coalesceKey, now)) {
      return;
    }

    if (!this.#consumeDeviceQuota(device.id, candidate.kind, now)) {
      return;
    }
    this.#lastCoalesceAt.set(coalesceKey, now);

    await this.#ensureSubscriptionsLoaded();
    const config = this.#store.config;
    const hostTitle = config.hostName?.trim() || "crew bot";
    const highPriority = isHighPriorityKind(candidate.kind);

    await this.#pushStream.publishToDevice(device, {
      kind: candidate.kind,
      agentId: candidate.agentId,
      agentName: candidate.agentName,
      title: candidate.title,
      ...(candidate.stepSummary !== undefined ? { stepSummary: candidate.stepSummary } : {}),
      ...(candidate.outcome !== undefined ? { outcome: candidate.outcome } : {}),
      deepLink: candidate.deepLink,
    });

    await this.#sendWebPushForDevice(
      device.id,
      {
        kind: candidate.kind,
        agentId: candidate.agentId,
        title: hostTitle,
        body: `${candidate.agentName}: ${candidate.title}`,
        ...(candidate.outcome !== undefined ? { outcome: candidate.outcome } : {}),
        deepLink: candidate.deepLink,
        ts: now,
      },
      highPriority,
    );

    await this.#deliverWebhooksOnce(candidate, config);

    if (
      this.#sendImFallback &&
      config.notifications.imFallbackEnabled === true &&
      isHighPriorityKind(candidate.kind) &&
      !this.#hasActiveDeviceSession(device.id) &&
      this.#pushStream.isDeviceSseDisconnectedLongerThan(device.id, this.#imFallbackSseDisconnectThresholdMs)
    ) {
      try {
        await this.#sendImFallback({
          deviceId: device.id,
          deviceName: device.name,
          kind: candidate.kind,
          agentId: candidate.agentId,
          agentName: candidate.agentName,
          title: candidate.title,
          deepLink: candidate.deepLink,
          ts: now,
        });
      } catch {
        // Fallback channel errors must never crash agent event handling.
      }
    }
  }

  async #deliverWebhooksOnce(candidate: CandidateAlert, config: StoredPhoneRemoteConfig): Promise<void> {
    if (!config.notifications.ntfyUrl && !config.notifications.barkUrl) return;
    if (this.#webhooksSentGroups.has(candidate.eventGroupId)) return;
    this.#webhooksSentGroups.add(candidate.eventGroupId);
    while (this.#webhooksSentGroups.size > 256) {
      const oldest = this.#webhooksSentGroups.values().next().value;
      if (oldest === undefined) break;
      this.#webhooksSentGroups.delete(oldest);
    }

    const hostTitle = config.hostName?.trim() || "crew bot";
    const summaryText = `${candidate.agentName}: ${candidate.title}`;
    const highPriority = isHighPriorityKind(candidate.kind);

    if (config.notifications.ntfyUrl) {
      await this.#sendNtfyWebhook(
        config.notifications.ntfyUrl,
        config.notifications.ntfyToken,
        hostTitle,
        summaryText,
        highPriority,
      );
    }
    if (config.notifications.barkUrl) {
      await this.#sendBarkWebhook(config.notifications.barkUrl, hostTitle, summaryText, highPriority);
    }
  }

  #consumeDeviceQuota(deviceId: string, kind: SmartAlertKind, now: number): boolean {
    const cutoff = now - HOURLY_QUOTA_WINDOW_MS;
    const existing = (this.#quotaByDevice.get(deviceId) ?? []).filter((entry) => entry.ts > cutoff);
    const totalCount = existing.length;
    const lowCount = existing.filter((entry) => entry.priority === "low").length;
    const priority: "high" | "low" = isHighPriorityKind(kind) ? "high" : "low";

    if (priority === "low") {
      if (lowCount >= HOURLY_LOW_PRIORITY_MAX || totalCount >= HOURLY_TOTAL_QUOTA) {
        this.#quotaByDevice.set(deviceId, existing);
        return false;
      }
    } else if (totalCount >= HOURLY_TOTAL_QUOTA) {
      this.#quotaByDevice.set(deviceId, existing);
      return false;
    }

    existing.push({ ts: now, priority });
    this.#quotaByDevice.set(deviceId, existing);
    return true;
  }

  #pruneExpiredHeld(now: number): void {
    for (const [id, item] of this.#pendingHold) {
      if (now - item.createdAt > this.#holdWindowMaxMs) {
        clearTimeout(item.timer);
        this.#pendingHold.delete(id);
      }
    }
  }

  #cancelHeldByPredicate(predicate: (item: PendingHeldAlert) => boolean): void {
    for (const [id, item] of this.#pendingHold) {
      if (predicate(item)) {
        clearTimeout(item.timer);
        this.#pendingHold.delete(id);
      }
    }
  }

  async #sendWebPushForDevice(
    deviceId: string,
    payload: {
      readonly kind: SmartAlertKind | "test";
      readonly agentId: string;
      readonly title: string;
      readonly body: string;
      readonly outcome?: NotifyTurnOutcome;
      readonly deepLink: string;
      readonly ts: number;
    },
    highPriority: boolean,
    errors?: string[],
  ): Promise<boolean> {
    const subs = this.#subscriptionsByDevice.get(deviceId);
    if (!subs || subs.length === 0) return false;

    const vapidKeys = await this.#ensureVapidKeys();
    const serialized = JSON.stringify(payload);
    let anyDelivered = false;
    const deadEndpoints: string[] = [];

    for (const record of [...subs]) {
      try {
        const result = await this.#webPush.sendNotification(record.subscription, serialized, {
          vapidDetails: {
            subject: this.#vapidSubject,
            publicKey: vapidKeys.publicKey,
            privateKey: vapidKeys.privateKey,
          },
          TTL: highPriority ? 3_600 : 900,
          urgency: highPriority ? "high" : "normal",
        });
        if (result.statusCode === 404 || result.statusCode === 410) {
          deadEndpoints.push(record.subscription.endpoint);
        } else {
          anyDelivered = true;
        }
      } catch (error) {
        const status = extractWebPushStatusCode(error);
        if (status === 404 || status === 410) {
          deadEndpoints.push(record.subscription.endpoint);
        } else if (errors) {
          errors.push(error instanceof Error ? error.message : "Web Push delivery failed.");
        }
      }
    }

    for (const endpoint of deadEndpoints) {
      await this.removeWebPushSubscription(deviceId, endpoint);
    }

    return anyDelivered;
  }

  async #sendNtfyWebhook(
    ntfyUrl: string,
    ntfyToken: string | null,
    title: string,
    bodyText: string,
    highPriority: boolean,
    errors?: string[],
  ): Promise<boolean> {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "text/plain; charset=utf-8",
        Title: title,
        Priority: highPriority ? "4" : "3",
      };
      if (ntfyToken && ntfyToken.trim().length > 0) {
        headers.Authorization = `Bearer ${ntfyToken.trim()}`;
      }
      const res = await this.#fetch(ntfyUrl, {
        method: "POST",
        headers,
        body: bodyText,
      });
      if (!res.ok) {
        errors?.push(`ntfy HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (error) {
      errors?.push(error instanceof Error ? error.message : "ntfy request failed.");
      return false;
    }
  }

  async #sendBarkWebhook(
    barkUrl: string,
    title: string,
    bodyText: string,
    highPriority: boolean,
    errors?: string[],
  ): Promise<boolean> {
    try {
      const res = await this.#fetch(barkUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({
          title,
          body: bodyText,
          group: "crewbot",
          level: highPriority ? "timeSensitive" : "active",
        }),
      });
      if (!res.ok) {
        errors?.push(`Bark HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (error) {
      errors?.push(error instanceof Error ? error.message : "Bark request failed.");
      return false;
    }
  }

  async #ensureVapidKeys(): Promise<VapidKeys> {
    if (this.#vapidKeys) return this.#vapidKeys;
    if (this.#vapidPromise) return this.#vapidPromise;

    this.#vapidPromise = (async () => {
      const raw = await this.#store.readSubStateText(VAPID_KEYS_FILENAME);
      if (raw) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = null;
        }
        if (
          isParsedRecord(parsed) &&
          parsed.v === 1 &&
          typeof parsed.publicKey === "string" &&
          parsed.publicKey.length > 0 &&
          typeof parsed.privateKey === "string" &&
          parsed.privateKey.length > 0
        ) {
          const loaded: VapidKeys = {
            publicKey: parsed.publicKey,
            privateKey: parsed.privateKey,
          };
          this.#vapidKeys = loaded;
          return loaded;
        }
      }

      const generated = this.#webPush.generateVapidKeys();
      await this.#store.writeSubStateText(
        VAPID_KEYS_FILENAME,
        JSON.stringify(
          {
            v: 1,
            publicKey: generated.publicKey,
            privateKey: generated.privateKey,
            createdAt: new Date(this.#now()).toISOString(),
          },
          null,
          2,
        ),
      );
      this.#vapidKeys = generated;
      return generated;
    })();

    return this.#vapidPromise;
  }

  async #ensureSubscriptionsLoaded(): Promise<void> {
    if (this.#subsLoaded) return;
    if (this.#subsLoadPromise) {
      await this.#subsLoadPromise;
      return;
    }

    this.#subsLoadPromise = (async () => {
      const raw = await this.#store.readSubStateText(WEB_PUSH_SUBSCRIPTIONS_FILENAME);
      if (raw) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = null;
        }
        if (isParsedRecord(parsed) && parsed.v === 1 && Array.isArray(parsed.subscriptions)) {
          for (const entry of parsed.subscriptions) {
            if (!isParsedRecord(entry) || typeof entry.deviceId !== "string" || entry.deviceId.length === 0) {
              continue;
            }
            const sub = parsePushSubscription(entry.subscription);
            if (!sub) continue;
            const list = this.#subscriptionsByDevice.get(entry.deviceId) ?? [];
            if (list.length < MAX_SUBSCRIPTIONS_PER_DEVICE) {
              list.push({
                deviceId: entry.deviceId,
                subscription: sub,
                createdAt: typeof entry.createdAt === "string" ? entry.createdAt : new Date(this.#now()).toISOString(),
              });
              this.#subscriptionsByDevice.set(entry.deviceId, list);
            }
          }
        }
      }
      this.#subsLoaded = true;
    })();

    await this.#subsLoadPromise;
  }

  async #persistSubscriptions(): Promise<void> {
    const all: StoredWebPushRecord[] = [];
    for (const list of this.#subscriptionsByDevice.values()) {
      for (const item of list) {
        all.push(item);
      }
    }
    await this.#store.writeSubStateText(
      WEB_PUSH_SUBSCRIPTIONS_FILENAME,
      JSON.stringify({ v: 1, subscriptions: all }, null, 2),
    );
  }
}
