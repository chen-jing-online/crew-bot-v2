import {
  isPhoneRemoteDevicePersistence,
  isPhoneRemoteDeviceType,
  type PhoneRemoteDevicePersistence,
  type PhoneRemoteDeviceType,
} from "@crewbot/contracts/ipc";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { type PairingFragmentPayload, parsePairingFragment } from "@crewbot/phone-e2e";

export const PHONE_CREDENTIALS_STORAGE_KEY = "crewbot.phone-pwa.credentials.v1";
export const WEB_HOSTS_STORAGE_KEY = "crewbot.web-client.hosts.v2";
export const WEB_SESSION_HOSTS_STORAGE_KEY = "crewbot.web-client.session-hosts.v2";

export interface PairedHostCredentials {
  deviceId: string;
  deviceToken: string;
  hostId: string;
  hostName: string;
  remoteStatic: string;
  relayUrl: string;
  lanUrl?: string;
  serverId: string;
  ownerAccountId: string;
  pairedAt: number;
  deviceType?: PhoneRemoteDeviceType;
  persistence?: PhoneRemoteDevicePersistence;
}

export type CredentialStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface CredentialStoreTargets {
  localStorage?: CredentialStorage | null;
  sessionStorage?: CredentialStorage | null;
}

export interface StoredHostsState {
  hosts: PairedHostCredentials[];
  activeHostId: string | null;
  activeHost: PairedHostCredentials | null;
}

interface StoredHostsEnvelope {
  version: 2;
  activeHostId: string | null;
  updatedAt: number;
  hosts: PairedHostCredentials[];
}

let lastEnvelopeTimestamp = 0;

function nextEnvelopeTimestamp(): number {
  const now = Date.now();
  lastEnvelopeTimestamp = Math.max(now, lastEnvelopeTimestamp + 1);
  return lastEnvelopeTimestamp;
}

function resolveLocalStorage(storage?: CredentialStorage | null): CredentialStorage | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function resolveSessionStorage(storage?: CredentialStorage | null): CredentialStorage | null {
  if (storage !== undefined) return storage;
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function normalizeLanBaseUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

function isValidUrl(value: string, allowedProtocols: ReadonlySet<string>): boolean {
  try {
    const parsed = new URL(value);
    return allowedProtocols.has(parsed.protocol) && parsed.host.length > 0;
  } catch {
    return false;
  }
}

const RELAY_PROTOCOLS = new Set(["ws:", "wss:", "http:", "https:"]);
const HTTP_PROTOCOLS = new Set(["http:", "https:"]);

export function decodePairedHostCredentials(
  value: unknown,
  fallback?: Partial<
    Pick<
      PairedHostCredentials,
      "hostId" | "hostName" | "remoteStatic" | "relayUrl" | "lanUrl" | "deviceType" | "persistence"
    >
  >,
): PairedHostCredentials | null {
  if (!isDynamicRecord(value)) return null;
  const deviceId = isString(value.deviceId) ? value.deviceId.trim() : "";
  const deviceToken = isString(value.deviceToken) ? value.deviceToken.trim() : "";
  const hostId = (isString(value.hostId) ? value.hostId : (fallback?.hostId ?? "")).trim();
  const hostName = (isString(value.hostName) ? value.hostName : (fallback?.hostName ?? "")).trim() || "crew bot";
  const remoteStatic = (isString(value.remoteStatic) ? value.remoteStatic : (fallback?.remoteStatic ?? "")).trim();
  const relayUrl = (isString(value.relayUrl) ? value.relayUrl : (fallback?.relayUrl ?? "")).trim();
  const rawLanUrl = isString(value.lanUrl) ? value.lanUrl.trim() : (fallback?.lanUrl?.trim() ?? "");
  const serverId = (isString(value.serverId) ? value.serverId : hostId).trim();
  const ownerAccountId = (isString(value.ownerAccountId) ? value.ownerAccountId : "").trim();
  const pairedAt = typeof value.pairedAt === "number" && Number.isFinite(value.pairedAt) ? value.pairedAt : Date.now();

  const deviceType = isPhoneRemoteDeviceType(value.deviceType) ? value.deviceType : fallback?.deviceType;
  const persistence = isPhoneRemoteDevicePersistence(value.persistence) ? value.persistence : fallback?.persistence;

  if (!deviceId || !deviceToken || !hostId || !remoteStatic || !serverId) return null;
  if (relayUrl && !isValidUrl(relayUrl, RELAY_PROTOCOLS)) return null;
  const normalizedLanUrl = rawLanUrl ? normalizeLanBaseUrl(rawLanUrl) : null;
  if (rawLanUrl && (!normalizedLanUrl || !isValidUrl(normalizedLanUrl, HTTP_PROTOCOLS))) return null;
  if (!relayUrl && !normalizedLanUrl) return null;

  return {
    deviceId,
    deviceToken,
    hostId,
    hostName,
    remoteStatic,
    relayUrl,
    ...(normalizedLanUrl ? { lanUrl: normalizedLanUrl } : {}),
    serverId,
    ownerAccountId: ownerAccountId || `phone:${deviceId}`,
    pairedAt,
    ...(deviceType ? { deviceType } : {}),
    ...(persistence ? { persistence } : {}),
  };
}

function decodeEnvelope(raw: string | null): StoredHostsEnvelope | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isDynamicRecord(parsed) || !Array.isArray(parsed.hosts)) return null;

  const hostsById = new Map<string, PairedHostCredentials>();
  for (const item of parsed.hosts) {
    const decoded = decodePairedHostCredentials(item);
    if (decoded) {
      hostsById.set(decoded.hostId, decoded);
    }
  }
  const hosts = [...hostsById.values()];
  const rawActiveId = isString(parsed.activeHostId) ? parsed.activeHostId.trim() : "";
  const activeHostId = rawActiveId && hostsById.has(rawActiveId) ? rawActiveId : null;
  const updatedAt = typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0;

  return {
    version: 2,
    activeHostId,
    updatedAt,
    hosts,
  };
}

function writeEnvelope(storage: CredentialStorage | null, key: string, envelope: StoredHostsEnvelope): void {
  if (!storage) return;
  try {
    if (envelope.hosts.length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(envelope));
    }
  } catch {
    // Ignore storage quota / private-mode write failures; the in-memory session stays active.
  }
}

function readLocalEnvelopeWithMigration(localStore: CredentialStorage | null): StoredHostsEnvelope | null {
  if (!localStore) return null;
  let v2Raw: string | null = null;
  try {
    v2Raw = localStore.getItem(WEB_HOSTS_STORAGE_KEY);
  } catch {
    return null;
  }
  if (v2Raw !== null) {
    return decodeEnvelope(v2Raw);
  }

  let legacyRaw: string | null = null;
  try {
    legacyRaw = localStore.getItem(PHONE_CREDENTIALS_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!legacyRaw) return null;

  let legacyParsed: unknown;
  try {
    legacyParsed = JSON.parse(legacyRaw);
  } catch {
    return null;
  }
  const legacy = decodePairedHostCredentials(legacyParsed);
  if (!legacy) return null;

  const migrated: StoredHostsEnvelope = {
    version: 2,
    activeHostId: legacy.hostId,
    updatedAt: legacy.pairedAt,
    hosts: [legacy],
  };
  writeEnvelope(localStore, WEB_HOSTS_STORAGE_KEY, migrated);
  try {
    localStore.removeItem(PHONE_CREDENTIALS_STORAGE_KEY);
  } catch {
    // Ignore cleanup errors after migrating v1 credentials.
  }
  return migrated;
}

function readSessionEnvelope(sessionStore: CredentialStorage | null): StoredHostsEnvelope | null {
  if (!sessionStore) return null;
  try {
    return decodeEnvelope(sessionStore.getItem(WEB_SESSION_HOSTS_STORAGE_KEY));
  } catch {
    return null;
  }
}

function upsertHostInList(
  hosts: readonly PairedHostCredentials[],
  next: PairedHostCredentials,
): PairedHostCredentials[] {
  const filtered = hosts.filter((entry) => entry.hostId !== next.hostId);
  return [...filtered, next];
}

function mergeHostStates(
  localEnvelope: StoredHostsEnvelope | null,
  sessionEnvelope: StoredHostsEnvelope | null,
): StoredHostsState {
  const byId = new Map<string, PairedHostCredentials>();
  for (const host of localEnvelope?.hosts ?? []) {
    byId.set(host.hostId, host);
  }
  for (const host of sessionEnvelope?.hosts ?? []) {
    byId.set(host.hostId, host);
  }

  const hosts = [...byId.values()];
  if (hosts.length === 0) {
    return { hosts: [], activeHostId: null, activeHost: null };
  }

  const sessionCandidate =
    sessionEnvelope?.activeHostId && byId.has(sessionEnvelope.activeHostId) ? sessionEnvelope.activeHostId : null;
  const localCandidate =
    localEnvelope?.activeHostId && byId.has(localEnvelope.activeHostId) ? localEnvelope.activeHostId : null;

  let activeHostId: string | null = null;
  if (sessionCandidate && localCandidate) {
    activeHostId =
      (sessionEnvelope?.updatedAt ?? 0) >= (localEnvelope?.updatedAt ?? 0) ? sessionCandidate : localCandidate;
  } else {
    activeHostId = sessionCandidate ?? localCandidate ?? hosts[0]?.hostId ?? null;
  }

  const activeHost = activeHostId ? (byId.get(activeHostId) ?? hosts[0] ?? null) : null;
  return {
    hosts,
    activeHostId: activeHost?.hostId ?? null,
    activeHost,
  };
}

/**
 * Reads all paired hosts across persistent `localStorage` (`crewbot.web-client.hosts.v2`)
 * and temporary `sessionStorage` (`crewbot.web-client.session-hosts.v2`), automatically migrating
 * legacy single-host `crewbot.phone-pwa.credentials.v1` entries on first read.
 */
export function readStoredHostsState(targets?: CredentialStoreTargets): StoredHostsState {
  const localStore = resolveLocalStorage(targets?.localStorage);
  const sessionStore = resolveSessionStorage(targets?.sessionStorage);
  const localEnvelope = readLocalEnvelopeWithMigration(localStore);
  const sessionEnvelope = readSessionEnvelope(sessionStore);
  return mergeHostStates(localEnvelope, sessionEnvelope);
}

/**
 * Saves credentials for a paired host and makes it the active host.
 * Temporary devices (`persistence === "temporary"`) are stored exclusively in `sessionStorage`
 * and never write to `localStorage`.
 */
export function saveStoredHostCredentials(
  credentials: PairedHostCredentials,
  targets?: CredentialStoreTargets,
): StoredHostsState {
  const localStore = resolveLocalStorage(targets?.localStorage);
  const sessionStore = resolveSessionStorage(targets?.sessionStorage);
  const stamp = nextEnvelopeTimestamp();

  if (credentials.persistence === "temporary") {
    const existingSession = readSessionEnvelope(sessionStore);
    const nextSession: StoredHostsEnvelope = {
      version: 2,
      activeHostId: credentials.hostId,
      updatedAt: stamp,
      hosts: upsertHostInList(existingSession?.hosts ?? [], credentials),
    };
    writeEnvelope(sessionStore, WEB_SESSION_HOSTS_STORAGE_KEY, nextSession);

    const existingLocal = readLocalEnvelopeWithMigration(localStore);
    if (existingLocal?.hosts.some((host) => host.hostId === credentials.hostId)) {
      const remainingLocal = existingLocal.hosts.filter((host) => host.hostId !== credentials.hostId);
      const nextLocal: StoredHostsEnvelope = {
        version: 2,
        activeHostId:
          existingLocal.activeHostId === credentials.hostId
            ? (remainingLocal[0]?.hostId ?? null)
            : existingLocal.activeHostId,
        updatedAt: existingLocal.updatedAt,
        hosts: remainingLocal,
      };
      writeEnvelope(localStore, WEB_HOSTS_STORAGE_KEY, nextLocal);
    }

    return readStoredHostsState(targets);
  }

  const existingLocal = readLocalEnvelopeWithMigration(localStore);
  const nextLocal: StoredHostsEnvelope = {
    version: 2,
    activeHostId: credentials.hostId,
    updatedAt: stamp,
    hosts: upsertHostInList(existingLocal?.hosts ?? [], credentials),
  };
  writeEnvelope(localStore, WEB_HOSTS_STORAGE_KEY, nextLocal);

  const existingSession = readSessionEnvelope(sessionStore);
  if (existingSession) {
    const remainingSession = existingSession.hosts.filter((host) => host.hostId !== credentials.hostId);
    if (remainingSession.length !== existingSession.hosts.length || existingSession.activeHostId !== null) {
      writeEnvelope(sessionStore, WEB_SESSION_HOSTS_STORAGE_KEY, {
        version: 2,
        activeHostId: null,
        updatedAt: existingSession.updatedAt,
        hosts: remainingSession,
      });
    }
  }

  return readStoredHostsState(targets);
}

/** Switches the active host without writing to `localStorage` when selecting a temporary host. */
export function setActiveStoredHostId(hostId: string, targets?: CredentialStoreTargets): StoredHostsState {
  const localStore = resolveLocalStorage(targets?.localStorage);
  const sessionStore = resolveSessionStorage(targets?.sessionStorage);
  const localEnvelope = readLocalEnvelopeWithMigration(localStore);
  const sessionEnvelope = readSessionEnvelope(sessionStore);
  const stamp = nextEnvelopeTimestamp();

  if (sessionEnvelope?.hosts.some((host) => host.hostId === hostId)) {
    const nextStamp = Math.max(stamp, (localEnvelope?.updatedAt ?? 0) + 1);
    writeEnvelope(sessionStore, WEB_SESSION_HOSTS_STORAGE_KEY, {
      ...sessionEnvelope,
      activeHostId: hostId,
      updatedAt: nextStamp,
    });
    return readStoredHostsState(targets);
  }

  if (localEnvelope?.hosts.some((host) => host.hostId === hostId)) {
    const nextStamp = Math.max(stamp, (sessionEnvelope?.updatedAt ?? 0) + 1);
    writeEnvelope(localStore, WEB_HOSTS_STORAGE_KEY, {
      ...localEnvelope,
      activeHostId: hostId,
      updatedAt: nextStamp,
    });
    return readStoredHostsState(targets);
  }

  return mergeHostStates(localEnvelope, sessionEnvelope);
}

/** Removes a single paired host while leaving all other paired hosts intact. */
export function removeStoredHostCredentials(hostId: string, targets?: CredentialStoreTargets): StoredHostsState {
  const localStore = resolveLocalStorage(targets?.localStorage);
  const sessionStore = resolveSessionStorage(targets?.sessionStorage);

  const sessionEnvelope = readSessionEnvelope(sessionStore);
  if (sessionEnvelope?.hosts.some((host) => host.hostId === hostId)) {
    const remaining = sessionEnvelope.hosts.filter((host) => host.hostId !== hostId);
    writeEnvelope(sessionStore, WEB_SESSION_HOSTS_STORAGE_KEY, {
      version: 2,
      activeHostId:
        sessionEnvelope.activeHostId === hostId ? (remaining[0]?.hostId ?? null) : sessionEnvelope.activeHostId,
      updatedAt: nextEnvelopeTimestamp(),
      hosts: remaining,
    });
  }

  const localEnvelope = readLocalEnvelopeWithMigration(localStore);
  if (localEnvelope?.hosts.some((host) => host.hostId === hostId)) {
    const remaining = localEnvelope.hosts.filter((host) => host.hostId !== hostId);
    writeEnvelope(localStore, WEB_HOSTS_STORAGE_KEY, {
      version: 2,
      activeHostId: localEnvelope.activeHostId === hostId ? (remaining[0]?.hostId ?? null) : localEnvelope.activeHostId,
      updatedAt: nextEnvelopeTimestamp(),
      hosts: remaining,
    });
  }

  return readStoredHostsState(targets);
}

export function readStoredCredentials(storage?: CredentialStorage): PairedHostCredentials | null {
  if (storage) {
    return readStoredHostsState({ localStorage: storage, sessionStorage: null }).activeHost;
  }
  return readStoredHostsState().activeHost;
}

export function writeStoredCredentials(credentials: PairedHostCredentials, storage?: CredentialStorage): void {
  if (storage) {
    const existing = readLocalEnvelopeWithMigration(storage);
    writeEnvelope(storage, WEB_HOSTS_STORAGE_KEY, {
      version: 2,
      activeHostId: credentials.hostId,
      updatedAt: nextEnvelopeTimestamp(),
      hosts: upsertHostInList(existing?.hosts ?? [], credentials),
    });
    return;
  }
  saveStoredHostCredentials(credentials);
}

export function clearStoredCredentials(storage?: CredentialStorage): void {
  if (storage) {
    try {
      storage.removeItem(PHONE_CREDENTIALS_STORAGE_KEY);
      storage.removeItem(WEB_HOSTS_STORAGE_KEY);
      storage.removeItem(WEB_SESSION_HOSTS_STORAGE_KEY);
    } catch {
      // Ignore storage errors during credential cleanup.
    }
    return;
  }
  const localStore = resolveLocalStorage();
  const sessionStore = resolveSessionStorage();
  try {
    localStore?.removeItem(PHONE_CREDENTIALS_STORAGE_KEY);
    localStore?.removeItem(WEB_HOSTS_STORAGE_KEY);
  } catch {
    // Ignore storage errors during credential cleanup.
  }
  try {
    sessionStore?.removeItem(WEB_SESSION_HOSTS_STORAGE_KEY);
  } catch {
    // Ignore storage errors during credential cleanup.
  }
}

export interface WindowLocationHistory {
  location: Pick<Location, "hash" | "pathname" | "search">;
  history: Pick<History, "replaceState">;
}

/**
 * Reads `#pair=<base64url>` from the URL hash fragment and immediately scrubs the hash
 * with `history.replaceState` before any network request runs so pairing credentials
 * never remain in the address bar or browser history.
 */
export function extractAndStripPairingFragment(target?: WindowLocationHistory): {
  payload: PairingFragmentPayload | null;
  hadPairParam: boolean;
} {
  const win = target ?? (typeof window !== "undefined" ? window : undefined);
  if (!win) return { payload: null, hadPairParam: false };
  const hash = win.location.hash ?? "";
  if (!hash) return { payload: null, hadPairParam: false };
  const withoutHash = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(withoutHash);
  const hadPairParam = params.has("pair");
  if (!hadPairParam) return { payload: null, hadPairParam: false };

  try {
    win.history.replaceState(null, "", `${win.location.pathname}${win.location.search}`);
  } catch {
    // Some restricted sandboxed origins disallow replaceState; parsing still succeeds.
  }
  const payload = parsePairingFragment(hash);
  return { payload, hadPairParam: true };
}

export type ClientOsLabel = "iOS" | "iPadOS" | "Android" | "Windows" | "ChromeOS" | "macOS" | "Linux" | "Unknown OS";

export function detectClientOs(userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent): ClientOsLabel {
  if (/iPhone/i.test(userAgent)) return "iOS";
  if (/iPad/i.test(userAgent)) return "iPadOS";
  if (/Android/i.test(userAgent)) return "Android";
  if (/Windows/i.test(userAgent)) return "Windows";
  if (/CrOS/i.test(userAgent)) return "ChromeOS";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macOS";
  if (/Linux/i.test(userAgent)) return "Linux";
  return "Unknown OS";
}

function detectBrowserName(userAgent: string): "Edge" | "Opera" | "Firefox" | "Chrome" | "Safari" | null {
  if (/Edg\//i.test(userAgent)) return "Edge";
  if (/OPR\/|Opera/i.test(userAgent)) return "Opera";
  if (/Firefox\//i.test(userAgent)) return "Firefox";
  if (/Chrome\//i.test(userAgent)) return "Chrome";
  if (/Safari\//i.test(userAgent)) return "Safari";
  return null;
}

export function detectClientDeviceType(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): PhoneRemoteDeviceType {
  if (/iPhone|iPad|Android|Mobile/i.test(userAgent)) return "mobile";
  return "browser";
}

export function defaultMobileDeviceName(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): string {
  if (/iPhone/i.test(userAgent)) return "iPhone";
  if (/iPad/i.test(userAgent)) return "iPad";
  if (/Android/i.test(userAgent)) {
    const model = /Android[^;)]*;\s*([^;)]+?)\s*(?:Build\/|\))/i.exec(userAgent)?.[1]?.trim();
    if (model && model.length >= 2 && model.length <= 40 && !/^K$/i.test(model)) return model;
    return "Android Phone";
  }
  if (/Macintosh/i.test(userAgent)) return "Safari Mobile";
  return "Mobile Browser";
}

export function defaultWebDeviceName(userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent): string {
  if (/iPhone|iPad|Android/i.test(userAgent)) {
    return defaultMobileDeviceName(userAgent);
  }
  const browser = detectBrowserName(userAgent);
  const os = detectClientOs(userAgent);
  if (browser && os !== "Unknown OS") return `${browser} on ${os}`;
  if (browser) return `${browser} Browser`;
  if (os !== "Unknown OS") return `${os} Browser`;
  return "Web Browser";
}
