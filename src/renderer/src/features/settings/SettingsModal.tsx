import { BRAND_PUBLIC_URLS } from "@crewbot/contracts/brand";
import type {
  AppInfo,
  AvatarColor,
  AvatarImageInput,
  CentralAuthUser,
  PasswordCodeChallenge,
  ServerNotificationLevel,
  ServerSummary,
  SetPasswordInput,
  UpdateStatus,
} from "@crewbot/contracts/ipc";
import { PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Button,
  Tabs,
  TriangleAlert,
} from "@crewbot/ui";
import type { GeneralSettingsValue } from "@crewbot/ui/features/settings/app-settings";
import { SettingsDialogShell, type SettingsPagePlacement } from "@crewbot/ui/features/settings/SettingsDialogShell";
import { SettingsProfileTab } from "@crewbot/ui/features/settings/SettingsProfileTab";
import { SettingsUpdatesTab } from "@crewbot/ui/features/settings/SettingsUpdatesTab";
import { type AccountSession, createSettingsProfileStore } from "@crewbot/ui/features/settings/stores/profile-store";
import { createSettingsUpdatesStore } from "@crewbot/ui/features/settings/stores/updates-store";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { useI18n } from "../../i18n-context";
import { ComputerUseSetup } from "../computer-use/ComputerUseSetup";
import type { CodexLiveAccess } from "../speech/codex-live-access";
import { createNotificationLevelsStore } from "./notification-levels-store";
import { createProfileActivityStore } from "./profile-activity-store";
import { renderProfileShareImage } from "./profile-share-image";
import { SettingsAboutTab } from "./SettingsAboutTab";
import { SettingsAppearanceTab } from "./SettingsAppearanceTab";
import { SettingsGeneralTab } from "./SettingsGeneralTab";
import { SettingsNotificationsTab } from "./SettingsNotificationsTab";
import { SettingsVoiceTab } from "./SettingsVoiceTab";
import {
  navItem,
  navItems,
  type SettingsTab,
  settingsTabAvailable,
  settingsTabSelection,
  settingsTabShown,
} from "./settings-tabs";
import { createSettingsVoiceStore } from "./settings-voice-store";

export interface SettingsModalProps {
  open: boolean;
  value: GeneralSettingsValue;
  onValueChange: (value: GeneralSettingsValue) => void;
  preferencesLoadFailed?: boolean;
  onRetryPreferencesLoad?: () => void;
  appInfo: AppInfo | null;
  chatWindow?: boolean;
  servers?: readonly ServerSummary[];
  onSetServerNotificationLevel?: ((serverId: string, level: ServerNotificationLevel) => Promise<void>) | undefined;
  onSetServerMuted?: ((serverId: string, muted: boolean, durationMs?: number) => Promise<void>) | undefined;
  notificationFocusRequest?: { serverId: string; nonce: number } | null | undefined;
  updateStatus: UpdateStatus;
  onUpdateAction: () => Promise<void>;
  onOpenWhatsNew?: (() => void) | undefined;
  onOpenExternal?: ((destination: "changelog" | "guides") => void) | undefined;
  onCancelScheduledRestart?: () => Promise<void>;
  onRestartWhenIdle?: () => Promise<void>;
  onCancelIdleRestart?: () => Promise<void>;
  account: CentralAuthUser;
  onUpdateAccountName: (name: string) => Promise<void>;
  onUpdateAccountAvatar: (image: AvatarImageInput | null) => Promise<void>;
  onSetChatColor: (color: AvatarColor | null) => Promise<void>;
  onListAccountSessions?: (() => Promise<AccountSession[]>) | undefined;
  onRevokeAccountSession?: ((sessionId: string) => Promise<void>) | undefined;
  onSignOut?: (() => Promise<void>) | undefined;
  onRequestPasswordCode?: (() => Promise<PasswordCodeChallenge>) | undefined;
  onSetPassword?: ((input: SetPasswordInput) => Promise<void>) | undefined;
  defaultPasswordExpanded?: boolean | undefined;
  processAvatarFile?: (file: File) => Promise<AvatarImageInput>;
  codexLiveAccess?: CodexLiveAccess | undefined;
  onConnectCodex?: (() => void) | undefined;
  onTestNotification?: () => void | Promise<void>;
  onOpenNotificationSettings?: () => void | Promise<void>;
  restoreFocusTarget?: HTMLElement | null;
  initialTab?: SettingsTab | undefined;
  openTab?: SettingsTab | undefined;
  page: SettingsPagePlacement | undefined;
}

export function SettingsModal(props: SettingsModalProps) {
  const i18n = useI18n();
  const [activeTab, setActiveTab] = createSignal<SettingsTab>(
    untrack(() => (props.initialTab ? settingsTabSelection(props.initialTab) : "general")),
  );
  let modalElement: HTMLElement | undefined;
  const profile = createSettingsProfileStore(props, () => activeTab() === "profile");
  const profileActivity = createProfileActivityStore(
    () => props.open && activeTab() === "profile",
    (stats) => renderProfileShareImage(props.account, stats),
  );
  const updates = createSettingsUpdatesStore(props);
  const voice = createSettingsVoiceStore(() => props.open && activeTab() === "voice");
  const notificationLevels = createNotificationLevelsStore({
    visible: () => props.open && activeTab() === "notifications",
    servers: () => props.servers ?? [],
  });

  createEffect(
    () => (props.open ? props.openTab : undefined),
    (tab) => {
      if (!tab) return;
      setActiveTab(settingsTabSelection(tab));
    },
  );
  const visibleNavItems = () =>
    navItems.filter((item) =>
      settingsTabShown(item.value, { platform: props.appInfo?.platform, chatWindow: props.chatWindow === true }),
    );

  const title = () => i18n.t(navItem(activeTab()).titleKey);
  const description = () => i18n.t(navItem(activeTab()).descriptionKey);

  const tabsProps = {
    get value() {
      return activeTab();
    },
    onChange(value: string) {
      if (!settingsTabAvailable(value)) return;
      if (
        value === "general" ||
        value === "appearance" ||
        value === "notifications" ||
        value === "voice" ||
        value === "computer-use" ||
        value === "profile" ||
        value === "updates" ||
        value === "about"
      ) {
        setActiveTab(value);
      }
    },
    orientation: "vertical" as const,
    activationMode: "automatic" as const,
  };

  const preferencesLoadError = () => (
    <Show when={props.preferencesLoadFailed}>
      <Alert tone="danger" role="alert" report={{ operation: "settings", source: "system", cause_code: "unknown" }}>
        <AlertIcon>
          <TriangleAlert aria-hidden="true" />
        </AlertIcon>
        <AlertContent>
          <AlertDescription>{i18n.t("settings.preferences.loadFailed")}</AlertDescription>
        </AlertContent>
        <Show when={props.onRetryPreferencesLoad}>
          {(retry) => (
            <AlertActions>
              <Button type="button" variant="outline" size="sm" onClick={() => retry()()}>
                {i18n.t("common.retry")}
              </Button>
            </AlertActions>
          )}
        </Show>
      </Alert>
    </Show>
  );

  function updateSetting<Key extends keyof GeneralSettingsValue>(key: Key, value: GeneralSettingsValue[Key]): void {
    props.onValueChange({ ...props.value, [key]: value });
  }

  function updateSettings(patch: Partial<GeneralSettingsValue>): void {
    props.onValueChange({ ...props.value, ...patch });
  }

  return (
    <Tabs.Root {...tabsProps} class="settings-modal-tabs-root">
      <SettingsDialogShell
        class="app-settings-modal-shell"
        page={props.page}
        open={props.open}
        title={title()}
        description={description()}
        contentKey={activeTab()}
        restoreFocusTarget={props.restoreFocusTarget}
        onContentElement={(element) => (modalElement = element)}
        sidebar={
          <Tabs.List class="settings-modal-nav" aria-label={i18n.t("settings.sections.label")}>
            {visibleNavItems().map((item) => {
              const NavIcon = item.icon;
              return (
                <Tabs.Trigger
                  class="settings-modal-nav-item"
                  value={item.value}
                  aria-current={activeTab() === item.value ? "page" : undefined}
                >
                  <NavIcon aria-hidden="true" />
                  <span>{i18n.t(item.titleKey)}</span>
                </Tabs.Trigger>
              );
            })}
          </Tabs.List>
        }
      >
        <Tabs.Content value="general" class="settings-modal-tab-panel" data-tab="general">
          {preferencesLoadError()}
          <SettingsGeneralTab
            value={props.value}
            variant={props.appInfo?.variant ?? "production"}
            platform={props.appInfo?.platform}
            onUpdateSetting={updateSetting}
            onUpdateSettings={updateSettings}
            selectMount={modalElement}
          />
        </Tabs.Content>

        <Tabs.Content value="appearance" class="settings-modal-tab-panel" data-tab="appearance">
          <SettingsAppearanceTab platform={props.appInfo?.platform} selectMount={modalElement} />
        </Tabs.Content>

        <Tabs.Content value="notifications" class="settings-modal-tab-panel" data-tab="notifications">
          {preferencesLoadError()}
          <SettingsNotificationsTab
            value={props.value}
            onUpdateSetting={updateSetting}
            onUpdateSettings={updateSettings}
            onTestNotification={props.onTestNotification}
            onOpenNotificationSettings={
              props.appInfo?.platform === "darwin" || props.appInfo?.platform === "win32"
                ? props.onOpenNotificationSettings
                : undefined
            }
            levels={notificationLevels}
            onSetServerLevel={(serverId, level) =>
              props.onSetServerNotificationLevel?.(serverId, level) ?? Promise.resolve()
            }
            onSetServerMuted={(serverId, muted, durationMs) =>
              props.onSetServerMuted?.(serverId, muted, durationMs) ?? Promise.resolve()
            }
            focusRequest={props.notificationFocusRequest}
            menuMount={modalElement}
          />
        </Tabs.Content>

        <Tabs.Content value="voice" class="settings-modal-tab-panel" data-tab="voice">
          <SettingsVoiceTab
            store={voice}
            selectMount={modalElement}
            codexLiveAccess={props.codexLiveAccess}
            onConnectCodex={props.onConnectCodex}
          />
        </Tabs.Content>

        <Tabs.Content value="computer-use" class="settings-modal-tab-panel" data-tab="computer-use">
          <ComputerUseSetup variant="settings" />
        </Tabs.Content>

        <Tabs.Content value="profile" class="settings-modal-tab-panel profile-panel" data-tab="profile">
          <SettingsProfileTab
            store={profile}
            account={props.account}
            activity={profileActivity}
            canListSessions={Boolean(props.onListAccountSessions)}
            canRevokeSession={Boolean(props.onRevokeAccountSession)}
            onSignOut={props.onSignOut}
            onRequestPasswordCode={props.onRequestPasswordCode}
            onSetPassword={props.onSetPassword}
          />
        </Tabs.Content>

        <Tabs.Content value="updates" class="settings-modal-tab-panel" data-tab="updates">
          {preferencesLoadError()}
          <SettingsUpdatesTab
            store={updates}
            onOpenWhatsNew={props.onOpenWhatsNew}
            value={props.value}
            onUpdateSetting={updateSetting}
            selectMount={modalElement}
          />
        </Tabs.Content>

        <Tabs.Content value="about" class="settings-modal-tab-panel" data-tab="about">
          <SettingsAboutTab
            appInfo={props.appInfo}
            onOpenWhatsNew={
              !PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null ? props.onOpenWhatsNew : undefined
            }
            onOpenChangelog={
              props.onOpenExternal && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null)
                ? () => props.onOpenExternal?.("changelog")
                : undefined
            }
            onOpenGuides={
              props.onOpenExternal && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.guides !== null)
                ? () => props.onOpenExternal?.("guides")
                : undefined
            }
          />
        </Tabs.Content>
      </SettingsDialogShell>
    </Tabs.Root>
  );
}
