import type { CrewBotDesktopApi } from "@crewbot/contracts/ipc";

/**
 * What provider state reaches in main: connecting, signing in and refreshing providers, and the
 * runtimes crew bot installs for them, on this computer or on a host the account administers.
 */
export interface ProvidersPort {
  cancelProviderCodeLogin: CrewBotDesktopApi["cancelProviderCodeLogin"];
  connectProvider: CrewBotDesktopApi["connectProvider"];
  connectProviderInMainlandChina: CrewBotDesktopApi["connectProviderInMainlandChina"];
  cancelProviderSignIn: CrewBotDesktopApi["cancelProviderSignIn"];
  refreshAgentProviders: CrewBotDesktopApi["refreshAgentProviders"];
  setProviderOn: CrewBotDesktopApi["setProviderOn"];
  restartProvider: CrewBotDesktopApi["restartProvider"];
  cancelProviderRestart: CrewBotDesktopApi["cancelProviderRestart"];
  chooseInstalledCli: CrewBotDesktopApi["chooseInstalledCli"];
  startProviderCodeLogin: CrewBotDesktopApi["startProviderCodeLogin"];
  providerRuntimes: CrewBotDesktopApi["providerRuntimes"];
  connectProviderAccount: CrewBotDesktopApi["connectProviderAccount"];
  cancelProviderAccountSignIn: CrewBotDesktopApi["cancelProviderAccountSignIn"];
  renameProviderAccount: CrewBotDesktopApi["renameProviderAccount"];
  removeProviderAccount: CrewBotDesktopApi["removeProviderAccount"];
  setProviderAccountPool: CrewBotDesktopApi["setProviderAccountPool"];
  signOutProvider: CrewBotDesktopApi["signOutProvider"];
  providerUsageResets: CrewBotDesktopApi["providerUsageResets"];
  resetProviderUsage: CrewBotDesktopApi["resetProviderUsage"];
  /** The same, for the host of a joined server the account administers. */
  providerAdmin: CrewBotDesktopApi["providerAdmin"];
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function providersPort(): ProvidersPort {
  return window.crewbot;
}
