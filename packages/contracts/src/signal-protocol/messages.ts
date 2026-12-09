// The Signal wire protocol: the frames a peer and the Signal service exchange over `WSS /v1/signal`.
//
// Signal (`remote/api`) relays SDP and ICE between a host and its clients and hands out resume
// tokens and TURN credentials. Team chats, files and commands never pass through it - those travel
// on the WebRTC data channels it helped negotiate, and their protocol is `../team-protocol` instead.
// The one exception is Slack: the crew bot Slack app posts every workspace's events to Signal.
// Signal checks the Slack signature, reads only the workspace ID, and passes the request body to
// the `ingress` socket of the host that the workspace is linked to, without storing or logging it.
// Discord is the second: Signal holds the crew bot Discord bot's Gateway connection, passes each
// guild's mentions of crew bot to the guild's host, and makes the host's Discord calls
// (`./discord-api.ts`).
// Telegram is the third: the crew bot bot's updates come to Signal, which passes each to the host of
// its chat, and the host calls the Bot API through Signal, which holds the token (`./telegram-route.ts`).
// GitHub is the fourth: the crew bot GitHub App's events come to Signal, which checks the App's
// signature and passes each to every host whose GitHub triggers watch its repository
// (`./github-route.ts`).
//
// Three parties speak this and none of them ships together: the service
// (`remote/api/src/signal-service.ts`), the shared client that mobile and the future web client run
// (`packages/team-client/src/remote-peer.ts`), and the desktop's hidden-window peer
// (`src/renderer/src/features/team/team-webrtc.ts`). Each wrote these shapes out by hand, and the
// desktop's copies had degraded into a flat `.loose()` bag of optionals: `sdp`, `candidate` and
// `resumeToken` were `string | undefined` on every branch, so the compiler could not tell a `ready`
// from an `ice-candidate` and every field had to be re-checked at the point of use.
//
// Types and constants only, so a client pays nothing at runtime to import them. Validation is one
// implementation per trust direction and is deliberately not shared: `remote/api` keeps its zod
// schema for the untrusted *client* input it accepts - byte limits, identifier patterns, a closed
// discriminated union - and `./decode.ts` carries the guards a client runs over the *service's*
// output. Neither is the other's mirror, and neither should grow into it.
//
// Unlike `../team-protocol` there are no frozen per-version artifacts here, because this protocol
// has only ever had one version. `version` on these frames is the socket protocol; the app protocol
// negotiated on the data channels is a different number entirely.

import type { GitHubDeliveryStatus } from "./github-route";
import type { RemoteMemberRole } from "./ticket";
import type { WebhookSignatureFormat } from "./webhook-route";

export const SIGNAL_PROTOCOL_VERSION = 1;
export type SignalProtocolVersion = typeof SIGNAL_PROTOCOL_VERSION;

// Signal rejects a frame larger than this before it parses it.
export const SIGNAL_MESSAGE_BYTES_LIMIT = 64 * 1024;

// How long the TURN credentials Signal hands out stay usable. `remote/api` mints them for exactly
// this, capped by the session's own expiry.
export const SIGNAL_TURN_CREDENTIAL_TTL_SECONDS = 60 * 60;

// When a connected peer should ask for replacements: three quarters of the way through, leaving a
// quarter of an hour to retry a refresh that throws or lands on a socket that is reconnecting.
// Derived from the TTL rather than restated beside it because the service and both clients each
// held their own copy of this relationship and nothing linked them - shortening the service's TTL
// would have left both peers refreshing on the old schedule with credentials that had already
// expired, and a peer only notices that when it needs the relay, so the connection would have kept
// working for everyone except the users behind a symmetric NAT.
export const SIGNAL_TURN_REFRESH_INTERVAL_MS = Math.floor(SIGNAL_TURN_CREDENTIAL_TTL_SECONDS * 0.75) * 1_000;

// How long Signal keeps a client's connection after the client's socket closes, so the client can
// resume it with its resume token. Then Signal tells the host to drop the connection. A Signal that
// sends no `reconnectGraceMs` in `ready` uses the default. The client value is for a host that
// multiplexes: an older host serves one session, and a kept connection would hold off the others.
export const SIGNAL_DEFAULT_RECONNECT_GRACE_MS = 30_000;
export const SIGNAL_CLIENT_RECONNECT_GRACE_MS = 10 * 60_000;

// The code that the desktop's WebRTC window gives main in `signal-closed` when it replaced a host
// socket that did not answer in time. It is not a WebSocket close code and never goes to Signal.
export const SIGNAL_NO_READY_CLOSE_CODE = "no-ready";

// Which side of the relay a socket is. Only a host may set `multiplex`. An `ingress` socket belongs
// to a host too, but it only receives Slack and Discord deliveries: Signal never attaches a client
// to it, so it can stay open while the host is not published.
export type SignalPeer = "host" | "client" | "ingress";

// The largest generic webhook body Signal passes to a host. Signal does not inspect or retain it.
export const WEBHOOK_DELIVERY_BODY_BYTES_LIMIT = 64 * 1024;

// The largest sealed `queued-delivery` frame: one delivery, encoded as base64url twice.
export const QUEUED_DELIVERY_SEALED_LIMIT = 512 * 1024;

export type WebhookDeliveryStatus = 200 | 202 | 400 | 401 | 404 | 413 | 429 | 503;

// Which negotiation a relayed frame belongs to. One socket carries both.
export type SignalChannel = "team" | "remote-desktop";

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const SIGNAL_ERROR_CODES = [
  "authentication_required",
  "invalid_message",
  "host_unavailable",
  "host_busy",
  "permission_denied",
  "rate_limited",
  "session_revoked",
  "protocol_error",
] as const;

// What the service emits. A client must not narrow an incoming code to this - see the `error` frame.
export type SignalErrorCode = (typeof SIGNAL_ERROR_CODES)[number];

// The frames Signal passes through untouched: whatever one peer sends, the other receives exactly
// this. Both unions below include them, which is why they are named once.
export type SignalRelayMessage =
  | {
      type: "offer" | "answer";
      version: SignalProtocolVersion;
      connectionId: string;
      channel: SignalChannel;
      sdp: string;
    }
  | {
      type: "ice-candidate";
      version: SignalProtocolVersion;
      connectionId: string;
      channel: SignalChannel;
      candidate: string;
      sdpMid: string | null;
      sdpMLineIndex: number | null;
    }
  | { type: "ice-restart"; version: SignalProtocolVersion; connectionId: string; channel: SignalChannel }
  // A null `connectionId` asks for the socket's own credentials rather than one connection's.
  | { type: "turn-refresh"; version: SignalProtocolVersion; connectionId: string | null }
  | { type: "disconnect"; version: SignalProtocolVersion; connectionId: string };

export type SignalClientMessage =
  | {
      type: "hello";
      version: SignalProtocolVersion;
      peer: SignalPeer;
      // A remote ticket on the first connect, a resume token on every reconnect after it.
      token: string;
      multiplex?: boolean;
      // `client` only, and optional: when the host is offline, keep this socket open and send
      // `host-waiting` instead of the `host_unavailable` error. An older Signal ignores it and fails
      // the hello as before.
      waitForHost?: boolean;
      // `ingress` only: the generic webhook route ticket (`./webhook-route.ts`) that names the
      // opaque webhook routes whose requests this socket receives.
      webhookRoute?: string;
      // `ingress` only, and optional: the GitHub route ticket (`./github-route.ts`) that names the
      // repositories whose GitHub events this socket receives.
      githubRoute?: string;
      // `ingress` only, and optional: the host's queue key (`./ingress-queue.ts`). With it, Signal
      // keeps the events of a route for this host while the host starts.
      queueKey?: string;
      // `ingress` only, and optional: the webhook signature formats that this host checks in addition
      // to `X-CrewBot-Signature` (`./webhook-route.ts`). An older Signal ignores it, and Signal ignores
      // a format that it does not know.
      webhookFormats?: string[];
    }
  // An `ingress` socket handled one `queued-delivery`. Signal keeps a kept event until this comes, and
  // sends it again on the host's next hello. Sent only to a Signal whose `ready` named `ingress-queue`.
  | { type: "queued-delivery-ack"; version: SignalProtocolVersion; id: string }
  // An ingress socket's answer to one generic webhook delivery. Signal returns this status to the
  // public webhook caller only after the host has committed the event.
  | {
      type: "webhook-delivery-result";
      version: SignalProtocolVersion;
      requestId: string;
      status: WebhookDeliveryStatus;
    }
  // An ingress socket's answer to one `github-delivery`: 202 after the host saved the event, 404
  // when no GitHub trigger of the host watches the repository now.
  | {
      type: "github-delivery-result";
      version: SignalProtocolVersion;
      requestId: string;
      status: GitHubDeliveryStatus;
    }
  | SignalRelayMessage;

export type SignalServerMessage =
  | { type: "account-profile-changed"; version: SignalProtocolVersion }
  // The account's server list changed: a membership this user accepted, or one that was revoked.
  // Sent to every socket that peer's account holds, which is how a server joined on the desktop
  // reaches the phone paired with it without either of them polling the account service.
  | { type: "account-servers-changed"; version: SignalProtocolVersion }
  | {
      type: "ready";
      version: SignalProtocolVersion;
      connectionId: string | null;
      resumeToken: string;
      iceServers: IceServer[];
      // `ingress` only, and optional: what this Signal can do beyond Slack, such as `telegram`. An
      // older Signal sends none.
      capabilities?: string[];
      // `client` only, and optional: how long Signal keeps this connection after the client's socket
      // closes, for a resume with the resume token. Then it tells the host to drop the connection.
      // An older Signal sends none and uses `SIGNAL_DEFAULT_RECONNECT_GRACE_MS`.
      reconnectGraceMs?: number;
    }
  // Answers a client hello with `waitForHost` while its host is offline. The socket stays open, and
  // Signal sends `ready` on it when the host connects. `resumeToken` lets the client renew the socket
  // without a new ticket.
  | { type: "host-waiting"; version: SignalProtocolVersion; resumeToken: string }
  // A client attached to a multiplexing host. `resumed` distinguishes a reconnect of a session the
  // host already has from a new one it must set up from scratch.
  | {
      type: "peer-ready";
      version: SignalProtocolVersion;
      connectionId: string;
      sessionId: string;
      userId: string;
      membershipId: string;
      role: RemoteMemberRole;
      sessionExpiresAt: number;
      resumed: boolean;
    }
  // `code` is `string` rather than `SignalErrorCode` on purpose: a client decodes this from a
  // service it does not ship with, and a code a newer Signal has added is still a code it has to
  // surface. The service narrows its own emissions where it builds the frame.
  | { type: "error"; version: SignalProtocolVersion; code: string; message: string; connectionId?: string }
  // Sent after `ready` when the ingress hello carried a webhook route ticket. An older Signal
  // service ignores the optional hello field and never emits this frame, so the host can gate the
  // webhook feature on this acknowledgement.
  | { type: "webhook-ready"; version: SignalProtocolVersion }
  // Sent after `ready` when the ingress hello carried a GitHub route ticket, as `webhook-ready` is.
  // From this frame on, the host receives the GitHub events of the repositories in the ticket.
  | { type: "github-ready"; version: SignalProtocolVersion }
  // One GitHub event of a repository in this socket's GitHub route. Signal checked the App's
  // signature and passes the exact body and GitHub's event name and delivery ID. The host answers
  // with `github-delivery-result`.
  | {
      type: "github-delivery";
      version: SignalProtocolVersion;
      requestId: string;
      event: string;
      deliveryId: string;
      bodyBase64: string;
    }
  // One delivery that Signal kept while this host started, sealed to the
  // host's queue key (`./ingress-queue.ts`).
  // `id` is the event's own: the host sends it back in `queued-delivery-ack`.
  | { type: "queued-delivery"; version: SignalProtocolVersion; id: string; sealed: string }
  // One generic webhook request for a route linked to this host. The HMAC is checked by the host:
  // Signal forwards the exact body and the three signed header values without reading the body.
  | {
      type: "webhook-delivery";
      version: SignalProtocolVersion;
      requestId: string;
      routeId: string;
      timestamp: string;
      deliveryId: string;
      signature: string;
      bodyBase64: string;
      // Absent for an `X-CrewBot-Signature` request. Present only when the host named the format in
      // its `ingress` hello.
      format?: WebhookSignatureFormat;
    }
  | SignalRelayMessage;
