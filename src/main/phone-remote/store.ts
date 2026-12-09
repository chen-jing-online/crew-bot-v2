import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_PHONE_REMOTE_LAN_PORT,
  DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
  type PhoneRemoteConfig,
  type PhoneRemoteDevice,
  type PhoneRemoteDevicePersistence,
  type PhoneRemoteDeviceRoute,
  type PhoneRemoteDeviceType,
  type SavePhoneRemoteConfigInput,
} from "@crewbot/contracts/ipc";
import {
  type Bytes,
  b64u,
  fromB64u,
  generateHostId,
  generatePersistentKeyPair,
  HOST_ID_BYTES,
  importSerializedKeyPair,
  type KeyPair,
  keyFingerprint,
  type SerializedKeyPair,
} from "@crewbot/phone-e2e";

export const MAX_PAIRED_DEVICES = 20;

const IDENTITY_FILE = "identity.json";
const CONFIG_FILE = "config.json";
const DEVICES_FILE = "devices.json";

export interface StoredPhoneRemoteNotifications {
  enabled: boolean;
  desktopQuietWindowSec: number;
  ntfyUrl: string | null;
  ntfyToken: string | null;
  barkUrl: string | null;
  imFallbackEnabled: boolean;
}

export interface StoredPhoneRemoteConfig {
  v: 1;
  enabled: boolean;
  relayUrl: string | null;
  relaySecret: string | null;
  lanEnabled: boolean;
  lanPort: number;
  pwaBaseUrl: string | null;
  hostName: string | null;
  notifications: StoredPhoneRemoteNotifications;
}

export interface StoredPhoneRemoteDevice {
  id: string;
  name: string;
  agent: string | null;
  /** Lowercase hex SHA-256 digest of the device's bearer token; plaintext token is never stored. */
  tokenHash: string;
  pairedAt: string;
  lastSeenAt: string | null;
  lastRoute: PhoneRemoteDeviceRoute | null;
  deviceType?: PhoneRemoteDeviceType;
  persistence?: PhoneRemoteDevicePersistence;
}

/** Losslessly infers a device category for legacy `devices.json` rows that predate `deviceType`. */
export function inferPhoneRemoteDeviceType(name: string, agent: string | null): PhoneRemoteDeviceType {
  const lowerAgent = (agent ?? "").toLowerCase();
  if (lowerAgent.includes("desktop")) return "desktop";
  if (lowerAgent.includes("web") || lowerAgent.includes("browser")) return "browser";
  const lowerName = name.toLowerCase();
  if (/\b(chrome|firefox|edge|safari|browser|brave|opera|arc)\b/i.test(lowerName)) return "browser";
  if (/\b(iphone|ipad|android|pixel|huawei|xiaomi|samsung|oneplus|oppo|vivo|phone|mobile)\b/i.test(lowerName)) {
    return "mobile";
  }
  if (/\b(windows|macos|linux|macbook|imac|thinkpad|desktop)\b/i.test(lowerName)) return "desktop";
  return "mobile";
}

export interface LoadedPhoneRemoteIdentity {
  hostId: Bytes;
  hostIdB64u: string;
  keyPair: KeyPair;
  publicKeyB64u: string;
  keyFingerprint: string;
}

interface StoredIdentityFile {
  v: 1;
  hostId: string;
  keyPair: SerializedKeyPair;
}

interface StoredDevicesFile {
  v: 1;
  devices: StoredPhoneRemoteDevice[];
}

interface JsonRecord {
  readonly [key: string]: unknown;
}

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function sha256HexSync(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeHexEqual(leftHex: string, rightHex: string): boolean {
  const left = Buffer.from(leftHex, "hex");
  const right = Buffer.from(rightHex, "hex");
  return left.length === 32 && left.length === right.length && timingSafeEqual(left, right);
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const tempPath = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(tempPath, payload, { encoding: "utf8", mode: 0o600 });
  try {
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readJsonFile(path: string): Promise<JsonRecord | null> {
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try {
    const raw = await readFile(path, "utf8");
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return isJsonRecord(parsed) ? parsed : null;
}

function defaultHostName(): string {
  const raw = hostname().trim();
  return raw.length > 0 ? raw.slice(0, 64) : "crew bot Desktop";
}

function defaultNotifications(): StoredPhoneRemoteNotifications {
  return {
    enabled: true,
    desktopQuietWindowSec: DEFAULT_PHONE_REMOTE_QUIET_WINDOW_SEC,
    ntfyUrl: null,
    ntfyToken: null,
    barkUrl: null,
    imFallbackEnabled: true,
  };
}

function defaultConfig(): StoredPhoneRemoteConfig {
  return {
    v: 1,
    enabled: false,
    relayUrl: null,
    relaySecret: null,
    lanEnabled: true,
    lanPort: DEFAULT_PHONE_REMOTE_LAN_PORT,
    pwaBaseUrl: null,
    hostName: defaultHostName(),
    notifications: defaultNotifications(),
  };
}

function parseStoredNotifications(value: unknown): StoredPhoneRemoteNotifications {
  const fallback = defaultNotifications();
  if (!isJsonRecord(value)) return fallback;
  const quietSec =
    typeof value.desktopQuietWindowSec === "number" &&
    Number.isInteger(value.desktopQuietWindowSec) &&
    value.desktopQuietWindowSec >= 0 &&
    value.desktopQuietWindowSec <= 600
      ? value.desktopQuietWindowSec
      : fallback.desktopQuietWindowSec;
  return {
    enabled: typeof value.enabled === "boolean" ? value.enabled : fallback.enabled,
    desktopQuietWindowSec: quietSec,
    ntfyUrl: typeof value.ntfyUrl === "string" && value.ntfyUrl.length > 0 ? value.ntfyUrl : null,
    ntfyToken: typeof value.ntfyToken === "string" && value.ntfyToken.length > 0 ? value.ntfyToken : null,
    barkUrl: typeof value.barkUrl === "string" && value.barkUrl.length > 0 ? value.barkUrl : null,
    imFallbackEnabled:
      typeof value.imFallbackEnabled === "boolean" ? value.imFallbackEnabled : fallback.imFallbackEnabled,
  };
}

function parseStoredConfig(record: JsonRecord | null): StoredPhoneRemoteConfig {
  const fallback = defaultConfig();
  if (record?.v !== 1) return fallback;
  const lanPort =
    typeof record.lanPort === "number" &&
    Number.isInteger(record.lanPort) &&
    (record.lanPort === 0 || (record.lanPort >= 1_024 && record.lanPort <= 65_535))
      ? record.lanPort
      : fallback.lanPort;
  return {
    v: 1,
    enabled: typeof record.enabled === "boolean" ? record.enabled : fallback.enabled,
    relayUrl: typeof record.relayUrl === "string" && record.relayUrl.length > 0 ? record.relayUrl : null,
    relaySecret: typeof record.relaySecret === "string" && record.relaySecret.length > 0 ? record.relaySecret : null,
    lanEnabled: typeof record.lanEnabled === "boolean" ? record.lanEnabled : fallback.lanEnabled,
    lanPort,
    pwaBaseUrl: typeof record.pwaBaseUrl === "string" && record.pwaBaseUrl.length > 0 ? record.pwaBaseUrl : null,
    hostName: typeof record.hostName === "string" && record.hostName.length > 0 ? record.hostName : fallback.hostName,
    notifications: parseStoredNotifications(record.notifications),
  };
}

function parseStoredDevice(value: unknown): StoredPhoneRemoteDevice | null {
  if (!isJsonRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    value.id.length === 0 ||
    typeof value.name !== "string" ||
    value.name.length === 0 ||
    typeof value.tokenHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.tokenHash) ||
    typeof value.pairedAt !== "string"
  ) {
    return null;
  }
  const agent = typeof value.agent === "string" && value.agent.length > 0 ? value.agent : null;
  const lastSeenAt = typeof value.lastSeenAt === "string" && value.lastSeenAt.length > 0 ? value.lastSeenAt : null;
  const lastRoute = value.lastRoute === "lan" || value.lastRoute === "relay" ? value.lastRoute : null;
  const deviceType: PhoneRemoteDeviceType =
    value.deviceType === "browser" || value.deviceType === "mobile" || value.deviceType === "desktop"
      ? value.deviceType
      : inferPhoneRemoteDeviceType(value.name, agent);
  const persistence: PhoneRemoteDevicePersistence =
    value.persistence === "temporary" || value.persistence === "personal" ? value.persistence : "personal";
  return {
    id: value.id,
    name: value.name,
    agent,
    tokenHash: value.tokenHash,
    pairedAt: value.pairedAt,
    lastSeenAt,
    lastRoute,
    deviceType,
    persistence,
  };
}

export function toPublicConfig(stored: StoredPhoneRemoteConfig): PhoneRemoteConfig {
  return {
    enabled: stored.enabled,
    relayUrl: stored.relayUrl,
    hasRelaySecret: stored.relaySecret !== null && stored.relaySecret.length > 0,
    lanEnabled: stored.lanEnabled,
    lanPort: stored.lanPort,
    pwaBaseUrl: stored.pwaBaseUrl,
    hostName: stored.hostName,
    notifications: {
      enabled: stored.notifications.enabled,
      desktopQuietWindowSec: stored.notifications.desktopQuietWindowSec,
      ntfyUrl: stored.notifications.ntfyUrl,
      hasNtfyToken: stored.notifications.ntfyToken !== null && stored.notifications.ntfyToken.length > 0,
      barkUrl: stored.notifications.barkUrl,
      imFallbackEnabled: stored.notifications.imFallbackEnabled,
    },
  };
}

export function toPublicDevice(
  device: StoredPhoneRemoteDevice,
  connectedDeviceIds: ReadonlySet<string>,
): PhoneRemoteDevice {
  return {
    id: device.id,
    name: device.name,
    agent: device.agent,
    pairedAt: device.pairedAt,
    lastSeenAt: device.lastSeenAt,
    connected: connectedDeviceIds.has(device.id),
    lastRoute: device.lastRoute,
    deviceType: device.deviceType ?? inferPhoneRemoteDeviceType(device.name, device.agent),
    persistence: device.persistence ?? "personal",
  };
}

/** Persistent storage for Phone Remote identity keypair, config, and SHA-256 device records. */
export class PhoneRemoteStore {
  readonly #dir: string;
  #identity: LoadedPhoneRemoteIdentity | null = null;
  #config: StoredPhoneRemoteConfig = defaultConfig();
  #devices: StoredPhoneRemoteDevice[] = [];
  #loaded = false;

  constructor(dataDir: string) {
    this.#dir = dataDir;
  }

  get dataDir(): string {
    return this.#dir;
  }

  async load(): Promise<void> {
    if (this.#loaded) return;
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    this.#identity = await this.#loadOrCreateIdentity();
    this.#config = parseStoredConfig(await readJsonFile(join(this.#dir, CONFIG_FILE)));
    const devicesRecord = await readJsonFile(join(this.#dir, DEVICES_FILE));
    if (devicesRecord?.v === 1 && Array.isArray(devicesRecord.devices)) {
      const valid: StoredPhoneRemoteDevice[] = [];
      for (const entry of devicesRecord.devices) {
        const parsed = parseStoredDevice(entry);
        if (parsed && valid.length < MAX_PAIRED_DEVICES) valid.push(parsed);
      }
      this.#devices = valid;
    }
    this.#loaded = true;
  }

  get identity(): LoadedPhoneRemoteIdentity {
    if (!this.#identity) throw new Error("PhoneRemoteStore has not been loaded.");
    return this.#identity;
  }

  get config(): StoredPhoneRemoteConfig {
    return {
      ...this.#config,
      notifications: { ...this.#config.notifications },
    };
  }

  async readSubStateText(filename: string): Promise<string | null> {
    const filePath = join(this.#dir, filename);
    if (!existsSync(filePath)) return null;
    try {
      return await readFile(filePath, "utf8");
    } catch {
      return null;
    }
  }

  async writeSubStateText(filename: string, rawJson: string): Promise<void> {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    const targetPath = join(this.#dir, filename);
    const tempPath = `${targetPath}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(tempPath, rawJson.endsWith("\n") ? rawJson : `${rawJson}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      await rename(tempPath, targetPath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  listDevices(): StoredPhoneRemoteDevice[] {
    return this.#devices.map((device) => ({ ...device }));
  }

  getDevice(deviceId: string): StoredPhoneRemoteDevice | null {
    const found = this.#devices.find((device) => device.id === deviceId);
    return found ? { ...found } : null;
  }

  findDeviceByToken(rawToken: string): StoredPhoneRemoteDevice | null {
    if (!rawToken) return null;
    const digest = sha256HexSync(rawToken);
    let matched: StoredPhoneRemoteDevice | null = null;
    for (const device of this.#devices) {
      if (safeHexEqual(device.tokenHash, digest) && matched === null) {
        matched = device;
      }
    }
    return matched ? { ...matched } : null;
  }

  async setEnabled(enabled: boolean): Promise<StoredPhoneRemoteConfig> {
    this.#config = { ...this.#config, enabled };
    await writeJsonAtomic(join(this.#dir, CONFIG_FILE), this.#config);
    return this.config;
  }

  async saveConfig(input: SavePhoneRemoteConfigInput): Promise<StoredPhoneRemoteConfig> {
    const nextNotifications: StoredPhoneRemoteNotifications = input.notifications
      ? {
          ...this.#config.notifications,
          ...(input.notifications.enabled !== undefined ? { enabled: input.notifications.enabled } : {}),
          ...(input.notifications.desktopQuietWindowSec !== undefined
            ? { desktopQuietWindowSec: input.notifications.desktopQuietWindowSec }
            : {}),
          ...(input.notifications.ntfyUrl !== undefined ? { ntfyUrl: input.notifications.ntfyUrl } : {}),
          ...(input.notifications.ntfyToken !== undefined ? { ntfyToken: input.notifications.ntfyToken } : {}),
          ...(input.notifications.barkUrl !== undefined ? { barkUrl: input.notifications.barkUrl } : {}),
          ...(input.notifications.imFallbackEnabled !== undefined
            ? { imFallbackEnabled: input.notifications.imFallbackEnabled }
            : {}),
        }
      : this.#config.notifications;
    this.#config = {
      ...this.#config,
      ...(input.relayUrl !== undefined ? { relayUrl: input.relayUrl } : {}),
      ...(input.relaySecret !== undefined ? { relaySecret: input.relaySecret } : {}),
      ...(input.lanEnabled !== undefined ? { lanEnabled: input.lanEnabled } : {}),
      ...(input.lanPort !== undefined ? { lanPort: input.lanPort } : {}),
      ...(input.pwaBaseUrl !== undefined ? { pwaBaseUrl: input.pwaBaseUrl } : {}),
      ...(input.hostName !== undefined ? { hostName: input.hostName } : {}),
      notifications: nextNotifications,
    };
    await writeJsonAtomic(join(this.#dir, CONFIG_FILE), this.#config);
    return this.config;
  }

  async addDevice(device: StoredPhoneRemoteDevice): Promise<void> {
    if (this.#devices.length >= MAX_PAIRED_DEVICES) {
      throw new Error(`Maximum paired devices (${MAX_PAIRED_DEVICES}) reached.`);
    }
    this.#devices.push({
      ...device,
      deviceType: device.deviceType ?? inferPhoneRemoteDeviceType(device.name, device.agent),
      persistence: device.persistence ?? "personal",
    });
    await this.#persistDevices();
  }

  async touchDevice(deviceId: string, route: PhoneRemoteDeviceRoute, nowMs = Date.now()): Promise<boolean> {
    const device = this.#devices.find((entry) => entry.id === deviceId);
    if (!device) return false;
    const prevMs = device.lastSeenAt ? Date.parse(device.lastSeenAt) : Number.NaN;
    const nowIso = new Date(nowMs).toISOString();
    const shouldPersist =
      device.lastRoute !== route || device.lastSeenAt === null || !Number.isFinite(prevMs) || nowMs - prevMs >= 60_000;
    device.lastSeenAt = nowIso;
    device.lastRoute = route;
    if (shouldPersist) {
      await this.#persistDevices();
    }
    return true;
  }

  async removeDevice(deviceId: string): Promise<boolean> {
    const before = this.#devices.length;
    this.#devices = this.#devices.filter((device) => device.id !== deviceId);
    if (this.#devices.length === before) return false;
    await this.#persistDevices();
    return true;
  }

  async clearDevices(): Promise<string[]> {
    const removedIds = this.#devices.map((device) => device.id);
    if (removedIds.length === 0) return [];
    this.#devices = [];
    await this.#persistDevices();
    return removedIds;
  }

  async #persistDevices(): Promise<void> {
    const payload: StoredDevicesFile = { v: 1, devices: this.#devices };
    await writeJsonAtomic(join(this.#dir, DEVICES_FILE), payload);
  }

  async #loadOrCreateIdentity(): Promise<LoadedPhoneRemoteIdentity> {
    const path = join(this.#dir, IDENTITY_FILE);
    const existing = await readJsonFile(path);
    if (existing?.v === 1 && typeof existing.hostId === "string" && isJsonRecord(existing.keyPair)) {
      const hostIdBytes = fromB64u(existing.hostId);
      const kp = existing.keyPair;
      if (
        hostIdBytes &&
        hostIdBytes.length === HOST_ID_BYTES &&
        kp.v === 1 &&
        typeof kp.privateKey === "string" &&
        typeof kp.publicKey === "string"
      ) {
        const keyPair = await importSerializedKeyPair({
          v: 1,
          privateKey: kp.privateKey,
          publicKey: kp.publicKey,
        });
        return {
          hostId: hostIdBytes,
          hostIdB64u: existing.hostId,
          keyPair,
          publicKeyB64u: b64u(keyPair.publicKey),
          keyFingerprint: await keyFingerprint(keyPair.publicKey),
        };
      }
    }

    const hostIdBytes = generateHostId();
    const hostIdB64u = b64u(hostIdBytes);
    const { keyPair, serialized } = await generatePersistentKeyPair();
    const stored: StoredIdentityFile = { v: 1, hostId: hostIdB64u, keyPair: serialized };
    await writeJsonAtomic(path, stored);
    return {
      hostId: hostIdBytes,
      hostIdB64u,
      keyPair,
      publicKeyB64u: serialized.publicKey,
      keyFingerprint: await keyFingerprint(keyPair.publicKey),
    };
  }
}
