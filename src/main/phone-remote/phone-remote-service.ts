import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import type { Duplex } from "node:stream";
import type {
  AgentEvent,
  PhoneRemoteDevice,
  PhoneRemoteDevicePersistence,
  PhoneRemoteDeviceRoute,
  PhoneRemoteDeviceType,
  PhoneRemotePairingApprovalDecisionInput,
  PhoneRemotePairingSession,
  PhoneRemotePendingPairingApproval,
  PhoneRemoteRelayState,
  PhoneRemoteStatus,
  PhoneRemoteTestNotificationResult,
  PhoneRemoteTestRelayInput,
  PhoneRemoteTestRelayResult,
  RevokePhoneRemoteDeviceInput,
  SavePhoneRemoteConfigInput,
  SetPhoneRemoteEnabledInput,
} from "@crewbot/contracts/ipc";
import type { BrowserViewSessionResponse } from "@crewbot/contracts/team-protocol/browser-view-v1";
import type { AppTranslate } from "@crewbot/i18n";
import { createCrewBotLogger, toLogValue } from "@crewbot/logging";
import {
  type Bytes,
  buildPairingFragment,
  CREWBOT_MOBILE_AGENT,
  credentialHash,
  type DuplexStream,
  deriveAdmission,
  deriveAdmissionHash,
  derivePsk,
  dispatchYamuxStream,
  formatPairingCode,
  formatSasFingerprint,
  fromHex,
  generateDeviceToken,
  generatePairingCode,
  generatePairingCredential,
  type HostSession,
  keyId,
  normalizePairingCode,
  normalizeRelayBaseUrl,
  normalizeRelayPhoneUrl,
  PAIRING_TTL_MS,
  type PairingFragmentPayload,
  type PskCandidate,
  RelayHostClient,
  type StreamHttpRequest,
  shortCodePairingToken,
  testRelayConnection,
} from "@crewbot/phone-e2e";
import type { PhoneRemoteServicePort } from "../ipc/phone-remote-handlers";
import {
  type PhoneBrowserHostPort,
  type PhoneBrowserTakeoverTerminatedEvent,
  PhoneBrowserViewBridge,
} from "./browser-view-bridge";
import { LanE2eServer } from "./lan-e2e-server";
import { detectLanAddress, isAllowedLanOrigin } from "./lan-origin";
import type { PhoneBrowserSessionAuditRecord } from "./privacy-redact";
import { PushStreamManager } from "./push-stream-manager";
import {
  type ImFallbackAlertPayload,
  SmartPushService,
  type WebhookFetchPort,
  type WebPushTransportPort,
} from "./smart-push-service";
import {
  inferPhoneRemoteDeviceType,
  MAX_PAIRED_DEVICES,
  PhoneRemoteStore,
  type StoredPhoneRemoteDevice,
  sha256HexSync,
  toPublicConfig,
  toPublicDevice,
} from "./store";
import { openTeamEventsSseStream, proxyTeamHttpRequest, type TeamApiUpstream } from "./team-api-bridge";
import {
  type DomesticCloudAsrProvider,
  PhoneVoiceTranscribeBridge,
  type VoiceTranscriptionBackend,
} from "./voice-transcribe-bridge";

const logger = createCrewBotLogger("phone-remote");

const EXPIRED_MEMORY_TTL_MS = 10 * 60_000;
const REVOCATION_SETTLE_TIMEOUT_MS = 300;
const MAX_JSON_BODY_BYTES = 16 * 1024;

/** Maximum wrong short-code attempts in a single pairing window before auto-invalidating the window. */
export const MAX_SHORT_CODE_ATTEMPTS = 5;
/** Desktop approval modal timeout for 6-character short-code pairing requests (60 seconds). */
export const PAIRING_APPROVAL_TIMEOUT_MS = 60_000;
/** Idle disconnect timeout after which temporary browser sessions are auto-revoked (15 minutes). */
export const TEMPORARY_DEVICE_IDLE_REVOKE_MS = 15 * 60_000;
/** Inactivity timeout after which browser devices are auto-revoked (7 days). */
export const BROWSER_DEVICE_INACTIVE_REVOKE_MS = 7 * 24 * 60 * 60 * 1_000;
/** Periodic background sweep interval for temporary/browser auto-revocation (60 seconds). */
export const DEVICE_SWEEP_INTERVAL_MS = 60_000;

const STATIC_MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

type PeerIdentity =
  | { readonly kind: "device"; readonly deviceId: string }
  | { readonly kind: "pairing"; readonly sessionId: string; readonly via?: "credential" | "short-code" };

interface ActivePairingState {
  readonly sessionId: string;
  readonly credential: string;
  readonly credentialHashHex: string;
  readonly shortCode: string;
  readonly codeHash: string;
  readonly formattedCode: string;
  readonly qrUrl: string;
  readonly expiresAt: string;
  readonly expiresAtMs: number;
  readonly lanUrl: string | null;
  readonly relayUrl: string | null;
  readonly psk: Bytes;
  readonly admHash: string;
  readonly shortCodePsk: Bytes;
  readonly shortCodeAdmHash: string;
  failedShortCodeAttempts: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

type PendingApprovalOutcome = "approved" | "rejected" | "timeout" | "aborted";

interface PendingPairingApprovalState {
  readonly info: PhoneRemotePendingPairingApproval;
  readonly sessionId: string;
  readonly resolveDecision: (decision: PendingApprovalOutcome) => void;
  readonly completed: Promise<void>;
  readonly resolveCompleted: () => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface ExpiredPairingRecord {
  readonly credentialHashHex: string;
  readonly shortCode: string;
  readonly expiredAt: number;
}

interface DerivedDeviceCrypto {
  readonly psk: Bytes;
  readonly admHash: string;
}

/** Single-Yamux-stream live browser view bridge mount contract. */
export interface PhoneBrowserViewBridgeMount {
  createSession?(input: { tabId: string; deviceId: string }): BrowserViewSessionResponse;
  handleDuplexStream(path: string, stream: DuplexStream, deviceId: string): Promise<void>;
  revokeDeviceSessions(deviceId: string): Promise<void>;
  revokeAllSessions(): Promise<void>;
  stop(): Promise<void>;
}

/** Direct LAN `WS /v1/e2e` Noise IKpsk2 + Yamux server mount contract. */
export interface PhoneLanE2eServerMount {
  handlesUpgrade(url: URL): boolean;
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, url: URL): void;
  activeDeviceIds(): ReadonlySet<string>;
  activeSessionCount(): number;
  revokeDeviceSessions(deviceIds: ReadonlySet<string>): Promise<void>;
  stop(): Promise<void>;
}

/** Relay registration entry for a 30-day read-only `notifyToken`. */
export interface RelayNotifyTokenRegistration {
  readonly deviceId: string;
  readonly tokenHash: string;
  readonly expiresAt: number;
}

/** Public relay lookup entry for a 6-character short-code pairing window (never carries secrets). */
export interface RelayPairLookupRegistration {
  readonly codeHash: string;
  readonly hostId: string;
  readonly hostName: string;
  readonly remoteStatic: string;
  readonly expiresAt: number;
}

export type PushStreamEnvelopeKind =
  | "approval"
  | "question"
  | "browser-takeover"
  | "turn-completed"
  | "turn-ended"
  | "progress"
  | "test";

/** Outer zero-knowledge envelope delivered over `GET /api/phone-remote/push-stream`. */
export interface PushStreamEnvelope {
  readonly seq: number;
  readonly eventId: string;
  readonly kind: PushStreamEnvelopeKind;
  readonly ts: number;
  readonly deviceId: string;
  readonly ciphertext: string;
}

/** Read-only `notifyToken` + zero-knowledge `push-stream` SSE mount contract. */
export interface PhonePushStreamMount {
  load?(): Promise<void>;
  issueToken(device: StoredPhoneRemoteDevice): Promise<{ notifyToken: string; expiresAt: string }>;
  refreshToken(rawNotifyToken: string): Promise<{ notifyToken: string; expiresAt: string } | null>;
  isNotifyToken(rawBearerToken: string): boolean;
  revokeDeviceTokens(deviceId: string): Promise<string[]>;
  revokeAllTokens(): Promise<string[]>;
  listRelayRegistrations(): RelayNotifyTokenRegistration[];
  handleSseRequest(request: StreamHttpRequest): Promise<Response>;
  publishToDevice(
    device: StoredPhoneRemoteDevice,
    event: {
      kind: PushStreamEnvelope["kind"];
      agentId: string;
      agentName: string;
      title: string;
      stepSummary?: string;
      outcome?: "completed" | "failed" | "cancelled";
      deepLink: string;
    },
  ): Promise<PushStreamEnvelope | null>;
  isDeviceSseDisconnectedLongerThan(deviceId: string, thresholdMs: number): boolean;
  stop(): Promise<void>;
}

/** Smart anti-disturb multi-channel notification brain mount contract. */
export interface PhoneSmartPushMount {
  getVapidPublicKey(): Promise<string>;
  saveWebPushSubscription(deviceId: string, subscription: unknown): Promise<void>;
  removeWebPushSubscription(deviceId: string, endpoint?: string): Promise<void>;
  revokeDevice(deviceId: string): Promise<void>;
  revokeAllDevices(): Promise<void>;
  handleAgentEvent(event: AgentEvent): Promise<void>;
  onPhoneForegroundReturned(deviceId: string): void;
  sendTestNotification(): Promise<PhoneRemoteTestNotificationResult>;
  stop(): Promise<void>;
}

/** 16kHz mono Int16 PCM duplex voice transcription bridge mount contract. */
export interface PhoneVoiceTranscribeMount {
  handleDuplexStream(path: string, stream: DuplexStream, deviceId: string): Promise<void>;
  stop(): Promise<void>;
}

export interface PhoneRemoteServiceOptions {
  /** Directory under `userData` for persisting identity, config, and paired device hashes. */
  readonly dataDir: string;
  /** Optional directory containing built `mobile-pwa` static assets for the LAN HTTP gateway. */
  readonly mobilePwaDir?: string | null;
  /** Upstream TeamApiServer bridge (in-process loopback `TeamApiServer` or test upstream). */
  readonly upstream?: TeamApiUpstream;
  /** Callback fired whenever `PhoneRemoteStatus` changes (pushes IPC `statusChanged`). */
  readonly onStatusChanged?: (status: PhoneRemoteStatus) => void;
  /** Optional pairing session TTL override in ms (defaults to `PAIRING_TTL_MS` = 120_000). */
  readonly pairingTtlMs?: number;
  /** Optional 6-digit short-code desktop approval timeout override in ms (defaults to 60_000). */
  readonly pairingApprovalTimeoutMs?: number;
  /** Optional temporary-session idle auto-revoke timeout override in ms (defaults to 15 minutes). */
  readonly temporaryIdleRevokeMs?: number;
  /** Optional browser-device inactivity auto-revoke timeout override in ms (defaults to 7 days). */
  readonly browserInactiveRevokeMs?: number;
  /** Optional periodic device auto-revocation sweep interval in ms (defaults to 60_000; `0` disables timer). */
  readonly deviceSweepIntervalMs?: number;
  /** Optional deterministic clock override for tests. */
  readonly now?: () => number;
  /** Optional LAN listen host override (`"127.0.0.1"` in tests, `"0.0.0.0"` in production). */
  readonly lanListenHost?: string;
  /** Optional LAN display address override (for deterministic tests). */
  readonly lanDisplayHost?: string;
  /** Optional desktop browser host port used to construct the default `PhoneBrowserViewBridge`. */
  readonly browser?: PhoneBrowserHostPort;
  /** Optional live desktop translator for localized takeover termination notices. */
  readonly getTranslate?: () => AppTranslate;
  /** Optional callback invoked when a live phone browser takeover is terminated by device revocation. */
  readonly onTakeoverTerminated?: (event: PhoneBrowserTakeoverTerminatedEvent) => void;
  /** Optional callback receiving strictly minimal redacted browser session audit records. */
  readonly onBrowserSessionAudit?: (audit: PhoneBrowserSessionAuditRecord) => void;
  /** Optional desktop voice transcription backend (`sherpa-onnx` `VoiceTranscriptionService`). */
  readonly voiceBackend?: VoiceTranscriptionBackend;
  /** Optional domestic cloud ASR provider fallback for 16 kHz PCM voice streams. */
  readonly voiceCloudProvider?: DomesticCloudAsrProvider;
  /** Optional OS idle seconds probe (`powerMonitor.getSystemIdleTime()`) for smart push quiet windows. */
  readonly getSystemIdleSeconds?: () => number;
  /** Optional desktop window focus probe for smart push quiet windows. */
  readonly isDesktopWindowFocused?: () => boolean;
  /** Optional Feishu / DingTalk content-free high-priority offline alert fallback hook. */
  readonly sendImFallback?: (payload: ImFallbackAlertPayload) => Promise<boolean | undefined>;
  /** Optional agent display-name resolver for notifications. */
  readonly resolveAgentName?: (agentId: string) => string | null;
  /** Optional SSE `: ping` heartbeat interval in ms for `push-stream` (defaults to 45_000). */
  readonly pushHeartbeatMs?: number;
  /** Optional W3C Web Push transport port override for deterministic tests. */
  readonly webPushTransport?: WebPushTransportPort;
  /** Optional webhook `fetch` override for `ntfy` / `Bark` tests. */
  readonly webhookFetch?: WebhookFetchPort;
  /** Optional modular plugin mounts overriding the default instances. */
  readonly browserViewBridge?: PhoneBrowserViewBridgeMount;
  readonly lanE2eServer?: PhoneLanE2eServerMount;
  readonly pushStream?: PhonePushStreamMount;
  readonly smartPush?: PhoneSmartPushMount;
  readonly voiceTranscribe?: PhoneVoiceTranscribeMount;
}

interface JsonRecord {
  readonly [key: string]: unknown;
}

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(status: number, body: JsonRecord): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function extractBearerToken(authorization: string | string[] | null | undefined): string | null {
  const raw = Array.isArray(authorization) ? authorization[0] : authorization;
  if (!raw) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  return match?.[1] ?? null;
}

function httpBaseFromRelayUrl(relayUrl: string): string | null {
  try {
    const wsBase = normalizeRelayBaseUrl(relayUrl);
    const parsed = new URL(wsBase);
    parsed.protocol = parsed.protocol === "wss:" ? "https:" : "http:";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function parseJsonBody(body: Uint8Array | null): JsonRecord | null {
  if (!body || body.byteLength === 0 || body.byteLength > MAX_JSON_BODY_BYTES) return null;
  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return isJsonRecord(parsed) ? parsed : null;
}

/**
 * Complete desktop host for end-to-end encrypted Phone Remote access:
 * - Persistent P-256 static identity, hostId, config, and SHA-256 device store
 * - Single-use 120s QR (`#pair=...`) + 6-character short-code pairing
 * - Direct LAN `WS /v1/e2e` Noise IKpsk2 + Yamux server + Outbound E2EE Relay client
 * - Single-stream full-duplex live browser takeover + 16 kHz PCM voice transcription
 * - Zero-knowledge `push-stream` SSE + smart anti-disturb notification brain
 */
export class PhoneRemoteService implements PhoneRemoteServicePort {
  readonly #options: PhoneRemoteServiceOptions;
  readonly #store: PhoneRemoteStore;
  readonly #pairingTtlMs: number;
  readonly #pairingApprovalTimeoutMs: number;
  readonly #temporaryIdleRevokeMs: number;
  readonly #browserInactiveRevokeMs: number;
  readonly #deviceSweepIntervalMs: number;
  readonly #now: () => number;
  readonly #deviceCrypto = new Map<string, DerivedDeviceCrypto>();
  readonly #graceAdmissions = new Set<string>();
  readonly #relaySessions = new Set<HostSession<PeerIdentity>>();
  readonly #eventControllers = new Map<string, Set<AbortController>>();
  readonly #expiredPairings: ExpiredPairingRecord[] = [];
  readonly #deviceDisconnectedAt = new Map<string, number>();
  readonly #lanE2eServer: PhoneLanE2eServerMount;
  readonly #pushStream: PhonePushStreamMount;
  readonly #smartPush: PhoneSmartPushMount;
  readonly #browserViewBridge: PhoneBrowserViewBridgeMount | null;
  readonly #voiceTranscribe: PhoneVoiceTranscribeMount | null;

  #initialized = false;
  #started = false;
  #lanServer: Server | null = null;
  #lanBoundPort: number | null = null;
  #lanUrl: string | null = null;
  #relayClient: RelayHostClient<PeerIdentity> | null = null;
  #relayState: PhoneRemoteRelayState = "disabled";
  #relayError: string | null = null;
  #activePairing: ActivePairingState | null = null;
  #pendingPairingApproval: PendingPairingApprovalState | null = null;
  #hostKeyId: Bytes | null = null;
  #deviceSweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: PhoneRemoteServiceOptions) {
    this.#options = options;
    this.#store = new PhoneRemoteStore(options.dataDir);
    this.#pairingTtlMs = options.pairingTtlMs ?? PAIRING_TTL_MS;
    this.#pairingApprovalTimeoutMs = options.pairingApprovalTimeoutMs ?? PAIRING_APPROVAL_TIMEOUT_MS;
    this.#temporaryIdleRevokeMs = options.temporaryIdleRevokeMs ?? TEMPORARY_DEVICE_IDLE_REVOKE_MS;
    this.#browserInactiveRevokeMs = options.browserInactiveRevokeMs ?? BROWSER_DEVICE_INACTIVE_REVOKE_MS;
    this.#deviceSweepIntervalMs = options.deviceSweepIntervalMs ?? DEVICE_SWEEP_INTERVAL_MS;
    this.#now = options.now ?? (() => Date.now());

    this.#lanE2eServer =
      options.lanE2eServer ??
      new LanE2eServer({
        staticKey: () => this.#store.identity.keyPair,
        candidates: () => this.#buildPskCandidates(),
        onAuthenticated: (peer, _payload1, session) => {
          if (peer.kind === "device") {
            const device = this.#store.getDevice(peer.deviceId);
            if (!device || this.#isDeviceExpired(device, this.#now(), false, true)) {
              session.revoke();
              if (device) void this.revokeDevice({ deviceId: device.id });
              return;
            }
            this.#deviceDisconnectedAt.delete(peer.deviceId);
            void this.#store.touchDevice(peer.deviceId, "lan", this.#now()).then(() => this.#publishStatus());
          } else {
            this.#publishStatus();
          }
        },
        onSessionClosed: (peer) => {
          if (peer?.kind === "device") {
            this.#noteDeviceSessionClosed(peer.deviceId);
          }
          this.#publishStatus();
        },
        onHttp: (req, peer, session) => this.#handleEncryptedHttp(req, peer, session, "lan"),
        onDuplex: (path, stream, peer, session) => this.#handleEncryptedDuplex(path, stream, peer, session, "lan"),
      });

    this.#pushStream =
      options.pushStream ??
      new PushStreamManager({
        store: this.#store,
        ...(options.pushHeartbeatMs !== undefined ? { heartbeatMs: options.pushHeartbeatMs } : {}),
        onSyncRegistrations: (tokens) => {
          this.#relayClient?.sendControlJson(JSON.stringify({ t: "notify-register", tokens, replace: true }));
        },
        onRevokeHashes: (tokenHashes, deviceId) => {
          this.#relayClient?.sendControlJson(
            JSON.stringify({
              t: "notify-revoke",
              tokenHashes,
              ...(deviceId ? { deviceId } : {}),
            }),
          );
        },
        onRelayPush: (envelope) => {
          this.#relayClient?.sendControlJson(JSON.stringify({ t: "notify-push", envelope }));
        },
      });

    this.#smartPush =
      options.smartPush ??
      new SmartPushService({
        store: this.#store,
        pushStream: this.#pushStream,
        hasActiveDeviceSession: (deviceId) => this.#connectedDeviceIds().has(deviceId),
        ...(options.getSystemIdleSeconds ? { getSystemIdleSeconds: options.getSystemIdleSeconds } : {}),
        ...(options.isDesktopWindowFocused ? { isDesktopWindowFocused: options.isDesktopWindowFocused } : {}),
        ...(options.sendImFallback ? { sendImFallback: options.sendImFallback } : {}),
        ...(options.resolveAgentName ? { resolveAgentName: options.resolveAgentName } : {}),
        ...(options.webPushTransport ? { webPushTransport: options.webPushTransport } : {}),
        ...(options.webhookFetch ? { fetchImpl: options.webhookFetch } : {}),
      });

    this.#browserViewBridge =
      options.browserViewBridge ??
      (options.browser
        ? new PhoneBrowserViewBridge({
            browser: options.browser,
            ...(options.getTranslate ? { getTranslate: options.getTranslate } : {}),
            ...(options.onTakeoverTerminated ? { onTakeoverTerminated: options.onTakeoverTerminated } : {}),
            ...(options.onBrowserSessionAudit ? { onSessionAudit: options.onBrowserSessionAudit } : {}),
          })
        : null);

    this.#voiceTranscribe =
      options.voiceTranscribe ??
      (options.voiceBackend
        ? new PhoneVoiceTranscribeBridge({
            backend: options.voiceBackend,
            ...(options.voiceCloudProvider ? { cloudProvider: options.voiceCloudProvider } : {}),
          })
        : null);
  }

  async start(): Promise<void> {
    await this.#ensureInitialized();
    this.#started = true;
    await this.sweepExpiredDevices();
    this.#startDeviceSweepTimer();
    await this.#reconcileTransports();
    this.#publishStatus();
  }

  async stop(): Promise<void> {
    this.#started = false;
    this.#stopDeviceSweepTimer();
    this.#cancelPendingApproval("aborted");
    this.#clearActivePairing(false);
    this.#abortAllEventStreams();
    this.#stopRelayClient();
    await this.#stopLanServer();
    await Promise.allSettled([
      this.#browserViewBridge?.stop(),
      this.#voiceTranscribe?.stop(),
      this.#smartPush.stop(),
      this.#pushStream.stop(),
      this.#lanE2eServer.stop(),
    ]);
    if (this.#options.upstream?.stop) {
      await this.#options.upstream.stop();
    }
    this.#relayState = "disabled";
    this.#relayError = null;
  }

  /** Re-dials the outbound relay immediately after OS sleep/resume or network change. */
  resume(): void {
    if (!this.#started) return;
    this.#relayClient?.redial();
  }

  /** Routes desktop agent lifecycle events into `SmartPushService` when Phone Remote is enabled. */
  async handleAgentEvent(event: AgentEvent): Promise<void> {
    await this.#ensureInitialized();
    if (!this.#store.config.enabled) return;
    await this.#smartPush.handleAgentEvent(event);
  }

  async getStatus(): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    return this.#snapshotStatus();
  }

  async setEnabled(input: SetPhoneRemoteEnabledInput): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    await this.#store.setEnabled(input.enabled);
    if (!input.enabled) {
      this.#cancelPendingApproval("aborted");
      this.#clearActivePairing(false);
      this.#abortAllEventStreams();
    }
    await this.#reconcileTransports();
    return this.#publishStatus();
  }

  async saveConfig(input: SavePhoneRemoteConfigInput): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    const before = this.#store.config;
    const next = await this.#store.saveConfig(input);
    const lanChanged = before.lanEnabled !== next.lanEnabled || before.lanPort !== next.lanPort;
    const relayChanged = before.relayUrl !== next.relayUrl || before.relaySecret !== next.relaySecret;
    if (lanChanged || relayChanged) {
      await this.#reconcileTransports(lanChanged, relayChanged);
    }
    return this.#publishStatus();
  }

  async testRelay(input: PhoneRemoteTestRelayInput): Promise<PhoneRemoteTestRelayResult> {
    await this.#ensureInitialized();
    const secret = input.relaySecret !== undefined ? (input.relaySecret ?? "") : (this.#store.config.relaySecret ?? "");
    return testRelayConnection({
      relayUrl: input.relayUrl,
      relaySecret: secret,
      hostId: this.#store.identity.hostIdB64u,
    });
  }

  async startPairing(): Promise<PhoneRemotePairingSession> {
    await this.#ensureInitialized();
    const config = this.#store.config;
    if (!config.enabled) {
      throw new Error("Enable Phone Remote before starting a pairing session.");
    }
    if (this.#store.listDevices().length >= MAX_PAIRED_DEVICES) {
      throw new Error(`Maximum paired devices (${MAX_PAIRED_DEVICES}) reached. Revoke a device first.`);
    }

    this.#cancelPendingApproval("aborted");
    this.#clearActivePairing(false);

    const identity = this.#store.identity;
    const tid = this.#hostKeyId ?? (await keyId(identity.keyPair.publicKey));
    this.#hostKeyId = tid;

    const sessionId = randomUUID();
    const credential = generatePairingCredential();
    const credentialHashHex = sha256HexSync(credential);
    const shortCode = generatePairingCode();
    const codeHash = sha256HexSync(shortCode);
    const formattedCode = formatPairingCode(shortCode);
    const shortCodeToken = shortCodePairingToken(shortCode);
    const [credHashBytes, shortCodeHashBytes] = await Promise.all([
      credentialHash(credential),
      credentialHash(shortCodeToken),
    ]);
    const [psk, adm, shortCodePsk, shortCodeAdm] = await Promise.all([
      derivePsk(credHashBytes, tid),
      deriveAdmission(credHashBytes, identity.hostId),
      derivePsk(shortCodeHashBytes, tid),
      deriveAdmission(shortCodeHashBytes, identity.hostId),
    ]);
    const [admHash, shortCodeAdmHash] = await Promise.all([
      deriveAdmissionHash(adm),
      deriveAdmissionHash(shortCodeAdm),
    ]);

    const relayPhoneUrl = config.relayUrl ? normalizeRelayPhoneUrl(config.relayUrl) : null;
    const lanUrl = this.#lanUrl;
    const hostName = config.hostName ?? "crew bot Desktop";
    const qrBase =
      config.pwaBaseUrl?.replace(/\/+$/, "") ??
      (config.relayUrl ? httpBaseFromRelayUrl(config.relayUrl) : null) ??
      lanUrl;

    if (!qrBase) {
      throw new Error("Configure a Relay URL, PWA Base URL, or enable LAN access before pairing.");
    }

    const fragmentPayload: PairingFragmentPayload = {
      v: 1,
      credential,
      hostId: identity.hostIdB64u,
      remoteStatic: identity.publicKeyB64u,
      relayUrl: relayPhoneUrl ?? lanUrl ?? qrBase,
      ...(lanUrl ? { lanUrl } : {}),
      hostName,
    };
    const qrUrl = `${qrBase}/${buildPairingFragment(fragmentPayload)}`;
    const expiresAtMs = this.#now() + this.#pairingTtlMs;
    const expiresAt = new Date(expiresAtMs).toISOString();

    const timer = setTimeout(() => {
      if (this.#activePairing?.sessionId !== sessionId) return;
      this.#clearActivePairing(true);
      this.#relayClient?.refreshAdmission(true);
      this.#publishStatus();
    }, this.#pairingTtlMs);
    timer.unref?.();

    this.#activePairing = {
      sessionId,
      credential,
      credentialHashHex,
      shortCode,
      codeHash,
      formattedCode,
      qrUrl,
      expiresAt,
      expiresAtMs,
      lanUrl,
      relayUrl: relayPhoneUrl,
      psk,
      admHash,
      shortCodePsk,
      shortCodeAdmHash,
      failedShortCodeAttempts: 0,
      timer,
    };

    this.#relayClient?.refreshAdmission(true);
    this.#syncPairLookupToRelay();
    this.#publishStatus();
    return this.#publicPairingSession(this.#activePairing);
  }

  async cancelPairing(): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    this.#cancelPendingApproval("aborted");
    this.#clearActivePairing(false);
    this.#relayClient?.refreshAdmission(true);
    return this.#publishStatus();
  }

  async approvePairingRequest(input: PhoneRemotePairingApprovalDecisionInput): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    const pending = this.#pendingPairingApproval;
    if (!pending || pending.info.requestId !== input.requestId) {
      return this.#snapshotStatus();
    }
    pending.resolveDecision("approved");
    await pending.completed;
    return this.#snapshotStatus();
  }

  async rejectPairingRequest(input: PhoneRemotePairingApprovalDecisionInput): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    const pending = this.#pendingPairingApproval;
    if (!pending || pending.info.requestId !== input.requestId) {
      return this.#snapshotStatus();
    }
    pending.resolveDecision("rejected");
    await pending.completed;
    return this.#snapshotStatus();
  }

  /** Revokes any expired browser (7d inactive) or temporary (15m idle) devices and returns their IDs. */
  async sweepExpiredDevices(): Promise<string[]> {
    await this.#ensureInitialized();
    const now = this.#now();
    const connectedIds = this.#connectedDeviceIds();
    const expiredIds: string[] = [];
    for (const device of this.#store.listDevices()) {
      if (this.#isDeviceExpired(device, now, connectedIds.has(device.id), false)) {
        expiredIds.push(device.id);
      }
    }
    for (const deviceId of expiredIds) {
      await this.revokeDevice({ deviceId });
    }
    return expiredIds;
  }

  async listDevices(): Promise<PhoneRemoteDevice[]> {
    await this.#ensureInitialized();
    const connectedIds = this.#connectedDeviceIds();
    return this.#store.listDevices().map((device) => toPublicDevice(device, connectedIds));
  }

  async revokeDevice(input: RevokePhoneRemoteDeviceInput): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    const removed = await this.#store.removeDevice(input.deviceId);
    if (removed) {
      const targetSet = new Set([input.deviceId]);
      this.#deviceCrypto.delete(input.deviceId);
      this.#deviceDisconnectedAt.delete(input.deviceId);
      this.#abortEventStreamsForDevice(input.deviceId);
      await this.#browserViewBridge?.revokeDeviceSessions(input.deviceId);
      await this.#pushStream.revokeDeviceTokens(input.deviceId);
      await this.#smartPush.revokeDevice(input.deviceId);
      await Promise.all([
        this.#lanE2eServer.revokeDeviceSessions(targetSet),
        this.#revokeRelaySessionsForDevices(targetSet),
      ]);
      this.#relayClient?.refreshAdmission(true);
    }
    return this.#publishStatus();
  }

  async revokeAllDevices(): Promise<PhoneRemoteStatus> {
    await this.#ensureInitialized();
    const removedIds = await this.#store.clearDevices();
    if (removedIds.length > 0) {
      const removedSet = new Set(removedIds);
      for (const id of removedIds) {
        this.#deviceCrypto.delete(id);
        this.#deviceDisconnectedAt.delete(id);
        this.#abortEventStreamsForDevice(id);
      }
      await this.#browserViewBridge?.revokeAllSessions();
      await this.#pushStream.revokeAllTokens();
      await this.#smartPush.revokeAllDevices();
      await Promise.all([
        this.#lanE2eServer.revokeDeviceSessions(removedSet),
        this.#revokeRelaySessionsForDevices(removedSet),
      ]);
      this.#relayClient?.refreshAdmission(true);
    }
    return this.#publishStatus();
  }

  async sendTestNotification(): Promise<PhoneRemoteTestNotificationResult> {
    await this.#ensureInitialized();
    return this.#smartPush.sendTestNotification();
  }

  async #ensureInitialized(): Promise<void> {
    if (this.#initialized) return;
    await this.#store.load();
    this.#hostKeyId = await keyId(this.#store.identity.keyPair.publicKey);
    await this.#rebuildDeviceCrypto();
    await this.#pushStream.load?.();
    this.#initialized = true;
    await this.sweepExpiredDevices();
  }

  async #rebuildDeviceCrypto(): Promise<void> {
    this.#deviceCrypto.clear();
    const tid = this.#hostKeyId ?? (await keyId(this.#store.identity.keyPair.publicKey));
    const hostId = this.#store.identity.hostId;
    for (const device of this.#store.listDevices()) {
      const derived = await this.#deriveDeviceCrypto(device.tokenHash, tid, hostId);
      if (derived) this.#deviceCrypto.set(device.id, derived);
    }
  }

  async #deriveDeviceCrypto(tokenHashHex: string, tid: Bytes, hostId: Bytes): Promise<DerivedDeviceCrypto | null> {
    const hashBytes = fromHex(tokenHashHex);
    if (hashBytes?.length !== 32) return null;
    const [psk, adm] = await Promise.all([derivePsk(hashBytes, tid), deriveAdmission(hashBytes, hostId)]);
    const admHash = await deriveAdmissionHash(adm);
    return { psk, admHash };
  }

  async #reconcileTransports(forceLanRestart = false, forceRelayRestart = false): Promise<void> {
    const config = this.#store.config;
    if (!config.enabled) {
      this.#stopRelayClient();
      await this.#stopLanServer();
      this.#relayState = "disabled";
      this.#relayError = null;
      return;
    }

    if (config.lanEnabled) {
      if (forceLanRestart || !this.#lanServer) {
        await this.#stopLanServer();
        await this.#startLanServer(config.lanPort);
      }
    } else {
      await this.#stopLanServer();
    }

    if (config.relayUrl && config.relaySecret) {
      if (forceRelayRestart || !this.#relayClient) {
        this.#stopRelayClient();
        this.#startRelayClient(config.relayUrl, config.relaySecret);
      }
    } else {
      this.#stopRelayClient();
      this.#relayState = "disconnected";
      this.#relayError = null;
    }
  }

  async #startLanServer(port: number): Promise<void> {
    const listenHost = this.#options.lanListenHost ?? "0.0.0.0";
    const server = createServer((req, res) => {
      void this.#handleLanHttp(req, res);
    });

    server.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url ?? "/", "http://crewbot.local");
      if (this.#lanE2eServer.handlesUpgrade(url)) {
        this.#lanE2eServer.handleUpgrade(req, socket, head, url);
        return;
      }
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
    });

    await new Promise<void>((resolveListen, rejectListen) => {
      const onError = (error: Error): void => {
        server.off("listening", onListening);
        rejectListen(error);
      };
      const onListening = (): void => {
        server.off("error", onError);
        resolveListen();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, listenHost);
    }).catch((error) => {
      logger.error("Failed to start Phone Remote LAN gateway:", toLogValue(error));
      this.#lanServer = null;
      this.#lanBoundPort = null;
      this.#lanUrl = null;
      throw error;
    });

    const address = server.address();
    const boundPort = typeof address === "object" && address !== null ? address.port : port;
    const displayHost = this.#options.lanDisplayHost ?? detectLanAddress();
    this.#lanServer = server;
    this.#lanBoundPort = boundPort;
    this.#lanUrl = `http://${displayHost}:${boundPort}`;
  }

  async #stopLanServer(): Promise<void> {
    const server = this.#lanServer;
    this.#lanServer = null;
    this.#lanBoundPort = null;
    this.#lanUrl = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }

  #startRelayClient(relayUrl: string, relaySecret: string): void {
    const identity = this.#store.identity;
    this.#relayState = "connecting";
    this.#relayError = null;
    const client = new RelayHostClient<PeerIdentity>({
      relayUrl,
      relaySecret,
      hostId: identity.hostId,
      staticKey: identity.keyPair,
      admissionSet: () => this.#buildAdmissionSet(),
      candidates: () => this.#buildPskCandidates(),
      onControlConnected: () => {
        const tokens = this.#pushStream.listRelayRegistrations();
        (this.#relayClient ?? client).sendControlJson(JSON.stringify({ t: "notify-register", tokens, replace: true }));
        this.#syncPairLookupToRelay(this.#relayClient ?? client);
      },
      onSession: (session) => {
        this.#relaySessions.add(session);
        void session.closed.then(() => {
          this.#relaySessions.delete(session);
          if (session.peerId?.kind === "device") {
            this.#noteDeviceSessionClosed(session.peerId.deviceId);
          }
          this.#publishStatus();
        });
      },
      onAuthenticated: (peer, _payload1, session) => {
        if (peer.kind === "device") {
          const device = this.#store.getDevice(peer.deviceId);
          if (!device || this.#isDeviceExpired(device, this.#now(), false, true)) {
            session.revoke();
            if (device) void this.revokeDevice({ deviceId: device.id });
            return;
          }
          this.#deviceDisconnectedAt.delete(peer.deviceId);
          void this.#store.touchDevice(peer.deviceId, "relay", this.#now()).then(() => this.#publishStatus());
        } else {
          this.#publishStatus();
        }
      },
      onStream: (stream, peer, session) => {
        void dispatchYamuxStream(stream, {
          onHttp: (req) => this.#handleEncryptedHttp(req, peer, session, "relay"),
          onDuplex: (path, duplex) => this.#handleEncryptedDuplex(path, duplex, peer, session, "relay"),
        });
      },
      onStateChange: (state, detail) => {
        this.#relayState = state;
        this.#relayError = detail ?? null;
        this.#publishStatus();
      },
    });
    this.#relayClient = client;
    client.start();
  }

  #stopRelayClient(): void {
    const client = this.#relayClient;
    this.#relayClient = null;
    client?.stop();
    for (const session of [...this.#relaySessions]) {
      session.shutdown();
    }
    this.#relaySessions.clear();
  }

  #buildAdmissionSet(): string[] {
    const set: string[] = [];
    for (const entry of this.#deviceCrypto.values()) {
      set.push(entry.admHash);
    }
    if (this.#activePairing && this.#now() < this.#activePairing.expiresAtMs) {
      set.push(this.#activePairing.admHash);
      if (!set.includes(this.#activePairing.shortCodeAdmHash)) {
        set.push(this.#activePairing.shortCodeAdmHash);
      }
    }
    for (const graceHash of this.#graceAdmissions) {
      if (!set.includes(graceHash)) set.push(graceHash);
    }
    return set;
  }

  #buildPskCandidates(): PskCandidate<PeerIdentity>[] {
    const list: PskCandidate<PeerIdentity>[] = [];
    for (const [deviceId, entry] of this.#deviceCrypto) {
      list.push({ id: { kind: "device", deviceId }, psk: entry.psk });
    }
    if (this.#activePairing && this.#now() < this.#activePairing.expiresAtMs) {
      list.push({
        id: { kind: "pairing", sessionId: this.#activePairing.sessionId, via: "credential" },
        psk: this.#activePairing.psk,
      });
      list.push({
        id: { kind: "pairing", sessionId: this.#activePairing.sessionId, via: "short-code" },
        psk: this.#activePairing.shortCodePsk,
      });
    }
    return list;
  }

  async #handleEncryptedHttp(
    req: StreamHttpRequest,
    peer: PeerIdentity,
    session: HostSession<PeerIdentity>,
    route: PhoneRemoteDeviceRoute,
  ): Promise<Response> {
    const parsedUrl = new URL(req.path, "http://crewbot.local");
    const pathname = parsedUrl.pathname;
    const bearer = extractBearerToken(req.headers.get("authorization"));

    if (req.method === "POST" && pathname === "/api/phone-remote/push/token/refresh") {
      if (!bearer) return jsonResponse(401, { error: "unauthorized" });
      const rotated = await this.#pushStream.refreshToken(bearer);
      if (!rotated) return jsonResponse(401, { error: "unauthorized" });
      return jsonResponse(200, { notifyToken: rotated.notifyToken, expiresAt: rotated.expiresAt });
    }

    if (req.method === "GET" && pathname === "/api/phone-remote/push-stream") {
      return this.#pushStream.handleSseRequest(req);
    }

    if (bearer && this.#pushStream.isNotifyToken(bearer)) {
      return jsonResponse(403, { error: "notify_token_readonly" });
    }

    if (req.method === "GET" && pathname === "/api/phone-remote/info") {
      return this.#buildInfoResponse();
    }

    if (req.method === "POST" && pathname === "/api/phone-remote/pair") {
      return this.#handlePairRedemption(req.body, route, session, req.signal);
    }

    if (peer.kind !== "device") {
      return jsonResponse(401, { error: "pairing_required" });
    }

    const device = this.#store.getDevice(peer.deviceId);
    if (!device) {
      session.revoke();
      return jsonResponse(401, { error: "device_revoked" });
    }

    if (this.#isDeviceExpired(device, this.#now(), false, true)) {
      await this.revokeDevice({ deviceId: device.id });
      session.revoke();
      return jsonResponse(401, { error: "device_revoked" });
    }

    if (req.method === "POST" && pathname === "/api/phone-remote/devices/self-revoke") {
      return this.#handleSelfRevoke(device.id, session);
    }

    this.#deviceDisconnectedAt.delete(device.id);
    void this.#store.touchDevice(device.id, route, this.#now());

    if (
      req.method === "GET" &&
      (pathname === "/api/phone-remote/ping" || pathname === "/api/phone-remote/events" || pathname === "/v1/events")
    ) {
      this.#smartPush.onPhoneForegroundReturned(device.id);
    }

    if (req.method === "POST" && pathname === "/api/phone-remote/push/token") {
      const issued = await this.#pushStream.issueToken(device);
      return jsonResponse(200, { notifyToken: issued.notifyToken, expiresAt: issued.expiresAt });
    }

    if (req.method === "GET" && pathname === "/api/phone-remote/push/vapid-public-key") {
      const publicKey = await this.#smartPush.getVapidPublicKey();
      return jsonResponse(200, { publicKey });
    }

    if (req.method === "POST" && pathname === "/api/phone-remote/push/web-subscribe") {
      const body = parseJsonBody(req.body);
      if (!body) return jsonResponse(400, { error: "invalid_subscription" });
      const subscriptionPayload = isJsonRecord(body.subscription) ? body.subscription : body;
      try {
        await this.#smartPush.saveWebPushSubscription(device.id, subscriptionPayload);
        return jsonResponse(200, { ok: true });
      } catch (error) {
        return jsonResponse(400, {
          error: error instanceof Error ? error.message : "invalid_subscription",
        });
      }
    }

    if (req.method === "DELETE" && pathname === "/api/phone-remote/push/web-subscribe") {
      const queryEndpoint = parsedUrl.searchParams.get("endpoint");
      const body = parseJsonBody(req.body);
      const endpoint =
        typeof body?.endpoint === "string"
          ? body.endpoint
          : queryEndpoint && queryEndpoint.length > 0
            ? queryEndpoint
            : undefined;
      await this.#smartPush.removeWebPushSubscription(device.id, endpoint);
      return jsonResponse(200, { ok: true });
    }

    if (
      req.method === "POST" &&
      pathname === "/v1/browser/view/sessions" &&
      this.#browserViewBridge?.createSession !== undefined
    ) {
      const body = parseJsonBody(req.body);
      const tabId = typeof body?.tabId === "string" ? body.tabId.trim() : "";
      if (!tabId) return jsonResponse(400, { error: "invalid_tab_id" });
      const created = this.#browserViewBridge.createSession({ tabId, deviceId: device.id });
      return jsonResponse(201, {
        id: created.id,
        tabId: created.tabId,
        streamPath: created.streamPath,
      });
    }

    return this.#handleAuthenticatedRoute(req, pathname, device);
  }

  async #handleEncryptedDuplex(
    path: string,
    stream: DuplexStream,
    peer: PeerIdentity,
    session: HostSession<PeerIdentity>,
    route: PhoneRemoteDeviceRoute,
  ): Promise<void> {
    if (peer.kind !== "device") {
      session.revoke();
      stream.close();
      return;
    }

    const device = this.#store.getDevice(peer.deviceId);
    if (!device || this.#isDeviceExpired(device, this.#now(), false, true)) {
      if (device) void this.revokeDevice({ deviceId: device.id });
      session.revoke();
      stream.close();
      return;
    }

    this.#deviceDisconnectedAt.delete(device.id);
    void this.#store.touchDevice(device.id, route, this.#now());
    const pathname = new URL(path, "http://crewbot.local").pathname;

    if (pathname === "/api/phone-remote/voice/transcribe") {
      if (!this.#voiceTranscribe) {
        await stream.sendJson({ ok: false, error: "voice_model_unavailable" }).catch(() => undefined);
        stream.close();
        return;
      }
      await this.#voiceTranscribe.handleDuplexStream(path, stream, device.id);
      return;
    }

    if (pathname.startsWith("/api/phone-remote/browser-view/") || pathname.startsWith("/v1/browser/view/sessions/")) {
      if (!this.#browserViewBridge) {
        stream.close();
        return;
      }
      await this.#browserViewBridge.handleDuplexStream(path, stream, device.id);
      return;
    }

    stream.close();
  }

  async #handleLanHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    if (!isAllowedLanOrigin(origin, this.#store.config.pwaBaseUrl)) {
      const body = JSON.stringify({ error: "forbidden_origin" });
      res.writeHead(403, {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(Buffer.byteLength(body)),
        "cache-control": "no-store",
      });
      res.end(body);
      return;
    }

    const corsHeaders: Record<string, string> = origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
          "access-control-allow-headers":
            "Authorization, Content-Type, Last-Event-ID, Cache-Control, CrewBot-Protocol-Version, CrewBot-Capabilities, CrewBot-App-Version",
          vary: "Origin",
        }
      : {};

    const method = (req.method ?? "GET").toUpperCase();
    if (method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const rawUrl = req.url ?? "/";
    const parsedUrl = new URL(rawUrl, "http://crewbot.local");
    const pathname = parsedUrl.pathname;

    const abortController = new AbortController();
    const onClose = (): void => {
      if (!abortController.signal.aborted) abortController.abort(new Error("client disconnected"));
    };
    res.once("close", onClose);

    try {
      if ((method === "GET" || method === "HEAD") && pathname === "/healthz") {
        const healthRes = jsonResponse(200, { ok: true, mode: "e2e-only", wsPath: "/v1/e2e" });
        await this.#writeWebResponseToNode(healthRes, method, res, corsHeaders, abortController.signal);
        return;
      }

      if (!pathname.startsWith("/api/") && !pathname.startsWith("/v1/")) {
        if (method === "GET" || method === "HEAD") {
          const served = await this.#serveLanStaticPwa(method, pathname, res, corsHeaders);
          if (served) return;
        }
        const notFound = jsonResponse(404, { error: "not_found" });
        await this.#writeWebResponseToNode(notFound, method, res, corsHeaders, abortController.signal);
        return;
      }

      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === "string") headers.set(name, value);
        else if (Array.isArray(value)) headers.set(name, value.join(", "));
      }

      if (method === "GET" && pathname === "/api/phone-remote/push-stream") {
        const streamReq: StreamHttpRequest = {
          method,
          path: `${pathname}${parsedUrl.search}`,
          headers,
          body: null,
          signal: abortController.signal,
        };
        const response = await this.#pushStream.handleSseRequest(streamReq);
        await this.#writeWebResponseToNode(response, method, res, corsHeaders, abortController.signal);
        return;
      }

      const bearer = extractBearerToken(req.headers.authorization);
      if (method === "POST" && pathname === "/api/phone-remote/push/token/refresh") {
        const rotated = bearer ? await this.#pushStream.refreshToken(bearer) : null;
        const response = rotated
          ? jsonResponse(200, { notifyToken: rotated.notifyToken, expiresAt: rotated.expiresAt })
          : jsonResponse(401, { error: "unauthorized" });
        await this.#writeWebResponseToNode(response, method, res, corsHeaders, abortController.signal);
        return;
      }

      const rejected =
        bearer && this.#pushStream.isNotifyToken(bearer)
          ? jsonResponse(403, { error: "notify_token_readonly" })
          : jsonResponse(403, { error: "plaintext_lan_disabled" });
      await this.#writeWebResponseToNode(rejected, method, res, corsHeaders, abortController.signal);
    } catch (error) {
      if (!res.headersSent) {
        const errBody = JSON.stringify({ error: error instanceof Error ? error.message : "internal_error" });
        res.writeHead(500, {
          ...corsHeaders,
          "content-type": "application/json; charset=utf-8",
          "content-length": String(Buffer.byteLength(errBody)),
        });
        res.end(errBody);
      } else {
        res.end();
      }
    } finally {
      res.off("close", onClose);
    }
  }

  async #handleAuthenticatedRoute(
    req: StreamHttpRequest,
    pathname: string,
    device: StoredPhoneRemoteDevice,
  ): Promise<Response> {
    if (req.method === "GET" && pathname === "/api/phone-remote/ping") {
      const upstream = await this.#options.upstream?.resolve();
      const identity = this.#store.identity;
      return jsonResponse(200, {
        ok: true,
        hostId: identity.hostIdB64u,
        hostName: this.#store.config.hostName ?? "crew bot Desktop",
        serverId: upstream?.serverId ?? identity.hostIdB64u,
      });
    }

    if (req.method === "GET" && (pathname === "/api/phone-remote/events" || pathname === "/v1/events")) {
      if (!this.#options.upstream) {
        return jsonResponse(503, { error: "team_api_unavailable" });
      }
      const eventController = new AbortController();
      const forwardAbort = (): void => {
        if (!eventController.signal.aborted) eventController.abort(req.signal.reason);
      };
      if (req.signal.aborted) {
        eventController.abort(req.signal.reason);
      } else {
        req.signal.addEventListener("abort", forwardAbort, { once: true });
        eventController.signal.addEventListener("abort", () => req.signal.removeEventListener("abort", forwardAbort), {
          once: true,
        });
      }
      this.#trackEventController(device.id, eventController);
      return openTeamEventsSseStream(this.#options.upstream, eventController.signal);
    }

    if (!this.#options.upstream) {
      return jsonResponse(503, { error: "team_api_unavailable" });
    }
    return proxyTeamHttpRequest(this.#options.upstream, req);
  }

  #buildInfoResponse(): Response {
    const identity = this.#store.identity;
    const config = this.#store.config;
    return jsonResponse(200, {
      ok: true,
      hostId: identity.hostIdB64u,
      hostName: config.hostName ?? "crew bot Desktop",
      remoteStatic: identity.publicKeyB64u,
      relayUrl: config.relayUrl ? normalizeRelayPhoneUrl(config.relayUrl) : null,
      lanUrl: this.#lanUrl,
    });
  }

  #grantAdmissionGrace(
    admHashes: readonly string[],
    activeSession: HostSession<PeerIdentity> | undefined,
    graceMs: number,
  ): void {
    const uniqueHashes = [...new Set(admHashes.filter((hash) => hash.length > 0))];
    if (uniqueHashes.length === 0) return;
    for (const hash of uniqueHashes) {
      this.#graceAdmissions.add(hash);
    }
    const releaseGrace = (): void => {
      let removedAny = false;
      for (const hash of uniqueHashes) {
        if (this.#graceAdmissions.delete(hash)) removedAny = true;
      }
      if (!removedAny) return;
      this.#relayClient?.refreshAdmission(true);
    };
    const graceTimer = setTimeout(releaseGrace, graceMs);
    graceTimer.unref?.();
    if (activeSession) {
      void activeSession.closed.then(() => {
        clearTimeout(graceTimer);
        releaseGrace();
      });
    }
  }

  async #handleSelfRevoke(deviceId: string, activeSession: HostSession<PeerIdentity>): Promise<Response> {
    const revokedAdmHash = this.#deviceCrypto.get(deviceId)?.admHash;
    const removed = await this.#store.removeDevice(deviceId);
    if (removed) {
      this.#deviceCrypto.delete(deviceId);
      this.#deviceDisconnectedAt.delete(deviceId);
      this.#abortEventStreamsForDevice(deviceId);
      await this.#browserViewBridge?.revokeDeviceSessions(deviceId);
      await this.#pushStream.revokeDeviceTokens(deviceId);
      await this.#smartPush.revokeDevice(deviceId);
      if (revokedAdmHash) {
        this.#grantAdmissionGrace([revokedAdmHash], activeSession, 150);
      }
      this.#relayClient?.refreshAdmission(true);
      this.#publishStatus();
    }
    const targetSet = new Set([deviceId]);
    const closeTimer = setTimeout(() => {
      activeSession.revoke();
      void Promise.allSettled([
        this.#lanE2eServer.revokeDeviceSessions(targetSet),
        this.#revokeRelaySessionsForDevices(targetSet),
      ]);
    }, 150);
    closeTimer.unref?.();
    return jsonResponse(200, { ok: true, revoked: true, deviceId });
  }

  async #handlePairRedemption(
    rawBody: Uint8Array | null,
    route: PhoneRemoteDeviceRoute,
    activeSession?: HostSession<PeerIdentity>,
    signal?: AbortSignal,
  ): Promise<Response> {
    const body = parseJsonBody(rawBody);
    if (!body) return jsonResponse(400, { error: "invalid_pair_request" });

    const suppliedCredential = typeof body.credential === "string" ? body.credential.trim() : "";
    const rawShortCode = typeof body.shortCode === "string" ? body.shortCode.trim() : "";
    const suppliedCode = rawShortCode.length > 0 ? normalizePairingCode(rawShortCode) : null;
    const rawDeviceName = typeof body.deviceName === "string" ? body.deviceName.trim() : "";
    const agent =
      typeof body.agent === "string" && body.agent.trim().length > 0
        ? body.agent.trim().slice(0, 64)
        : CREWBOT_MOBILE_AGENT;
    const requestedDeviceType: PhoneRemoteDeviceType | null =
      body.deviceType === "browser" || body.deviceType === "mobile" || body.deviceType === "desktop"
        ? body.deviceType
        : null;
    const deviceName =
      rawDeviceName.length > 0
        ? rawDeviceName.slice(0, 128)
        : requestedDeviceType === "browser"
          ? "Web Browser"
          : "Mobile Device";
    const deviceType: PhoneRemoteDeviceType = requestedDeviceType ?? inferPhoneRemoteDeviceType(deviceName, agent);
    const persistence: PhoneRemoteDevicePersistence =
      body.persistence === "temporary" || body.persistence === "personal" ? body.persistence : "personal";
    const clientOs =
      typeof body.clientOs === "string" && body.clientOs.trim().length > 0
        ? body.clientOs.trim().slice(0, 64)
        : "Unknown OS";

    if (!suppliedCredential && !rawShortCode) {
      return jsonResponse(401, { error: "pairing_invalid" });
    }

    this.#pruneExpiredPairings();
    const active = this.#activePairing;
    const now = this.#now();

    if (active && now >= active.expiresAtMs) {
      this.#clearActivePairing(true);
      this.#relayClient?.refreshAdmission(true);
      this.#publishStatus();
    }

    const live = this.#activePairing;
    const matchesCredential =
      live !== null && suppliedCredential.length > 0 && sha256HexSync(suppliedCredential) === live.credentialHashHex;
    const matchesShortCode = live !== null && suppliedCode !== null && suppliedCode === live.shortCode;

    if (!matchesCredential && !matchesShortCode) {
      if (live !== null && rawShortCode.length > 0) {
        live.failedShortCodeAttempts += 1;
        if (live.failedShortCodeAttempts >= MAX_SHORT_CODE_ATTEMPTS) {
          if (route === "relay") {
            this.#grantAdmissionGrace([live.admHash, live.shortCodeAdmHash], activeSession, 150);
          }
          this.#cancelPendingApproval("aborted");
          this.#clearActivePairing(false);
          this.#relayClient?.refreshAdmission(true);
          this.#publishStatus();
        }
      }
      const credHash = suppliedCredential.length > 0 ? sha256HexSync(suppliedCredential) : null;
      const wasExpired = this.#expiredPairings.some(
        (entry) =>
          (credHash !== null && entry.credentialHashHex === credHash) ||
          (suppliedCode !== null && entry.shortCode === suppliedCode),
      );
      if (wasExpired) {
        return jsonResponse(410, { error: "pairing_expired" });
      }
      return jsonResponse(401, { error: "pairing_invalid" });
    }

    if (!live) {
      return jsonResponse(401, { error: "pairing_invalid" });
    }

    if (this.#store.listDevices().length >= MAX_PAIRED_DEVICES) {
      return jsonResponse(409, { error: "device_limit_reached" });
    }

    const consumedSessionId = live.sessionId;
    const consumedAdmissions = [live.admHash, live.shortCodeAdmHash];

    // Hard desktop approval gate: 6-character short codes MUST be explicitly approved on desktop
    // after verifying the Noise IKpsk2 session-bound SAS fingerprint. High-entropy QR/`#pair=`
    // credentials bypass the modal for one-step pairing.
    if (!matchesCredential && matchesShortCode) {
      if (this.#pendingPairingApproval !== null) {
        return jsonResponse(409, { error: "pairing_approval_pending" });
      }

      const requestId = randomUUID();
      const handshakeHash = activeSession?.handshakeHash ?? null;
      const fingerprint = handshakeHash
        ? formatSasFingerprint(handshakeHash)
        : this.#store.identity.keyFingerprint.slice(0, 9);
      const approvalExpiresAt = new Date(this.#now() + this.#pairingApprovalTimeoutMs).toISOString();

      let resolveDecisionFn: (decision: PendingApprovalOutcome) => void = () => undefined;
      const decisionPromise = new Promise<PendingApprovalOutcome>((resolveDecision) => {
        resolveDecisionFn = resolveDecision;
      });
      let resolveCompletedFn: () => void = () => undefined;
      const completedPromise = new Promise<void>((resolveCompleted) => {
        resolveCompletedFn = resolveCompleted;
      });

      let settled = false;
      const settle = (outcome: PendingApprovalOutcome): void => {
        if (settled) return;
        settled = true;
        resolveDecisionFn(outcome);
      };

      const approvalTimer = setTimeout(() => {
        settle("timeout");
      }, this.#pairingApprovalTimeoutMs);
      approvalTimer.unref?.();

      const pendingState: PendingPairingApprovalState = {
        info: {
          requestId,
          deviceName,
          deviceType,
          clientOs,
          fingerprint,
          expiresAt: approvalExpiresAt,
        },
        sessionId: consumedSessionId,
        resolveDecision: settle,
        completed: completedPromise,
        resolveCompleted: resolveCompletedFn,
        timer: approvalTimer,
      };
      this.#pendingPairingApproval = pendingState;

      const onSignalAbort = (): void => {
        settle("aborted");
      };
      if (signal?.aborted) {
        settle("aborted");
      } else {
        signal?.addEventListener("abort", onSignalAbort, { once: true });
      }
      if (activeSession) {
        void activeSession.closed.then(() => {
          settle("aborted");
        });
      }

      this.#publishStatus();
      const decision = await decisionPromise;

      clearTimeout(approvalTimer);
      signal?.removeEventListener("abort", onSignalAbort);
      if (this.#pendingPairingApproval === pendingState) {
        this.#pendingPairingApproval = null;
      }

      if (decision !== "approved") {
        this.#publishStatus();
        resolveCompletedFn();
        if (decision === "rejected") {
          return jsonResponse(403, { error: "pairing_rejected" });
        }
        if (decision === "timeout") {
          return jsonResponse(408, { error: "pairing_approval_timeout" });
        }
        return jsonResponse(408, { error: "pairing_cancelled" });
      }

      if (this.#store.listDevices().length >= MAX_PAIRED_DEVICES) {
        this.#publishStatus();
        resolveCompletedFn();
        return jsonResponse(409, { error: "device_limit_reached" });
      }

      try {
        return await this.#finalizePairedDevice({
          consumedSessionId,
          consumedAdmissions,
          deviceName,
          agent,
          deviceType,
          persistence,
          route,
          activeSession,
        });
      } finally {
        resolveCompletedFn();
      }
    }

    return this.#finalizePairedDevice({
      consumedSessionId,
      consumedAdmissions,
      deviceName,
      agent,
      deviceType,
      persistence,
      route,
      activeSession,
    });
  }

  async #finalizePairedDevice(input: {
    consumedSessionId: string;
    consumedAdmissions: readonly string[];
    deviceName: string;
    agent: string;
    deviceType: PhoneRemoteDeviceType;
    persistence: PhoneRemoteDevicePersistence;
    route: PhoneRemoteDeviceRoute;
    activeSession?: HostSession<PeerIdentity>;
  }): Promise<Response> {
    if (this.#activePairing?.sessionId === input.consumedSessionId) {
      this.#clearActivePairing(false);
    }

    const deviceId = randomUUID();
    const deviceToken = generateDeviceToken();
    const tokenHash = sha256HexSync(deviceToken);
    const nowIso = new Date(this.#now()).toISOString();
    const storedDevice: StoredPhoneRemoteDevice = {
      id: deviceId,
      name: input.deviceName,
      agent: input.agent,
      tokenHash,
      pairedAt: nowIso,
      lastSeenAt: nowIso,
      lastRoute: input.route,
      deviceType: input.deviceType,
      persistence: input.persistence,
    };

    await this.#store.addDevice(storedDevice);
    const tid = this.#hostKeyId ?? (await keyId(this.#store.identity.keyPair.publicKey));
    const derived = await this.#deriveDeviceCrypto(tokenHash, tid, this.#store.identity.hostId);
    if (derived) this.#deviceCrypto.set(deviceId, derived);

    if (input.route === "relay") {
      this.#grantAdmissionGrace(input.consumedAdmissions, input.activeSession, 1_500);
    }

    this.#relayClient?.refreshAdmission(true);
    this.#publishStatus();

    const upstream = await this.#options.upstream?.resolve();
    const identity = this.#store.identity;
    const config = this.#store.config;
    return jsonResponse(200, {
      deviceId,
      deviceToken,
      deviceType: input.deviceType,
      persistence: input.persistence,
      hostId: identity.hostIdB64u,
      hostName: config.hostName ?? "crew bot Desktop",
      remoteStatic: identity.publicKeyB64u,
      relayUrl: config.relayUrl ? normalizeRelayPhoneUrl(config.relayUrl) : null,
      lanUrl: this.#lanUrl,
      serverId: upstream?.serverId ?? identity.hostIdB64u,
      ownerAccountId: upstream?.ownerAccountId ?? "local-owner",
    });
  }

  async #serveLanStaticPwa(
    method: string,
    pathname: string,
    res: ServerResponse,
    corsHeaders: Readonly<Record<string, string>>,
  ): Promise<boolean> {
    const rootDir = this.#options.mobilePwaDir;
    if (!rootDir || !existsSync(rootDir)) return false;
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return false;
    }
    const normalizedRoot = resolve(rootDir);
    const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    const candidate = resolve(normalizedRoot, relative);
    if (candidate !== normalizedRoot && !candidate.startsWith(`${normalizedRoot}${sep}`)) {
      res.writeHead(403, corsHeaders);
      res.end();
      return true;
    }

    let filePath = candidate;
    let isFallback = false;
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      if (extname(relative).length > 0) return false;
      filePath = join(normalizedRoot, "index.html");
      isFallback = true;
      if (!existsSync(filePath)) return false;
    }

    const content = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    const contentType = STATIC_MIME_TYPES[ext] ?? "application/octet-stream";
    const cacheControl =
      isFallback ||
      filePath.endsWith("index.html") ||
      filePath.endsWith("sw.js") ||
      filePath.endsWith("theme-init.js") ||
      ext === ".webmanifest"
        ? "no-cache"
        : "public, max-age=31536000, immutable";
    res.writeHead(200, {
      ...corsHeaders,
      "content-type": contentType,
      "content-length": String(content.byteLength),
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
    });
    if (method === "HEAD") res.end();
    else res.end(content);
    return true;
  }

  async #writeWebResponseToNode(
    response: Response,
    method: string,
    res: ServerResponse,
    corsHeaders: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<void> {
    const outHeaders: Record<string, string> = { ...corsHeaders };
    for (const [name, value] of response.headers) {
      if (name.toLowerCase() === "transfer-encoding" || name.toLowerCase() === "connection") continue;
      outHeaders[name] = value;
    }
    res.writeHead(response.status, outHeaders);
    if (method === "HEAD" || !response.body) {
      res.end();
      return;
    }

    const reader = response.body.getReader();
    const onAbort = (): void => {
      void reader.cancel().catch(() => undefined);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done || signal.aborted) break;
        if (next.value.byteLength === 0) continue;
        res.write(Buffer.from(next.value));
      }
      if (!res.writableEnded) res.end();
    } finally {
      signal.removeEventListener("abort", onAbort);
      reader.releaseLock();
    }
  }

  #trackEventController(deviceId: string, controller: AbortController): void {
    let set = this.#eventControllers.get(deviceId);
    if (!set) {
      set = new Set();
      this.#eventControllers.set(deviceId, set);
    }
    set.add(controller);
    controller.signal.addEventListener(
      "abort",
      () => {
        const current = this.#eventControllers.get(deviceId);
        current?.delete(controller);
        if (current && current.size === 0) this.#eventControllers.delete(deviceId);
      },
      { once: true },
    );
  }

  #abortEventStreamsForDevice(deviceId: string): void {
    const set = this.#eventControllers.get(deviceId);
    if (!set) return;
    this.#eventControllers.delete(deviceId);
    for (const controller of set) {
      if (!controller.signal.aborted) controller.abort(new Error("device revoked"));
    }
  }

  #abortAllEventStreams(): void {
    for (const deviceId of [...this.#eventControllers.keys()]) {
      this.#abortEventStreamsForDevice(deviceId);
    }
  }

  async #revokeRelaySessionsForDevices(deviceIds: ReadonlySet<string>): Promise<void> {
    const targets: HostSession<PeerIdentity>[] = [];
    for (const session of this.#relaySessions) {
      if (session.peerId?.kind === "device" && deviceIds.has(session.peerId.deviceId)) {
        targets.push(session);
      }
    }
    if (targets.length === 0) return;

    // Send encrypted GoAway(3) first and wait briefly for it to flush before removing from relay admission set.
    const closings = targets.map((session) => {
      session.revoke();
      return session.closed;
    });
    await Promise.race([
      Promise.allSettled(closings),
      new Promise<void>((resolveWait) => {
        const timer = setTimeout(resolveWait, REVOCATION_SETTLE_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
  }

  #syncPairLookupToRelay(client: RelayHostClient<PeerIdentity> | null = this.#relayClient): void {
    if (!client) return;
    const active = this.#activePairing;
    if (!active || this.#now() >= active.expiresAtMs) return;
    const identity = this.#store.identity;
    client.sendControlJson(
      JSON.stringify({
        t: "pair-lookup-register",
        codeHash: active.codeHash,
        hostId: identity.hostIdB64u,
        hostName: this.#store.config.hostName ?? "crew bot Desktop",
        remoteStatic: identity.publicKeyB64u,
        expiresAt: active.expiresAtMs,
      }),
    );
  }

  #cancelPendingApproval(outcome: PendingApprovalOutcome): void {
    const pending = this.#pendingPairingApproval;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.#pendingPairingApproval = null;
    pending.resolveDecision(outcome);
  }

  #noteDeviceSessionClosed(deviceId: string): void {
    if (!this.#connectedDeviceIds().has(deviceId)) {
      this.#deviceDisconnectedAt.set(deviceId, this.#now());
    }
  }

  #isDeviceExpired(device: StoredPhoneRemoteDevice, now: number, isConnected: boolean, checkPreAuth: boolean): boolean {
    if (!checkPreAuth && isConnected) return false;
    const deviceType = device.deviceType ?? inferPhoneRemoteDeviceType(device.name, device.agent);
    if (deviceType === "browser" && this.#browserInactiveRevokeMs > 0) {
      const lastActiveMs = Date.parse(device.lastSeenAt ?? device.pairedAt);
      if (Number.isFinite(lastActiveMs) && now - lastActiveMs >= this.#browserInactiveRevokeMs) {
        return true;
      }
    }
    if (device.persistence === "temporary" && this.#temporaryIdleRevokeMs > 0) {
      const disconnectedMs = this.#deviceDisconnectedAt.get(device.id);
      const refMs = disconnectedMs ?? Date.parse(device.lastSeenAt ?? device.pairedAt);
      if (Number.isFinite(refMs) && now - refMs >= this.#temporaryIdleRevokeMs) {
        return true;
      }
    }
    return false;
  }

  #startDeviceSweepTimer(): void {
    this.#stopDeviceSweepTimer();
    if (this.#deviceSweepIntervalMs <= 0) return;
    this.#deviceSweepTimer = setInterval(() => {
      void this.sweepExpiredDevices().catch(() => undefined);
    }, this.#deviceSweepIntervalMs);
    this.#deviceSweepTimer.unref?.();
  }

  #stopDeviceSweepTimer(): void {
    if (this.#deviceSweepTimer !== null) {
      clearInterval(this.#deviceSweepTimer);
      this.#deviceSweepTimer = null;
    }
  }

  #clearActivePairing(recordExpired: boolean): void {
    const current = this.#activePairing;
    if (!current) return;
    clearTimeout(current.timer);
    this.#activePairing = null;
    this.#relayClient?.sendControlJson(JSON.stringify({ t: "pair-lookup-clear", codeHash: current.codeHash }));
    if (recordExpired) {
      this.#expiredPairings.push({
        credentialHashHex: current.credentialHashHex,
        shortCode: current.shortCode,
        expiredAt: this.#now(),
      });
      this.#pruneExpiredPairings();
    }
  }

  #pruneExpiredPairings(): void {
    const cutoff = this.#now() - EXPIRED_MEMORY_TTL_MS;
    while (this.#expiredPairings.length > 0 && (this.#expiredPairings[0]?.expiredAt ?? 0) < cutoff) {
      this.#expiredPairings.shift();
    }
    while (this.#expiredPairings.length > 32) {
      this.#expiredPairings.shift();
    }
  }

  #connectedDeviceIds(): Set<string> {
    const connected = new Set<string>();
    for (const session of this.#relaySessions) {
      if (session.state === "open" && session.peerId?.kind === "device") {
        connected.add(session.peerId.deviceId);
      }
    }
    for (const lanDeviceId of this.#lanE2eServer.activeDeviceIds()) {
      connected.add(lanDeviceId);
    }
    for (const [deviceId, controllers] of this.#eventControllers) {
      if (controllers.size > 0) connected.add(deviceId);
    }
    return connected;
  }

  #publicPairingSession(active: ActivePairingState): PhoneRemotePairingSession {
    return {
      sessionId: active.sessionId,
      pairingCode: active.formattedCode,
      qrUrl: active.qrUrl,
      expiresAt: active.expiresAt,
      lanUrl: active.lanUrl,
      relayUrl: active.relayUrl,
    };
  }

  #snapshotStatus(): PhoneRemoteStatus {
    const config = toPublicConfig(this.#store.config);
    const identity = this.#store.identity;
    const connectedIds = this.#connectedDeviceIds();
    const devices = this.#store.listDevices().map((device) => toPublicDevice(device, connectedIds));
    let activeSessionCount = this.#lanE2eServer.activeSessionCount();
    for (const session of this.#relaySessions) {
      if (session.state === "open") activeSessionCount += 1;
    }

    return {
      config,
      relayState: config.enabled ? this.#relayState : "disabled",
      relayError: config.enabled ? this.#relayError : null,
      lanUrl: config.enabled && config.lanEnabled && this.#lanBoundPort !== null ? this.#lanUrl : null,
      hostId: identity.hostIdB64u,
      keyFingerprint: identity.keyFingerprint,
      pairing: this.#activePairing ? this.#publicPairingSession(this.#activePairing) : null,
      pendingPairingApproval: this.#pendingPairingApproval ? { ...this.#pendingPairingApproval.info } : null,
      devices,
      activeSessionCount,
    };
  }

  #publishStatus(): PhoneRemoteStatus {
    const snapshot = this.#snapshotStatus();
    this.#options.onStatusChanged?.(structuredClone(snapshot));
    return snapshot;
  }
}
