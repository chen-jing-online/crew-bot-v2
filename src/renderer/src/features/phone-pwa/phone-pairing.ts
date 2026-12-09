import type { PhoneRemoteDevicePersistence, PhoneRemoteDeviceType } from "@crewbot/contracts/ipc";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import {
  type Bytes,
  CREWBOT_MOBILE_AGENT,
  type DuplexStream,
  formatPairingCode,
  formatSasFingerprint,
  fromB64u,
  normalizePairingCode,
  normalizeRelayPhoneUrl,
  type OpenDuplexStreamOptions,
  PAIRING_CODE_ALPHABET,
  type PairingFragmentPayload,
  RelayLink,
  type RelayLinkOptions,
  sha256,
  shortCodeLookupHash,
  shortCodePairingToken,
} from "@crewbot/phone-e2e";
import { decodePairedHostCredentials, detectClientOs, type PairedHostCredentials } from "./phone-credentials";

export const PHONE_LAN_PROBE_TIMEOUT_MS = 1_500;
export const SHORT_PAIRING_CODE_LENGTH = 6;
export const PAIR_LOOKUP_TIMEOUT_MS = 10_000;

export interface RelayLinkLike {
  readonly state: RelayLink["state"];
  readonly handshakeHash?: Bytes | null;
  subscribe(listener: Parameters<RelayLink["subscribe"]>[0]): () => void;
  connect(): Promise<void>;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  openDuplexStream?(path: string, options?: OpenDuplexStreamOptions): Promise<DuplexStream>;
  reconnectNow(): Promise<void>;
  close(): void;
}

export type RelayLinkFactory = (options: RelayLinkOptions) => RelayLinkLike;

export interface LanHostInfo {
  ok: true;
  hostId: string;
  hostName: string;
  remoteStatic: string;
  relayUrl: string;
  lanUrl: string;
}

export type PairErrorKind = "expired" | "invalid" | "unreachable" | "failed" | "rejected" | "timeout" | "rate_limited";

export class PhonePairError extends Error {
  readonly kind: PairErrorKind;
  readonly status?: number;

  constructor(kind: PairErrorKind, message: string, status?: number) {
    super(message);
    this.name = "PhonePairError";
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

export function normalizeShortCode(input: string): string | null {
  const fromPackage = normalizePairingCode(input);
  if (fromPackage) return fromPackage;
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length !== SHORT_PAIRING_CODE_LENGTH) return null;
  for (const char of cleaned) {
    if (!PAIRING_CODE_ALPHABET.includes(char)) return null;
  }
  return cleaned;
}

export function formatShortCodeInput(input: string): string {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length <= SHORT_PAIRING_CODE_LENGTH) {
    if (cleaned.length <= 3) return cleaned;
    return `${cleaned.slice(0, 3)}-${cleaned.slice(3, SHORT_PAIRING_CODE_LENGTH)}`;
  }
  return formatPairingCode(cleaned);
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower === "[::1]";
}

/**
 * Resolves a user-entered relay address to its HTTPS lookup origin and WSS phone endpoint.
 * Non-loopback plaintext HTTP/WS origins are rejected so browser sessions stay strictly encrypted.
 */
export function normalizeRelayEndpoints(rawUrl: string): { httpOrigin: string; relayWsUrl: string } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (!parsed.host) return null;

  let httpProtocol: "https:" | "http:";
  if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
    httpProtocol = "https:";
  } else if ((parsed.protocol === "http:" || parsed.protocol === "ws:") && isLoopbackHostname(parsed.hostname)) {
    httpProtocol = "http:";
  } else {
    return null;
  }

  const httpOrigin = `${httpProtocol}//${parsed.host}`;
  const wsSeed = `${httpProtocol === "https:" ? "wss:" : "ws:"}//${parsed.host}${parsed.pathname}`;
  try {
    return {
      httpOrigin,
      relayWsUrl: normalizeRelayPhoneUrl(wsSeed),
    };
  } catch {
    return null;
  }
}

export async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const upstream = init.signal;
  const abortFromUpstream = () => controller.abort(upstream?.reason);
  if (upstream) {
    if (upstream.aborted) {
      controller.abort(upstream.reason);
    } else {
      upstream.addEventListener("abort", abortFromUpstream, { once: true });
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);
  try {
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener("abort", abortFromUpstream);
  }
}

/** Browser PWA does not probe plaintext LAN HTTP endpoints; returns `null`. */
export function fetchLanHostInfo(
  _baseUrl: string,
  _options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<LanHostInfo | null> {
  return Promise.resolve(null);
}

async function parsePairHttpResponse(
  response: Response,
  fallback?: Partial<
    Pick<
      PairedHostCredentials,
      "hostId" | "hostName" | "remoteStatic" | "relayUrl" | "lanUrl" | "deviceType" | "persistence"
    >
  >,
): Promise<PairedHostCredentials> {
  const body = await response.json().catch(() => null);
  const errorCode = isDynamicRecord(body) && isString(body.error) ? body.error : null;

  if (response.status === 410 || errorCode === "pairing_expired") {
    throw new PhonePairError("expired", errorCode ?? "pairing_expired", response.status);
  }
  if (response.status === 401 || errorCode === "pairing_invalid") {
    throw new PhonePairError("invalid", errorCode ?? "pairing_invalid", response.status);
  }
  if (response.status === 403 || errorCode === "pairing_rejected") {
    throw new PhonePairError("rejected", errorCode ?? "pairing_rejected", response.status);
  }
  if (response.status === 408 || errorCode === "pairing_approval_timeout" || errorCode === "pairing_cancelled") {
    throw new PhonePairError("timeout", errorCode ?? "pairing_approval_timeout", response.status);
  }
  if (response.status === 429 || errorCode === "rate_limited") {
    throw new PhonePairError("rate_limited", errorCode ?? "rate_limited", response.status);
  }
  if (!response.ok) {
    throw new PhonePairError("failed", errorCode ?? `HTTP ${response.status}`, response.status);
  }

  const credentials = decodePairedHostCredentials(body, fallback);
  if (!credentials) {
    throw new PhonePairError("failed", "invalid_pair_response", response.status);
  }
  return credentials;
}

/** Redeems a `#pair=...` payload strictly over the outbound Noise IKpsk2 E2EE `RelayLink`. */
export async function redeemPairingPayload(
  payload: PairingFragmentPayload,
  options: {
    deviceName: string;
    deviceType?: PhoneRemoteDeviceType;
    persistence?: PhoneRemoteDevicePersistence;
    clientOs?: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    createRelayLink?: RelayLinkFactory;
    lanTimeoutMs?: number;
  },
): Promise<PairedHostCredentials> {
  if (!payload.relayUrl || payload.relayUrl.trim().length === 0) {
    throw new PhonePairError("unreachable", "Relay URL is required for encrypted mobile pairing");
  }
  const createRelayLink = options.createRelayLink ?? ((opts: RelayLinkOptions) => new RelayLink(opts));
  const deviceType: PhoneRemoteDeviceType = options.deviceType ?? "browser";
  const clientOs = options.clientOs ?? detectClientOs();
  const requestBody = JSON.stringify({
    credential: payload.credential,
    deviceName: options.deviceName.trim() || "Web Browser",
    deviceType,
    ...(options.persistence ? { persistence: options.persistence } : {}),
    clientOs,
    agent: CREWBOT_MOBILE_AGENT,
  });
  const fallback = {
    hostId: payload.hostId,
    ...(payload.hostName ? { hostName: payload.hostName } : {}),
    remoteStatic: payload.remoteStatic,
    relayUrl: payload.relayUrl,
    ...(payload.lanUrl ? { lanUrl: payload.lanUrl } : {}),
    deviceType,
    ...(options.persistence ? { persistence: options.persistence } : {}),
  };

  const link = createRelayLink({
    relayUrl: payload.relayUrl,
    hostId: payload.hostId,
    remoteStatic: payload.remoteStatic,
    token: payload.credential,
    agent: CREWBOT_MOBILE_AGENT,
    autoReconnect: false,
  });
  const onAbort = () => link.close();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await link.connect();
    const response = await link.fetch("/api/phone-remote/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: requestBody,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return await parsePairHttpResponse(response, fallback);
  } catch (error) {
    if (error instanceof PhonePairError) throw error;
    throw new PhonePairError("unreachable", error instanceof Error ? error.message : "Relay pairing failed");
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    link.close();
  }
}

export interface ShortCodeApprovalInfo {
  readonly hostId: string;
  readonly hostName: string;
  readonly fingerprint: string;
}

export interface RedeemShortCodeViaRelayOptions {
  relayBaseUrl: string;
  shortCode: string;
  deviceName: string;
  deviceType?: PhoneRemoteDeviceType;
  persistence?: PhoneRemoteDevicePersistence;
  clientOs?: string;
  fetchImpl?: typeof fetch;
  createRelayLink?: RelayLinkFactory;
  lookupTimeoutMs?: number;
  signal?: AbortSignal;
  onWaitingForApproval?: (info: ShortCodeApprovalInfo) => void;
}

/**
 * Redeems a 6-character pairing code via relay public lookup (`POST /api/phone-remote/pair-lookup`)
 * followed by a Noise IKpsk2 `RelayLink` handshake and explicit desktop SAS fingerprint approval.
 */
export async function redeemShortCodeViaRelay(options: RedeemShortCodeViaRelayOptions): Promise<PairedHostCredentials> {
  const normalizedCode = normalizeShortCode(options.shortCode);
  if (!normalizedCode) {
    throw new PhonePairError("invalid", "invalid_short_code");
  }

  const endpoints = normalizeRelayEndpoints(options.relayBaseUrl);
  if (!endpoints) {
    throw new PhonePairError("unreachable", "Invalid relay URL");
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const codeHash = await shortCodeLookupHash(normalizedCode);

  let lookupRes: Response;
  try {
    lookupRes = await fetchWithTimeout(
      fetchImpl,
      `${endpoints.httpOrigin}/api/phone-remote/pair-lookup`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ codeHash }),
        ...(options.signal ? { signal: options.signal } : {}),
      },
      options.lookupTimeoutMs ?? PAIR_LOOKUP_TIMEOUT_MS,
    );
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
    throw new PhonePairError("unreachable", error instanceof Error ? error.message : "Relay lookup failed");
  }

  if (lookupRes.status === 429) {
    throw new PhonePairError("rate_limited", "rate_limited", 429);
  }
  if (lookupRes.status === 404) {
    throw new PhonePairError("invalid", "not_found", 404);
  }
  if (lookupRes.status === 410) {
    throw new PhonePairError("expired", "pairing_expired", 410);
  }
  if (!lookupRes.ok) {
    throw new PhonePairError("failed", `HTTP ${lookupRes.status}`, lookupRes.status);
  }

  const lookupBody = await lookupRes.json().catch(() => null);
  const hostId = isDynamicRecord(lookupBody) && isString(lookupBody.hostId) ? lookupBody.hostId.trim() : "";
  const hostName =
    (isDynamicRecord(lookupBody) && isString(lookupBody.hostName) ? lookupBody.hostName.trim() : "") || "crew bot";
  const remoteStatic =
    isDynamicRecord(lookupBody) && isString(lookupBody.remoteStatic) ? lookupBody.remoteStatic.trim() : "";
  const expiresAt =
    isDynamicRecord(lookupBody) && typeof lookupBody.expiresAt === "number" ? lookupBody.expiresAt : null;

  if (!hostId || !remoteStatic) {
    throw new PhonePairError("failed", "invalid_lookup_response", lookupRes.status);
  }
  if (expiresAt !== null && expiresAt <= Date.now()) {
    throw new PhonePairError("expired", "pairing_expired", 410);
  }

  const deviceType: PhoneRemoteDeviceType = options.deviceType ?? "browser";
  const persistence: PhoneRemoteDevicePersistence = options.persistence ?? "temporary";
  const clientOs = options.clientOs ?? detectClientOs();
  const createRelayLink = options.createRelayLink ?? ((opts: RelayLinkOptions) => new RelayLink(opts));

  const link = createRelayLink({
    relayUrl: endpoints.relayWsUrl,
    hostId,
    remoteStatic,
    token: shortCodePairingToken(normalizedCode),
    agent: CREWBOT_MOBILE_AGENT,
    autoReconnect: false,
  });

  const onAbort = () => link.close();
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    await link.connect();
    if (options.signal?.aborted) {
      throw new DOMException("Pairing cancelled", "AbortError");
    }

    const handshakeHash = link.handshakeHash ?? null;
    const fingerprint = handshakeHash
      ? formatSasFingerprint(handshakeHash)
      : formatSasFingerprint(await sha256(fromB64u(remoteStatic) ?? new Uint8Array(4)));

    options.onWaitingForApproval?.({ hostId, hostName, fingerprint });

    const response = await link.fetch("/api/phone-remote/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        shortCode: normalizedCode,
        deviceName: options.deviceName.trim() || "Web Browser",
        deviceType,
        persistence,
        clientOs,
        agent: CREWBOT_MOBILE_AGENT,
      }),
      ...(options.signal ? { signal: options.signal } : {}),
    });

    return await parsePairHttpResponse(response, {
      hostId,
      hostName,
      remoteStatic,
      relayUrl: endpoints.relayWsUrl,
      deviceType,
      persistence,
    });
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
    if (error instanceof PhonePairError) throw error;
    throw new PhonePairError("unreachable", error instanceof Error ? error.message : "Relay pairing failed");
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    link.close();
  }
}

/** Plaintext LAN short-code pairing is disabled on the browser PWA surface. */
export async function redeemShortCode(_options: {
  lanUrl: string;
  shortCode: string;
  deviceName: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<PairedHostCredentials> {
  throw new PhonePairError("unreachable", "LAN plaintext pairing is disabled");
}
