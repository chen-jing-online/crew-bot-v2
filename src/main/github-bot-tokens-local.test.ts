import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { GitHubBotTokens } from "./github-bot-tokens";
import { accountServicesEnabled } from "./personal-local-mode";

const ACCOUNT_SERVICE_FALLBACKS = ["http://127.0.0.1:3100", "https://api.crewbot.invalid"] as const;

describe("GitHub bot tokens without an account service", () => {
  it("sends no request to the account service fallback", async () => {
    expect(accountServicesEnabled({})).toBe(false);
    for (const apiUrl of ACCOUNT_SERVICE_FALLBACKS) {
      let calls = 0;
      const tokens = new GitHubBotTokens({
        apiUrl,
        requests: accountServicesEnabled({}),
        now: () => 0,
        fetch: () => {
          calls += 1;
          return Promise.reject(new Error("request"));
        },
      });
      tokens.invalidate();
      expect(tokens.due()).toBe(false);
      await expect(Effect.runPromise(tokens.renew("user-token"))).resolves.toBe(false);
      expect(tokens.forRepository("owner", "repo")).toBeNull();
      expect(calls).toBe(0);
    }
  });

  it("keeps asking nothing when a self-hosted service only signs people in", () => {
    expect(accountServicesEnabled({ CREWBOT_AUTH_API_URL: "https://auth.example" })).toBe(false);
  });

  it("asks an account service for installation tokens when its requests are on", async () => {
    let url = "";
    const tokens = new GitHubBotTokens({
      apiUrl: "https://auth.example",
      requests: true,
      now: () => 0,
      fetch: (requested) => {
        url = requested;
        return Promise.resolve(new Response(null, { status: 503 }));
      },
    });
    expect(tokens.due()).toBe(true);
    await expect(Effect.runPromise(tokens.renew("user-token"))).resolves.toBe(false);
    expect(url).toBe("https://auth.example/v1/github/installation-tokens");
  });
});
