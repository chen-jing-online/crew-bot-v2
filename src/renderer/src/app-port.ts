import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";
import type { CompanySignInCalls } from "./features/servers/ServerCompanySignInSection";

/**
 * What the app shell and the cross-domain root modules reach in main, plus the shell actions
 * (`openUrl`, `openExternal`) that several domains share.
 */
export interface AppPort {
  getAppInfo: CrewBotDesktopApi["getAppInfo"];
  getAppAppearancePreference: CrewBotDesktopApi["getAppAppearancePreference"];
  getAppInterfaceSizePreference: CrewBotDesktopApi["getAppInterfaceSizePreference"];
  getAppLanguagePreference: CrewBotDesktopApi["getAppLanguagePreference"];
  getAppLogoColorPreference: CrewBotDesktopApi["getAppLogoColorPreference"];
  listInstalledFonts: CrewBotDesktopApi["listInstalledFonts"];
  onAppAppearancePreference: CrewBotDesktopApi["onAppAppearancePreference"];
  onAppInterfaceSizePreference: CrewBotDesktopApi["onAppInterfaceSizePreference"];
  onAppLanguagePreference: CrewBotDesktopApi["onAppLanguagePreference"];
  onAppLogoColorPreference: CrewBotDesktopApi["onAppLogoColorPreference"];
  openExternal: CrewBotDesktopApi["openExternal"];
  getSentMessageStats: CrewBotDesktopApi["getSentMessageStats"];
  openUrl: CrewBotDesktopApi["openUrl"];
  openChatWindow: CrewBotDesktopApi["openChatWindow"];
  getChatWindows: CrewBotDesktopApi["getChatWindows"];
  onChatWindows: CrewBotDesktopApi["onChatWindows"];
  onQuitShortcutHint: CrewBotDesktopApi["onQuitShortcutHint"];
  setAppAppearancePreference: CrewBotDesktopApi["setAppAppearancePreference"];
  setAppInterfaceSizePreference: CrewBotDesktopApi["setAppInterfaceSizePreference"];
  setAppLanguagePreference: CrewBotDesktopApi["setAppLanguagePreference"];
  setAppLogoColorPreference: CrewBotDesktopApi["setAppLogoColorPreference"];
  agent: Pick<
    CrewBotDesktopApi["agent"],
    "readConversationPage" | "searchConversationMessages" | "searchConversationFiles" | "listRoutines" | "listAgents"
  >;
  agentTemplates: Pick<CrewBotDesktopApi["agentTemplates"], "onOpenLink" | "takePendingLink">;
  acpRegistry: CrewBotDesktopApi["acpRegistry"];
  auth: CompanySignInCalls;
  events: CrewBotDesktopApi["events"];
  plugins: Pick<CrewBotDesktopApi["plugins"], "onOpenListing" | "takePendingListing">;
  marketplace: Pick<CrewBotDesktopApi["marketplace"], "onOpenListing" | "takePendingListing">;
  servers: Pick<CrewBotDesktopApi["servers"], "onInvite" | "takePendingInvite">;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function appPort(): AppPort {
  return window.crewbot;
}
