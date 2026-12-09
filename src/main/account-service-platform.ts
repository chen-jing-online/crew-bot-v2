import { Context, Effect, Layer, Schema } from "effect";
import { causeHelpers } from "../backend/effect-boundary";
import type { CentralAuthOperationError } from "./central-auth-effects";

export interface AccountRequestClient {
  requestAuthorized<T>(
    path: string,
    init: RequestInit,
    decoder: (value: unknown) => T,
    timeoutMs?: number,
  ): Effect.Effect<T, CentralAuthOperationError>;
}

class AccountRequestFailure extends Schema.TaggedError<AccountRequestFailure>()("AccountRequestFailure", {
  cause: Schema.Defect(),
}) {}

const { rewrap: toAccountRequestFailure } = causeHelpers(AccountRequestFailure);
class AccountPageFailure extends Schema.TaggedError<AccountPageFailure>()("AccountPageFailure", {
  cause: Schema.Defect(),
}) {}
export type AccountServiceFailure = AccountRequestFailure | AccountPageFailure;

/** A request that was not sent. The cause is the error `runCauseEffect` gives the caller. */
export function closedAccountRequest(message: string): Effect.Effect<never, AccountRequestFailure> {
  return Effect.fail(new AccountRequestFailure({ cause: new Error(message) }));
}

/**
 * The account call was not sent. Personal local mode uses this instead of asking Stripe or the
 * account server. `cause` is the error `runCauseEffect` gives the caller.
 */
export class AccountServiceClosed {
  readonly cause: Error;
  constructor(message: string) {
    this.cause = new Error(message);
  }
}

/** False: the service returns a local state and sends no account request. Omitted means it asks. */
export interface AccountServiceOptions {
  readonly requests?: boolean;
}

/** Desktop account services share these injected I/O boundaries, including test implementations. */
export class AccountServicePlatform extends Context.Service<
  AccountServicePlatform,
  {
    request<T>(
      path: string,
      init: RequestInit,
      decode: (value: unknown) => T,
      timeoutMs?: number,
    ): Effect.Effect<T, AccountRequestFailure>;
    openPage(url: string): Effect.Effect<void, AccountPageFailure>;
  }
>()("crewbot/main/AccountServicePlatform") {
  static layer(auth: AccountRequestClient, openExternal: (url: string) => Promise<void>) {
    return Layer.succeed(
      AccountServicePlatform,
      AccountServicePlatform.of({
        request: <T>(path: string, init: RequestInit, decode: (value: unknown) => T, timeoutMs?: number) =>
          auth.requestAuthorized(path, init, decode, timeoutMs).pipe(toAccountRequestFailure),
        openPage: (url) =>
          Effect.tryPromise({ try: () => openExternal(url), catch: (cause) => new AccountPageFailure({ cause }) }),
      }),
    );
  }
}
