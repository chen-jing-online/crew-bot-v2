import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/** What the Voice tab reaches in main: the dictation models and the dictation settings. */
export interface VoicePort {
  voice: CrewBotDesktopApi["voice"];
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function voicePort(): VoicePort {
  return window.crewbot;
}
