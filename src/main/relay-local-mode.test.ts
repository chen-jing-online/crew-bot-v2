import { Effect, Result } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCauseEffect } from "../backend/effect-boundary";
import { CentralAuthOperationError } from "./central-auth-effects";
import type { GitHubRouteTicket } from "./central-auth-manager";
import { GitHubRelay } from "./github-relay";
import { HostEventsFailure } from "./host-events-api";
import { accountServicesEnabled, relaysEnabled } from "./personal-local-mode";
import { RemoteWorkflowError } from "./remote-service-effects";
import { SignalIngress } from "./signal-ingress";
import { WebhookRelay } from "./webhook-relay";

const closed = new RemoteWorkflowError({ cause: new Error("closed") });
const refused = new CentralAuthOperationError({ cause: new Error("closed") });

function closedIngress(connect: boolean): { ingress: SignalIngress; tickets: () => number } {
  let tickets = 0;
  const ingress = new SignalIngress({
    hostId: () => "host-1",
    signedIn: () => true,
    connect,
    issueTicket: () => {
      tickets += 1;
      return Effect.fail(closed);
    },
    issueWebhookRoute: () => Effect.fail(closed),
    issueGitHubRoute: () => Effect.fail(closed),
  });
  return { ingress, tickets: () => tickets };
}

describe("relay startup without a self-hosted endpoint", () => {
  const ingresses: SignalIngress[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(ingresses.splice(0).map((ingress) => Effect.runPromise(ingress.dispose())));
  });

  it("keeps relays and account services off when neither endpoint is set", () => {
    expect(relaysEnabled({})).toBe(false);
    expect(accountServicesEnabled({})).toBe(false);
    expect(relaysEnabled({ CREWBOT_AUTH_API_URL: "  ", CREWBOT_REMOTE_SIGNAL_URL: " " })).toBe(false);
    expect(relaysEnabled({ REMOTE_SIGNAL_URL: "  " })).toBe(false);
  });

  it("starts relays only for a self-hosted Signal address", () => {
    // A self-hosted account service signs people in. In personal local mode it starts no relay.
    expect(relaysEnabled({ CREWBOT_AUTH_API_URL: "https://auth.example" })).toBe(false);
    expect(accountServicesEnabled({ CREWBOT_AUTH_API_URL: "https://auth.example" })).toBe(false);
    expect(relaysEnabled({ CREWBOT_REMOTE_SIGNAL_URL: "wss://signal.example/v1" })).toBe(true);
    expect(relaysEnabled({ REMOTE_SIGNAL_URL: "wss://signal.example" })).toBe(true);
    // Push and Mobile Connect do not read the Signal address. They stay down without an account service.
    expect(accountServicesEnabled({ CREWBOT_REMOTE_SIGNAL_URL: "wss://signal.example/v1" })).toBe(false);
  });

  it("does not open a Signal socket or schedule a reconnect", async () => {
    vi.useFakeTimers();
    const { ingress, tickets } = closedIngress(relaysEnabled({}));
    ingresses.push(ingress);
    let accountCalls = 0;
    const github = new GitHubRelay({
      account: {
        issueGitHubRoute(): Effect.Effect<GitHubRouteTicket, CentralAuthOperationError> {
          accountCalls += 1;
          return Effect.fail(refused);
        },
      },
      githubToken: () => Effect.succeed("token"),
      ingress: () => ingress,
    });
    github.setRepositories(["owner/name"]);
    const releaseWebhooks = ingress.acquireWebhooks();
    ingress.reconnect();
    releaseWebhooks();
    github.setRepositories([]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tickets()).toBe(0);
    expect(accountCalls).toBe(0);
    expect(ingress.state()).toBe("unavailable");
    expect(ingress.githubReady()).toBe(false);
    expect(ingress.webhookReady()).toBe(false);
  });

  it("does not register a webhook route or hold the socket", async () => {
    const { ingress, tickets } = closedIngress(false);
    ingresses.push(ingress);
    let calls = 0;
    const relay = new WebhookRelay({
      requests: relaysEnabled({}),
      ingress,
      hostId: () => "host-1",
      ensureHost: () => {
        calls += 1;
        return Effect.void;
      },
      account: {
        registerWebhookRoute: () => {
          calls += 1;
          return Effect.fail(refused);
        },
        revokeWebhookRoute: () => {
          calls += 1;
          return Effect.fail(refused);
        },
        issueRemoteHostTicket: () => {
          calls += 1;
          return Effect.fail(refused);
        },
      },
    });
    expect(relay.relaying()).toBe(false);
    relay.setEnabled(true);
    relay.setAccountActive(true);
    relay.refresh();
    await expect(runCauseEffect(relay.ensureHost())).resolves.toBeUndefined();
    for (const operation of [relay.registerRoute("route-1"), relay.revokeRoute("route-1")]) {
      const result = await Effect.runPromise(Effect.result(operation));
      if (!Result.isFailure(result) || !(result.failure instanceof HostEventsFailure)) {
        throw new Error("The webhook relay should refuse the route.");
      }
      expect(result.failure.cause).toBeInstanceOf(Error);
      if (result.failure.cause instanceof Error) {
        expect(result.failure.cause.message).toBe(
          "The public webhook route is not ready. Check the host connection and try again.",
        );
      }
    }
    expect(calls).toBe(0);
    expect(tickets()).toBe(0);
    relay.stop();
  });
});
