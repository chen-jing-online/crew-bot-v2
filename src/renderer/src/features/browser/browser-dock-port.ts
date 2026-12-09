import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What the browser dock overlay reaches in main: the presentation, the actions, the frame, and the code
 * that the agent asks for. The overlay has no provider tree, so this is a module.
 */
export interface BrowserDockPort {
  agent: Pick<CrewBotDesktopApi["agent"], "respondToBrowserSecret">;
  browserDock: Pick<
    CrewBotDesktopApi["browserDock"],
    "getPresentation" | "onPresentation" | "performAction" | "setFrame"
  >;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function browserDockPort(): BrowserDockPort {
  return window.crewbot;
}
