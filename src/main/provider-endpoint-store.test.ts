import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isProviderCustomEndpointSummary } from "@crewbot/contracts/ipc";
import { redactText } from "@crewbot/logging";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { runCauseEffect } from "../backend/effect-boundary";
import { decodeProviderCustomEndpointSummary } from "../preload/agent-decoding";
import { parseSetProviderCustomEndpointInput } from "./ipc/provider-handlers";
import { type ProviderEndpointCipher, ProviderEndpointStore } from "./provider-endpoint-store";

const tempRoots: string[] = [];

function makeTempFile(name = "provider-custom-endpoints.json"): string {
  const dir = mkdtempSync(join(tmpdir(), "crewbot-provider-endpoint-store-"));
  tempRoots.push(dir);
  return join(dir, name);
}

/** Deterministic reversible test cipher with an obvious prefix so plaintext is impossible on disk. */
function makeFakeCipher(options?: { canPersist?: boolean; failDecrypt?: boolean }): ProviderEndpointCipher {
  const prefix = "ENC::";
  return {
    canPersist: () => options?.canPersist ?? true,
    encrypt: (value) => Buffer.from(`${prefix}${Buffer.from(value, "utf8").toString("hex")}`, "utf8"),
    decrypt: (buffer) => {
      if (options?.failDecrypt) throw new Error("keychain locked");
      const raw = buffer.toString("utf8");
      if (!raw.startsWith(prefix)) throw new Error("invalid ciphertext");
      return Buffer.from(raw.slice(prefix.length), "hex").toString("utf8");
    },
  };
}

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("ProviderEndpointStore", () => {
  it("encrypts API keys at rest, redacts them from logs, and never returns plaintext in summaries", async () => {
    const filePath = makeTempFile();
    const cipher = makeFakeCipher();
    const secretKey = "sk-custom-secret-token-987654321";

    const store = new ProviderEndpointStore(filePath, cipher);
    expect(await Effect.runPromise(store.load())).toBeNull();
    expect(store.getSummary("claude")).toBeNull();
    expect(store.getRuntimeConfig("claude")).toBeNull();

    const summary = await runCauseEffect(
      store.set({
        provider: "claude",
        enabled: true,
        baseUrl: "https://relay.example.com",
        apiKey: secretKey,
        model: "relay-pro-4",
      }),
    );

    expect(summary).toEqual({
      provider: "claude",
      enabled: true,
      baseUrl: "https://relay.example.com",
      model: "relay-pro-4",
      hasApiKey: true,
    });
    expect("apiKey" in summary).toBe(false);
    expect("secret" in summary).toBe(false);
    expect(isProviderCustomEndpointSummary(summary)).toBe(true);
    expect(decodeProviderCustomEndpointSummary(summary)).toEqual(summary);
    expect(() => decodeProviderCustomEndpointSummary({ ...summary, apiKey: secretKey })).toThrow();

    // Disk file must contain ciphertext only, never plaintext secretKey.
    const rawDisk = readFileSync(filePath, "utf8");
    expect(rawDisk).not.toContain(secretKey);
    const parsedDisk = JSON.parse(rawDisk);
    expect(parsedDisk.version).toBe(1);
    expect(typeof parsedDisk.endpoints.claude.secret).toBe("string");

    // Runtime config decrypts in main process and registers secret for log redaction.
    const runtime = store.getRuntimeConfig("claude");
    expect(runtime).toEqual({
      provider: "claude",
      enabled: true,
      baseUrl: "https://relay.example.com",
      apiKey: secretKey,
      model: "relay-pro-4",
    });
    expect(redactText(`Authorization: Bearer ${secretKey}`)).not.toContain(secretKey);

    // Reload from disk in a fresh store instance.
    const reloaded = new ProviderEndpointStore(filePath, cipher);
    expect(await Effect.runPromise(reloaded.load())).toBeNull();
    expect(reloaded.getSummary("claude")).toEqual(summary);
    expect(reloaded.getRuntimeConfig("claude")).toEqual(runtime);
  });

  it("preserves encrypted API key on same-origin edits with blank apiKey and rejects cross-origin reuse", async () => {
    const filePath = makeTempFile();
    const cipher = makeFakeCipher();
    const initialKey = "sk-origin-bound-key-11111";

    const store = new ProviderEndpointStore(filePath, cipher);
    await Effect.runPromise(store.load());

    await runCauseEffect(
      store.set({
        provider: "codex",
        enabled: true,
        baseUrl: "https://gateway.example.com/v1",
        apiKey: initialKey,
        model: "codex-relay-1",
        wireApi: "responses",
      }),
    );

    // Same-origin path change with apiKey omitted keeps stored secret.
    const updatedSameOrigin = await runCauseEffect(
      store.set({
        provider: "codex",
        enabled: true,
        baseUrl: "https://gateway.example.com/v2",
        model: "codex-relay-2",
        wireApi: "chat",
      }),
    );
    expect(updatedSameOrigin).toEqual({
      provider: "codex",
      enabled: true,
      baseUrl: "https://gateway.example.com/v2",
      model: "codex-relay-2",
      wireApi: "chat",
      hasApiKey: true,
    });
    expect(store.getRuntimeConfig("codex")?.apiKey).toBe(initialKey);

    // Cross-origin host change with blank apiKey MUST be rejected to prevent secret exfiltration.
    await expect(
      runCauseEffect(
        store.set({
          provider: "codex",
          enabled: true,
          baseUrl: "https://evil.example.net/v1",
          wireApi: "chat",
        }),
      ),
    ).rejects.toThrow();

    // Cross-origin port change with blank apiKey MUST also be rejected.
    await expect(
      runCauseEffect(
        store.set({
          provider: "codex",
          enabled: true,
          baseUrl: "https://gateway.example.com:8443/v1",
          wireApi: "chat",
        }),
      ),
    ).rejects.toThrow();

    // Previous config stays unchanged after rejected writes.
    expect(store.getSummary("codex")?.baseUrl).toBe("https://gateway.example.com/v2");
    expect(store.getRuntimeConfig("codex")?.apiKey).toBe(initialKey);

    // Providing a fresh key for the new origin succeeds.
    const freshKey = "sk-new-host-key-22222";
    const moved = await runCauseEffect(
      store.set({
        provider: "codex",
        enabled: true,
        baseUrl: "https://other.example.org/v1",
        apiKey: freshKey,
        wireApi: "responses",
      }),
    );
    expect(moved.baseUrl).toBe("https://other.example.org/v1");
    expect(moved.hasApiKey).toBe(true);
    expect(store.getRuntimeConfig("codex")?.apiKey).toBe(freshKey);
  });

  it("returns null runtime config when disabled and clears entries cleanly", async () => {
    const filePath = makeTempFile();
    const store = new ProviderEndpointStore(filePath, makeFakeCipher());
    await Effect.runPromise(store.load());

    await runCauseEffect(
      store.set({
        provider: "hermes",
        enabled: true,
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: "sk-local-hermes-key",
        model: "local-70b",
      }),
    );
    expect(store.getRuntimeConfig("hermes")).not.toBeNull();

    // Disabling keeps summary on disk, but getRuntimeConfig returns null so CLI uses official path.
    const disabled = await runCauseEffect(
      store.set({
        provider: "hermes",
        enabled: false,
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "local-70b",
      }),
    );
    expect(disabled.enabled).toBe(false);
    expect(disabled.hasApiKey).toBe(true);
    expect(store.getRuntimeConfig("hermes")).toBeNull();

    // Clearing deletes entry & ciphertext completely.
    await runCauseEffect(store.clear("hermes"));
    expect(store.getSummary("hermes")).toBeNull();
    expect(store.getRuntimeConfig("hermes")).toBeNull();
    const disk = JSON.parse(readFileSync(filePath, "utf8"));
    expect(disk.endpoints.hermes).toBeUndefined();
  });

  it("validates URL scheme (HTTPS or localhost HTTP only), credentials, and safeStorage availability", async () => {
    const filePath = makeTempFile();
    const store = new ProviderEndpointStore(filePath, makeFakeCipher());
    await Effect.runPromise(store.load());

    // Plain HTTP for non-localhost rejected.
    await expect(
      runCauseEffect(
        store.set({
          provider: "claude",
          enabled: true,
          baseUrl: "http://remote.example.com",
        }),
      ),
    ).rejects.toThrow();

    // Embedded credentials rejected.
    await expect(
      runCauseEffect(
        store.set({
          provider: "claude",
          enabled: true,
          baseUrl: "https://user:pass@relay.example.com",
        }),
      ),
    ).rejects.toThrow();

    // Localhost HTTP allowed even without API key.
    const localSummary = await runCauseEffect(
      store.set({
        provider: "claude",
        enabled: true,
        baseUrl: "http://localhost:8787",
      }),
    );
    expect(localSummary.baseUrl).toBe("http://localhost:8787");
    expect(localSummary.hasApiKey).toBe(false);

    // IPC parser enforces identical rules and rejects unsupported providers.
    expect(() =>
      parseSetProviderCustomEndpointInput({
        provider: "grok",
        enabled: true,
        baseUrl: "https://api.example.com",
      }),
    ).toThrow();
    expect(() =>
      parseSetProviderCustomEndpointInput({
        provider: "codex",
        enabled: true,
        baseUrl: "http://remote.example.com/v1",
      }),
    ).toThrow();
    expect(
      parseSetProviderCustomEndpointInput({
        provider: "codex",
        enabled: true,
        baseUrl: "https://gateway.example.com/v1",
        wireApi: "chat",
      }),
    ).toMatchObject({ provider: "codex", baseUrl: "https://gateway.example.com/v1", wireApi: "chat" });

    // Refuses persisting an API key when OS secure storage is unavailable.
    const noStorage = new ProviderEndpointStore(makeTempFile(), makeFakeCipher({ canPersist: false }));
    await Effect.runPromise(noStorage.load());
    await expect(
      runCauseEffect(
        noStorage.set({
          provider: "claude",
          enabled: true,
          baseUrl: "https://relay.example.com",
          apiKey: "sk-cannot-save",
        }),
      ),
    ).rejects.toThrow();
  });

  it("protects corrupt or newer-version files as read-only without overwriting disk state", async () => {
    const corruptPath = makeTempFile("corrupt.json");
    const corruptPayload = "{not valid json";
    writeFileSync(corruptPath, corruptPayload, "utf8");

    const corruptStore = new ProviderEndpointStore(corruptPath, makeFakeCipher());
    const corruptError = await Effect.runPromise(corruptStore.load());
    expect(corruptError).toBeInstanceOf(Error);
    expect(corruptStore.getSummary("claude")).toBeNull();
    await expect(
      runCauseEffect(
        corruptStore.set({
          provider: "claude",
          enabled: true,
          baseUrl: "https://relay.example.com",
        }),
      ),
    ).rejects.toThrow();
    await expect(runCauseEffect(corruptStore.clear("claude"))).rejects.toThrow();
    expect(readFileSync(corruptPath, "utf8")).toBe(corruptPayload);

    const futurePath = makeTempFile("future.json");
    const futurePayload = JSON.stringify({ version: 99, endpoints: {} });
    writeFileSync(futurePath, futurePayload, "utf8");

    const futureStore = new ProviderEndpointStore(futurePath, makeFakeCipher());
    const futureError = await Effect.runPromise(futureStore.load());
    expect(futureError).toBeInstanceOf(Error);
    await expect(
      runCauseEffect(
        futureStore.set({
          provider: "codex",
          enabled: true,
          baseUrl: "https://gateway.example.com/v1",
        }),
      ),
    ).rejects.toThrow();
    expect(readFileSync(futurePath, "utf8")).toBe(futurePayload);
  });
});
