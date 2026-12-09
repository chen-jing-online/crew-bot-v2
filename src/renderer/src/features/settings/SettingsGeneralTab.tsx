import { type AppVariant, QUIT_GUARDS, type QuitGuard } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  SwitchField,
} from "@crewbot/ui";
import type { GeneralSettingsValue } from "@crewbot/ui/features/settings/app-settings";
import { LanguageSelect } from "@crewbot/ui/features/settings/LanguageSelect";
import { SendShortcutSelect } from "@crewbot/ui/features/settings/SendShortcutSelect";
import { SidebarChatOrderSelect } from "@crewbot/ui/features/settings/SidebarChatOrderSelect";
import { Show } from "solid-js";
import { setDeveloperMode, useDeveloperMode } from "../../developer-mode-preference";
import { useI18n } from "../../i18n-context";
import { useLayout } from "../../layout";
import { ExternalLinkSelect } from "./ExternalLinkSelect";

const quitGuardOptions = [...QUIT_GUARDS];
const QUIT_GUARD_LABEL = {
  working: "settings.quitGuard.working",
  always: "settings.quitGuard.always",
  never: "settings.quitGuard.never",
} as const satisfies Record<QuitGuard, AppTextKey>;

export interface SettingsGeneralTabProps {
  value: GeneralSettingsValue;
  /** The device with the keyboard, naming ⌘ or Ctrl in the shortcut option. */
  platform?: "darwin" | "win32" | "linux" | undefined;
  /** Retained for SettingsModal callers; unused in General after LogoColorPicker removal. */
  variant?: AppVariant | undefined;
  /** The dialog element the Select popovers portal into, captured when the tab was created. */
  selectMount: HTMLElement | undefined;
  onUpdateSetting: <Key extends keyof GeneralSettingsValue>(key: Key, value: GeneralSettingsValue[Key]) => void;
  onUpdateSettings: (patch: Partial<GeneralSettingsValue>) => void;
}

export function SettingsGeneralTab(props: SettingsGeneralTabProps) {
  const i18n = useI18n();
  const layout = useLayout();
  const developerMode = useDeveloperMode();
  /** macOS always keeps running after the window closes. There the switch moves crew bot from the Dock to the menu bar. */
  const backgroundRow = () =>
    props.platform === "darwin"
      ? ({ title: "settings.menuBar.title", description: "settings.menuBar.description" } as const)
      : ({ title: "settings.keepRunning.title", description: "settings.keepRunning.description" } as const);
  return (
    <>
      <SettingsSection title={i18n.t("settings.language.title")}>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="settings.language.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{i18n.t("settings.language.title")}</ItemTitle>
              <ItemDescription>{i18n.t("settings.language.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <LanguageSelect value={i18n.language()} onChange={i18n.changeLanguage} mount={props.selectMount} />
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>

      <SettingsSection title={i18n.t("settings.conversations.title")}>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="settings.sendShortcut.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{i18n.t("settings.sendShortcut.title")}</ItemTitle>
              <ItemDescription>{i18n.t("settings.sendShortcut.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SendShortcutSelect
                value={props.value.sendShortcut}
                onChange={(mode) => props.onUpdateSetting("sendShortcut", mode)}
                devicePlatform={props.platform ?? "darwin"}
                mount={props.selectMount}
              />
            </ItemActions>
          </Item>
          <Item data-settings-row="sidebar.order.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{i18n.t("sidebar.order.title")}</ItemTitle>
              <ItemDescription>{i18n.t("settings.chatOrder.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <SidebarChatOrderSelect
                value={layout.sidebarChatOrder()}
                onChange={layout.setSidebarChatOrder}
                mount={props.selectMount}
              />
            </ItemActions>
          </Item>
          <SwitchField
            data-settings-row="settings.showAgentSteps.title"
            checked={props.value.showAgentSteps}
            onChange={(checked) => props.onUpdateSetting("showAgentSteps", checked)}
            label={i18n.t("settings.showAgentSteps.title")}
            description={i18n.t("settings.showAgentSteps.description")}
          />
          <SwitchField
            data-settings-row="settings.compactMessageActions.title"
            checked={props.value.compactMessageActions}
            onChange={(checked) => props.onUpdateSetting("compactMessageActions", checked)}
            label={i18n.t("settings.compactMessageActions.title")}
            description={i18n.t("settings.compactMessageActions.description")}
          />
          <Item data-settings-row="settings.externalLinks.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{i18n.t("settings.externalLinks.title")}</ItemTitle>
              <ItemDescription>{i18n.t("settings.externalLinks.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <ExternalLinkSelect
                target={props.value.externalLinkTarget}
                platform={props.platform}
                mount={props.selectMount}
                onChange={(target) => props.onUpdateSetting("externalLinkTarget", target)}
              />
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>

      <SettingsSection title={i18n.t("settings.appBehavior.title")}>
        <ItemGroup class="settings-modal-card">
          <Show when={props.value.launchAtLogin !== null}>
            <SwitchField
              data-settings-row="settings.launchAtLogin.title"
              checked={props.value.launchAtLogin === true}
              onChange={(checked) => props.onUpdateSetting("launchAtLogin", checked)}
              label={i18n.t("settings.launchAtLogin.title")}
              description={i18n.t("settings.launchAtLogin.description")}
            />
          </Show>
          <SwitchField
            data-settings-row="settings.keepRemoteSessions.title"
            checked={props.value.keepRemoteSessions}
            onChange={(checked) => props.onUpdateSetting("keepRemoteSessions", checked)}
            label={i18n.t("settings.keepRemoteSessions.title")}
            description={i18n.t("settings.keepRemoteSessions.description")}
          />
          <Show when={props.value.keepRunningInBackground !== null}>
            <SwitchField
              data-settings-row={backgroundRow().title}
              checked={props.value.keepRunningInBackground === true}
              onChange={(checked) => props.onUpdateSetting("keepRunningInBackground", checked)}
              label={i18n.t(backgroundRow().title)}
              description={i18n.t(backgroundRow().description)}
            />
          </Show>
          <Show when={props.value.keepAwake !== null}>
            <SwitchField
              data-settings-row="settings.keepAwake.title"
              checked={props.value.keepAwake === true}
              onChange={(checked) => props.onUpdateSetting("keepAwake", checked)}
              label={i18n.t("settings.keepAwake.title")}
              description={i18n.t("settings.keepAwake.description")}
            />
            <SwitchField
              data-settings-row="settings.keepAwakeOnBattery.title"
              checked={props.value.keepAwakeOnBattery === true}
              disabled={props.value.keepAwake !== true}
              onChange={(checked) => props.onUpdateSetting("keepAwakeOnBattery", checked)}
              label={i18n.t("settings.keepAwakeOnBattery.title")}
              description={i18n.t("settings.keepAwakeOnBattery.description")}
            />
          </Show>
          <SwitchField
            data-settings-row="settings.restoreWorkspace.title"
            checked={props.value.restoreLastWorkspace}
            onChange={(checked) => props.onUpdateSetting("restoreLastWorkspace", checked)}
            label={i18n.t("settings.restoreWorkspace.title")}
            description={i18n.t("settings.restoreWorkspace.description")}
          />
          <Show when={props.value.quitGuard}>
            {(quitGuard) => (
              <Item data-settings-row="settings.quitGuard.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.quitGuard.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.quitGuard.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Select<QuitGuard>
                    class="settings-modal-select"
                    options={quitGuardOptions}
                    value={quitGuard()}
                    onChange={(value) => value && value !== quitGuard() && props.onUpdateSetting("quitGuard", value)}
                    placement="bottom-end"
                    itemComponent={(selectProps) => (
                      <SelectItem item={selectProps.item}>
                        {i18n.t(QUIT_GUARD_LABEL[selectProps.item.rawValue])}
                      </SelectItem>
                    )}
                  >
                    <SelectTrigger size="sm" aria-label={i18n.t("settings.quitGuard.title")}>
                      <SelectValue<QuitGuard>>
                        {(state) => i18n.t(QUIT_GUARD_LABEL[state.selectedOption()])}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent mount={props.selectMount} />
                  </Select>
                </ItemActions>
              </Item>
            )}
          </Show>
          <SwitchField
            data-settings-row="settings.developerMode"
            checked={developerMode()}
            onChange={setDeveloperMode}
            label={i18n.t("settings.developerMode")}
            description={i18n.t("settings.developerModeHint")}
          />
        </ItemGroup>
      </SettingsSection>
    </>
  );
}
