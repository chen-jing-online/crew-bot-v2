import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What team presence reaches in main: who is online, and whether this member is typing.
 */
export interface TeamPort {
  servers: Pick<CrewBotDesktopApi["servers"], "onPresence" | "setTyping">;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function teamPort(): TeamPort {
  return window.crewbot;
}
