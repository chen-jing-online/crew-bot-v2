import { createDecipheriv, randomBytes as nodeRandomBytes, randomUUID as nodeRandomUUID } from "node:crypto";
import type {
  ConnectorQrPlatform,
  ConnectorQrState,
  FeishuQrDomain,
  StartConnectorQrInput,
} from "@crewbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { registerSecretValue } from "@crewbot/logging";

const DINGTALK_INIT_URL = "https://oapi.dingtalk.com/app/registration/init";
const DINGTALK_BEGIN_URL = "https://oapi.dingtalk.com/app/registration/begin";
const DINGTALK_POLL_URL = "https://oapi.dingtalk.com/app/registration/poll";
const DINGTALK_SOURCE = "DING_DWS_CLAW";
const DINGTALK_DEFAULT_EXPIRES_S = 7_200;
const DINGTALK_DEFAULT_INTERVAL_S = 3;

const FEISHU_ORIGINS: Record<FeishuQrDomain, string> = {
  feishu: "https://accounts.feishu.cn",
  lark: "https://accounts.larksuite.com",
};
const FEISHU_REGISTRATION_PATH = "/oauth/v1/app/registration";
const FEISHU_DEFAULT_EXPIRES_S = 600;
const FEISHU_DEFAULT_INTERVAL_S = 5;
const FEISHU_SLOW_DOWN_MS = 2_000;

const WECOM_GENERATE_URL = "https://work.weixin.qq.com/ai/qc/generate";
const WECOM_QUERY_URL = "https://work.weixin.qq.com/ai/qc/query_result";
const WECOM_TIMEOUT_MS = 5 * 60_000;
const WECOM_POLL_MS = 3_000;

const QQ_CREATE_TASK_URL = "https://q.qq.com/lite/create_bind_task";
const QQ_POLL_RESULT_URL = "https://q.qq.com/lite/poll_bind_result";
const QQ_CONNECT_BASE_URL = "https://q.qq.com/qqbot/openclaw/connect.html";
const QQ_TIMEOUT_MS = 5 * 60_000;
const QQ_POLL_MS = 2_000;

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const MAX_CONSECUTIVE_POLL_ERRORS = 5;
const MAX_ERROR_MESSAGE_LENGTH = 480;

/** Idle QR onboarding state: no active session. */
export const CONNECTOR_QR_IDLE_STATE: ConnectorQrState = {
  sessionId: null,
  platform: null,
  status: "idle",
  qrUrl: null,
  userCode: null,
  expiresAt: null,
  workspaceId: null,
  error: null,
};

/** Existing main-process connector entry points called once a QR scan succeeds. */
export interface ConnectorQrConnectors {
  connectDingTalkApp: (clientId: string, clientSecret: string) => Promise<{ workspaceId: string }>;
  connectFeishuApp: (appId: string, appSecret: string) => Promise<{ workspaceId: string }>;
  connectWeComRobot: (botId: string, secret: string) => Promise<{ workspaceId: string }>;
  connectQQRobot: (appId: string, appSecret: string) => Promise<{ workspaceId: string }>;
}

/** Minimal fetch signature used for official direct-HTTPS QR onboarding requests. */
export type ConnectorQrFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ConnectorQrOnboardingOptions {
  connectors: ConnectorQrConnectors;
  fetch?: ConnectorQrFetch | undefined;
  randomBytes?: ((size: number) => Buffer) | undefined;
  randomUUID?: (() => string) | undefined;
  now?: (() => number) | undefined;
  platform?: NodeJS.Platform | undefined;
  requestTimeoutMs?: number | undefined;
  /** Schedules a delayed callback and returns a cancel disposer (injectable for deterministic tests). */
  schedule?: ((fn: () => void, ms: number) => () => void) | undefined;
  /** Overrides protocol poll intervals when provided (used by unit tests). */
  pollIntervalOverrideMs?: number | undefined;
}

type PlatformPollData =
  | { platform: "dingtalk"; deviceCode: string }
  | { platform: "feishu"; origin: string; deviceCode: string }
  | { platform: "wecom"; scode: string }
  | { platform: "qq"; taskId: string; aesKeyBuffer: Buffer };

type PollOutcome =
  | { kind: "wait"; intervalDeltaMs?: number }
  | { kind: "credentials"; connect: () => Promise<{ workspaceId: string }> }
  | { kind: "expired" }
  | { kind: "failed"; message: string };

interface ActiveSession {
  readonly sessionId: string;
  readonly platform: ConnectorQrPlatform;
  readonly controller: AbortController;
  pollData: PlatformPollData | null;
  intervalMs: number;
  expiresAt: number;
  consecutiveErrors: number;
  cancelTimer: (() => void) | null;
}

/** WeCom's `plat` query parameter code: macOS = 1, Windows = 2, Linux = 3, other = 0. */
export function wecomPlatformCode(platform: NodeJS.Platform): 0 | 1 | 2 | 3 {
  switch (platform) {
    case "darwin":
      return 1;
    case "win32":
      return 2;
    case "linux":
      return 3;
    default:
      return 0;
  }
}

/**
 * Decrypts QQ's `bot_encrypt_secret` using AES-256-GCM.
 * Wire layout: `[12-byte IV][ciphertext][16-byte authTag]`, base64-encoded.
 */
export function decryptQQEncryptedSecret(botEncryptSecret: string, aesKey: Buffer | string): string {
  const key = typeof aesKey === "string" ? Buffer.from(aesKey, "base64") : aesKey;
  if (key.length !== 32) throw new Error("Invalid QQ session key length.");
  const raw = Buffer.from(botEncryptSecret, "base64");
  if (raw.length <= 28) throw new Error("Encrypted QQ secret is malformed.");
  const iv = raw.subarray(0, 12);
  const authTag = raw.subarray(raw.length - 16);
  const ciphertext = raw.subarray(12, raw.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  if (!decrypted) throw new Error("Decrypted QQ secret is empty.");
  return decrypted;
}

function readString(record: DynamicRecord, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readIdString(record: DynamicRecord, key: string): string | null {
  const value = record[key];
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

function readPositiveNumber(record: DynamicRecord, key: string): number | null {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function readHttpsUrl(value: string | null, label: string): string {
  if (!value) throw new Error(`Missing ${label} from QR onboarding response.`);
  const parsed = URL.parse(value);
  if (parsed?.protocol !== "https:") throw new Error(`Invalid ${label} from QR onboarding response.`);
  return parsed.toString();
}

function sanitizeErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const cleaned = raw.replace(/\s+/gu, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.length > MAX_ERROR_MESSAGE_LENGTH ? `${cleaned.slice(0, MAX_ERROR_MESSAGE_LENGTH - 1)}…` : cleaned;
}

function copyState(state: ConnectorQrState): ConnectorQrState {
  return {
    sessionId: state.sessionId,
    platform: state.platform,
    status: state.status,
    qrUrl: state.qrUrl,
    userCode: state.userCode,
    expiresAt: state.expiresAt,
    workspaceId: state.workspaceId,
    error: state.error,
  };
}

function clearSessionSecrets(session: ActiveSession): void {
  if (session.pollData?.platform === "qq") {
    session.pollData.aesKeyBuffer.fill(0);
  }
  session.pollData = null;
}

/**
 * Manages the single active local direct-HTTPS QR onboarding session for DingTalk, Feishu/Lark,
 * WeCom and QQ. Credentials decrypted or received during polling stay in memory inside main and are
 * handed directly to `MessagingService`.
 */
export class ConnectorQrOnboardingService {
  readonly #connectors: ConnectorQrConnectors;
  readonly #fetch: ConnectorQrFetch;
  readonly #randomBytes: (size: number) => Buffer;
  readonly #randomUUID: () => string;
  readonly #now: () => number;
  readonly #platform: NodeJS.Platform;
  readonly #requestTimeoutMs: number;
  readonly #schedule: (fn: () => void, ms: number) => () => void;
  readonly #pollIntervalOverrideMs: number | undefined;

  #active: ActiveSession | null = null;
  #state: ConnectorQrState = CONNECTOR_QR_IDLE_STATE;

  constructor(options: ConnectorQrOnboardingOptions) {
    this.#connectors = options.connectors;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#randomBytes = options.randomBytes ?? nodeRandomBytes;
    this.#randomUUID = options.randomUUID ?? nodeRandomUUID;
    this.#now = options.now ?? Date.now;
    this.#platform = options.platform ?? process.platform;
    this.#requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.#schedule =
      options.schedule ??
      ((fn, ms) => {
        const handle = setTimeout(fn, ms);
        return () => clearTimeout(handle);
      });
    this.#pollIntervalOverrideMs = options.pollIntervalOverrideMs;
  }

  /** Returns a renderer-safe copy of the current onboarding state. */
  getState(): ConnectorQrState {
    return copyState(this.#state);
  }

  /** Cancels any active session, aborts in-flight HTTP calls, stops timers and scrubs secrets. */
  cancel(): void {
    const previous = this.#active;
    this.#active = null;
    if (previous) {
      if (previous.cancelTimer !== null) {
        previous.cancelTimer();
        previous.cancelTimer = null;
      }
      previous.controller.abort();
      clearSessionSecrets(previous);
    }
    this.#state = CONNECTOR_QR_IDLE_STATE;
  }

  /** Starts a fresh QR onboarding session for the requested platform, cancelling any prior one. */
  async start(input: StartConnectorQrInput): Promise<ConnectorQrState> {
    this.cancel();
    const sessionId = this.#randomUUID();
    const session: ActiveSession = {
      sessionId,
      platform: input.platform,
      controller: new AbortController(),
      pollData: null,
      intervalMs: 3_000,
      expiresAt: this.#now() + WECOM_TIMEOUT_MS,
      consecutiveErrors: 0,
      cancelTimer: null,
    };
    this.#active = session;
    this.#state = {
      sessionId,
      platform: input.platform,
      status: "starting",
      qrUrl: null,
      userCode: null,
      expiresAt: null,
      workspaceId: null,
      error: null,
    };

    try {
      const started = await this.#beginPlatform(input, session);
      if (!this.#isCurrent(session)) return this.getState();

      session.pollData = started.pollData;
      session.intervalMs = this.#pollIntervalOverrideMs ?? started.intervalMs;
      session.expiresAt = started.expiresAt;
      this.#state = {
        sessionId,
        platform: input.platform,
        status: "waiting",
        qrUrl: started.qrUrl,
        userCode: started.userCode,
        expiresAt: started.expiresAt,
        workspaceId: null,
        error: null,
      };
      this.#scheduleNextPoll(session);
      return this.getState();
    } catch (error) {
      if (!this.#isCurrent(session)) return this.getState();
      clearSessionSecrets(session);
      this.#active = null;
      this.#state = {
        sessionId,
        platform: input.platform,
        status: "failed",
        qrUrl: null,
        userCode: null,
        expiresAt: null,
        workspaceId: null,
        error: sanitizeErrorMessage(error, "Could not start QR onboarding."),
      };
      return this.getState();
    }
  }

  #isCurrent(session: ActiveSession): boolean {
    return this.#active === session && !session.controller.signal.aborted;
  }

  #signalFor(session: ActiveSession): AbortSignal {
    return AbortSignal.any([session.controller.signal, AbortSignal.timeout(this.#requestTimeoutMs)]);
  }

  async #fetchJson(
    session: ActiveSession,
    url: string,
    init: RequestInit,
    options: { allowNonOkJson?: boolean } = {},
  ): Promise<{ ok: boolean; status: number; body: DynamicRecord }> {
    const response = await this.#fetch(url, { ...init, signal: this.#signalFor(session) });
    const text = await response.text();
    let parsed: unknown = null;
    if (text.trim().length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        throw new Error("Invalid JSON response from QR onboarding endpoint.");
      }
    }
    if (!response.ok && !options.allowNonOkJson) {
      const message = isDynamicRecord(parsed)
        ? (readString(parsed, "error_description") ??
          readString(parsed, "errmsg") ??
          readString(parsed, "message") ??
          readString(parsed, "error"))
        : null;
      throw new Error(message ?? `HTTP ${response.status}`);
    }
    if (!isDynamicRecord(parsed)) {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      throw new Error("Unexpected QR onboarding response shape.");
    }
    return { ok: response.ok, status: response.status, body: parsed };
  }

  async #beginPlatform(
    input: StartConnectorQrInput,
    session: ActiveSession,
  ): Promise<{
    qrUrl: string;
    userCode: string | null;
    expiresAt: number;
    intervalMs: number;
    pollData: PlatformPollData;
  }> {
    switch (input.platform) {
      case "dingtalk":
        return this.#beginDingTalk(session);
      case "feishu":
        return this.#beginFeishu(session, input.feishuDomain ?? "feishu");
      case "wecom":
        return this.#beginWeCom(session);
      case "qq":
        return this.#beginQQ(session);
    }
  }

  async #beginDingTalk(session: ActiveSession) {
    const initReply = await this.#fetchJson(session, DINGTALK_INIT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: DINGTALK_SOURCE }),
    });
    if (initReply.body.errcode !== 0) {
      throw new Error(readString(initReply.body, "errmsg") ?? "DingTalk registration init failed.");
    }
    const nonce = readString(initReply.body, "nonce");
    if (!nonce) throw new Error("DingTalk registration init returned no nonce.");

    const beginReply = await this.#fetchJson(session, DINGTALK_BEGIN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nonce }),
    });
    if (beginReply.body.errcode !== 0) {
      throw new Error(readString(beginReply.body, "errmsg") ?? "DingTalk registration begin failed.");
    }
    const deviceCode = readString(beginReply.body, "device_code");
    if (!deviceCode) throw new Error("DingTalk registration begin returned no device_code.");
    const qrUrl = readHttpsUrl(readString(beginReply.body, "verification_uri_complete"), "verification_uri_complete");
    const userCode = readString(beginReply.body, "user_code");
    const expiresInS = readPositiveNumber(beginReply.body, "expires_in") ?? DINGTALK_DEFAULT_EXPIRES_S;
    const intervalS = readPositiveNumber(beginReply.body, "interval") ?? DINGTALK_DEFAULT_INTERVAL_S;

    return {
      qrUrl,
      userCode,
      expiresAt: this.#now() + expiresInS * 1_000,
      intervalMs: intervalS * 1_000,
      pollData: { platform: "dingtalk" as const, deviceCode },
    };
  }

  async #beginFeishu(session: ActiveSession, domain: FeishuQrDomain) {
    const origin = FEISHU_ORIGINS[domain];
    const url = `${origin}${FEISHU_REGISTRATION_PATH}`;
    const initReply = await this.#fetchJson(
      session,
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ action: "init" }).toString(),
      },
      { allowNonOkJson: true },
    );
    const initError = readString(initReply.body, "error");
    if (!initReply.ok || initError) {
      throw new Error(
        readString(initReply.body, "error_description") ?? initError ?? "Feishu registration init failed.",
      );
    }

    const beginReply = await this.#fetchJson(
      session,
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          action: "begin",
          archetype: "PersonalAgent",
          auth_method: "client_secret",
          request_user_info: "open_id",
        }).toString(),
      },
      { allowNonOkJson: true },
    );
    const beginError = readString(beginReply.body, "error");
    if (!beginReply.ok || beginError) {
      throw new Error(
        readString(beginReply.body, "error_description") ?? beginError ?? "Feishu registration begin failed.",
      );
    }
    const deviceCode = readString(beginReply.body, "device_code");
    if (!deviceCode) throw new Error("Feishu registration begin returned no device_code.");
    const qrUrl = readHttpsUrl(
      readString(beginReply.body, "verification_uri_complete") ?? readString(beginReply.body, "verification_uri"),
      "verification_uri",
    );
    const userCode = readString(beginReply.body, "user_code");
    const expiresInS = readPositiveNumber(beginReply.body, "expires_in") ?? FEISHU_DEFAULT_EXPIRES_S;
    const intervalS = readPositiveNumber(beginReply.body, "interval") ?? FEISHU_DEFAULT_INTERVAL_S;

    return {
      qrUrl,
      userCode,
      expiresAt: this.#now() + expiresInS * 1_000,
      intervalMs: intervalS * 1_000,
      pollData: { platform: "feishu" as const, origin, deviceCode },
    };
  }

  async #beginWeCom(session: ActiveSession) {
    const platCode = wecomPlatformCode(this.#platform);
    const reply = await this.#fetchJson(session, `${WECOM_GENERATE_URL}?source=wecom-cli&plat=${platCode}`, {
      method: "GET",
    });
    const data = isDynamicRecord(reply.body.data) ? reply.body.data : null;
    if (!data) throw new Error(readString(reply.body, "errmsg") ?? "WeCom QR generate returned no data.");
    const scode = readString(data, "scode");
    if (!scode) throw new Error("WeCom QR generate returned no scode.");
    const qrUrl = readHttpsUrl(readString(data, "auth_url"), "auth_url");

    return {
      qrUrl,
      userCode: null,
      expiresAt: this.#now() + WECOM_TIMEOUT_MS,
      intervalMs: WECOM_POLL_MS,
      pollData: { platform: "wecom" as const, scode },
    };
  }

  async #beginQQ(session: ActiveSession) {
    const keyBuffer = Buffer.from(this.#randomBytes(32));
    if (keyBuffer.length !== 32) {
      keyBuffer.fill(0);
      throw new Error("Could not generate QQ session encryption key.");
    }
    const aesKey = keyBuffer.toString("base64");
    registerSecretValue(aesKey);
    try {
      const reply = await this.#fetchJson(session, QQ_CREATE_TASK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: aesKey }),
      });
      if (reply.body.retcode !== 0) {
        throw new Error(readString(reply.body, "msg") ?? readString(reply.body, "message") ?? "QQ bind task failed.");
      }
      const data = isDynamicRecord(reply.body.data) ? reply.body.data : null;
      const taskId = data ? readString(data, "task_id") : null;
      if (!taskId) throw new Error("QQ bind task returned no task_id.");
      const qrUrl = `${QQ_CONNECT_BASE_URL}?task_id=${encodeURIComponent(taskId)}&_wv=2`;
      const expiresInS = data ? readPositiveNumber(data, "expires_in") : null;

      return {
        qrUrl,
        userCode: null,
        expiresAt: this.#now() + (expiresInS ? expiresInS * 1_000 : QQ_TIMEOUT_MS),
        intervalMs: QQ_POLL_MS,
        pollData: { platform: "qq" as const, taskId, aesKeyBuffer: keyBuffer },
      };
    } catch (error) {
      keyBuffer.fill(0);
      throw error;
    }
  }

  #scheduleNextPoll(session: ActiveSession): void {
    if (!this.#isCurrent(session)) return;
    const delayMs = this.#pollIntervalOverrideMs ?? session.intervalMs;
    session.cancelTimer = this.#schedule(() => {
      session.cancelTimer = null;
      void this.#pollOnce(session);
    }, delayMs);
  }

  async #pollOnce(session: ActiveSession): Promise<void> {
    if (!this.#isCurrent(session) || !session.pollData) return;
    if (this.#now() >= session.expiresAt) {
      this.#finishExpired(session);
      return;
    }

    let outcome: PollOutcome;
    try {
      outcome = await this.#pollPlatform(session, session.pollData);
      session.consecutiveErrors = 0;
    } catch (error) {
      if (!this.#isCurrent(session)) return;
      session.consecutiveErrors += 1;
      if (session.consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
        this.#finishFailed(session, sanitizeErrorMessage(error, "QR onboarding polling failed."));
        return;
      }
      if (this.#now() >= session.expiresAt) {
        this.#finishExpired(session);
        return;
      }
      this.#scheduleNextPoll(session);
      return;
    }

    if (!this.#isCurrent(session)) return;

    switch (outcome.kind) {
      case "wait": {
        if (outcome.intervalDeltaMs && this.#pollIntervalOverrideMs === undefined) {
          session.intervalMs += outcome.intervalDeltaMs;
        }
        if (this.#now() >= session.expiresAt) {
          this.#finishExpired(session);
          return;
        }
        this.#scheduleNextPoll(session);
        return;
      }
      case "expired": {
        this.#finishExpired(session);
        return;
      }
      case "failed": {
        this.#finishFailed(session, outcome.message);
        return;
      }
      case "credentials": {
        this.#state = {
          ...this.#state,
          status: "connecting",
          qrUrl: null,
          userCode: null,
          error: null,
        };
        try {
          const connected = await outcome.connect();
          if (!this.#isCurrent(session)) return;
          clearSessionSecrets(session);
          this.#active = null;
          this.#state = {
            sessionId: session.sessionId,
            platform: session.platform,
            status: "connected",
            qrUrl: null,
            userCode: null,
            expiresAt: null,
            workspaceId: connected.workspaceId,
            error: null,
          };
        } catch (error) {
          if (!this.#isCurrent(session)) return;
          this.#finishFailed(session, sanitizeErrorMessage(error, "Could not connect the created bot."));
        }
        return;
      }
    }
  }

  #finishExpired(session: ActiveSession): void {
    clearSessionSecrets(session);
    this.#active = null;
    this.#state = {
      sessionId: session.sessionId,
      platform: session.platform,
      status: "expired",
      qrUrl: null,
      userCode: null,
      expiresAt: null,
      workspaceId: null,
      error: null,
    };
  }

  #finishFailed(session: ActiveSession, message: string): void {
    clearSessionSecrets(session);
    this.#active = null;
    this.#state = {
      sessionId: session.sessionId,
      platform: session.platform,
      status: "failed",
      qrUrl: null,
      userCode: null,
      expiresAt: null,
      workspaceId: null,
      error: sanitizeErrorMessage(message, "QR onboarding failed."),
    };
  }

  async #pollPlatform(session: ActiveSession, pollData: PlatformPollData): Promise<PollOutcome> {
    switch (pollData.platform) {
      case "dingtalk":
        return this.#pollDingTalk(session, pollData.deviceCode);
      case "feishu":
        return this.#pollFeishu(session, pollData.origin, pollData.deviceCode);
      case "wecom":
        return this.#pollWeCom(session, pollData.scode);
      case "qq":
        return this.#pollQQ(session, pollData.taskId, pollData.aesKeyBuffer);
    }
  }

  async #pollDingTalk(session: ActiveSession, deviceCode: string): Promise<PollOutcome> {
    const reply = await this.#fetchJson(session, DINGTALK_POLL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_code: deviceCode }),
    });
    const status = readString(reply.body, "status");
    if (status === "WAITING") return { kind: "wait" };
    if (status === "EXPIRED") return { kind: "expired" };
    if (status === "FAIL") {
      return {
        kind: "failed",
        message:
          readString(reply.body, "fail_reason") ?? readString(reply.body, "errmsg") ?? "DingTalk authorization failed.",
      };
    }
    if (status === "SUCCESS") {
      const clientId = readString(reply.body, "client_id");
      const clientSecret = readString(reply.body, "client_secret");
      if (!clientId || !clientSecret) {
        return { kind: "failed", message: "DingTalk returned incomplete app credentials." };
      }
      registerSecretValue(clientSecret);
      return {
        kind: "credentials",
        connect: async () => {
          const connection = await this.#connectors.connectDingTalkApp(clientId, clientSecret);
          return { workspaceId: connection.workspaceId || clientId };
        },
      };
    }
    if (reply.body.errcode !== undefined && reply.body.errcode !== 0) {
      return { kind: "failed", message: readString(reply.body, "errmsg") ?? "DingTalk poll failed." };
    }
    return { kind: "wait" };
  }

  async #pollFeishu(session: ActiveSession, origin: string, deviceCode: string): Promise<PollOutcome> {
    const reply = await this.#fetchJson(
      session,
      `${origin}${FEISHU_REGISTRATION_PATH}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ action: "poll", device_code: deviceCode }).toString(),
      },
      { allowNonOkJson: true },
    );
    const clientId = readString(reply.body, "client_id");
    const clientSecret = readString(reply.body, "client_secret");
    if (clientId && clientSecret) {
      registerSecretValue(clientSecret);
      return {
        kind: "credentials",
        connect: async () => {
          const connection = await this.#connectors.connectFeishuApp(clientId, clientSecret);
          return { workspaceId: connection.workspaceId || clientId };
        },
      };
    }
    const error = readString(reply.body, "error");
    if (error === "authorization_pending") return { kind: "wait" };
    if (error === "slow_down") return { kind: "wait", intervalDeltaMs: FEISHU_SLOW_DOWN_MS };
    if (error === "expired_token") return { kind: "expired" };
    if (error === "access_denied") {
      return { kind: "failed", message: readString(reply.body, "error_description") ?? "Authorization was denied." };
    }
    if (error) {
      return { kind: "failed", message: readString(reply.body, "error_description") ?? error };
    }
    if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
    return { kind: "wait" };
  }

  async #pollWeCom(session: ActiveSession, scode: string): Promise<PollOutcome> {
    const reply = await this.#fetchJson(session, `${WECOM_QUERY_URL}?scode=${encodeURIComponent(scode)}`, {
      method: "GET",
    });
    const data = isDynamicRecord(reply.body.data) ? reply.body.data : null;
    const status = data ? readString(data, "status") : null;
    if (status === "success") {
      const botInfo = data && isDynamicRecord(data.bot_info) ? data.bot_info : null;
      const botId = botInfo ? readString(botInfo, "botid") : null;
      const secret = botInfo ? readString(botInfo, "secret") : null;
      if (!botId || !secret) {
        return { kind: "failed", message: "WeCom returned incomplete robot credentials." };
      }
      registerSecretValue(secret);
      return {
        kind: "credentials",
        connect: async () => {
          const connection = await this.#connectors.connectWeComRobot(botId, secret);
          return { workspaceId: connection.workspaceId || botId };
        },
      };
    }
    if (status === "expired") return { kind: "expired" };
    if (status === "failed" || status === "cancelled" || status === "rejected") {
      return {
        kind: "failed",
        message: (data ? readString(data, "errmsg") : null) ?? "WeCom authorization failed.",
      };
    }
    return { kind: "wait" };
  }

  async #pollQQ(session: ActiveSession, taskId: string, aesKeyBuffer: Buffer): Promise<PollOutcome> {
    const reply = await this.#fetchJson(session, QQ_POLL_RESULT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task_id: taskId }),
    });
    if (reply.body.retcode !== 0) {
      return {
        kind: "failed",
        message: readString(reply.body, "msg") ?? readString(reply.body, "message") ?? "QQ bind poll failed.",
      };
    }
    const data = isDynamicRecord(reply.body.data) ? reply.body.data : null;
    const status = data && typeof data.status === "number" ? data.status : 0;
    if (status === 3) return { kind: "expired" };
    if (status === 2) {
      const botAppId = data ? readIdString(data, "bot_appid") : null;
      const encryptedSecret = data ? readString(data, "bot_encrypt_secret") : null;
      if (!botAppId || !encryptedSecret) {
        return { kind: "failed", message: "QQ returned incomplete robot credentials." };
      }
      let appSecret: string;
      try {
        appSecret = decryptQQEncryptedSecret(encryptedSecret, aesKeyBuffer);
      } catch (error) {
        return { kind: "failed", message: sanitizeErrorMessage(error, "Could not decrypt QQ robot secret.") };
      }
      registerSecretValue(appSecret);
      return {
        kind: "credentials",
        connect: async () => {
          const connection = await this.#connectors.connectQQRobot(botAppId, appSecret);
          return { workspaceId: connection.workspaceId || botAppId };
        },
      };
    }
    if (status > 3 || status < 0) {
      return {
        kind: "failed",
        message: (data ? readString(data, "msg") : null) ?? "QQ authorization failed.",
      };
    }
    return { kind: "wait" };
  }
}
