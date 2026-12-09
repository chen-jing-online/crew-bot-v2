/**
 * Phone remote access IPC contract: desktop host configuration, relay status, QR pairing session,
 * and paired device management. Plaintext relay secrets travel only towards the main process; no
 * status or config response ever includes a secret.
 */

import { integerInRange, isBoundedString, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { type DynamicRecord, isBoolean, isDynamicRecord, isOneOf, isString } from "./runtime-values";

export const PHONE_REMOTE_RELAY_STATES = [
  "disabled",
  "disconnected",
  "connecting",
  "connected",
  "reconnecting",
  "error",
] as const;
export type PhoneRemoteRelayState = (typeof PHONE_REMOTE_RELAY_STATES)[number];

export const PHONE_REMOTE_DEVICE_ROUTES = ["lan", "relay"] as const;
export type PhoneRemoteDeviceRoute = (typeof PHONE_REMOTE_DEVICE_ROUTES)[number];

export const PHONE_REMOTE_DEVICE_TYPES = ["browser", "mobile", "desktop"] as const;
export type PhoneRemoteDeviceType = (typeof PHONE_REMOTE_DEVICE_TYPES)[number];

export const PHONE_REMOTE_DEVICE_PERSISTENCES = ["temporary", "personal"] as const;
export type PhoneRemoteDevicePersistence = (typeof PHONE_REMOTE_DEVICE_PERSISTENCES)[number];

export const DEFAULT_PHONE_REMOTE_LAN_PORT = 8810;
export const DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC = 30;

export const PHONE_REMOTE_LIMITS = {
  url: 2_048,
  secret: 2_048,
  name: 128,
  agent: 64,
  error: 512,
  pairingCode: 64,
  devices: 64,
  channels: 16,
} as const;

/** Renderer-safe smart push & anti-disturb notification settings. Never carries plaintext webhook tokens. */
export interface PhoneRemoteNotificationConfig {
  enabled: boolean;
  /** Seconds of desktop user activity within which phone notifications stay silent (`0..600`, default `30`). */
  desktopQuietWindowSec: number;
  /** Optional ntfy topic URL (e.g. `https://ntfy.sh/my-topic`). */
  ntfyUrl: string | null;
  /** True when an optional ntfy bearer token is stored on disk. */
  hasNtfyToken: boolean;
  /** Optional Bark push endpoint URL (e.g. `https://api.day.app/<key>`). */
  barkUrl: string | null;
  /** Forward high-priority offline alerts via connected local Feishu / DingTalk bots after >60s SSE disconnect. */
  imFallbackEnabled: boolean;
}

/** Partial notification configuration update sent from Settings to main. */
export interface SavePhoneRemoteNotificationConfigInput {
  enabled?: boolean;
  desktopQuietWindowSec?: number;
  ntfyUrl?: string | null;
  /** Write-only ntfy bearer token. Omit to keep existing; pass `null` or `""` to clear. */
  ntfyToken?: string | null;
  barkUrl?: string | null;
  imFallbackEnabled?: boolean;
}

/** Renderer-safe host configuration for phone remote access. Never carries the plaintext relay secret. */
export interface PhoneRemoteConfig {
  enabled: boolean;
  relayUrl: string | null;
  hasRelaySecret: boolean;
  lanEnabled: boolean;
  /** Listening port for direct LAN access (`0` lets the OS pick an ephemeral port; otherwise `1024..65535`). */
  lanPort: number;
  /** Optional public HTTPS URL hosting the mobile PWA. */
  pwaBaseUrl: string | null;
  /** Optional display name shown to paired phones. */
  hostName: string | null;
  /** Optional smart push & fallback settings (always populated by Wave 1+ hosts). */
  notifications?: PhoneRemoteNotificationConfig;
}

/** Partial configuration update sent from Settings to main. */
export interface SavePhoneRemoteConfigInput {
  relayUrl?: string | null;
  /** Write-only relay auth secret. Omit to keep existing; pass `null` or `""` to clear. */
  relaySecret?: string | null;
  lanEnabled?: boolean;
  lanPort?: number;
  pwaBaseUrl?: string | null;
  hostName?: string | null;
  notifications?: SavePhoneRemoteNotificationConfigInput;
}

export interface SetPhoneRemoteEnabledInput {
  enabled: boolean;
}

export interface PhoneRemoteDevice {
  id: string;
  name: string;
  agent: string | null;
  pairedAt: string;
  lastSeenAt: string | null;
  connected: boolean;
  lastRoute: PhoneRemoteDeviceRoute | null;
  /** Client surface category (`"browser" | "mobile" | "desktop"`). */
  deviceType?: PhoneRemoteDeviceType;
  /** Session persistence mode (`"temporary" | "personal"`). */
  persistence?: PhoneRemoteDevicePersistence;
}

/** Pending short-code pairing request awaiting explicit desktop user approval with Noise SAS verification. */
export interface PhoneRemotePendingPairingApproval {
  requestId: string;
  deviceName: string;
  deviceType: PhoneRemoteDeviceType;
  clientOs: string;
  /** 8-character SAS fingerprint (`XXXX-XXXX`) derived from the Noise IKpsk2 `handshakeHash`. */
  fingerprint: string;
  /** ISO-8601 expiry timestamp (60s approval window). */
  expiresAt: string;
}

export interface PhoneRemotePairingApprovalDecisionInput {
  requestId: string;
}

export type ApprovePhoneRemotePairingInput = PhoneRemotePairingApprovalDecisionInput;
export type RejectPhoneRemotePairingInput = PhoneRemotePairingApprovalDecisionInput;

export interface PhoneRemotePairingSession {
  sessionId: string;
  /** Formatted 12-character pairing code (e.g. `7KQ2-M9XD-H4TP`). */
  pairingCode: string;
  /** Full QR URL containing the `#pair=<base64url>` hash fragment. */
  qrUrl: string;
  /** ISO-8601 expiry timestamp. */
  expiresAt: string;
  lanUrl: string | null;
  relayUrl: string | null;
}

export interface PhoneRemoteStatus {
  config: PhoneRemoteConfig;
  relayState: PhoneRemoteRelayState;
  relayError: string | null;
  lanUrl: string | null;
  hostId: string | null;
  keyFingerprint: string | null;
  pairing: PhoneRemotePairingSession | null;
  pendingPairingApproval?: PhoneRemotePendingPairingApproval | null;
  devices: PhoneRemoteDevice[];
  activeSessionCount: number;
}

export interface PhoneRemoteTestRelayInput {
  relayUrl: string;
  /** Optional unsaved secret override to test before saving. */
  relaySecret?: string | null;
}

export interface PhoneRemoteTestRelayResult {
  ok: boolean;
  latencyMs: number | null;
  node: string | null;
  error: string | null;
}

export interface RevokePhoneRemoteDeviceInput {
  deviceId: string;
}

export interface PhoneRemoteTestNotificationResult {
  ok: boolean;
  deliveredChannels: string[];
  error: string | null;
}

const HTTP_PROTOCOLS = new Set(["http:", "https:"]);
const RELAY_PROTOCOLS = new Set(["ws:", "wss:", "http:", "https:"]);
const FORBIDDEN_SECRET_KEYS = ["relaySecret", "ntfyToken", "secret", "privateKey", "token"] as const;

function hasForbiddenSecretKey(record: DynamicRecord): boolean {
  for (const key of FORBIDDEN_SECRET_KEYS) {
    if (key in record) return true;
  }
  return false;
}

function isUrlWithProtocols(value: unknown, protocols: ReadonlySet<string>): value is string {
  if (!isBoundedString(value, PHONE_REMOTE_LIMITS.url) || value.length === 0) return false;
  try {
    return protocols.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

function isNullableUrlWithProtocols(value: unknown, protocols: ReadonlySet<string>): value is string | null {
  return value === null || isUrlWithProtocols(value, protocols);
}

function isTimestamp(value: unknown): value is string {
  return isBoundedString(value, 64) && !Number.isNaN(Date.parse(value));
}

function isNullableTimestamp(value: unknown): value is string | null {
  return value === null || isTimestamp(value);
}

function isValidLanPort(value: unknown): value is number {
  return value === 0 || integerInRange(value, 1_024, 65_535);
}

export function isPhoneRemoteRelayState(value: unknown): value is PhoneRemoteRelayState {
  return isOneOf(PHONE_REMOTE_RELAY_STATES, value);
}

export function isPhoneRemoteNotificationConfig(value: unknown): value is PhoneRemoteNotificationConfig {
  if (!isDynamicRecord(value) || hasForbiddenSecretKey(value)) return false;
  return (
    isBoolean(value.enabled) &&
    integerInRange(value.desktopQuietWindowSec, 0, 600) &&
    isNullableUrlWithProtocols(value.ntfyUrl, HTTP_PROTOCOLS) &&
    isBoolean(value.hasNtfyToken) &&
    isNullableUrlWithProtocols(value.barkUrl, HTTP_PROTOCOLS) &&
    isBoolean(value.imFallbackEnabled)
  );
}

export function isPhoneRemoteConfig(value: unknown): value is PhoneRemoteConfig {
  if (!isDynamicRecord(value) || hasForbiddenSecretKey(value)) return false;
  return (
    isBoolean(value.enabled) &&
    isNullableUrlWithProtocols(value.relayUrl, RELAY_PROTOCOLS) &&
    isBoolean(value.hasRelaySecret) &&
    isBoolean(value.lanEnabled) &&
    isValidLanPort(value.lanPort) &&
    isNullableUrlWithProtocols(value.pwaBaseUrl, HTTP_PROTOCOLS) &&
    isNullableBoundedString(value.hostName, PHONE_REMOTE_LIMITS.name) &&
    (value.notifications === undefined || isPhoneRemoteNotificationConfig(value.notifications))
  );
}

export function isPhoneRemoteDeviceType(value: unknown): value is PhoneRemoteDeviceType {
  return isOneOf(PHONE_REMOTE_DEVICE_TYPES, value);
}

export function isPhoneRemoteDevicePersistence(value: unknown): value is PhoneRemoteDevicePersistence {
  return isOneOf(PHONE_REMOTE_DEVICE_PERSISTENCES, value);
}

export function isPhoneRemotePendingPairingApproval(value: unknown): value is PhoneRemotePendingPairingApproval {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.requestId) &&
    isBoundedString(value.deviceName, PHONE_REMOTE_LIMITS.name) &&
    value.deviceName.length > 0 &&
    isPhoneRemoteDeviceType(value.deviceType) &&
    isBoundedString(value.clientOs, PHONE_REMOTE_LIMITS.agent) &&
    value.clientOs.length > 0 &&
    isBoundedString(value.fingerprint, 32) &&
    value.fingerprint.length > 0 &&
    isTimestamp(value.expiresAt)
  );
}

export function isPhoneRemoteDevice(value: unknown): value is PhoneRemoteDevice {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.id) &&
    isBoundedString(value.name, PHONE_REMOTE_LIMITS.name) &&
    value.name.length > 0 &&
    isNullableBoundedString(value.agent, PHONE_REMOTE_LIMITS.agent) &&
    isTimestamp(value.pairedAt) &&
    isNullableTimestamp(value.lastSeenAt) &&
    isBoolean(value.connected) &&
    (value.lastRoute === null || isOneOf(PHONE_REMOTE_DEVICE_ROUTES, value.lastRoute)) &&
    (value.deviceType === undefined || isPhoneRemoteDeviceType(value.deviceType)) &&
    (value.persistence === undefined || isPhoneRemoteDevicePersistence(value.persistence))
  );
}

export function isPhoneRemotePairingSession(value: unknown): value is PhoneRemotePairingSession {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.sessionId) &&
    isBoundedString(value.pairingCode, PHONE_REMOTE_LIMITS.pairingCode) &&
    value.pairingCode.length > 0 &&
    isUrlWithProtocols(value.qrUrl, HTTP_PROTOCOLS) &&
    isTimestamp(value.expiresAt) &&
    isNullableUrlWithProtocols(value.lanUrl, RELAY_PROTOCOLS) &&
    isNullableUrlWithProtocols(value.relayUrl, RELAY_PROTOCOLS)
  );
}

export function isPhoneRemoteStatus(value: unknown): value is PhoneRemoteStatus {
  if (!isDynamicRecord(value) || hasForbiddenSecretKey(value)) return false;
  return (
    isPhoneRemoteConfig(value.config) &&
    isPhoneRemoteRelayState(value.relayState) &&
    isNullableBoundedString(value.relayError, PHONE_REMOTE_LIMITS.error) &&
    isNullableUrlWithProtocols(value.lanUrl, RELAY_PROTOCOLS) &&
    isNullableBoundedString(value.hostId, 128) &&
    isNullableBoundedString(value.keyFingerprint, 128) &&
    (value.pairing === null || isPhoneRemotePairingSession(value.pairing)) &&
    (value.pendingPairingApproval === undefined ||
      value.pendingPairingApproval === null ||
      isPhoneRemotePendingPairingApproval(value.pendingPairingApproval)) &&
    Array.isArray(value.devices) &&
    value.devices.length <= PHONE_REMOTE_LIMITS.devices &&
    value.devices.every(isPhoneRemoteDevice) &&
    integerInRange(value.activeSessionCount, 0, 1_024)
  );
}

export function isPhoneRemoteTestRelayResult(value: unknown): value is PhoneRemoteTestRelayResult {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.ok) &&
    (value.latencyMs === null ||
      (typeof value.latencyMs === "number" && Number.isFinite(value.latencyMs) && value.latencyMs >= 0)) &&
    isNullableBoundedString(value.node, PHONE_REMOTE_LIMITS.name) &&
    isNullableBoundedString(value.error, PHONE_REMOTE_LIMITS.error)
  );
}

export function decodePhoneRemoteConfig(value: unknown): PhoneRemoteConfig {
  if (!isPhoneRemoteConfig(value)) throw new Error("Invalid phone remote config.");
  return value;
}

export function decodePhoneRemoteDevice(value: unknown): PhoneRemoteDevice {
  if (!isPhoneRemoteDevice(value)) throw new Error("Invalid phone remote device.");
  return value;
}

export function decodePhoneRemoteDevices(value: unknown): PhoneRemoteDevice[] {
  if (!Array.isArray(value) || value.length > PHONE_REMOTE_LIMITS.devices || !value.every(isPhoneRemoteDevice)) {
    throw new Error("Invalid phone remote device list.");
  }
  return value;
}

export function decodePhoneRemotePairingSession(value: unknown): PhoneRemotePairingSession {
  if (!isPhoneRemotePairingSession(value)) throw new Error("Invalid phone remote pairing session.");
  return value;
}

export function decodePhoneRemoteStatus(value: unknown): PhoneRemoteStatus {
  if (!isPhoneRemoteStatus(value)) throw new Error("Invalid phone remote status.");
  return value;
}

export function decodePhoneRemoteTestRelayResult(value: unknown): PhoneRemoteTestRelayResult {
  if (!isPhoneRemoteTestRelayResult(value)) throw new Error("Invalid phone remote relay test result.");
  return value;
}

export function isPhoneRemoteTestNotificationResult(value: unknown): value is PhoneRemoteTestNotificationResult {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.ok) &&
    Array.isArray(value.deliveredChannels) &&
    value.deliveredChannels.length <= PHONE_REMOTE_LIMITS.channels &&
    value.deliveredChannels.every((entry) => isBoundedString(entry, PHONE_REMOTE_LIMITS.name)) &&
    isNullableBoundedString(value.error, PHONE_REMOTE_LIMITS.error)
  );
}

export function decodePhoneRemoteTestNotificationResult(value: unknown): PhoneRemoteTestNotificationResult {
  if (!isPhoneRemoteTestNotificationResult(value)) {
    throw new Error("Invalid phone remote test notification result.");
  }
  return value;
}

function decodeOptionalNullableUrl(
  value: unknown,
  protocols: ReadonlySet<string>,
  label: string,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isString(value)) throw new Error(`Invalid ${label}.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (!isUrlWithProtocols(trimmed, protocols)) throw new Error(`Invalid ${label}.`);
  return trimmed;
}

export function decodeSavePhoneRemoteConfigInput(value: unknown): SavePhoneRemoteConfigInput {
  if (!isDynamicRecord(value)) throw new Error("Invalid phone remote config input.");
  const relayUrl = decodeOptionalNullableUrl(value.relayUrl, RELAY_PROTOCOLS, "relayUrl");
  const pwaBaseUrl = decodeOptionalNullableUrl(value.pwaBaseUrl, HTTP_PROTOCOLS, "pwaBaseUrl");

  let relaySecret: string | null | undefined;
  if (value.relaySecret !== undefined) {
    if (value.relaySecret === null) {
      relaySecret = null;
    } else if (isBoundedString(value.relaySecret, PHONE_REMOTE_LIMITS.secret)) {
      const trimmed = value.relaySecret.trim();
      relaySecret = trimmed.length === 0 ? null : trimmed;
    } else {
      throw new Error("Invalid relaySecret.");
    }
  }

  let lanEnabled: boolean | undefined;
  if (value.lanEnabled !== undefined) {
    if (!isBoolean(value.lanEnabled)) throw new Error("Invalid lanEnabled.");
    lanEnabled = value.lanEnabled;
  }

  let lanPort: number | undefined;
  if (value.lanPort !== undefined) {
    if (!isValidLanPort(value.lanPort)) throw new Error("Invalid lanPort.");
    lanPort = value.lanPort;
  }

  let hostName: string | null | undefined;
  if (value.hostName !== undefined) {
    if (value.hostName === null) {
      hostName = null;
    } else if (isBoundedString(value.hostName, PHONE_REMOTE_LIMITS.name)) {
      const trimmed = value.hostName.trim();
      hostName = trimmed.length === 0 ? null : trimmed;
    } else {
      throw new Error("Invalid hostName.");
    }
  }

  let notifications: SavePhoneRemoteNotificationConfigInput | undefined;
  if (value.notifications !== undefined) {
    if (!isDynamicRecord(value.notifications)) throw new Error("Invalid notifications config.");
    const rawNotif = value.notifications;
    let enabled: boolean | undefined;
    if (rawNotif.enabled !== undefined) {
      if (!isBoolean(rawNotif.enabled)) throw new Error("Invalid notifications.enabled.");
      enabled = rawNotif.enabled;
    }
    let desktopQuietWindowSec: number | undefined;
    if (rawNotif.desktopQuietWindowSec !== undefined) {
      if (!integerInRange(rawNotif.desktopQuietWindowSec, 0, 600)) {
        throw new Error("Invalid notifications.desktopQuietWindowSec.");
      }
      desktopQuietWindowSec = rawNotif.desktopQuietWindowSec;
    }
    const ntfyUrl = decodeOptionalNullableUrl(rawNotif.ntfyUrl, HTTP_PROTOCOLS, "notifications.ntfyUrl");
    const barkUrl = decodeOptionalNullableUrl(rawNotif.barkUrl, HTTP_PROTOCOLS, "notifications.barkUrl");
    let ntfyToken: string | null | undefined;
    if (rawNotif.ntfyToken !== undefined) {
      if (rawNotif.ntfyToken === null) {
        ntfyToken = null;
      } else if (isBoundedString(rawNotif.ntfyToken, PHONE_REMOTE_LIMITS.secret)) {
        const trimmed = rawNotif.ntfyToken.trim();
        ntfyToken = trimmed.length === 0 ? null : trimmed;
      } else {
        throw new Error("Invalid notifications.ntfyToken.");
      }
    }
    let imFallbackEnabled: boolean | undefined;
    if (rawNotif.imFallbackEnabled !== undefined) {
      if (!isBoolean(rawNotif.imFallbackEnabled)) throw new Error("Invalid notifications.imFallbackEnabled.");
      imFallbackEnabled = rawNotif.imFallbackEnabled;
    }
    notifications = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(desktopQuietWindowSec !== undefined ? { desktopQuietWindowSec } : {}),
      ...(ntfyUrl !== undefined ? { ntfyUrl } : {}),
      ...(ntfyToken !== undefined ? { ntfyToken } : {}),
      ...(barkUrl !== undefined ? { barkUrl } : {}),
      ...(imFallbackEnabled !== undefined ? { imFallbackEnabled } : {}),
    };
  }

  return {
    ...(relayUrl !== undefined ? { relayUrl } : {}),
    ...(relaySecret !== undefined ? { relaySecret } : {}),
    ...(lanEnabled !== undefined ? { lanEnabled } : {}),
    ...(lanPort !== undefined ? { lanPort } : {}),
    ...(pwaBaseUrl !== undefined ? { pwaBaseUrl } : {}),
    ...(hostName !== undefined ? { hostName } : {}),
    ...(notifications !== undefined ? { notifications } : {}),
  };
}

export function decodeSetPhoneRemoteEnabledInput(value: unknown): SetPhoneRemoteEnabledInput {
  if (!isDynamicRecord(value) || !isBoolean(value.enabled)) {
    throw new Error("Invalid phone remote enabled input.");
  }
  return { enabled: value.enabled };
}

export function decodePhoneRemoteTestRelayInput(value: unknown): PhoneRemoteTestRelayInput {
  if (!isDynamicRecord(value) || !isString(value.relayUrl)) {
    throw new Error("Invalid relay test input.");
  }
  const relayUrl = value.relayUrl.trim();
  if (!isUrlWithProtocols(relayUrl, RELAY_PROTOCOLS)) {
    throw new Error("Invalid relayUrl.");
  }
  if (value.relaySecret === undefined) {
    return { relayUrl };
  }
  if (value.relaySecret === null) {
    return { relayUrl, relaySecret: null };
  }
  if (!isBoundedString(value.relaySecret, PHONE_REMOTE_LIMITS.secret)) {
    throw new Error("Invalid relaySecret.");
  }
  const trimmedSecret = value.relaySecret.trim();
  return { relayUrl, relaySecret: trimmedSecret.length === 0 ? null : trimmedSecret };
}

export function decodeRevokePhoneRemoteDeviceInput(value: unknown): RevokePhoneRemoteDeviceInput {
  if (!isDynamicRecord(value) || !isIdentifier(value.deviceId)) {
    throw new Error("Invalid revoke device input.");
  }
  return { deviceId: value.deviceId };
}

export function decodePhoneRemotePairingApprovalDecisionInput(value: unknown): PhoneRemotePairingApprovalDecisionInput {
  if (!isDynamicRecord(value) || !isIdentifier(value.requestId)) {
    throw new Error("Invalid pairing approval decision input.");
  }
  return { requestId: value.requestId };
}
