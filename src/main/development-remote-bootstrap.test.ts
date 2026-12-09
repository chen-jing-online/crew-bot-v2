import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { developmentRemoteSignIn } from "./development-remote-bootstrap";

describe("development remote auto sign-in", () => {
  it("does not run the sign-in when this computer has no account service", async () => {
    let signedIn = false;
    const signIn = Effect.sync(() => {
      signedIn = true;
    });
    await Effect.runPromise(developmentRemoteSignIn(signIn, {}));
    await Effect.runPromise(developmentRemoteSignIn(signIn, { CREWBOT_AUTH_API_URL: "  " }));
    expect(signedIn).toBe(false);
  });

  it("still runs the sign-in when an account service is configured", async () => {
    let signedIn = false;
    const signIn = Effect.sync(() => {
      signedIn = true;
    });
    await Effect.runPromise(developmentRemoteSignIn(signIn, { CREWBOT_AUTH_API_URL: "https://auth.example.com" }));
    expect(signedIn).toBe(true);
  });
});
