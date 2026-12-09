import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What the settings context reaches in main: the app-wide preferences, the switches for updates,
 * notifications and the Dynamic Island, the local agents and their background processes of the
 * Agents tab, and the agents and the user's own notification levels of each server for the
 * Notifications tab.
 */
export interface SettingsPort {
  getAgentDefaults: CrewBotDesktopApi["getAgentDefaults"];
  getAgentMemoryLimitPreference: CrewBotDesktopApi["getAgentMemoryLimitPreference"];
  getAppBehaviorPreference: CrewBotDesktopApi["getAppBehaviorPreference"];
  getApprovalAutomation: CrewBotDesktopApi["getApprovalAutomation"];
  getBusyMessageModePreference: CrewBotDesktopApi["getBusyMessageModePreference"];
  getExternalLinkPreference: CrewBotDesktopApi["getExternalLinkPreference"];
  listExternalLinkBrowsers: CrewBotDesktopApi["listExternalLinkBrowsers"];
  chooseExternalLinkApp: CrewBotDesktopApi["chooseExternalLinkApp"];
  onExternalLinkFallback: CrewBotDesktopApi["onExternalLinkFallback"];
  getRemoteNetworkRoute: CrewBotDesktopApi["getRemoteNetworkRoute"];
  getRemoteSessionReusePreference: CrewBotDesktopApi["getRemoteSessionReusePreference"];
  onAgentMemoryLimitPreference: CrewBotDesktopApi["onAgentMemoryLimitPreference"];
  onApprovalAutomation: CrewBotDesktopApi["onApprovalAutomation"];
  onOpenSettings: CrewBotDesktopApi["onOpenSettings"];
  onOpenUpdateSettings: CrewBotDesktopApi["onOpenUpdateSettings"];
  setAppBehaviorPreference: CrewBotDesktopApi["setAppBehaviorPreference"];
  setExternalLinkPreference: CrewBotDesktopApi["setExternalLinkPreference"];
  setRemoteNetworkRoute: CrewBotDesktopApi["setRemoteNetworkRoute"];
  setRemoteSessionReusePreference: CrewBotDesktopApi["setRemoteSessionReusePreference"];
  agent: Pick<
    CrewBotDesktopApi["agent"],
    "listAgents" | "updateAgent" | "listAgentNotificationLevels" | "setAgentNotificationLevel" | "onScopedEvent"
  >;
  notifications: Pick<CrewBotDesktopApi["notifications"], "getPreference" | "openSettings" | "setPreference" | "test">;
  update: Pick<CrewBotDesktopApi["update"], "getPreference" | "onPreference" | "setPreference">;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function settingsPort(): SettingsPort {
  return window.crewbot;
}
