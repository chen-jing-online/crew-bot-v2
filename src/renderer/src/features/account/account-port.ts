import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What the account context reaches in main: the crew bot account session, its devices, and the
 * usage the page rail and the Usage page show.
 */
export interface AccountPort {
  agent: Pick<CrewBotDesktopApi["agent"], "getUsage">;
  auth: Pick<
    CrewBotDesktopApi["auth"],
    | "getState"
    | "logout"
    | "onEvent"
    | "openCompanySignIn"
    | "requestBetaEmailCode"
    | "requestEmailCode"
    | "requestPasswordCode"
    | "resetPassword"
    | "retry"
    | "setPassword"
    | "signInWithPassword"
    | "updateAvatar"
    | "updateChatColor"
    | "updateName"
    | "verifyEmailCode"
  >;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function accountPort(): AccountPort {
  return window.crewbot;
}
