import type { AppAppearancePreference } from "@crewbot/contracts/app-appearance";

type Scheme = "light" | "dark";

const SCHEMES: readonly Scheme[] = ["light", "dark"];

/**
 * Legacy saved chat backgrounds are still read cleanly from preferences without error, but B39
 * disables custom canvas tinting so the conversation surface strictly follows monochrome tokens.
 */
export function applyChatBackground(
  preference: Pick<AppAppearancePreference, "chatBackgroundLight" | "chatBackgroundDark">,
): void {
  void preference.chatBackgroundLight;
  void preference.chatBackgroundDark;
  const root = document.documentElement;
  for (const scheme of SCHEMES) {
    root.style.removeProperty(`--crewbot-chat-background-${scheme}`);
    root.removeAttribute(`data-crewbot-chat-background-${scheme}`);
  }
}
