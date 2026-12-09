import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isLocalAccount, LOCAL_ACCOUNT_EMAIL } from "@crewbot/contracts/personal-local-mode";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CentralAuthManager } from "./central-auth-manager";
import {
  accountServicesEnabled,
  LOCAL_ACCOUNT_AVATAR_PREFIX,
  LOCAL_ACCOUNT_FILE,
  loadLocalAccount,
  relaysEnabled,
  resolveLocalAccountAvatar,
  updateLocalAccountAvatar,
  updateLocalAccountName,
  usesLocalAccount,
} from "./personal-local-mode";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "crewbot-local-account-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("usesLocalAccount", () => {
  it("is on when no account service is configured", () => {
    expect(usesLocalAccount({})).toBe(true);
    expect(usesLocalAccount({ CREWBOT_AUTH_API_URL: "  " })).toBe(true);
  });

  it("is off when a self-hosted account service is configured", () => {
    expect(usesLocalAccount({ CREWBOT_AUTH_API_URL: "https://auth.example.com" })).toBe(false);
  });
});

describe("a self-hosted account service in personal local mode", () => {
  const env = { CREWBOT_AUTH_API_URL: "https://auth.example.com" };

  it("signs people in but keeps push and Mobile Connect off", () => {
    expect(usesLocalAccount(env)).toBe(false);
    expect(accountServicesEnabled(env)).toBe(false);
  });

  it("keeps the relays off unless a Signal address is set", () => {
    expect(relaysEnabled(env)).toBe(false);
    expect(relaysEnabled({ ...env, CREWBOT_REMOTE_SIGNAL_URL: "wss://signal.example.com" })).toBe(true);
  });
});

describe("loadLocalAccount", () => {
  it("keeps the same id across starts", async () => {
    const first = await Effect.runPromise(loadLocalAccount(directory));
    const second = await Effect.runPromise(loadLocalAccount(directory));
    expect(second.id).toBe(first.id);
    expect(first.email).toBe(LOCAL_ACCOUNT_EMAIL);
    expect(isLocalAccount(first)).toBe(true);
    const stored = JSON.parse(await readFile(join(directory, LOCAL_ACCOUNT_FILE), "utf8"));
    expect(stored).toEqual({ version: 1, id: first.id });
  });

  it("replaces a file that is not valid", async () => {
    await writeFile(join(directory, LOCAL_ACCOUNT_FILE), "{ not json");
    const account = await Effect.runPromise(loadLocalAccount(directory));
    expect(account.id).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("persists 1-2 character Chinese names and local avatars across restarts", async () => {
    const initial = await Effect.runPromise(loadLocalAccount(directory));
    expect(await Effect.runPromise(updateLocalAccountName(directory, " 林 "))).toBe("林");
    expect(await Effect.runPromise(updateLocalAccountName(directory, "林晓"))).toBe("林晓");

    const pngBytes = new Uint8Array([137, 80, 78, 71]);
    const pngUrl = await Effect.runPromise(
      updateLocalAccountAvatar(directory, { mimeType: "image/png", bytes: pngBytes }),
    );
    expect(pngUrl).toMatch(/^crewbot-avatar:\/\/user\/local\?v=[0-9a-f]+$/u);

    const reloaded = await Effect.runPromise(loadLocalAccount(directory));
    expect(reloaded.id).toBe(initial.id);
    expect(reloaded.name).toBe("林晓");
    expect(reloaded.avatarUrl).toBe(pngUrl);

    const resolvedPng = await Effect.runPromise(resolveLocalAccountAvatar(directory));
    expect(resolvedPng).toMatchObject({
      path: join(directory, `${LOCAL_ACCOUNT_AVATAR_PREFIX}.png`),
      mimeType: "image/png",
    });

    // Replacing PNG with WebP removes the old extension and rotates the version query.
    const webpUrl = await Effect.runPromise(
      updateLocalAccountAvatar(directory, { mimeType: "image/webp", bytes: new Uint8Array([82, 73, 70, 70]) }),
    );
    expect(webpUrl).not.toBe(pngUrl);
    await expect(readFile(join(directory, `${LOCAL_ACCOUNT_AVATAR_PREFIX}.png`))).rejects.toThrow();

    // Missing disk avatar gracefully degrades to null instead of crashing startup.
    await rm(join(directory, `${LOCAL_ACCOUNT_AVATAR_PREFIX}.webp`), { force: true });
    const afterMissingFile = await Effect.runPromise(loadLocalAccount(directory));
    expect(afterMissingFile.name).toBe("林晓");
    expect(afterMissingFile.avatarUrl).toBeNull();

    // Explicit null removal clears avatar metadata while preserving id and name.
    await Effect.runPromise(updateLocalAccountAvatar(directory, { mimeType: "image/png", bytes: pngBytes }));
    expect(await Effect.runPromise(updateLocalAccountAvatar(directory, null))).toBeNull();
    const afterRemove = await Effect.runPromise(loadLocalAccount(directory));
    expect(afterRemove.id).toBe(initial.id);
    expect(afterRemove.name).toBe("林晓");
    expect(afterRemove.avatarUrl).toBeNull();
  });
});

describe("CentralAuthManager with a local account", () => {
  function manager(fetch: typeof globalThis.fetch, withLocalProfile = false) {
    return new CentralAuthManager({
      apiUrl: "https://api.example.invalid",
      storagePath: join(directory, "central-auth.json"),
      encrypt: (value) => Buffer.from(value),
      decrypt: (value) => value.toString(),
      fetch,
      localAccount: {
        id: "6f1c1b8e-6f43-4a0f-9d50-0d5b2b1b9a11",
        email: LOCAL_ACCOUNT_EMAIL,
        name: "Owner",
        avatarUrl: null,
        chatColor: null,
      },
      ...(withLocalProfile
        ? {
            localProfile: {
              updateName: (name) => updateLocalAccountName(directory, name),
              updateAvatar: (image) => updateLocalAccountAvatar(directory, image),
            },
          }
        : {}),
    });
  }

  it("is signed in at once and sends no request", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const auth = manager(fetch);
    const state = await Effect.runPromise(auth.initialize());
    expect(state.status).toBe("signed_in");
    expect(await Effect.runPromise(auth.refreshProfile())).toEqual(state);
    expect(await Effect.runPromise(auth.logout())).toEqual(state);
    expect(await Effect.runPromise(auth.requestEmailCode("someone@example.com"))).toEqual(state);
    await expect(
      Effect.runPromise(auth.requestAuthorized("/v1/me", { method: "GET" }, (value) => value)),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    await Effect.runPromise(auth.dispose());
  });

  it("updates local display name and avatar in state and broadcasts change events offline", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const auth = manager(fetch, true);
    const states: string[] = [];
    auth.on("changed", (next) => {
      if (next.status === "signed_in") states.push(`${next.user.name ?? ""}|${next.user.avatarUrl ?? "null"}`);
    });

    await Effect.runPromise(auth.initialize());
    const afterName = await Effect.runPromise(auth.updateName("林晓"));
    expect(afterName).toMatchObject({ status: "signed_in", user: { name: "林晓" } });

    const afterAvatar = await Effect.runPromise(
      auth.updateAvatar({ mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) }),
    );
    expect(afterAvatar.status).toBe("signed_in");
    if (afterAvatar.status === "signed_in") {
      expect(afterAvatar.user.avatarUrl).toMatch(/^crewbot-avatar:\/\/user\/local\?v=/u);
    }

    const afterRemove = await Effect.runPromise(auth.updateAvatar(null));
    expect(afterRemove).toMatchObject({ status: "signed_in", user: { name: "林晓", avatarUrl: null } });
    expect(states.length).toBeGreaterThanOrEqual(3);
    expect(fetch).not.toHaveBeenCalled();
    await Effect.runPromise(auth.dispose());
  });
});
