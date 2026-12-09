// Personal local mode: this build runs on one computer with no account service, analytics, updates,
// billing or hosted services. The main process and the renderer both read this module.
//
// The main process still uses an account service when `CREWBOT_AUTH_API_URL` names a self-hosted
// one (see `src/main/personal-local-mode.ts`). The renderer knows the local account by its address.

import type { CentralAuthUser } from "./ipc-app-auth";

/** True in this build. Features that need the public crew bot cloud stay off. */
export const PERSONAL_LOCAL_MODE = true;

/** The address of the local account. `.invalid` is reserved: no message to it can be delivered. */
export const LOCAL_ACCOUNT_EMAIL = "owner@local.invalid";

/** True for the account that the main process makes when no account service is configured. */
export function isLocalAccount(user: Pick<CentralAuthUser, "email"> | null | undefined): boolean {
  return user?.email === LOCAL_ACCOUNT_EMAIL;
}
