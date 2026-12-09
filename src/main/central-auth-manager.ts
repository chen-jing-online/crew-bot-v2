import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { companySignInErrorKey } from "@crewbot/contracts/company-sign-in";
import type { HostKeyHandover } from "@crewbot/contracts/host-key-handover";
import type {
  AvatarColor,
  AvatarImageInput,
  CentralAuthIssue,
  CentralAuthState,
  CentralAuthUser,
  CompanySignInScimToken,
  CompanySignInSettings,
  PasswordCodeChallenge,
  SetPasswordInput,
} from "@crewbot/contracts/ipc";
import {
  decodeCompanySignInScimToken,
  decodeCompanySignInSettings,
  type TestCompanySignInInput,
  type TestCompanySignInResult,
} from "@crewbot/contracts/ipc";
import { decodeRecord, requiredString } from "@crewbot/contracts/ipc-decoding";
import {
  decodeRemoteSession,
  decodeRemoteSessionTicket,
  type RemoteSession,
  type RemoteSessionTicket,
} from "@crewbot/contracts/remote-control-plane";
import { isBoolean, isDynamicRecord, isNumber, isString } from "@crewbot/contracts/runtime-values";
import {
  GITHUB_REPOSITORY_NAME_PATTERN,
  type GitHubRouteRepository,
} from "@crewbot/contracts/signal-protocol/github-route";
import {
  REMOTE_TICKET_AUDIENCE,
  type RemoteMemberRole,
  type RemoteTicketClaims,
} from "@crewbot/contracts/signal-protocol/ticket";
import { sourceText } from "@crewbot/i18n/source";
import { createCrewBotLogger, toLogValue } from "@crewbot/logging";
import { referenceFrom, safeReference } from "@crewbot/user-errors";
import { Deferred, Effect, Layer, Result, Schema, Semaphore } from "effect";
import { createLocalJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { runCauseEffect } from "../backend/effect-boundary";
import { isMissingFileError } from "../backend/file-errors";
import { authCall, authDecode, CentralAuthOperationError, CentralAuthTransport } from "./central-auth-effects";
import {
  decodeAcceptedRemoteInvite,
  decodeCentralAuthUser,
  decodeCreatedRemoteInvite,
  decodeEmailChallenge,
  decodeRecordHealth,
  decodeRegisteredRemoteHost,
  decodeRemoteHosts,
  decodeRemoteInvitePreview,
  decodeRemoteInvites,
  decodeRemoteMembers,
  decodeSessionResponse,
  decodeTicketResponse,
  decodeVoid,
  type RegisteredRemoteHost,
  type RemoteHostSummary,
  type RemoteInvitePreview,
  type RemoteInviteRecord,
  type RemoteMemberRecord,
} from "./central-auth-records";
import { awaitCompanySignIn, type CompanySignInBrowser, CompanySignInBrowserError } from "./company-sign-in-browser";

interface CentralAuthEvents {
  changed: [state: CentralAuthState];
}

type AuthFetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface CentralAuthLocalProfile {
  updateName: (name: string) => Effect.Effect<string, { readonly cause: unknown }>;
  updateAvatar: (image: AvatarImageInput | null) => Effect.Effect<string | null, { readonly cause: unknown }>;
}

interface CentralAuthManagerOptions {
  apiUrl: string;
  storagePath: string;
  encrypt: (value: string) => Buffer;
  decrypt: (value: Buffer) => string;
  canPersist?: () => boolean;
  /** True when the Linux keyring failed in this process and a key file of crew bot now keeps the secrets. */
  keyringChanged?: () => boolean;
  fetch?: AuthFetcher;
  startupRetryWindowMs?: number;
  startupRequestTimeoutMs?: number;
  startupRetryDelaysMs?: readonly number[];
  emailCodeRequestTimeoutMs?: number;
  /** Opens the company provider page. Without it, a company email cannot sign in. */
  companySignInBrowser?: CompanySignInBrowser | null;
  /**
   * The account of personal local mode. With it the manager is signed in as this user from the start,
   * reads no session file and sends no request: the transport fails before anything leaves the process.
   */
  localAccount?: CentralAuthUser;
  /** Persists local display name and avatar edits when running with `localAccount`. */
  localProfile?: CentralAuthLocalProfile;
}

/** The transport of the local account: every account service request fails at once. */
const LOCAL_ACCOUNT_TRANSPORT = Layer.succeed(
  CentralAuthTransport,
  CentralAuthTransport.of({
    fetch: () =>
      Effect.fail(
        new CentralAuthOperationError({
          cause: new Error("Personal local mode has no account service. This feature is not available."),
        }),
      ),
  }),
);

const logger = createCrewBotLogger("central-auth");

/** The step of a session file read or write that failed, for the account log. */
type StoredSessionStage = "read" | "decrypt" | "decode" | "encrypt" | "write";

/**
 * The stage, error name and system code only. A decode message can quote the decrypted text, and a
 * file system message names the path.
 */
function storedSessionFailure(stage: StoredSessionStage, error: unknown) {
  const code = isDynamicRecord(error) && isString(error.code) ? error.code : null;
  return { stage, error: error instanceof Error ? error.name : typeof error, code };
}

/**
 * What a self-hosted school account service also takes with an email code: the invite code a new
 * address registers with, and what the code is for.
 */
export interface EmailCodeOptions {
  inviteCode?: string | undefined;
  purpose?: "auth" | "reset_password" | undefined;
}

interface EmailCodeRequest {
  email: string;
  inviteCode: string | undefined;
  purpose: "auth" | "reset_password";
  idempotencyKey: string;
  pending: Deferred.Deferred<CentralAuthState, CentralAuthOperationError> | null;
}

const STARTUP_RETRY_WINDOW_MS = 30_000;
const STARTUP_REQUEST_TIMEOUT_MS = 3_000;
const STARTUP_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000] as const;
// After the start window, the account service is asked again in the background, for example when the
// network is ready only after the window (#5111). Each delay changes by up to a quarter, so clients
// that lost the service at the same time do not ask at the same time.
const UNAVAILABLE_RETRY_DELAYS_MS = [5_000, 10_000, 20_000, 30_000, 60_000] as const;
const MAX_UNAVAILABLE_RETRY_AFTER_SECONDS = 60 * 60;
const EMAIL_CODE_REQUEST_TIMEOUT_MS = 35_000;
const RESEND_FALLBACK_DELAY_MS = 60_000;
const DEFINITIVE_EMAIL_CODE_REQUEST_FAILURES = new Set([
  "account_locked",
  "invalid_invite_code",
  "invite_code_exhausted",
  "invite_code_required",
  "email_delivery_failed",
  "email_delivery_rate_limited",
  "idempotency_conflict",
  "idempotency_key_completed",
  "invalid_email",
  "invalid_idempotency_key",
  "sign_in_code_expired",
]);
const UNCERTAIN_EMAIL_CODE_REQUEST_FAILURES = new Set([
  "email_delivery_pending",
  "email_delivery_timeout",
  "email_delivery_unknown",
]);
const remoteTicketJwksSchema = z.object({
  keys: z.array(z.object({ kty: z.string() }).loose()).min(1),
});

// The account API answers the same shape for a host credential and for a member session, so both
// paths below decode it with the one function in `@crewbot/contracts/remote-control-plane`.
export type RemoteConnectionBootstrap = RemoteSessionTicket;

/** Asks for the host's home Signal machine. Only the host peer asks; see `issueRemoteHostTicket`. */
export interface RemoteHostTicketHome {
  readonly failedSignalUrl?: string;
}

// The claims this host reads off a client's ticket, derived from the contract the account API mints
// against. `clientPublicKey` is optional there because a host ticket carries none; a client that
// reached this check without one is rejected below, so it is required here.
export type VerifiedRemoteSessionTicket = Pick<
  RemoteTicketClaims,
  "sessionId" | "hostId" | "userId" | "membershipId" | "authEpoch" | "sessionExpiresAt"
> & {
  role: RemoteMemberRole;
  clientPublicKey: string;
};

export class CentralAuthManager extends EventEmitter<CentralAuthEvents> {
  readonly #options: Required<Omit<CentralAuthManagerOptions, "localAccount" | "localProfile">>;
  #localAccount: CentralAuthUser | null;
  readonly #localProfile: CentralAuthLocalProfile | null;
  readonly #transport: Layer.Layer<CentralAuthTransport>;
  #state: CentralAuthState = { status: "loading" };
  #sessionToken: string | null = null;
  /** The session token in the stored file, or null when the file holds none that this start could read. */
  #storedSessionToken: string | null = null;
  readonly #teamHostTokens = new Map<string, string>();
  #sessionWrites = Semaphore.makeUnsafe(1);
  /** The account the stored host credentials were issued to, or none while signed out. */
  #sessionAccountId: string | null = null;
  #remoteTicketJwks: Effect.Effect<
    z.infer<typeof remoteTicketJwksSchema>,
    CentralAuthOperationError,
    CentralAuthTransport
  > | null = null;
  #initialization: Deferred.Deferred<CentralAuthState, CentralAuthOperationError> | null = null;
  #emailCodeRequest: EmailCodeRequest | null = null;
  /** The invite code of the last code request, sent again when its code is verified. */
  #pendingInviteCode: string | undefined = undefined;
  #profileRefresh: Deferred.Deferred<CentralAuthState, CentralAuthOperationError> | null = null;
  #profileRefreshGeneration = 0;
  /** Ends the company sign-in that waits for the browser. A new one, a cancel, or the shutdown ends it. */
  #companySignInCancel: Deferred.Deferred<void> | null = null;
  #companySignInTestCancel: Deferred.Deferred<void> | null = null;
  #unavailableRetryTimer: ReturnType<typeof setTimeout> | null = null;
  #unavailableRetryFailures = 0;
  #disposed = false;

  constructor({ localAccount, localProfile, ...options }: CentralAuthManagerOptions) {
    super();
    this.#localAccount = localAccount ?? null;
    this.#localProfile = localProfile ?? null;
    const fetcher = detectBlockingNetwork(options.fetch ?? fetch, options.apiUrl);
    this.#transport = localAccount ? LOCAL_ACCOUNT_TRANSPORT : CentralAuthTransport.layer(fetcher);
    this.#options = {
      ...options,
      canPersist: options.canPersist ?? (() => true),
      keyringChanged: options.keyringChanged ?? (() => false),
      fetch: fetcher,
      startupRetryWindowMs: options.startupRetryWindowMs ?? STARTUP_RETRY_WINDOW_MS,
      startupRequestTimeoutMs: options.startupRequestTimeoutMs ?? STARTUP_REQUEST_TIMEOUT_MS,
      startupRetryDelaysMs: options.startupRetryDelaysMs ?? STARTUP_RETRY_DELAYS_MS,
      emailCodeRequestTimeoutMs: options.emailCodeRequestTimeoutMs ?? EMAIL_CODE_REQUEST_TIMEOUT_MS,
      companySignInBrowser: options.companySignInBrowser ?? null,
    };
  }

  readonly #pending = new Set<Deferred.Deferred<void>>();
  readonly dispose = Effect.fn("CentralAuth.dispose")(function* (this: CentralAuthManager) {
    this.#disposed = true;
    this.#cancelUnavailableRetry();
    this.stopProfileRefresh();
    this.#endCompanySignIn();
    this.#endCompanySignInTest();
    while (this.#pending.size) yield* Effect.forEach([...this.#pending], Deferred.await, { concurrency: "unbounded" });
    yield* this.#sessionWrites.withPermit(Effect.void);
  }).bind(this);
  #owned<A>(
    operation: Effect.Effect<A, CentralAuthOperationError, CentralAuthTransport>,
  ): Effect.Effect<A, CentralAuthOperationError> {
    return Effect.suspend(() => {
      const done = Deferred.makeUnsafe<void>();
      this.#pending.add(done);
      return operation.pipe(
        Effect.provide(this.#transport),
        Effect.ensuring(
          Effect.gen({ self: this }, function* () {
            this.#pending.delete(done);
            yield* Deferred.succeed(done, undefined);
          }),
        ),
      );
    });
  }

  getState(): CentralAuthState {
    return structuredClone(this.#state);
  }

  stopProfileRefresh(): void {
    this.#profileRefreshGeneration += 1;
  }

  readonly refreshProfile = Effect.fn("CentralAuth.refreshProfileAdmission")(
    function* (this: CentralAuthManager) {
      if (this.#localAccount) return this.getState();
      if (this.#profileRefresh) return yield* Deferred.await(this.#profileRefresh);
      const state = this.#state;
      const token = this.#sessionToken;
      const generation = this.#profileRefreshGeneration;
      if (state.status !== "signed_in" || !token) return this.getState();
      const pending = Deferred.makeUnsafe<CentralAuthState, CentralAuthOperationError>();
      this.#profileRefresh = pending;
      return yield* this.#refreshProfileWork(state, token, generation).pipe(
        Effect.onExit((exit) => Deferred.done(pending, exit)),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly #refreshProfileWork = Effect.fn("CentralAuth.refreshProfile")(function* (
    this: CentralAuthManager,
    state: Extract<CentralAuthState, { status: "signed_in" }>,
    token: string,
    generation: number,
  ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
    return yield* Effect.gen({ self: this }, function* () {
      const user = yield* this.#authorizedRequestEffect("/v1/me", { method: "GET" }, decodeCentralAuthUser);
      if (this.#state !== state || this.#sessionToken !== token || generation !== this.#profileRefreshGeneration)
        return this.getState();
      if (user.id !== state.user.id)
        return yield* new CentralAuthOperationError({
          cause: new Error("The account service returned an invalid user."),
        });
      const resolved = yield* authDecode(() => this.#resolveUserAvatar(user));
      if (
        resolved.name === state.user.name &&
        resolved.email === state.user.email &&
        resolved.avatarUrl === state.user.avatarUrl &&
        resolved.hasPassword === state.user.hasPassword &&
        resolved.chatColor === state.user.chatColor
      )
        return this.getState();
      return this.#setState({ status: "signed_in", user: resolved });
    }).pipe(
      Effect.catch(() => Effect.sync(() => this.getState())),
      Effect.ensuring(
        Effect.sync(() => {
          this.#profileRefresh = null;
        }),
      ),
    );
  });

  getSignedInUser(): CentralAuthUser {
    if (this.#state.status !== "signed_in") {
      throw new AuthApiError(401, "unauthorized", sourceText("error.auth.signInFirst"));
    }
    return structuredClone(this.#state.user);
  }

  resolveApiUrl(path: string): string {
    return new URL(path, this.#options.apiUrl).toString();
  }

  requestAuthorized<T>(
    path: string,
    init: RequestInit,
    decoder: (value: unknown) => T,
    timeoutMs?: number,
  ): Effect.Effect<T, CentralAuthOperationError> {
    return this.#owned(this.#authorizedRequestEffect(path, init, decoder, timeoutMs));
  }

  readonly downloadAuthorized = Effect.fn("CentralAuth.downloadAuthorized")(
    function* (
      this: CentralAuthManager,
      path: string,
      timeoutMs = 30_000,
    ): Effect.fn.Return<Uint8Array, CentralAuthOperationError, CentralAuthTransport> {
      if (!this.#sessionToken)
        return yield* new CentralAuthOperationError({
          cause: new AuthApiError(401, "unauthorized", sourceText("error.auth.signInRequired")),
        });
      const response = yield* CentralAuthTransport.use((transport) =>
        transport.fetch(new URL(path, this.#options.apiUrl), {
          headers: { Authorization: `Bearer ${this.#sessionToken}` },
          signal: AbortSignal.timeout(timeoutMs),
        }),
      );
      if (!response.ok)
        return yield* new CentralAuthOperationError({
          cause: yield* AuthApiError.fromResponseEffect(response),
        });
      return new Uint8Array(yield* authCall(() => response.arrayBuffer()));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly createTeamAuthTicket = Effect.fn("CentralAuth.createTeamAuthTicket")(
    function* (
      this: CentralAuthManager,
      serverId: string,
    ): Effect.fn.Return<string, CentralAuthOperationError, CentralAuthTransport> {
      const result = yield* this.#authorizedRequestEffect(
        "/v1/team-auth/ticket",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ serverId }),
        },
        decodeTicketResponse,
      );
      if (!result.ticket || !Number.isFinite(result.expiresAt)) {
        return yield* new CentralAuthOperationError({
          cause: new Error("The account service returned an invalid team ticket."),
        });
      }
      return result.ticket;
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly registerRemoteHost = Effect.fn("CentralAuth.registerRemoteHost")(
    function* (
      this: CentralAuthManager,
      input: {
        hostId: string;
        name: string;
        ownerMembershipId: string;
        devicePublicKey?: string | null;
        automatic?: boolean;
      },
    ): Effect.fn.Return<RegisteredRemoteHost, CentralAuthOperationError, CentralAuthTransport> {
      const sessionToken = this.#sessionToken;
      const storedMachineToken = this.#teamHostTokens.get(input.hostId.toLowerCase());
      const result = yield* this.#authorizedRequestEffect(
        "/v2/remote/hosts/register",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...input,
            rotateCredential: !storedMachineToken,
            ...(storedMachineToken ? { machineToken: storedMachineToken } : {}),
          }),
        },
        decodeRegisteredRemoteHost,
      );
      if (this.#sessionToken !== sessionToken) {
        // The credential belongs to the account that asked for it. Writing it now would file
        // it under whichever session is stored next, so the caller is told the registration
        // no longer applies instead.
        return yield* new CentralAuthOperationError({
          cause: new Error(sourceText("error.auth.accountChangedDuringRegister")),
        });
      }
      if (result.machineToken) this.#teamHostTokens.set(input.hostId.toLowerCase(), result.machineToken);
      yield* this.#writeStoredSession();
      return result;
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Sends a key handover that the host signed with its current and its new key. Returns `refused`
   * for each final client error, such as another key for the host (409), a stale machine token (401)
   * or an account service with no handover route (404): the service stores nothing before it sends
   * one, and the same request again cannot succeed. With no machine token for the host, for example
   * after a sign-out, the handover cannot be sent: the host list tells if the service stored it
   * before, because then it advertises the new key. A pending handover runs before each
   * registration, and only a registration gets a new token, so a handover that stays pending after a
   * final error stops the host from registering. A timeout, a rate limit, a server error or a lost
   * answer keeps it pending, because the step can be stored already.
   */
  readonly handOverRemoteHostKey = Effect.fn("CentralAuth.handOverRemoteHostKey")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      handover: HostKeyHandover,
    ): Effect.fn.Return<"accepted" | "refused", CentralAuthOperationError, CentralAuthTransport> {
      const machineToken = this.#teamHostTokens.get(hostId.toLowerCase());
      if (!machineToken) {
        const hosts = yield* this.#authorizedRequestEffect("/v2/remote/hosts/", { method: "GET" }, decodeRemoteHosts);
        const host = hosts.find((entry) => entry.hostId.toLowerCase() === hostId.toLowerCase());
        return host?.devicePublicKey === handover.publicKey ? "accepted" : "refused";
      }
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/key-handover`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ machineToken, handover }),
        },
        () => undefined,
      ).pipe(
        Effect.as("accepted" as const),
        Effect.catch(({ cause: error }) =>
          isFinalClientError(error)
            ? Effect.succeed("refused" as const)
            : Effect.fail(new CentralAuthOperationError({ cause: error })),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * A server on this computer has no account. The desktop app registered it and gives its machine
   * token, which this process keeps in memory only: it is not written with a session. Null forgets it.
   */
  useHostCredential(hostId: string, machineToken: string | null): void {
    if (machineToken === null) this.#teamHostTokens.delete(hostId.toLowerCase());
    else this.#teamHostTokens.set(hostId.toLowerCase(), machineToken);
  }

  /** The machine token of a registered host, so local services can prove the server. Never log it. */
  hostSiteCredential(hostId: string): { hostId: string; machineToken: string } | null {
    const machineToken = this.#teamHostTokens.get(hostId.toLowerCase());
    return machineToken ? { hostId, machineToken } : null;
  }

  readonly #hostMachineToken = Effect.fn("CentralAuth.hostMachineToken")(function* (
    this: CentralAuthManager,
    hostId: string,
  ): Effect.fn.Return<string, CentralAuthOperationError> {
    const machineToken = this.#teamHostTokens.get(hostId.toLowerCase());
    if (!machineToken)
      return yield* new CentralAuthOperationError({
        cause: new Error(sourceText("error.auth.hostCredentialUnavailable")),
      });
    return machineToken;
  });

  /**
   * A Signal ticket for this host. Without `home`, the ticket is for the entry Signal, which also
   * carries the chat app and webhook traffic, and the account service keeps the host's home. With `home`, the account service picks the Signal
   * machine where this host and its devices meet; `failedSignalUrl` names a home that did not answer,
   * so the account service moves the host to another machine.
   */
  readonly issueRemoteHostTicket = Effect.fn("CentralAuth.issueRemoteHostTicket")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      home?: RemoteHostTicketHome,
    ): Effect.fn.Return<RemoteConnectionBootstrap, CentralAuthOperationError, CentralAuthTransport> {
      const machineToken = yield* this.#hostMachineToken(hostId);
      const body = home
        ? {
            machineToken,
            signalHome: true,
            ...(home.failedSignalUrl === undefined ? {} : { failedSignalUrl: home.failedSignalUrl }),
          }
        : // `false` keeps the stored home: the host peer of this build still connects to it.
          { machineToken, signalHome: false };
      return yield* this.#requestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/ticket`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
        decodeRemoteSessionTicket,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** The generic webhook route ticket for this host's sources. */
  readonly issueWebhookRoute = Effect.fn("CentralAuth.issueWebhookRoute")(
    function* (
      this: CentralAuthManager,
      hostId: string,
    ): Effect.fn.Return<string, CentralAuthOperationError, CentralAuthTransport> {
      const machineToken = yield* this.#hostMachineToken(hostId);
      return yield* this.#requestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/webhook-route`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ machineToken }) },
        (value) => requiredString(decodeRecord(value, "Webhook route"), "ticket"),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * The GitHub route ticket for the repositories that this host's GitHub triggers watch. The account
   * service checks, with the GitHub sign-in, which of them it can see, and stores none of it.
   */
  readonly issueGitHubRoute = Effect.fn("CentralAuth.issueGitHubRoute")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      githubToken: string,
      repositories: readonly string[],
    ): Effect.fn.Return<GitHubRouteTicket, CentralAuthOperationError, CentralAuthTransport> {
      const machineToken = yield* this.#hostMachineToken(hostId);
      return yield* this.#requestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/github-route`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ machineToken, githubToken, repositories }),
        },
        decodeGitHubRouteTicket,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Registers one opaque source route in account metadata. */
  readonly registerWebhookRoute = Effect.fn("CentralAuth.registerWebhookRoute")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      routeId: string,
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      const machineToken = yield* this.#hostMachineToken(hostId);
      yield* this.#requestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/webhook-routes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ machineToken, routeId }),
        },
        (value) => {
          requiredString(decodeRecord(value, "Webhook route"), "routeId");
        },
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Revokes one source route in account metadata. */
  readonly revokeWebhookRoute = Effect.fn("CentralAuth.revokeWebhookRoute")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      routeId: string,
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      const machineToken = yield* this.#hostMachineToken(hostId);
      yield* this.#requestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/webhook-routes`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ machineToken, routeId }),
        },
        decodeVoid,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly startRemoteSession = Effect.fn("CentralAuth.startRemoteSession")(
    function* (
      this: CentralAuthManager,
      hostId: string,
    ): Effect.fn.Return<RemoteSession, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        "/v2/remote/sessions/",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hostId }) },
        decodeRemoteSession,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly listRemoteHosts = Effect.fn("CentralAuth.listRemoteHosts")(
    function* (
      this: CentralAuthManager,
    ): Effect.fn.Return<RemoteHostSummary[], CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect("/v2/remote/hosts/", { method: "GET" }, decodeRemoteHosts);
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly issueRemoteSessionTicket = Effect.fn("CentralAuth.issueRemoteSessionTicket")(
    function* (
      this: CentralAuthManager,
      sessionId: string,
      clientPublicKey: string,
    ): Effect.fn.Return<RemoteConnectionBootstrap, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/sessions/${encodeURIComponent(sessionId)}/ticket`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientPublicKey }),
        },
        decodeRemoteSessionTicket,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly verifyRemoteSessionTicket = Effect.fn("CentralAuth.verifyRemoteSessionTicket")(
    function* (
      this: CentralAuthManager,
      ticket: string,
    ): Effect.fn.Return<VerifiedRemoteSessionTicket, CentralAuthOperationError, CentralAuthTransport> {
      const verify = Effect.gen({ self: this }, function* () {
        if (!this.#remoteTicketJwks) this.#remoteTicketJwks = yield* Effect.cached(this.#fetchRemoteTicketJwks());
        const jwks = yield* this.#remoteTicketJwks;
        const keySet = yield* authDecode(() => createLocalJWKSet(jwks));
        return yield* authCall(() =>
          jwtVerify(ticket, keySet, { audience: REMOTE_TICKET_AUDIENCE, algorithms: ["ES256"] }),
        );
      });
      const { payload } = yield* verify.pipe(
        Effect.catch((failure) => {
          const error = failure.cause;
          if (!isDynamicRecord(error) || error.code !== "ERR_JWKS_NO_MATCHING_KEY") return Effect.fail(failure);
          this.#remoteTicketJwks = null;
          return verify;
        }),
      );
      if (
        !isString(payload.sessionId) ||
        !isString(payload.hostId) ||
        !isString(payload.userId) ||
        !isString(payload.membershipId) ||
        (payload.role !== "owner" && payload.role !== "admin" && payload.role !== "member") ||
        !isNumber(payload.authEpoch) ||
        !Number.isInteger(payload.authEpoch) ||
        !isNumber(payload.sessionExpiresAt) ||
        !Number.isInteger(payload.sessionExpiresAt) ||
        !isString(payload.clientPublicKey)
      ) {
        return yield* new CentralAuthOperationError({
          cause: new Error("The remote session ticket has invalid claims."),
        });
      }
      return {
        sessionId: payload.sessionId,
        hostId: payload.hostId,
        userId: payload.userId,
        membershipId: payload.membershipId,
        role: payload.role,
        authEpoch: payload.authEpoch,
        sessionExpiresAt: payload.sessionExpiresAt,
        clientPublicKey: payload.clientPublicKey,
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly #fetchRemoteTicketJwks = Effect.fn("CentralAuth.fetchRemoteTicketJwks")(function* (
    this: CentralAuthManager,
  ): Effect.fn.Return<z.infer<typeof remoteTicketJwksSchema>, CentralAuthOperationError, CentralAuthTransport> {
    const response = yield* CentralAuthTransport.use((transport) =>
      transport.fetch(new URL("/.well-known/jwks.json", this.#options.apiUrl), {
        signal: AbortSignal.timeout(10_000),
      }),
    );
    if (!response.ok)
      return yield* new CentralAuthOperationError({
        cause: yield* AuthApiError.fromResponseEffect(response),
      });
    const value = yield* authCall(() => response.json());
    return yield* authDecode(() => remoteTicketJwksSchema.parse(value));
  });

  readonly endRemoteSession = Effect.fn("CentralAuth.endRemoteSession")(
    function* (
      this: CentralAuthManager,
      sessionId: string,
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/sessions/${encodeURIComponent(sessionId)}/end`,
        { method: "POST" },
        decodeVoid,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly createRemoteInvite = Effect.fn("CentralAuth.createRemoteInvite")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      input: { role: "admin" | "member"; email?: string; permanent?: boolean },
    ): Effect.fn.Return<
      { inviteId: string; token: string; expiresAt: number; permanent: boolean; useCount: number },
      CentralAuthOperationError,
      CentralAuthTransport
    > {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/invites`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
        decodeCreatedRemoteInvite,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly listRemoteInvites = Effect.fn("CentralAuth.listRemoteInvites")(
    function* (
      this: CentralAuthManager,
      hostId: string,
    ): Effect.fn.Return<RemoteInviteRecord[], CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/invites`,
        { method: "GET" },
        decodeRemoteInvites,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly previewRemoteInvite = Effect.fn("CentralAuth.previewRemoteInvite")(
    function* (
      this: CentralAuthManager,
      token: string,
    ): Effect.fn.Return<RemoteInvitePreview, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#requestEffect(
        "/v2/remote/invites/preview",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) },
        decodeRemoteInvitePreview,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly acceptRemoteInvite = Effect.fn("CentralAuth.acceptRemoteInvite")(
    function* (
      this: CentralAuthManager,
      token: string,
    ): Effect.fn.Return<
      { hostId: string; membershipId: string; role: "admin" | "member" },
      CentralAuthOperationError,
      CentralAuthTransport
    > {
      return yield* this.#authorizedRequestEffect(
        "/v2/remote/invites/accept",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) },
        decodeAcceptedRemoteInvite,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly revokeRemoteInvite = Effect.fn("CentralAuth.revokeRemoteInvite")(
    function* (
      this: CentralAuthManager,
      inviteId: string,
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/invites/${encodeURIComponent(inviteId)}`,
        { method: "DELETE" },
        decodeVoid,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly listRemoteMembers = Effect.fn("CentralAuth.listRemoteMembers")(
    function* (
      this: CentralAuthManager,
      hostId: string,
    ): Effect.fn.Return<RemoteMemberRecord[], CentralAuthOperationError, CentralAuthTransport> {
      const members = yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/members/`,
        { method: "GET" },
        decodeRemoteMembers,
      );
      return members.map((member) => ({
        ...member,
        avatarUrl: member.avatarUrl ? this.resolveApiUrl(member.avatarUrl) : null,
      }));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly updateRemoteMember = Effect.fn("CentralAuth.updateRemoteMember")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      membershipId: string,
      role: "admin" | "member",
      reactivate = false,
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/members/${encodeURIComponent(membershipId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role, ...(reactivate ? { reactivate: true } : {}) }),
        },
        decodeVoid,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly removeRemoteMember = Effect.fn("CentralAuth.removeRemoteMember")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      membershipId: string,
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/members/${encodeURIComponent(membershipId)}`,
        { method: "DELETE" },
        decodeVoid,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Removes a host that this account owns from the account service, for all of its members. */
  readonly removeOwnedRemoteHost = Effect.fn("CentralAuth.removeOwnedRemoteHost")(
    function* (
      this: CentralAuthManager,
      hostId: string,
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/`,
        { method: "DELETE" },
        decodeVoid,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly updateRemoteHostLogo = Effect.fn("CentralAuth.updateRemoteHostLogo")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      image: AvatarImageInput | null,
      version?: string | null,
    ): Effect.fn.Return<string | null, CentralAuthOperationError, CentralAuthTransport> {
      if (image === null) {
        yield* this.#authorizedRequestEffect(
          `/v2/remote/hosts/${encodeURIComponent(hostId)}/logo`,
          { method: "DELETE" },
          decodeVoid,
        );
        return null;
      }
      return yield* this.#authorizedRequestEffect(
        `/v2/remote/hosts/${encodeURIComponent(hostId)}/logo`,
        {
          method: "PUT",
          headers: { "Content-Type": image.mimeType, ...(version ? { "CrewBot-Logo-Version": version } : {}) },
          body: Buffer.from(image.bytes),
        },
        (value) => requiredString(decodeRecord(value, "remote host logo"), "logoKey"),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly downloadRemoteHostLogo = Effect.fn("CentralAuth.downloadRemoteHostLogo")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      version: string,
    ): Effect.fn.Return<{ bytes: Uint8Array; mimeType: string }, CentralAuthOperationError, CentralAuthTransport> {
      if (!this.#sessionToken)
        return yield* new CentralAuthOperationError({
          cause: new AuthApiError(401, "unauthorized", sourceText("error.auth.signInRequired")),
        });
      const url = new URL(`/v2/remote/hosts/${encodeURIComponent(hostId)}/logo`, this.#options.apiUrl);
      url.searchParams.set("v", version);
      const response = yield* CentralAuthTransport.use((transport) =>
        transport.fetch(url, {
          headers: { Authorization: `Bearer ${this.#sessionToken}` },
          signal: AbortSignal.timeout(30_000),
        }),
      );
      if (!response.ok)
        return yield* new CentralAuthOperationError({
          cause: yield* AuthApiError.fromResponseEffect(response),
        });
      return {
        bytes: new Uint8Array(yield* authCall(() => response.arrayBuffer())),
        mimeType: response.headers.get("content-type")?.split(";", 1)[0]?.trim() || "application/octet-stream",
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly redeemTeamAuthTicket = Effect.fn("CentralAuth.redeemTeamAuthTicket")(
    function* (
      this: CentralAuthManager,
      ticket: string,
      serverId: string,
    ): Effect.fn.Return<CentralAuthUser | null, CentralAuthOperationError, CentralAuthTransport> {
      if (!ticket) return null;
      return yield* Effect.gen({ self: this }, function* () {
        const user = yield* this.#requestEffect(
          "/v1/team-auth/redeem",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ticket, serverId }),
          },
          decodeCentralAuthUser,
        );
        return this.#resolveUserAvatar(user);
      }).pipe(
        Effect.catch(({ cause: error }) =>
          Effect.gen({ self: this }, function* () {
            if (error instanceof AuthApiError && error.status === 401) return null;
            return yield* new CentralAuthOperationError({ cause: error });
          }),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly sendTeamInviteEmail = Effect.fn("CentralAuth.sendTeamInviteEmail")(
    function* (
      this: CentralAuthManager,
      input: {
        email: string;
        serverName: string;
        inviteUrl: string;
        role: "admin" | "member";
      },
    ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        "/v1/team-invitations/email",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
        decodeVoid,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly initialize = Effect.fn("CentralAuth.initializeAdmission")(
    function* (this: CentralAuthManager) {
      if (this.#initialization) return yield* Deferred.await(this.#initialization);
      const pending = Deferred.makeUnsafe<CentralAuthState, CentralAuthOperationError>();
      this.#initialization = pending;
      this.#cancelUnavailableRetry();
      return yield* this.#initialize().pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            this.#unavailableRetryFailures = 0;
          }),
        ),
        Effect.catch((error) => Effect.sync(() => this.#setInitializationError(error.cause))),
        Effect.onExit((exit) => Deferred.done(pending, exit)),
        Effect.ensuring(
          Effect.sync(() => {
            if (this.#initialization === pending) this.#initialization = null;
          }),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  retry() {
    return this.initialize();
  }

  #cancelUnavailableRetry(): void {
    if (this.#unavailableRetryTimer) clearTimeout(this.#unavailableRetryTimer);
    this.#unavailableRetryTimer = null;
  }

  /**
   * A `Retry-After` from the service makes the wait longer, never shorter. It is limited to one hour:
   * Node runs a timer of more than 2^31 - 1 ms after 1 ms.
   */
  #scheduleUnavailableRetry(error?: unknown): void {
    this.#cancelUnavailableRetry();
    if (this.#disposed || this.#localAccount) return;
    const delays = UNAVAILABLE_RETRY_DELAYS_MS;
    const retryAfterMs =
      error instanceof AuthApiError
        ? Math.min(error.retryAfterSeconds ?? 0, MAX_UNAVAILABLE_RETRY_AFTER_SECONDS) * 1_000
        : 0;
    const delayMs = Math.max(delays[Math.min(this.#unavailableRetryFailures, delays.length - 1)] ?? 0, retryAfterMs);
    this.#unavailableRetryFailures += 1;
    this.#unavailableRetryTimer = setTimeout(
      () => {
        this.#unavailableRetryTimer = null;
        void runCauseEffect(this.#owned(this.#unavailableRetryEffect())).catch((error) =>
          logger.warn("The account service retry failed.", toLogValue(error)),
        );
      },
      Math.round(delayMs * (0.75 + Math.random() * 0.5)),
    );
    this.#unavailableRetryTimer.unref?.();
  }

  #isUnavailable(): boolean {
    return this.#state.status === "error" && this.#state.issue.code === "auth_api_unavailable";
  }

  /**
   * Sends one start request with no loading state, so the error screen stays while the service does
   * not answer. Only an answer from the service starts the sign-in again.
   */
  readonly #unavailableRetryEffect = Effect.fn("CentralAuth.unavailableRetry")(function* (
    this: CentralAuthManager,
  ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
    if (this.#disposed || this.#initialization || !this.#isUnavailable()) return;
    const sessionToken = this.#sessionToken;
    const timeoutMs = this.#options.startupRequestTimeoutMs;
    const request: Effect.Effect<unknown, CentralAuthOperationError, CentralAuthTransport> = sessionToken
      ? this.#requestEffect(
          "/v1/me",
          { method: "GET", headers: { Authorization: `Bearer ${sessionToken}` } },
          decodeCentralAuthUser,
          timeoutMs,
        )
      : this.#requestEffect("/health/live", { method: "GET" }, decodeRecordHealth, timeoutMs);
    const probe = yield* Effect.result(request);
    if (this.#disposed || this.#initialization || !this.#isUnavailable()) return;
    if (Result.isFailure(probe)) {
      const error = probe.failure.cause;
      if (error instanceof NetworkBlockedError || isTransientStartupError(error)) {
        this.#scheduleUnavailableRetry(error);
        return;
      }
    }
    yield* this.initialize();
  });

  readonly #initialize = Effect.fn("CentralAuth.initialize")(function* (
    this: CentralAuthManager,
  ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
    // The local account reads no session file and asks no service: it is signed in at once.
    if (this.#localAccount) return this.#setState({ status: "signed_in", user: structuredClone(this.#localAccount) });
    this.#setState({ status: "loading" });
    let keyringChanged = false;
    // A session that cannot be read now stays on disk: a Keychain that is locked or asks for
    // permission at startup can open it at the next start, and the next sign-in replaces it.
    if (this.#options.canPersist()) {
      let stage: StoredSessionStage = "read";
      const attempt4 = yield* Effect.gen({ self: this }, function* () {
        const encrypted = Buffer.from(yield* authCall(() => readFile(this.#options.storagePath, "utf8")), "base64");
        stage = "decrypt";
        const value = yield* authDecode(() => this.#options.decrypt(encrypted));
        stage = "decode";
        yield* authDecode(() => this.#restoreStoredSession(value));
        this.#storedSessionToken = this.#sessionToken;
      }).pipe(Effect.result);
      if (Result.isFailure(attempt4)) {
        const error = attempt4.failure.cause;
        if (!isMissingFileError(error)) {
          this.#forgetSession();
          const failure = storedSessionFailure(stage, error);
          logger.warn("The stored account session could not be restored.", failure);
          // The Linux keyring lost its key, so the sign-in screen tells why it shows again.
          keyringChanged = failure.stage === "decrypt" && this.#options.keyringChanged();
        }
      }
    } else {
      logger.warn("The stored account session was not read: secure storage is unavailable.");
    }
    if (!this.#sessionToken) {
      yield* this.#startupRequestEffect("/health/live", { method: "GET" }, decodeRecordHealth);
      return this.#setState(
        keyringChanged ? { status: "signed_out", reason: "keyring_changed" } : { status: "signed_out" },
      );
    }
    const sessionToken = this.#sessionToken;
    return yield* Effect.gen({ self: this }, function* () {
      const user = yield* this.#startupRequestEffect("/v1/me", { method: "GET" }, decodeCentralAuthUser, sessionToken);
      return this.#setState({ status: "signed_in", user: this.#resolveUserAvatar(user) });
    }).pipe(
      Effect.catch(({ cause: error }) =>
        Effect.gen({ self: this }, function* () {
          if (error instanceof AuthApiError && error.status === 401) {
            yield* this.#clearStoredSessionEffect();
            return this.#setState({ status: "signed_out" });
          }
          return yield* new CentralAuthOperationError({ cause: error });
        }),
      ),
    );
  });

  readonly requestEmailCode = Effect.fn("CentralAuth.requestEmailCode")(
    function* (this: CentralAuthManager, email: string, options: EmailCodeOptions = {}) {
      if (this.#localAccount) return this.getState();
      const normalizedEmail = email.trim().toLowerCase();
      const inviteCode = options.inviteCode?.trim().toUpperCase() || undefined;
      const purpose = options.purpose ?? "auth";
      const existingRequest = this.#emailCodeRequest;
      // The same request again reuses its key, so a retry after a timeout does not send a second code.
      const sameRequest =
        existingRequest?.email === normalizedEmail &&
        existingRequest.inviteCode === inviteCode &&
        existingRequest.purpose === purpose;
      if (sameRequest && existingRequest.pending) return yield* Deferred.await(existingRequest.pending);
      const request: EmailCodeRequest = sameRequest
        ? existingRequest
        : { email: normalizedEmail, inviteCode, purpose, idempotencyKey: randomUUID(), pending: null };
      this.#pendingInviteCode = purpose === "auth" ? inviteCode : undefined;
      this.#emailCodeRequest = request;
      const pending = Deferred.makeUnsafe<CentralAuthState, CentralAuthOperationError>();
      request.pending = pending;
      return yield* this.#performEmailCodeRequest(request).pipe(Effect.onExit((exit) => Deferred.done(pending, exit)));
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly #performEmailCodeRequest = Effect.fn("CentralAuth.performEmailCodeRequest")(function* (
    this: CentralAuthManager,
    request: EmailCodeRequest,
  ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
    const existingChallenge = this.#state.status === "code_sent" ? this.#state : null;
    if (existingChallenge) {
      const { issue: _previousIssue, ...challenge } = existingChallenge;
      this.#setState(challenge);
    } else {
      this.#setState({ status: "signing_in" });
    }
    return yield* Effect.gen({ self: this }, function* () {
      const result = yield* this.#requestEffect(
        "/v1/auth/email/start",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": request.idempotencyKey,
          },
          body: JSON.stringify({
            email: request.email,
            ...(request.inviteCode ? { inviteCode: request.inviteCode } : {}),
            ...(request.purpose === "auth" ? {} : { purpose: request.purpose }),
          }),
        },
        decodeEmailChallenge,
        this.#options.emailCodeRequestTimeoutMs,
      );
      if (!result.challengeId || !Number.isFinite(result.expiresAt)) {
        return yield* new CentralAuthOperationError({
          cause: new Error("The account service returned an invalid sign-in challenge."),
        });
      }
      if (this.#emailCodeRequest === request) this.#emailCodeRequest = null;
      return this.#setState({
        status: "code_sent",
        challengeId: result.challengeId,
        email: request.email,
        expiresAt: result.expiresAt,
        resendAvailableAt: result.resendAt ?? Math.min(result.expiresAt, Date.now() + RESEND_FALLBACK_DELAY_MS),
        ...(result.developmentCode ? { developmentCode: result.developmentCode } : {}),
      });
    })
      .pipe(
        Effect.catch(({ cause: error }) =>
          Effect.sync(() => {
            if (error instanceof AuthApiError && error.code === "company_sign_in_required") {
              if (this.#emailCodeRequest === request) this.#emailCodeRequest = null;
              return this.#startCompanySignIn(request.email);
            }
            if (isDefinitiveEmailCodeRequestFailure(error) && this.#emailCodeRequest === request) {
              this.#emailCodeRequest = null;
            }
            const issue = emailCodeRequestIssue(error);
            if (existingChallenge && !UNCERTAIN_EMAIL_CODE_REQUEST_FAILURES.has(issue.code)) {
              return this.#setState({ ...existingChallenge, issue });
            }
            return this.#setState({
              status: "error",
              issue,
            });
          }),
        ),
      )
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (this.#emailCodeRequest === request) request.pending = null;
          }).pipe(Effect.orDie),
        ),
      );
  });

  readonly verifyEmailCode = Effect.fn("CentralAuth.verifyEmailCode")(
    function* (
      this: CentralAuthManager,
      challengeId: string,
      code: string,
    ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
      if (this.#localAccount) return this.getState();
      const challenge = this.#state.status === "code_sent" ? this.#state : null;
      if (challenge) {
        const { issue: _previousIssue, ...pendingChallenge } = challenge;
        this.#setState(pendingChallenge);
      }
      let sessionApplied = false;
      return yield* Effect.gen({ self: this }, function* () {
        const session = yield* this.#requestEffect(
          "/v1/auth/email/verify",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              challengeId,
              code,
              // A new address registers with the invite code it asked for its code with.
              ...(this.#pendingInviteCode ? { inviteCode: this.#pendingInviteCode } : {}),
            }),
          },
          decodeSessionResponse,
        );
        this.#pendingInviteCode = undefined;
        // Signing in as somebody else without signing out first. The host credentials belong
        // to the account that was issued them, and must not be filed under this session.
        if (this.#sessionAccountId !== null && this.#sessionAccountId !== session.user.id) {
          this.#teamHostTokens.clear();
        }
        this.#sessionToken = session.sessionToken;
        sessionApplied = true;
        yield* this.#writeStoredSession();
        return this.#setState({
          status: "signed_in",
          user: this.#resolveUserAvatar(session.user),
        });
      }).pipe(
        Effect.catch(({ cause: error }) =>
          Effect.gen({ self: this }, function* () {
            // A wrong code or a failed request for a challenge leaves the stored session as it was: the
            // user can still be signed in to another account, or have a session that only a startup
            // check failed on.
            if (sessionApplied || !challenge) yield* this.#clearStoredSessionEffect();
            if (challenge) {
              return this.#setState({
                ...challenge,
                issue: centralAuthIssue(error, "email_sign_in_failed", sourceText("error.auth.codeNotVerified")),
              });
            }
            return this.#setState({
              status: "error",
              issue: centralAuthIssue(error, "email_sign_in_failed", sourceText("error.auth.codeNotVerified")),
            });
          }),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Signs in with an email and the password the user set, on a self-hosted school account service.
   * A wrong password leaves the user signed out with the issue to show.
   */
  readonly signInWithPassword = Effect.fn("CentralAuth.signInWithPassword")(
    function* (
      this: CentralAuthManager,
      email: string,
      password: string,
    ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
      if (this.#localAccount) return this.getState();
      this.#setState({ status: "signing_in" });
      return yield* Effect.gen({ self: this }, function* () {
        const session = yield* this.#requestEffect(
          "/v1/auth/password/login",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
          },
          decodeSessionResponse,
        );
        if (this.#sessionAccountId !== null && this.#sessionAccountId !== session.user.id) {
          this.#teamHostTokens.clear();
        }
        this.#sessionToken = session.sessionToken;
        yield* this.#writeStoredSession();
        return this.#setState({ status: "signed_in", user: this.#resolveUserAvatar(session.user) });
      }).pipe(
        Effect.catch(({ cause: error }) =>
          Effect.sync(() =>
            this.#setState({
              status: "error",
              issue: centralAuthIssue(error, "password_sign_in_failed", sourceText("error.auth.passwordSignInFailed")),
            }),
          ),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Sends a `reset_password` email verification code for the signed-in account without changing
   * `this.#state` or kicking the user back to the sign-in screen.
   */
  readonly requestPasswordCode = Effect.fn("CentralAuth.requestPasswordCode")(
    function* (
      this: CentralAuthManager,
    ): Effect.fn.Return<PasswordCodeChallenge, CentralAuthOperationError, CentralAuthTransport> {
      if (this.#localAccount) {
        return yield* new CentralAuthOperationError({
          cause: new Error("Personal local mode has no account service. This feature is not available."),
        });
      }
      if (this.#state.status !== "signed_in" || !this.#sessionToken) {
        return yield* new CentralAuthOperationError({
          cause: new AuthApiError(401, "unauthorized", sourceText("error.auth.signInRequired")),
        });
      }
      const email = this.#state.user.email.trim().toLowerCase();
      const result = yield* this.#requestEffect(
        "/v1/auth/email/start",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": randomUUID(),
          },
          body: JSON.stringify({ email, purpose: "reset_password" }),
        },
        decodeEmailChallenge,
        this.#options.emailCodeRequestTimeoutMs,
      );
      if (!result.challengeId || !Number.isFinite(result.expiresAt)) {
        return yield* new CentralAuthOperationError({
          cause: new Error("The account service returned an invalid sign-in challenge."),
        });
      }
      return {
        challengeId: result.challengeId,
        expiresAt: result.expiresAt,
        resendAt: result.resendAt ?? Math.min(result.expiresAt, Date.now() + RESEND_FALLBACK_DELAY_MS),
        ...(result.developmentCode ? { developmentCode: result.developmentCode } : {}),
      };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Sets or changes the password of the account that is signed in, after identity verification. */
  readonly setPassword = Effect.fn("CentralAuth.setPassword")(
    function* (this: CentralAuthManager, input: SetPasswordInput) {
      if (this.#localAccount) return;
      const sessionToken = this.#sessionToken;
      const body =
        "currentPassword" in input
          ? { currentPassword: input.currentPassword, newPassword: input.newPassword }
          : { challengeId: input.challengeId, code: input.code, newPassword: input.newPassword };
      yield* this.#authorizedRequestEffect(
        "/v1/auth/password/set",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
        decodeVoid,
      );
      if (this.#sessionToken === sessionToken && this.#state.status === "signed_in") {
        this.#setState({
          status: "signed_in",
          user: { ...this.#state.user, hasPassword: true },
        });
      }
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Sets a new password with a code sent for `reset_password`, then signs in with it. The service
   * ends every other session of the account.
   */
  readonly resetPassword = Effect.fn("CentralAuth.resetPassword")(
    function* (
      this: CentralAuthManager,
      input: { email: string; challengeId: string; code: string; newPassword: string },
    ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
      if (this.#localAccount) return this.getState();
      const challenge = this.#state.status === "code_sent" ? this.#state : null;
      const reset = yield* Effect.result(
        this.#requestEffect(
          "/v1/auth/password/reset",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              challengeId: input.challengeId,
              code: input.code,
              newPassword: input.newPassword,
            }),
          },
          decodeVoid,
        ),
      );
      if (Result.isFailure(reset)) {
        const issue = centralAuthIssue(
          reset.failure.cause,
          "password_reset_failed",
          sourceText("error.auth.passwordResetFailed"),
        );
        return this.#setState(challenge ? { ...challenge, issue } : { status: "error", issue });
      }
      return yield* this.signInWithPassword(input.email, input.newPassword);
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** Opens the provider page again for the email that signs in with its company. */
  openCompanySignIn(): Effect.Effect<CentralAuthState> {
    return Effect.sync(() =>
      !this.#localAccount && this.#state.status === "company_sign_in"
        ? this.#startCompanySignIn(this.#state.email)
        : this.getState(),
    );
  }

  /** Ends the wait for the browser, so the user can enter another email. */
  cancelCompanySignIn(): Effect.Effect<CentralAuthState> {
    return Effect.sync(() => {
      this.#endCompanySignIn();
      if (this.#state.status !== "company_sign_in") return this.getState();
      return this.#setState({ status: "signed_out" });
    });
  }

  #endCompanySignIn(): void {
    if (this.#companySignInCancel) Deferred.doneUnsafe(this.#companySignInCancel, Effect.void);
    this.#companySignInCancel = null;
  }

  #endCompanySignInTest(): void {
    if (this.#companySignInTestCancel) Deferred.doneUnsafe(this.#companySignInTestCancel, Effect.void);
    this.#companySignInTestCancel = null;
  }

  /** Sets the state at once, and waits for the browser apart from the request that asked for it. */
  #startCompanySignIn(email: string): CentralAuthState {
    this.#endCompanySignIn();
    const browser = this.#options.companySignInBrowser;
    if (!browser) {
      return this.#setState({
        status: "company_sign_in",
        email,
        issue: { code: "company_sign_in_unavailable", message: sourceText("error.auth.companySignInUnavailable") },
      });
    }
    const cancel = Deferred.makeUnsafe<void>();
    this.#companySignInCancel = cancel;
    const state = this.#setState({ status: "company_sign_in", email });
    Effect.runFork(this.#owned(this.#runCompanySignIn(browser, email, cancel)));
    return state;
  }

  readonly #runCompanySignIn = Effect.fn("CentralAuth.runCompanySignIn")(function* (
    this: CentralAuthManager,
    browser: CompanySignInBrowser,
    email: string,
    cancel: Deferred.Deferred<void>,
  ): Effect.fn.Return<void, never, CentralAuthTransport> {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const signedIn = yield* Effect.gen({ self: this }, function* () {
      const params = yield* awaitCompanySignIn(browser, cancel, (returnTo, clientState) =>
        this.#requestEffect(
          "/v1/auth/company/start",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, returnTo, clientState, clientChallenge: challenge }),
          },
          decodeAuthorizationUrl,
        ),
      );
      const code = params.get("code");
      if (!code) return yield* new CompanySignInBrowserError({ code: "company_sign_in_failed" });
      const session = yield* this.#requestEffect(
        "/v1/auth/company/exchange",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, codeVerifier: verifier }),
        },
        decodeSessionResponse,
      );
      if (this.#companySignInCancel !== cancel) {
        // The user stopped the sign-in during the exchange: its session must not stay on the server.
        yield* this.#requestEffect(
          "/v1/auth/logout",
          { method: "POST", headers: { Authorization: `Bearer ${session.sessionToken}` } },
          decodeVoid,
        ).pipe(Effect.catch(() => Effect.void));
        return;
      }
      this.#companySignInCancel = null;
      yield* this.#applyClaimedSession(session);
    }).pipe(Effect.result);
    if (Result.isSuccess(signedIn) || this.#companySignInCancel !== cancel) return;
    const failure = signedIn.failure;
    if (failure instanceof CompanySignInBrowserError && failure.code === "cancelled") return;
    this.#companySignInCancel = null;
    this.#setState({ status: "company_sign_in", email, issue: companySignInIssue(failure) });
  });

  /** The company sign-in setup of a server that the user owns. */
  readonly companySignInSettings = Effect.fn("CentralAuth.companySignInSettings")(
    function* (this: CentralAuthManager, hostId: string) {
      return yield* this.#authorizedRequestEffect(
        companySignInPath(hostId),
        { method: "GET" },
        decodeCompanySignInSettings,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Opens the provider page with the values of the dialog, and waits for the browser. A test that
   * passes saves the values; a failure says why.
   */
  readonly testCompanySignIn = Effect.fn("CentralAuth.testCompanySignIn")(
    function* (
      this: CentralAuthManager,
      hostId: string,
      input: Omit<TestCompanySignInInput, "serverId">,
    ): Effect.fn.Return<TestCompanySignInResult, CentralAuthOperationError, CentralAuthTransport> {
      const browser = this.#options.companySignInBrowser;
      if (!browser) {
        return yield* new CentralAuthOperationError({
          cause: companySignInError("company_sign_in_unavailable"),
        });
      }
      this.#endCompanySignInTest();
      const cancel = Deferred.makeUnsafe<void>();
      this.#companySignInTestCancel = cancel;
      const params = yield* awaitCompanySignIn(browser, cancel, (returnTo, clientState) =>
        this.#authorizedRequestEffect(
          `${companySignInPath(hostId)}/test`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...input, returnTo, clientState }),
          },
          decodeAuthorizationUrl,
        ),
      ).pipe(
        Effect.catchTag("CompanySignInBrowserError", (error) =>
          Effect.fail(new CentralAuthOperationError({ cause: companySignInError(error.code) })),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (this.#companySignInTestCancel === cancel) this.#companySignInTestCancel = null;
          }),
        ),
      );
      const email = params.get("email");
      if (params.get("status") !== "passed" || !email) {
        return yield* new CentralAuthOperationError({ cause: companySignInError("company_sign_in_failed") });
      }
      return { email };
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  cancelCompanySignInTest(): Effect.Effect<void> {
    return Effect.sync(() => this.#endCompanySignInTest());
  }

  readonly setCompanySignInEnabled = Effect.fn("CentralAuth.setCompanySignInEnabled")(
    function* (this: CentralAuthManager, hostId: string, enabled: boolean) {
      yield* this.#authorizedRequestEffect(
        companySignInPath(hostId),
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) },
        decodeVoid,
      );
      return yield* this.#authorizedRequestEffect(
        companySignInPath(hostId),
        { method: "GET" },
        decodeCompanySignInSettings,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly removeCompanySignIn = Effect.fn("CentralAuth.removeCompanySignIn")(
    function* (this: CentralAuthManager, hostId: string) {
      yield* this.#authorizedRequestEffect(companySignInPath(hostId), { method: "DELETE" }, decodeVoid);
      return yield* this.#authorizedRequestEffect(
        companySignInPath(hostId),
        { method: "GET" },
        decodeCompanySignInSettings,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly createCompanySignInScimToken = Effect.fn("CentralAuth.createCompanySignInScimToken")(
    function* (
      this: CentralAuthManager,
      hostId: string,
    ): Effect.fn.Return<CompanySignInScimToken, CentralAuthOperationError, CentralAuthTransport> {
      return yield* this.#authorizedRequestEffect(
        `${companySignInPath(hostId)}/scim-token`,
        { method: "POST" },
        decodeCompanySignInScimToken,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly revokeCompanySignInScimToken = Effect.fn("CentralAuth.revokeCompanySignInScimToken")(
    function* (
      this: CentralAuthManager,
      hostId: string,
    ): Effect.fn.Return<CompanySignInSettings, CentralAuthOperationError, CentralAuthTransport> {
      yield* this.#authorizedRequestEffect(`${companySignInPath(hostId)}/scim-token`, { method: "DELETE" }, decodeVoid);
      return yield* this.#authorizedRequestEffect(
        companySignInPath(hostId),
        { method: "GET" },
        decodeCompanySignInSettings,
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /** False when the session can live only in memory, so it would be lost at the next start. */
  canPersistSession(): boolean {
    return this.#options.canPersist();
  }

  /**
   * Signs a self-hosted server in with a one-time claim that an operator made for the owner's email.
   * The answer is null when it signed in. A failure leaves the state as it was and gives the issue.
   * The caller checks that the session can be stored first: the claim works only once.
   */
  readonly redeemServerClaim = Effect.fn("CentralAuth.redeemServerClaim")(
    function* (
      this: CentralAuthManager,
      claim: string,
    ): Effect.fn.Return<CentralAuthIssue | null, never, CentralAuthTransport> {
      return yield* Effect.gen({ self: this }, function* () {
        const session = yield* this.#requestEffect(
          "/v2/server-claims/redeem",
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ claim }) },
          decodeSessionResponse,
        );
        yield* this.#applyClaimedSession(session);
        return null;
      }).pipe(
        Effect.catch(({ cause: error }) =>
          Effect.succeed(centralAuthIssue(error, "server_claim_failed", sourceText("error.auth.serviceError"))),
        ),
      );
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Stores the session that a claim gave and signs in. A session that is not stored ends at the next
   * start, so a failed write fails, and the previous session that the stored file holds is put back.
   */
  readonly #applyClaimedSession = Effect.fn("CentralAuth.applyClaimedSession")(function* (
    this: CentralAuthManager,
    session: { sessionToken: string; user: CentralAuthUser },
  ): Effect.fn.Return<CentralAuthUser, CentralAuthOperationError, CentralAuthTransport> {
    if (this.#sessionAccountId !== null && this.#sessionAccountId !== session.user.id) {
      this.#teamHostTokens.clear();
    }
    const previousToken = this.#sessionToken;
    this.#sessionToken = session.sessionToken;
    const stored = yield* this.#writeStoredSession({ required: true }).pipe(Effect.result);
    if (Result.isFailure(stored)) {
      this.#sessionToken = previousToken;
      return yield* new CentralAuthOperationError({ cause: stored.failure.cause });
    }
    const user = this.#resolveUserAvatar(session.user);
    this.#setState({ status: "signed_in", user });
    return user;
  });

  readonly logout = Effect.fn("CentralAuth.logout")(
    function* (
      this: CentralAuthManager,
    ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
      // The local account is the owner of this computer: there is no other account to sign in to.
      if (this.#localAccount) return this.getState();
      this.#emailCodeRequest = null;
      this.#endCompanySignIn();
      this.#endCompanySignInTest();
      if (this.#sessionToken) {
        const attempt8 = yield* Effect.gen({ self: this }, function* () {
          yield* this.#authorizedRequestEffect("/v1/auth/logout", { method: "POST" }, decodeVoid);
        }).pipe(Effect.result);
        if (Result.isFailure(attempt8)) {
          // Local logout must still remove the session from this device.
        }
      }
      yield* this.#clearStoredSessionEffect();
      return this.#setState({ status: "signed_out" });
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly updateAvatar = Effect.fn("CentralAuth.updateAvatar")(
    function* (
      this: CentralAuthManager,
      image: AvatarImageInput | null,
    ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
      if (this.#localAccount) {
        const avatarUrl = this.#localProfile
          ? yield* this.#localProfile
              .updateAvatar(image)
              .pipe(Effect.mapError(({ cause }) => new CentralAuthOperationError({ cause })))
          : image
            ? `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString("base64")}`
            : null;
        this.#localAccount = { ...this.#localAccount, avatarUrl };
        if (this.#state.status !== "signed_in") return this.getState();
        return this.#setState({
          status: "signed_in",
          user: { ...this.#state.user, avatarUrl },
        });
      }
      const sessionToken = this.#sessionToken;
      if (!sessionToken)
        return yield* new CentralAuthOperationError({
          cause: new AuthApiError(401, "unauthorized", sourceText("error.auth.signInRequired")),
        });
      const user = image
        ? yield* this.#authorizedRequestEffect(
            "/v1/me/avatar",
            {
              method: "PUT",
              headers: { "Content-Type": image.mimeType },
              body: Buffer.from(image.bytes),
            },
            decodeCentralAuthUser,
          )
        : yield* this.#authorizedRequestEffect(
            "/v1/me/avatar",
            {
              method: "DELETE",
            },
            decodeCentralAuthUser,
          );
      if (this.#sessionToken !== sessionToken || this.#state.status !== "signed_in") return this.getState();
      const resolvedUser = this.#resolveUserAvatar(user);
      return this.#setState({
        status: "signed_in",
        user: { ...this.#state.user, avatarUrl: resolvedUser.avatarUrl },
      });
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly updateName = Effect.fn("CentralAuth.updateName")(
    function* (
      this: CentralAuthManager,
      name: string,
    ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
      if (this.#localAccount) {
        const savedName = this.#localProfile
          ? yield* this.#localProfile
              .updateName(name)
              .pipe(Effect.mapError(({ cause }) => new CentralAuthOperationError({ cause })))
          : name;
        this.#localAccount = { ...this.#localAccount, name: savedName };
        if (this.#state.status !== "signed_in") return this.getState();
        return this.#setState({
          status: "signed_in",
          user: { ...this.#state.user, name: savedName },
        });
      }
      const sessionToken = this.#sessionToken;
      if (!sessionToken)
        return yield* new CentralAuthOperationError({
          cause: new AuthApiError(401, "unauthorized", sourceText("error.auth.signInRequired")),
        });
      const user = yield* this.#authorizedRequestEffect(
        "/v1/me/profile",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name }),
        },
        decodeCentralAuthUser,
      );
      if (this.#sessionToken !== sessionToken || this.#state.status !== "signed_in") return this.getState();
      return this.#setState({
        status: "signed_in",
        user: { ...this.#state.user, name: user.name },
      });
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  /**
   * Saves the chat color of the user on the account. Members of each server of the user see it. An
   * account service from before chat colors has no such route and answers 404.
   */
  readonly updateChatColor = Effect.fn("CentralAuth.updateChatColor")(
    function* (
      this: CentralAuthManager,
      chatColor: AvatarColor | null,
    ): Effect.fn.Return<CentralAuthState, CentralAuthOperationError, CentralAuthTransport> {
      const sessionToken = this.#sessionToken;
      if (!sessionToken)
        return yield* new CentralAuthOperationError({
          cause: new AuthApiError(401, "unauthorized", sourceText("error.auth.signInRequired")),
        });
      const user = yield* this.#authorizedRequestEffect(
        "/v1/me/chat-color",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatColor }),
        },
        decodeCentralAuthUser,
      ).pipe(
        Effect.mapError((error) =>
          error.cause instanceof AuthApiError && error.cause.status === 404
            ? new CentralAuthOperationError({
                cause: new AuthApiError(404, "chat_color_unavailable", sourceText("error.auth.chatColorUnavailable")),
              })
            : error,
        ),
      );
      if (this.#sessionToken !== sessionToken || this.#state.status !== "signed_in") return this.getState();
      return this.#setState({
        status: "signed_in",
        user: { ...this.#state.user, chatColor: user.chatColor ?? null },
      });
    },
    (operation) => this.#owned(operation),
  ).bind(this);

  readonly #requestEffect = Effect.fn("CentralAuth.request")(function* <T>(
    this: CentralAuthManager,
    path: string,
    init: RequestInit,
    decoder: (value: unknown) => T,
    timeoutMs = 10_000,
  ): Effect.fn.Return<T, CentralAuthOperationError, CentralAuthTransport> {
    const response = yield* CentralAuthTransport.use((transport) =>
      transport.fetch(new URL(path, this.#options.apiUrl), {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      }),
    );
    if (!response.ok)
      return yield* new CentralAuthOperationError({
        cause: yield* AuthApiError.fromResponseEffect(response),
      });
    const value = response.status === 204 ? undefined : yield* authCall(() => response.json());
    return yield* authDecode(() => decoder(value));
  });

  readonly #startupRequestEffect = Effect.fn("CentralAuth.startupRequest")(function* <T>(
    this: CentralAuthManager,
    path: string,
    init: RequestInit,
    decoder: (value: unknown) => T,
    sessionToken?: string,
  ): Effect.fn.Return<T, CentralAuthOperationError, CentralAuthTransport> {
    let deadline = Date.now() + this.#options.startupRetryWindowMs;
    // A timer that fires late means a blocked event loop, such as a slow database check at start,
    // not a slow server. The window counts only the time the loop ran.
    const excludeBlockedTime = (startedAt: number, expectedMs: number) => {
      deadline += Math.max(0, Date.now() - startedAt - expectedMs);
    };
    let retryIndex = 0;
    // The code on the error screen names the last failure, such as no network or a 503.
    let lastFailure: CentralAuthOperationError | null = null;
    while (true) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0)
        return yield* lastFailure ??
          new CentralAuthOperationError({ cause: new Error(sourceText("error.auth.serviceUnavailable")) });
      const timeoutMs = Math.max(1, Math.min(this.#options.startupRequestTimeoutMs, remainingMs));
      const startedAt = Date.now();
      const result = yield* this.#requestEffect(
        path,
        {
          ...init,
          ...(sessionToken ? { headers: { ...init.headers, Authorization: `Bearer ${sessionToken}` } } : {}),
        },
        decoder,
        timeoutMs,
      ).pipe(Effect.result);
      if (Result.isSuccess(result)) return result.success;
      excludeBlockedTime(startedAt, timeoutMs);
      lastFailure = result.failure;
      const error = result.failure.cause;
      if (!isTransientStartupError(error)) return yield* result.failure;
      const delayMs = Math.min(
        this.#options.startupRetryDelaysMs[Math.min(retryIndex, this.#options.startupRetryDelaysMs.length - 1)] ?? 0,
        Math.max(0, deadline - Date.now()),
      );
      if (delayMs <= 0) return yield* result.failure;
      const sleptAt = Date.now();
      yield* Effect.sleep(delayMs);
      excludeBlockedTime(sleptAt, delayMs);
      retryIndex += 1;
    }
  });

  readonly #authorizedRequestEffect = Effect.fn("CentralAuth.authorizedRequest")(function* <T>(
    this: CentralAuthManager,
    path: string,
    init: RequestInit,
    decoder: (value: unknown) => T,
    timeoutMs?: number,
  ): Effect.fn.Return<T, CentralAuthOperationError, CentralAuthTransport> {
    if (!this.#sessionToken)
      return yield* new CentralAuthOperationError({
        cause: new AuthApiError(401, "unauthorized", sourceText("error.auth.signInRequired")),
      });
    const sessionToken = this.#sessionToken;
    // A spread drops the entries of a `Headers` object, such as the hosting developer key.
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${sessionToken}`);
    return yield* this.#requestEffect(path, { ...init, headers }, decoder, timeoutMs).pipe(
      Effect.tapError(({ cause }) =>
        cause instanceof AuthApiError &&
        cause.status === 401 &&
        path !== "/v1/auth/logout" &&
        (path !== "/v1/auth/password/set" || cause.code === "unauthorized")
          ? this.#endRevokedSession(sessionToken, path === "/v1/me")
          : Effect.void,
      ),
    );
  });

  /**
   * Signs this device out when the account service ended its session, for example after an admin
   * revoked it or a company provider turned the person off. Another route can refuse with a 401 for
   * a different reason, such as admin access, so `/v1/me` confirms it first.
   */
  #endRevokedSession(sessionToken: string, confirmed: boolean) {
    return Effect.gen({ self: this }, function* () {
      if (!confirmed) {
        const check = yield* this.#requestEffect(
          "/v1/me",
          { method: "GET", headers: { Authorization: `Bearer ${sessionToken}` } },
          decodeCentralAuthUser,
        ).pipe(Effect.result);
        if (
          Result.isSuccess(check) ||
          !(check.failure.cause instanceof AuthApiError) ||
          check.failure.cause.status !== 401
        )
          return;
      }
      if (this.#sessionToken !== sessionToken) return;
      logger.warn("The account service ended the session. This device is signed out.");
      this.#endCompanySignInTest();
      yield* this.#clearStoredSessionEffect();
      // A sign-in that runs now shows its own state and replaces the session when it ends.
      if (this.#state.status === "signed_in") this.#setState({ status: "signed_out" });
    }).pipe(Effect.catch(() => Effect.void));
  }

  #resolveUserAvatar(user: CentralAuthUser): CentralAuthUser {
    return {
      ...user,
      avatarUrl: user.avatarUrl ? new URL(user.avatarUrl, this.#options.apiUrl).toString() : null,
    };
  }

  #writeStoredSession(options: { required?: boolean } = {}) {
    return this.#sessionWrites
      .withPermit(this.#writeStoredSessionNow(options.required === true))
      .pipe(Effect.uninterruptible);
  }

  readonly #writeStoredSessionNow = Effect.fn("CentralAuth.writeStoredSessionNow")(function* (
    this: CentralAuthManager,
    required: boolean,
  ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
    const sessionToken = this.#sessionToken;
    if (!sessionToken) return;
    if (!this.#options.canPersist()) {
      logger.warn("The account session was not stored: secure storage is unavailable.");
      if (!required) return yield* this.#removeOtherStoredSession(sessionToken);
      yield* authCall(() => rm(this.#options.storagePath, { force: true }));
      this.#storedSessionToken = null;
      return yield* new CentralAuthOperationError({ cause: new Error("The session could not be stored.") });
    }
    const temporaryPath = `${this.#options.storagePath}.${randomUUID()}.tmp`;
    let stage: StoredSessionStage = "encrypt";
    yield* Effect.gen({ self: this }, function* () {
      const value = JSON.stringify({
        version: 2,
        sessionToken,
        teamHostTokens: Object.fromEntries(this.#teamHostTokens),
      });
      const encrypted = yield* authDecode(() => this.#options.encrypt(value).toString("base64"));
      stage = "write";
      yield* authCall(() => mkdir(dirname(this.#options.storagePath), { recursive: true }));
      yield* authCall(() => writeFile(temporaryPath, encrypted, { mode: 0o600 }));
      yield* authCall(() => chmod(temporaryPath, 0o600));
      yield* authCall(() => rename(temporaryPath, this.#options.storagePath));
      this.#storedSessionToken = sessionToken;
    }).pipe(
      // A required write fails, and its caller puts back the session that the file still holds.
      Effect.catch((failure) => {
        logger.warn("The account session was not stored.", storedSessionFailure(stage, failure.cause));
        return required ? Effect.fail(failure) : this.#removeOtherStoredSession(sessionToken);
      }),
      Effect.ensuring(authCall(() => rm(temporaryPath, { force: true })).pipe(Effect.catch(() => Effect.void))),
    );
  });

  readonly #clearStoredSessionEffect = Effect.fn("CentralAuth.clearStoredSession")(function* (
    this: CentralAuthManager,
  ): Effect.fn.Return<void, CentralAuthOperationError, CentralAuthTransport> {
    this.#forgetSession();
    // Through the same chain as the writes, so a write already in flight cannot put the
    // file back after it is removed.
    yield* this.#sessionWrites
      .withPermit(authCall(() => rm(this.#options.storagePath, { force: true })))
      .pipe(Effect.uninterruptible);
    this.#storedSessionToken = null;
  });

  /**
   * After a write that failed, keeps a stored file with the same session token: only its host
   * credentials or Mobile Connect link are older. A file with a different session, such as the one
   * before an email sign-in, is removed, so that the next start does not sign in to that session.
   */
  #removeOtherStoredSession(sessionToken: string) {
    return Effect.gen({ self: this }, function* () {
      if (this.#storedSessionToken === sessionToken) return;
      yield* authCall(() => rm(this.#options.storagePath, { force: true }));
      this.#storedSessionToken = null;
    });
  }

  #forgetSession(): void {
    this.#sessionToken = null;
    this.#sessionAccountId = null;
    this.#teamHostTokens.clear();
  }

  #restoreStoredSession(value: string): void {
    if (!value.trimStart().startsWith("{")) {
      this.#sessionToken = value;
      this.#teamHostTokens.clear();
      return;
    }
    const stored = JSON.parse(value);
    if (!isDynamicRecord(stored) || stored.version !== 2 || !isString(stored.sessionToken)) {
      throw new Error("Invalid protected account session.");
    }
    this.#sessionToken = stored.sessionToken;
    this.#teamHostTokens.clear();
    if (isDynamicRecord(stored.teamHostTokens)) {
      for (const [serverId, token] of Object.entries(stored.teamHostTokens)) {
        if (/^[0-9a-f-]{36}$/iu.test(serverId) && isString(token) && /^[A-Za-z0-9_-]{32,128}$/u.test(token)) {
          this.#teamHostTokens.set(serverId.toLowerCase(), token);
        }
      }
    }
  }

  #setState(state: CentralAuthState): CentralAuthState {
    // Held apart from the state, which passes through `code_sent` on the way to another
    // account: this is whose credentials the store is holding, until they are cleared.
    if (state.status === "signed_in") this.#sessionAccountId = state.user.id;
    this.#state = state;
    const copy = this.getState();
    this.emit("changed", copy);
    return copy;
  }

  #setInitializationError(error: unknown): CentralAuthState {
    if (error instanceof NetworkBlockedError) {
      // A captive portal blocks only until the user signs in to it.
      this.#scheduleUnavailableRetry();
      return this.#setState({ status: "error", issue: { code: "auth_api_unavailable", message: error.message } });
    }
    if (error instanceof AuthApiError && error.status < 500) {
      return this.#setState({ status: "error", issue: authApiIssue(error) });
    }
    // The renderer shows the retry screen for `auth_api_unavailable`. The message and the reference
    // say which failure it was.
    const unavailable = serviceUnavailableText(error);
    this.#scheduleUnavailableRetry(error);
    return this.#setState({
      status: "error",
      issue: {
        code: "auth_api_unavailable",
        message: unavailable.message,
        ...(unavailable.reference === null ? {} : { reference: unavailable.reference }),
        ...(error instanceof AuthApiError && error.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : {}),
      },
    });
  }
}

export function readCentralAuthApiUrl(value: string | undefined, fallback = "http://127.0.0.1:3100"): string {
  const url = new URL(value ?? fallback);
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.pathname !== "/") {
    throw new Error("CREWBOT_AUTH_API_URL must be HTTPS or an HTTP loopback origin.");
  }
  return url.origin;
}

/**
 * The account service has no such host for this account: it does not exist (404), or another account
 * owns it (403). A 401 is an expired or revoked session, not an answer about the host.
 */
export function isHostNotOnAccount(error: unknown): boolean {
  return error instanceof AuthApiError && (error.status === 403 || error.status === 404);
}

/**
 * The account service refused the request because the account sent too many (429): its error code,
 * and the seconds until it takes one again, when it says. Null for each other failure.
 */
export function authApiRateLimit(error: unknown): { code: string; retryAfterSeconds: number | null } | null {
  if (!(error instanceof AuthApiError) || error.status !== 429) return null;
  return { code: error.code, retryAfterSeconds: error.retryAfterSeconds ?? null };
}

/**
 * A client error that the same request cannot change, such as a machine token that the account service
 * no longer accepts (401). A timeout and a rate limit can pass later.
 */
export function isFinalClientError(error: unknown): boolean {
  return (
    error instanceof AuthApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  );
}

class AuthApiError extends Schema.TaggedError<AuthApiError>()("AuthApiError", {
  status: Schema.Number,
  code: Schema.String,
  message: Schema.String,
  retryAfterSeconds: Schema.optional(Schema.Number),
  // The request reference that the account service logs, such as `auth/<16 hex>`. Older services
  // send none.
  reference: Schema.NullOr(Schema.String),
}) {
  constructor(status: number, code: string, message: string, retryAfterSeconds?: number, reference?: string | null) {
    super({ status, code, message, retryAfterSeconds, reference: reference ?? null });
  }

  static readonly fromResponseEffect = Effect.fn("CentralAuth.decodeError")(function* (response: Response) {
    const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("Retry-After"));
    const value = yield* authCall(() => response.json()).pipe(Effect.catch(() => Effect.succeed(null)));
    if (
      isDynamicRecord(value) &&
      isDynamicRecord(value.error) &&
      isString(value.error.code) &&
      isString(value.error.message)
    ) {
      return new AuthApiError(
        response.status,
        value.error.code,
        value.error.message,
        retryAfterSeconds,
        safeReference(value.error.reference),
      );
    }
    return new AuthApiError(
      response.status,
      "auth_api_error",
      sourceText("error.auth.serviceError"),
      retryAfterSeconds,
    );
  });
}

// A company firewall or proxy answers in place of the account service: with an HTML block page, or
// by re-signing TLS with a root that this computer does not trust. Neither is the API's answer, so
// its status must not reach a handler, such as the 401 that clears the stored session.
class NetworkBlockedError extends Error {}

const INTERCEPTED_TLS_CODES = new Set([
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "CERT_UNTRUSTED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function detectBlockingNetwork(fetcher: AuthFetcher, apiUrl: string): AuthFetcher {
  const blocked = () =>
    new NetworkBlockedError(sourceText("error.auth.networkBlocked", { host: new URL(apiUrl).host }));
  return async (input, init) => {
    let response: Response;
    try {
      response = await fetcher(input, init);
    } catch (error) {
      if (isInterceptedTlsError(error)) throw blocked();
      throw error;
    }
    if (isFilterPage(response)) {
      void response.body?.cancel().catch(() => undefined);
      throw blocked();
    }
    return response;
  };
}

// The account service answers with JSON or an image, never with HTML. Cloudflare's own error pages
// are HTML too, but they carry `cf-ray`. A self-hosted service behind nginx can send an HTML 404 or
// 413, so only the statuses that a filter uses for its block page count.
const FILTER_PAGE_STATUSES = new Set([200, 401, 403, 407, 451]);

function isFilterPage(response: Response): boolean {
  return (
    FILTER_PAGE_STATUSES.has(response.status) &&
    !response.headers.has("cf-ray") &&
    Boolean(response.headers.get("content-type")?.toLowerCase().startsWith("text/html"))
  );
}

function isInterceptedTlsError(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  return isDynamicRecord(cause) && isString(cause.code) && INTERCEPTED_TLS_CODES.has(cause.code);
}

function centralAuthIssue(error: unknown, fallbackCode: string, fallbackMessage: string): CentralAuthIssue {
  if (error instanceof NetworkBlockedError) return { code: "network_blocked", message: error.message };
  if (error instanceof AuthApiError) return authApiIssue(error);
  return { code: fallbackCode, message: errorMessage(error, fallbackMessage) };
}

/** The account service's answer. Its request reference wins, because its log has the same one. */
function authApiIssue(error: AuthApiError): CentralAuthIssue {
  const reference = error.reference ?? referenceFrom("auth", "http", error.status, error.code);
  return {
    code: error.code,
    message: error.message,
    ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }),
    ...(reference === null ? {} : { reference }),
  };
}

/**
 * Why the account service did not answer: no network, no answer in time, or a 5xx. The errno of a
 * network failure is a fixed token, such as `ECONNREFUSED`, so it can go in the reference.
 */
function serviceUnavailableText(error: unknown): { message: string; reference: string | null } {
  if (error instanceof AuthApiError) {
    return {
      message: sourceText("error.auth.serviceStatus", { status: error.status }),
      reference: error.reference ?? referenceFrom("auth", "http", error.status, error.code),
    };
  }
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return { message: sourceText("error.auth.serviceTimeout"), reference: "auth/timeout" };
  }
  if (error instanceof TypeError) {
    const cause = error.cause;
    const errno =
      isDynamicRecord(cause) && isString(cause.code) && /^E[A-Z0-9_]+$/u.test(cause.code) ? cause.code : null;
    return { message: sourceText("error.auth.serviceUnreachable"), reference: referenceFrom("auth", "network", errno) };
  }
  // The answer could not be read.
  return { message: sourceText("error.auth.serviceUnavailable"), reference: "auth/unavailable" };
}

function emailCodeRequestIssue(error: unknown): CentralAuthIssue {
  if (error instanceof AuthApiError || error instanceof NetworkBlockedError) {
    return centralAuthIssue(error, "email_sign_in_start_failed", sourceText("error.auth.codeNotSent"));
  }
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return {
      code: "email_delivery_timeout",
      message: sourceText("error.auth.deliveryTimeout"),
    };
  }
  if (error instanceof TypeError || (error instanceof DOMException && error.name === "AbortError")) {
    return {
      code: "email_delivery_unknown",
      message: sourceText("error.auth.deliveryInterrupted"),
    };
  }
  return {
    code: "email_delivery_unknown",
    message: sourceText("error.auth.deliveryUnknown"),
  };
}

function companySignInPath(hostId: string): string {
  return `/v2/remote/hosts/${encodeURIComponent(hostId)}/company-sign-in`;
}

function decodeAuthorizationUrl(value: unknown): string {
  const url = new URL(requiredString(decodeRecord(value, "company sign-in page"), "authorizationUrl"));
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Invalid company sign-in page.");
  return url.toString();
}

/** The error codes that come back through the browser, as the user reads them. */
function companySignInError(code: string): AuthApiError {
  return new AuthApiError(400, code, sourceText(companySignInErrorKey(code)));
}

function companySignInIssue(failure: CentralAuthOperationError | CompanySignInBrowserError): CentralAuthIssue {
  if (failure instanceof CompanySignInBrowserError) return authApiIssue(companySignInError(failure.code));
  return centralAuthIssue(failure.cause, "company_sign_in_failed", sourceText("error.auth.companySignInFailed"));
}

function isDefinitiveEmailCodeRequestFailure(error: unknown): boolean {
  if (!(error instanceof AuthApiError)) return false;
  return DEFINITIVE_EMAIL_CODE_REQUEST_FAILURES.has(error.code);
}

function parseRetryAfterSeconds(value: string | null): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/u.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return seconds > 0 ? seconds : undefined;
  }
  const retryAt = Date.parse(trimmed);
  if (!Number.isFinite(retryAt)) return undefined;
  const seconds = Math.ceil((retryAt - Date.now()) / 1_000);
  return seconds > 0 ? seconds : undefined;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

// A block page gives the same answer on each attempt, so it is not transient.
function isTransientStartupError(error: unknown): boolean {
  if (error instanceof NetworkBlockedError) return false;
  return !(error instanceof AuthApiError) || error.status >= 500;
}

/** A repository that a GitHub route ticket names. */
export interface GitHubRouteTicketRepository extends GitHubRouteRepository {
  /** `owner/name`, as GitHub spells it. */
  fullName: string;
  /** Whether the installation sends every event that GitHub triggers need. */
  events: boolean;
}

export interface GitHubRouteTicket {
  ticket: string;
  repositories: GitHubRouteTicketRepository[];
}

function decodeGitHubRouteTicket(value: unknown): GitHubRouteTicket {
  const record = decodeRecord(value, "GitHub route");
  const repositories = record.repositories;
  if (!Array.isArray(repositories)) throw new Error("The GitHub route has no repository list.");
  return {
    ticket: requiredString(record, "ticket"),
    repositories: repositories.map((repository) => {
      if (
        !isDynamicRecord(repository) ||
        !isNumber(repository.id) ||
        !isNumber(repository.installationId) ||
        !isString(repository.fullName) ||
        !GITHUB_REPOSITORY_NAME_PATTERN.test(repository.fullName) ||
        !isBoolean(repository.events)
      )
        throw new Error("The GitHub route has an invalid repository.");
      return {
        id: repository.id,
        installationId: repository.installationId,
        fullName: repository.fullName,
        events: repository.events,
      };
    }),
  };
}
