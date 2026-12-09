import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CentralAuthManager } from "./central-auth-manager";
import { parseProfileName, parseSetPasswordInput } from "./ipc/app-inputs";

const USER = {
  id: "user-1",
  email: "new@example.com",
  name: null,
  avatarUrl: null,
  chatColor: null,
};

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "crewbot-school-beta-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A school account service that answers each path with the response the test gives. */
function service(responses: Record<string, () => Response>) {
  const calls: { path: string; body: unknown }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>();
  fetch.mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const raw = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ path, body: raw === undefined ? undefined : JSON.parse(raw) });
    const answer = responses[path];
    if (!answer) return json({ error: { code: "not_found", message: "Not found." } }, 404);
    return answer();
  });
  const auth = new CentralAuthManager({
    apiUrl: "https://auth.example.invalid",
    storagePath: join(directory, "central-auth.bin"),
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString(),
    fetch,
  });
  return { auth, calls };
}

describe("CentralAuthManager with a school account service", () => {
  it("registers a new address with the invite code it asked its code with", async () => {
    const { auth, calls } = service({
      "/v1/auth/email/start": () => json({ challengeId: "c1", expiresAt: Date.now() + 600_000 }),
      "/v1/auth/email/verify": () => json({ sessionToken: "sa_token", user: USER }),
    });
    const sent = await Effect.runPromise(auth.requestEmailCode("New@Example.com", { inviteCode: " beta-1 " }));
    expect(sent.status).toBe("code_sent");
    const signedIn = await Effect.runPromise(auth.verifyEmailCode("c1", "123456"));
    expect(signedIn.status).toBe("signed_in");
    expect(calls.map((call) => call.body)).toEqual([
      { email: "new@example.com", inviteCode: "BETA-1" },
      { challengeId: "c1", code: "123456", inviteCode: "BETA-1" },
    ]);
    await Effect.runPromise(auth.dispose());
  });

  it("shows the service's issue when the invite code is missing", async () => {
    const { auth } = service({
      "/v1/auth/email/start": () =>
        json({ error: { code: "invite_code_required", message: "An invite code is required." } }, 400),
    });
    const state = await Effect.runPromise(auth.requestEmailCode("new@example.com"));
    expect(state).toMatchObject({ status: "error", issue: { code: "invite_code_required" } });
    await Effect.runPromise(auth.dispose());
  });

  it("signs in with a password", async () => {
    const { auth, calls } = service({
      "/v1/auth/password/login": () => json({ sessionToken: "sa_token", user: USER }),
    });
    const state = await Effect.runPromise(auth.signInWithPassword(" New@Example.com ", "secret pass"));
    expect(state).toMatchObject({ status: "signed_in", user: { id: "user-1" } });
    expect(calls[0]?.body).toEqual({ email: "new@example.com", password: "secret pass" });
    await Effect.runPromise(auth.dispose());
  });

  it("keeps the user signed out on a wrong password", async () => {
    const { auth } = service({
      "/v1/auth/password/login": () =>
        json({ error: { code: "invalid_credentials", message: "Invalid email or password." } }, 401),
    });
    const state = await Effect.runPromise(auth.signInWithPassword("new@example.com", "wrong pass"));
    expect(state).toMatchObject({ status: "error", issue: { code: "invalid_credentials" } });
    await Effect.runPromise(auth.dispose());
  });

  it("resets a forgotten password and signs in with the new one", async () => {
    const { auth, calls } = service({
      "/v1/auth/email/start": () => json({ challengeId: "c2", expiresAt: Date.now() + 600_000 }),
      "/v1/auth/password/reset": () => new Response(null, { status: 204 }),
      "/v1/auth/password/login": () => json({ sessionToken: "sa_token", user: USER }),
    });
    await Effect.runPromise(auth.requestEmailCode("new@example.com", { purpose: "reset_password" }));
    const state = await Effect.runPromise(
      auth.resetPassword({ email: "new@example.com", challengeId: "c2", code: "654321", newPassword: "new secret" }),
    );
    expect(state.status).toBe("signed_in");
    expect(calls.map((call) => call.path)).toEqual([
      "/v1/auth/email/start",
      "/v1/auth/password/reset",
      "/v1/auth/password/login",
    ]);
    expect(calls[0]?.body).toEqual({ email: "new@example.com", purpose: "reset_password" });
    await Effect.runPromise(auth.dispose());
  });

  it("requests a password verification code while signed in without changing auth.#state", async () => {
    let startShouldFail = false;
    const { auth, calls } = service({
      "/v1/auth/password/login": () => json({ sessionToken: "sa_token", user: { ...USER, hasPassword: false } }),
      "/v1/auth/email/start": () =>
        startShouldFail
          ? json({ error: { code: "rate_limited", message: "Too many tries." } }, 429)
          : json({ challengeId: "pw-c1", expiresAt: Date.now() + 600_000, developmentCode: "K7Q2M9X4" }),
    });

    const signedIn = await Effect.runPromise(auth.signInWithPassword("new@example.com", "secret pass"));
    expect(signedIn).toMatchObject({ status: "signed_in", user: { id: "user-1", hasPassword: false } });

    const stateTransitions: string[] = [];
    auth.on("changed", (next) => stateTransitions.push(next.status));

    const challenge = await Effect.runPromise(auth.requestPasswordCode());
    expect(challenge.challengeId).toBe("pw-c1");
    expect(challenge.developmentCode).toBe("K7Q2M9X4");
    expect(challenge.resendAt).toBeGreaterThan(Date.now());
    expect(calls.at(-1)?.body).toEqual({ email: "new@example.com", purpose: "reset_password" });
    expect(auth.getState()).toEqual(signedIn);
    expect(stateTransitions).toEqual([]);

    // Even when `/v1/auth/email/start` fails, `#state` must remain `signed_in` (never kicked to login).
    startShouldFail = true;
    await expect(Effect.runPromise(auth.requestPasswordCode())).rejects.toThrow();
    expect(auth.getState()).toEqual(signedIn);
    expect(stateTransitions).toEqual([]);

    await Effect.runPromise(auth.dispose());
  });

  it("sets password via both currentPassword and challengeId+code channels and updates hasPassword", async () => {
    let rejectCurrentPassword = false;
    const { auth, calls } = service({
      "/v1/auth/password/login": () => json({ sessionToken: "sa_token", user: { ...USER, hasPassword: false } }),
      "/v1/auth/password/set": () =>
        rejectCurrentPassword
          ? json({ error: { code: "invalid_credentials", message: "Current password is wrong." } }, 401)
          : new Response(null, { status: 204 }),
    });

    await Effect.runPromise(auth.signInWithPassword("new@example.com", "secret pass"));
    expect(auth.getState()).toMatchObject({ status: "signed_in", user: { hasPassword: false } });

    // 1. Initial password setup with email verification code flips hasPassword -> true.
    await Effect.runPromise(
      auth.setPassword({ challengeId: "pw-c1", code: "K7Q2M9X4", newPassword: "first-password-1" }),
    );
    expect(calls.at(-1)).toEqual({
      path: "/v1/auth/password/set",
      body: { challengeId: "pw-c1", code: "K7Q2M9X4", newPassword: "first-password-1" },
    });
    expect(auth.getState()).toMatchObject({ status: "signed_in", user: { hasPassword: true } });

    // 2. Changing password with currentPassword sends currentPassword + newPassword.
    await Effect.runPromise(
      auth.setPassword({ currentPassword: "first-password-1", newPassword: "second-password-2" }),
    );
    expect(calls.at(-1)).toEqual({
      path: "/v1/auth/password/set",
      body: { currentPassword: "first-password-1", newPassword: "second-password-2" },
    });

    // 3. A wrong currentPassword (401 invalid_credentials) rejects without revoking the session.
    rejectCurrentPassword = true;
    await expect(
      Effect.runPromise(auth.setPassword({ currentPassword: "wrong-pass", newPassword: "third-password-3" })),
    ).rejects.toThrow();
    expect(auth.getState()).toMatchObject({ status: "signed_in", user: { id: "user-1", hasPassword: true } });

    await Effect.runPromise(auth.dispose());
  });
});

describe("IPC input validation for P-5 profile & dual-channel password change", () => {
  it("accepts 1-2 character Chinese profile names and dual-channel SetPasswordInput", () => {
    expect(parseProfileName("林")).toBe("林");
    expect(parseProfileName(" 林晓 ")).toBe("林晓");

    expect(parseSetPasswordInput({ currentPassword: "old-password", newPassword: "new-password" })).toEqual({
      currentPassword: "old-password",
      newPassword: "new-password",
    });
    expect(parseSetPasswordInput({ challengeId: "ch-1", code: "K7Q2M9X4", newPassword: "new-password" })).toEqual({
      challengeId: "ch-1",
      code: "K7Q2M9X4",
      newPassword: "new-password",
    });

    expect(() => parseSetPasswordInput({ newPassword: "new-password" })).toThrow();
    expect(() =>
      parseSetPasswordInput({
        currentPassword: "old-password",
        challengeId: "ch-1",
        code: "K7Q2M9X4",
        newPassword: "new-password",
      }),
    ).toThrow();
    expect(() => parseSetPasswordInput({ currentPassword: "old-password", newPassword: "short" })).toThrow();
  });
});
