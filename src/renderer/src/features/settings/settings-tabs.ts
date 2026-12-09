import type { AppInfo } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import { Bell, CircleArrowDown, Info, Mic, MousePointer2, Palette, SlidersHorizontal, UserRound } from "@crewbot/ui";

export type SettingsTab =
  | "general"
  | "appearance"
  | "notifications"
  | "voice"
  | "computer-use"
  | "profile"
  | "updates"
  | "about";

type SettingsRow = {
  titleKey: AppTextKey;
  descriptionKey?: AppTextKey;
  macOS?: boolean;
};

export function settingsRowShown(row: { macOS?: boolean }, platform: AppInfo["platform"] | undefined): boolean {
  return row.macOS === undefined || row.macOS === (platform === "darwin");
}

type SettingsNavItem = {
  value: SettingsTab;
  titleKey: AppTextKey;
  descriptionKey: AppTextKey;
  icon: typeof SlidersHorizontal;
  rows: ReadonlyArray<SettingsRow>;
};

export const navItems: ReadonlyArray<SettingsNavItem> = [
  {
    value: "profile",
    titleKey: "settings.tab.profile.title",
    descriptionKey: "settings.tab.profile.description",
    icon: UserRound,
    rows: [
      { titleKey: "settings.profile.photo.title", descriptionKey: "settings.profile.photo.formats" },
      { titleKey: "settings.profile.name.title", descriptionKey: "settings.profile.name.description" },
      { titleKey: "settings.profile.email.title", descriptionKey: "settings.profile.email.description" },
      { titleKey: "settings.profile.password.title", descriptionKey: "settings.profile.password.description" },
      { titleKey: "settings.profile.sessions.title", descriptionKey: "settings.profile.sessions.description" },
    ],
  },
  {
    value: "general",
    titleKey: "settings.tab.general.title",
    descriptionKey: "settings.tab.general.description",
    icon: SlidersHorizontal,
    rows: [
      { titleKey: "settings.language.title", descriptionKey: "settings.language.description" },
      { titleKey: "settings.sendShortcut.title", descriptionKey: "settings.sendShortcut.description" },
      { titleKey: "sidebar.order.title", descriptionKey: "settings.chatOrder.description" },
      { titleKey: "settings.showAgentSteps.title", descriptionKey: "settings.showAgentSteps.description" },
      {
        titleKey: "settings.compactMessageActions.title",
        descriptionKey: "settings.compactMessageActions.description",
      },
      { titleKey: "settings.externalLinks.title", descriptionKey: "settings.externalLinks.description" },
      { titleKey: "settings.launchAtLogin.title", descriptionKey: "settings.launchAtLogin.description" },
      { titleKey: "settings.keepRemoteSessions.title", descriptionKey: "settings.keepRemoteSessions.description" },
      { titleKey: "settings.keepRunning.title", descriptionKey: "settings.keepRunning.description", macOS: false },
      { titleKey: "settings.menuBar.title", descriptionKey: "settings.menuBar.description", macOS: true },
      { titleKey: "settings.keepAwake.title", descriptionKey: "settings.keepAwake.description" },
      { titleKey: "settings.keepAwakeOnBattery.title", descriptionKey: "settings.keepAwakeOnBattery.description" },
      { titleKey: "settings.restoreWorkspace.title", descriptionKey: "settings.restoreWorkspace.description" },
      { titleKey: "settings.quitGuard.title", descriptionKey: "settings.quitGuard.description", macOS: true },
    ],
  },
  {
    value: "appearance",
    titleKey: "settings.tab.appearance.title",
    descriptionKey: "settings.tab.appearance.description",
    icon: Palette,
    rows: [
      { titleKey: "settings.appearance.theme.title", descriptionKey: "settings.appearance.theme.description" },
      {
        titleKey: "settings.appearance.transparentWindow.title",
        descriptionKey: "settings.appearance.transparentWindow.description",
        macOS: true,
      },
      { titleKey: "settings.interfaceSize.title", descriptionKey: "settings.interfaceSize.description" },
      { titleKey: "settings.interfaceFont.title", descriptionKey: "settings.interfaceFont.description" },
      { titleKey: "settings.codeFont.title", descriptionKey: "settings.codeFont.description" },
    ],
  },
  {
    value: "notifications",
    titleKey: "settings.tab.notifications.title",
    descriptionKey: "settings.tab.notifications.description",
    icon: Bell,
    rows: [
      { titleKey: "settings.notifications.whatYouHear" },
      { titleKey: "settings.desktopNotifications.title", descriptionKey: "settings.desktopNotifications.description" },
      { titleKey: "settings.notificationPreview.title", descriptionKey: "settings.notificationPreview.description" },
      { titleKey: "settings.testNotification.title", descriptionKey: "settings.testNotification.description" },
      { titleKey: "settings.taskSound.title", descriptionKey: "settings.taskSound.description" },
      { titleKey: "settings.soundFeedback.title", descriptionKey: "settings.soundFeedback.description" },
    ],
  },
  {
    value: "voice",
    titleKey: "settings.tab.voice.title",
    descriptionKey: "settings.tab.voice.description",
    icon: Mic,
    rows: [
      { titleKey: "settings.voice.dictation.section" },
      { titleKey: "settings.voice.language.section", descriptionKey: "settings.voice.language.description" },
      {
        titleKey: "settings.voice.speech.readReplies.title",
        descriptionKey: "settings.voice.speech.readReplies.description",
      },
      { titleKey: "settings.voice.speech.voice.title" },
      { titleKey: "settings.voice.speech.speed.title" },
      {
        titleKey: "settings.voice.speech.codexLive.title",
        descriptionKey: "settings.voice.speech.codexLive.description",
      },
    ],
  },
  {
    value: "computer-use",
    titleKey: "settings.tab.computerUse.title",
    descriptionKey: "settings.tab.computerUse.description",
    icon: MousePointer2,
    rows: [{ titleKey: "computerUse.permissions.title", descriptionKey: "computerUse.permissions.description" }],
  },
  {
    value: "updates",
    titleKey: "settings.tab.updates.title",
    descriptionKey: "settings.tab.updates.description",
    icon: CircleArrowDown,
    rows: [
      { titleKey: "settings.updates.track.title", descriptionKey: "settings.updates.track.description" },
      { titleKey: "settings.updates.idleRestart.title" },
      { titleKey: "settings.updates.autoDownload.title", descriptionKey: "settings.updates.autoDownload.description" },
      { titleKey: "settings.updates.autoInstall.title", descriptionKey: "settings.updates.autoInstall.description" },
      { titleKey: "settings.updates.allowRemote.title", descriptionKey: "settings.updates.allowRemote.description" },
      { titleKey: "settings.updates.managed.title", descriptionKey: "settings.updates.managed.description" },
    ],
  },
  {
    value: "about",
    titleKey: "settings.tab.about.title",
    descriptionKey: "settings.tab.about.description",
    icon: Info,
    rows: [
      { titleKey: "settings.about.versionLabel" },
      { titleKey: "app.help.whatsNew" },
      { titleKey: "app.help.changelog" },
      { titleKey: "app.help.guides" },
    ],
  },
];

const VALID_TABS: ReadonlySet<string> = new Set<SettingsTab>(navItems.map((item) => item.value));

export function settingsTabAvailable(tab: string): boolean {
  return VALID_TABS.has(tab);
}

export function settingsTabSelection(tab: SettingsTab): SettingsTab {
  return settingsTabAvailable(tab) ? tab : "general";
}

export function navItem(tab: SettingsTab): SettingsNavItem {
  const found = navItems.find((item) => item.value === tab);
  if (!found) throw new Error(`Unknown settings tab: ${tab}`);
  return found;
}

export function settingsTabShown(
  tab: SettingsTab,
  _window: { platform: AppInfo["platform"] | undefined; chatWindow: boolean },
): boolean {
  return settingsTabAvailable(tab);
}
