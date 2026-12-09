import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What onboarding reaches in main: the saved setup, the preview of an invite before the user
 * joins, the browser for the Terms of Service and the Privacy Policy, and the first value of the
 * analytics box.
 */
export interface OnboardingPort {
  getSetupState: CrewBotDesktopApi["getSetupState"];
  saveSetup: CrewBotDesktopApi["saveSetup"];
  onSetupState: CrewBotDesktopApi["onSetupState"];
  servers: Pick<CrewBotDesktopApi["servers"], "previewInvite">;
  openUrl: CrewBotDesktopApi["openUrl"];
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function onboardingPort(): OnboardingPort {
  return window.crewbot;
}
