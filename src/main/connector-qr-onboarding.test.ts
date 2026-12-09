// @vitest-environment node

import { createCipheriv } from "node:crypto";
import { isConnectorQrState } from "@crewbot/contracts/ipc";
import { describe, expect, it, vi } from "vitest";
import {
  type ConnectorQrFetch,
  ConnectorQrOnboardingService,
  decryptQQEncryptedSecret,
  wecomPlatformCode,
} from "./connector-qr-onboarding";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createFakeScheduler() {
  let nextId = 1;
  const tasks = new Map<number, { fn: () => void; ms: number }>();
  return {
    schedule: (fn: () => void, ms: number) => {
      const id = nextId++;
      tasks.set(id, { fn, ms });
      return () => {
        tasks.delete(id);
      };
    },
    pendingDelays: () => [...tasks.values()].map((entry) => entry.ms),
    pendingCount: () => tasks.size,
    async flushNext() {
      const first = tasks.entries().next();
      if (first.done) throw new Error("No scheduled poll to flush.");
      const [id, entry] = first.value;
      tasks.delete(id);
      entry.fn();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

function makeConnectors() {
  return {
    connectDingTalkApp: vi.fn(async (clientId: string, _clientSecret: string) => ({ workspaceId: clientId })),
    connectFeishuApp: vi.fn(async (appId: string, _appSecret: string) => ({ workspaceId: appId })),
    connectWeComRobot: vi.fn(async (botId: string, _secret: string) => ({ workspaceId: botId })),
    connectQQRobot: vi.fn(async (appId: string, _appSecret: string) => ({ workspaceId: appId })),
  };
}

describe("ConnectorQrOnboardingService", () => {
  it("runs DingTalk init -> begin -> poll -> connectDingTalkApp without leaking clientSecret", async () => {
    const scheduler = createFakeScheduler();
    const connectors = makeConnectors();
    const secret = "ding-super-secret-value-9988";
    let pollCount = 0;

    const fetchMock: ConnectorQrFetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      if (url === "https://oapi.dingtalk.com/app/registration/init") {
        expect(body).toEqual({ source: "DING_DWS_CLAW" });
        return jsonResponse({ errcode: 0, nonce: "nonce-ding-1" });
      }
      if (url === "https://oapi.dingtalk.com/app/registration/begin") {
        expect(body).toEqual({ nonce: "nonce-ding-1" });
        return jsonResponse({
          errcode: 0,
          device_code: "dev-ding-1",
          user_code: "DING-1234-5678",
          verification_uri_complete: "https://oapi.dingtalk.com/qr/confirm?code=dev-ding-1",
          expires_in: 7200,
          interval: 3,
        });
      }
      if (url === "https://oapi.dingtalk.com/app/registration/poll") {
        expect(body).toEqual({ device_code: "dev-ding-1" });
        pollCount += 1;
        if (pollCount === 1) return jsonResponse({ errcode: 0, status: "WAITING" });
        return jsonResponse({
          errcode: 0,
          status: "SUCCESS",
          client_id: "dingClient123456",
          client_secret: secret,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const service = new ConnectorQrOnboardingService({
      connectors,
      fetch: fetchMock,
      schedule: scheduler.schedule,
      now: () => 1_700_000_000_000,
    });

    const started = await service.start({ platform: "dingtalk" });
    expect(isConnectorQrState(started)).toBe(true);
    expect(started.status).toBe("waiting");
    expect(started.userCode).toBe("DING-1234-5678");
    expect(started.qrUrl).toBe("https://oapi.dingtalk.com/qr/confirm?code=dev-ding-1");
    expect(scheduler.pendingDelays()).toEqual([3_000]);

    await scheduler.flushNext();
    expect(service.getState().status).toBe("waiting");

    await scheduler.flushNext();
    const done = service.getState();
    expect(isConnectorQrState(done)).toBe(true);
    expect(done.status).toBe("connected");
    expect(done.workspaceId).toBe("dingClient123456");
    expect(JSON.stringify(done)).not.toContain(secret);
    expect(connectors.connectDingTalkApp).toHaveBeenCalledWith("dingClient123456", secret);
    expect(scheduler.pendingCount()).toBe(0);
  });

  it("runs Feishu and Lark form-encoded flows including slow_down backoff", async () => {
    const scheduler = createFakeScheduler();
    const connectors = makeConnectors();
    const feishuSecret = "feishu-secret-abc12345";
    const larkSecret = "lark-secret-xyz67890";
    let feishuPolls = 0;

    const fetchMock: ConnectorQrFetch = vi.fn(async (input, init) => {
      const url = String(input);
      const params = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
      const action = params.get("action");
      if (url === "https://accounts.feishu.cn/oauth/v1/app/registration") {
        if (action === "init") return jsonResponse({ supported_auth_methods: ["client_secret"] });
        if (action === "begin") {
          expect(params.get("archetype")).toBe("PersonalAgent");
          expect(params.get("auth_method")).toBe("client_secret");
          expect(params.get("request_user_info")).toBe("open_id");
          return jsonResponse({
            device_code: "dev-feishu-1",
            user_code: "FS-8899",
            verification_uri_complete: "https://accounts.feishu.cn/qr/verify?id=1",
            expires_in: 600,
            interval: 4,
          });
        }
        if (action === "poll") {
          feishuPolls += 1;
          if (feishuPolls === 1) return jsonResponse({ error: "authorization_pending" }, 400);
          if (feishuPolls === 2) return jsonResponse({ error: "slow_down" }, 400);
          return jsonResponse({ client_id: "cli_feishu123456", client_secret: feishuSecret });
        }
      }
      if (url === "https://accounts.larksuite.com/oauth/v1/app/registration") {
        if (action === "init") return jsonResponse({ ok: true });
        if (action === "begin") {
          return jsonResponse({
            device_code: "dev-lark-1",
            verification_uri: "https://accounts.larksuite.com/qr/verify?id=2",
            expires_in: 600,
            interval: 3,
          });
        }
        if (action === "poll") {
          return jsonResponse({ client_id: "cli_lark98765432", client_secret: larkSecret });
        }
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const service = new ConnectorQrOnboardingService({
      connectors,
      fetch: fetchMock,
      schedule: scheduler.schedule,
      now: () => 1_700_000_000_000,
    });

    const startedFeishu = await service.start({ platform: "feishu", feishuDomain: "feishu" });
    expect(startedFeishu.status).toBe("waiting");
    expect(startedFeishu.userCode).toBe("FS-8899");
    expect(scheduler.pendingDelays()).toEqual([4_000]);

    await scheduler.flushNext(); // authorization_pending -> still 4s
    expect(scheduler.pendingDelays()).toEqual([4_000]);

    await scheduler.flushNext(); // slow_down -> +2s = 6s
    expect(scheduler.pendingDelays()).toEqual([6_000]);

    await scheduler.flushNext(); // credentials
    const feishuDone = service.getState();
    expect(feishuDone.status).toBe("connected");
    expect(feishuDone.workspaceId).toBe("cli_feishu123456");
    expect(JSON.stringify(feishuDone)).not.toContain(feishuSecret);
    expect(connectors.connectFeishuApp).toHaveBeenCalledWith("cli_feishu123456", feishuSecret);

    // Switch to international Lark domain
    const startedLark = await service.start({ platform: "feishu", feishuDomain: "lark" });
    expect(startedLark.qrUrl).toBe("https://accounts.larksuite.com/qr/verify?id=2");
    await scheduler.flushNext();
    const larkDone = service.getState();
    expect(larkDone.status).toBe("connected");
    expect(larkDone.workspaceId).toBe("cli_lark98765432");
    expect(JSON.stringify(larkDone)).not.toContain(larkSecret);
    expect(connectors.connectFeishuApp).toHaveBeenCalledWith("cli_lark98765432", larkSecret);
  });

  it("runs WeCom generate -> query_result -> connectWeComRobot with platform code", async () => {
    expect(wecomPlatformCode("darwin")).toBe(1);
    expect(wecomPlatformCode("win32")).toBe(2);
    expect(wecomPlatformCode("linux")).toBe(3);
    expect(wecomPlatformCode("freebsd")).toBe(0);

    const scheduler = createFakeScheduler();
    const connectors = makeConnectors();
    const secret = "wecom-bot-secret-556677";
    let polls = 0;

    const fetchMock: ConnectorQrFetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === "https://work.weixin.qq.com/ai/qc/generate?source=wecom-cli&plat=2") {
        return jsonResponse({
          data: {
            scode: "scode-xyz-1",
            auth_url: "https://work.weixin.qq.com/ai/qc/auth?scode=scode-xyz-1",
          },
        });
      }
      if (url === "https://work.weixin.qq.com/ai/qc/query_result?scode=scode-xyz-1") {
        polls += 1;
        if (polls === 1) return jsonResponse({ data: { status: "waiting" } });
        return jsonResponse({
          data: {
            status: "success",
            bot_info: { botid: "aib_wecom_001", secret },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const service = new ConnectorQrOnboardingService({
      connectors,
      fetch: fetchMock,
      platform: "win32",
      schedule: scheduler.schedule,
      now: () => 1_700_000_000_000,
    });

    const started = await service.start({ platform: "wecom" });
    expect(started.status).toBe("waiting");
    expect(started.qrUrl).toBe("https://work.weixin.qq.com/ai/qc/auth?scode=scode-xyz-1");
    expect(started.userCode).toBeNull();
    expect(scheduler.pendingDelays()).toEqual([3_000]);

    await scheduler.flushNext();
    expect(service.getState().status).toBe("waiting");

    await scheduler.flushNext();
    const done = service.getState();
    expect(done.status).toBe("connected");
    expect(done.workspaceId).toBe("aib_wecom_001");
    expect(JSON.stringify(done)).not.toContain(secret);
    expect(connectors.connectWeComRobot).toHaveBeenCalledWith("aib_wecom_001", secret);
  });

  it("runs QQ create_bind_task -> poll_bind_result with real AES-256-GCM decryption", async () => {
    const scheduler = createFakeScheduler();
    const connectors = makeConnectors();
    const fixedKey = Buffer.alloc(32, 0x42);
    const expectedKeyB64 = fixedKey.toString("base64");
    const plaintextSecret = "qq-real-app-secret-88990011";
    const iv = Buffer.alloc(12, 0x19);
    const cipher = createCipheriv("aes-256-gcm", fixedKey, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintextSecret, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const encryptedB64 = Buffer.concat([iv, ciphertext, authTag]).toString("base64");

    // Verify helper rejects tampered auth tag directly
    const tampered = Buffer.concat([iv, ciphertext, authTag]);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    expect(() => decryptQQEncryptedSecret(tampered.toString("base64"), fixedKey)).toThrow();
    expect(decryptQQEncryptedSecret(encryptedB64, expectedKeyB64)).toBe(plaintextSecret);

    let polls = 0;
    const fetchMock: ConnectorQrFetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      if (url === "https://q.qq.com/lite/create_bind_task") {
        expect(body).toEqual({ key: expectedKeyB64 });
        return jsonResponse({ retcode: 0, data: { task_id: "qq-task-99" } });
      }
      if (url === "https://q.qq.com/lite/poll_bind_result") {
        expect(body).toEqual({ task_id: "qq-task-99" });
        polls += 1;
        if (polls === 1) return jsonResponse({ retcode: 0, data: { status: 0 } });
        return jsonResponse({
          retcode: 0,
          data: {
            status: 2,
            bot_appid: "1020998877",
            bot_encrypt_secret: encryptedB64,
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const service = new ConnectorQrOnboardingService({
      connectors,
      fetch: fetchMock,
      randomBytes: () => Buffer.from(fixedKey),
      schedule: scheduler.schedule,
      now: () => 1_700_000_000_000,
    });

    const started = await service.start({ platform: "qq" });
    expect(started.status).toBe("waiting");
    expect(started.qrUrl).toBe("https://q.qq.com/qqbot/openclaw/connect.html?task_id=qq-task-99&_wv=2");
    expect(scheduler.pendingDelays()).toEqual([2_000]);

    await scheduler.flushNext();
    expect(service.getState().status).toBe("waiting");

    await scheduler.flushNext();
    const done = service.getState();
    expect(done.status).toBe("connected");
    expect(done.workspaceId).toBe("1020998877");
    expect(JSON.stringify(done)).not.toContain(plaintextSecret);
    expect(JSON.stringify(done)).not.toContain(expectedKeyB64);
    expect(connectors.connectQQRobot).toHaveBeenCalledWith("1020998877", plaintextSecret);
  });

  it("handles expiry, access_denied, cancel, and session replacement cleanly", async () => {
    const scheduler = createFakeScheduler();
    const connectors = makeConnectors();
    let mode: "expire" | "deny" | "wait" = "expire";

    const fetchMock: ConnectorQrFetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url === "https://q.qq.com/lite/create_bind_task") {
        return jsonResponse({ retcode: 0, data: { task_id: "task-expire" } });
      }
      if (url === "https://q.qq.com/lite/poll_bind_result") {
        return jsonResponse({ retcode: 0, data: { status: mode === "expire" ? 3 : 0 } });
      }
      if (url === "https://accounts.feishu.cn/oauth/v1/app/registration") {
        const params = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
        const action = params.get("action");
        if (action === "init") return jsonResponse({ ok: true });
        if (action === "begin") {
          return jsonResponse({
            device_code: "dev-deny",
            verification_uri_complete: "https://accounts.feishu.cn/qr/deny",
            expires_in: 600,
            interval: 3,
          });
        }
        if (action === "poll") {
          return jsonResponse({ error: "access_denied", error_description: "User declined authorization" }, 400);
        }
      }
      if (url.startsWith("https://work.weixin.qq.com/ai/qc/generate")) {
        return jsonResponse({
          data: { scode: "sc-replace", auth_url: "https://work.weixin.qq.com/ai/qc/auth?scode=sc-replace" },
        });
      }
      if (url.startsWith("https://work.weixin.qq.com/ai/qc/query_result")) {
        return jsonResponse({ data: { status: "waiting" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const service = new ConnectorQrOnboardingService({
      connectors,
      fetch: fetchMock,
      schedule: scheduler.schedule,
      now: () => 1_700_000_000_000,
    });

    // 1. Expired
    await service.start({ platform: "qq" });
    await scheduler.flushNext();
    expect(service.getState().status).toBe("expired");
    expect(scheduler.pendingCount()).toBe(0);

    // 2. Access denied
    mode = "deny";
    await service.start({ platform: "feishu" });
    await scheduler.flushNext();
    expect(service.getState().status).toBe("failed");
    expect(service.getState().error).toContain("User declined");
    expect(scheduler.pendingCount()).toBe(0);

    // 3. Starting a new session replaces the old one; cancel stops all polling
    mode = "wait";
    const first = await service.start({ platform: "qq" });
    expect(scheduler.pendingCount()).toBe(1);
    const second = await service.start({ platform: "wecom" });
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(second.platform).toBe("wecom");
    expect(scheduler.pendingCount()).toBe(1);

    service.cancel();
    expect(service.getState().status).toBe("idle");
    expect(scheduler.pendingCount()).toBe(0);
  });
});
