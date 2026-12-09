// @vitest-environment node

import { rm } from "node:fs/promises";
import {
  AGENT_PROVIDERS,
  KEY_ONLY_PROVIDERS,
  LOCAL_ONLY_PROVIDERS,
  PICKER_PROVIDERS,
} from "@crewbot/contracts/agent-providers";
import { afterEach, describe, expect, it } from "vitest";
import { runCauseEffect } from "../backend/effect-boundary";
import { createPiKeyExtension, DEFAULT_ZHIPU_BASE_URL, resolveZhipuBaseUrl } from "./pi-key-providers";
import { requireProviderDriver } from "./provider-drivers";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("zhipu provider & domestic-first provider ordering", () => {
  it("places domestic providers kimi, deepseek, zhipu first in AGENT_PROVIDERS and PICKER_PROVIDERS", () => {
    expect(AGENT_PROVIDERS.slice(0, 3)).toEqual(["kimi", "deepseek", "zhipu"]);
    expect(PICKER_PROVIDERS.slice(0, 3)).toEqual(["kimi", "deepseek", "zhipu"]);
    expect(LOCAL_ONLY_PROVIDERS).toContain("zhipu");
    expect(KEY_ONLY_PROVIDERS).toContain("zhipu");
  });

  it("resolves Zhipu base URL safely with Coding Plan default and ZHIPU_BASE_URL override", () => {
    expect(DEFAULT_ZHIPU_BASE_URL).toBe("https://open.bigmodel.cn/api/coding/paas/v4");
    expect(resolveZhipuBaseUrl(undefined)).toBe("https://open.bigmodel.cn/api/coding/paas/v4");
    expect(resolveZhipuBaseUrl("https://open.bigmodel.cn/api/paas/v4/")).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(resolveZhipuBaseUrl("https://api.z.ai/api/coding/paas/v4/")).toBe("https://api.z.ai/api/coding/paas/v4");
    expect(resolveZhipuBaseUrl("http://insecure.example.com/v4")).toBe("https://open.bigmodel.cn/api/coding/paas/v4");
    expect(resolveZhipuBaseUrl("not-a-url")).toBe("https://open.bigmodel.cn/api/coding/paas/v4");
  });

  it("registers zhipu extension with Coding Plan endpoint, ZHIPU_BASE_URL support, and GLM coding models", async () => {
    const extension = await runCauseEffect(createPiKeyExtension("zhipu", "sk-zhipu-test-key"));
    cleanups.push(() => runCauseEffect(extension.close()));

    expect(extension.environment).toEqual({ CREWBOT_PI_ZHIPU_API_KEY: "sk-zhipu-test-key" });
    expect(extension.secrets).toEqual(["sk-zhipu-test-key"]);

    const { readFile } = await import("node:fs/promises");
    const source = await readFile(extension.path, "utf8");
    expect(source).not.toContain("sk-zhipu-test-key");
    expect(source).toContain("https://open.bigmodel.cn/api/coding/paas/v4");
    expect(source).toContain("process.env.ZHIPU_BASE_URL");

    // Execute generated extension in isolation with a mock Pi host.
    interface RegisteredProviderConfig {
      baseUrl: string;
      api: string;
      apiKey: string;
      headers?: Record<string, string>;
      models: Array<{ id: string; name: string }>;
    }
    const registered: Array<{ name: string; config: RegisteredProviderConfig }> = [];
    const previousKey = process.env.CREWBOT_PI_ZHIPU_API_KEY;
    const previousBase = process.env.ZHIPU_BASE_URL;
    process.env.CREWBOT_PI_ZHIPU_API_KEY = "sk-zhipu-test-key";
    delete process.env.ZHIPU_BASE_URL;
    try {
      const moduleUrl = new URL(`file:///${extension.path.replaceAll("\\", "/")}`).href;
      const loaded = await import(moduleUrl);
      loaded.default({
        registerProvider(name: string, config: RegisteredProviderConfig) {
          registered.push({ name, config });
        },
      });
    } finally {
      if (previousKey === undefined) delete process.env.CREWBOT_PI_ZHIPU_API_KEY;
      else process.env.CREWBOT_PI_ZHIPU_API_KEY = previousKey;
      if (previousBase === undefined) delete process.env.ZHIPU_BASE_URL;
      else process.env.ZHIPU_BASE_URL = previousBase;
      await rm(extension.path, { force: true }).catch(() => undefined);
    }

    expect(registered).toHaveLength(1);
    const entry = registered[0];
    expect(entry?.name).toBe("zhipu");
    expect(entry?.config.baseUrl).toBe("https://open.bigmodel.cn/api/coding/paas/v4");
    expect(entry?.config.api).toBe("openai-completions");
    expect(entry?.config.headers).toEqual({ Authorization: "Bearer sk-zhipu-test-key" });
    const models = Array.isArray(entry?.config.models) ? entry.config.models : [];
    expect(models.map((item) => item.id)).toEqual(["glm-5.1", "glm-5", "glm-4.7", "glm-4.6", "glm-4.5"]);
  });

  it("wires zhipu driver as a Pi key-only provider", () => {
    const driver = requireProviderDriver("zhipu");
    expect(driver.cliProvider).toBe("pi");
    expect(driver.signIn).toEqual({ kind: "external" });
    expect(driver.authState(null)).toEqual({ kind: "zhipu", email: null });
  });
});
