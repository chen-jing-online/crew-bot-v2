import { APP_INTERFACE_SIZES, type AppInterfaceSize } from "@crewbot/contracts/ipc";
import {
  Button,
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
import { AppearanceSelect } from "@crewbot/ui/features/settings/AppearanceSelect";
import { FontSelect } from "@crewbot/ui/features/settings/FontSelect";
import { useText } from "@crewbot/ui/text";
import { createUniqueId, For, Show } from "solid-js";
import { useInstalledFonts } from "../../app-fonts";
import { useAppearanceChoice } from "../../appearance-choice";
import { useI18n } from "../../i18n-context";
import { useInterfaceSizeChoice } from "../../interface-size";

const interfaceSizeOptions = [...APP_INTERFACE_SIZES];

const THEME_MODES = [
  { value: "light", labelKey: "settings.appearance.theme.light" },
  { value: "dark", labelKey: "settings.appearance.theme.dark" },
  { value: "system", labelKey: "settings.appearance.theme.system" },
] as const;

export interface SettingsAppearanceTabProps {
  /** Platform for macOS-only transparent window option. */
  platform?: "darwin" | "win32" | "linux" | undefined;
  /** The dialog element the Select popovers portal into. */
  selectMount: HTMLElement | undefined;
}

/** Mini window thumbnail illustrating light, dark, or split light/dark system appearance. */
function ThemePreviewThumbnail(props: { mode: "light" | "dark" | "system" }) {
  return (
    <span class="d1-theme-thumb" data-theme-mode={props.mode} aria-hidden="true">
      <Show when={props.mode === "system"} fallback={<span class="d1-theme-thumb-sidebar" />}>
        <span class="d1-theme-thumb-split">
          <span class="d1-theme-thumb-half" data-theme-half="light" />
          <span class="d1-theme-thumb-half" data-theme-half="dark" />
        </span>
      </Show>
    </span>
  );
}

export function SettingsAppearanceTab(props: SettingsAppearanceTabProps) {
  const i18n = useI18n();
  const appearance = useAppearanceChoice();
  const interfaceSize = useInterfaceSizeChoice();
  const installedFonts = useInstalledFonts();
  const interfaceFontTitleId = `settings-interface-font-${createUniqueId()}`;
  const codeFontTitleId = `settings-code-font-${createUniqueId()}`;
  const { format } = useText();
  const interfaceSizeLabel = (value: AppInterfaceSize | undefined) =>
    value === undefined ? "" : format.percent(value / 100);

  return (
    <>
      <SettingsSection title={i18n.t("settings.appearance.colorMode.title")}>
        <div
          data-settings-row="settings.appearance.theme.title"
          class="d1-theme-grid"
          role="radiogroup"
          aria-label={i18n.t("settings.appearance.theme.title")}
        >
          <For each={THEME_MODES}>
            {(mode) => {
              const selected = () => appearance.theme() === mode.value;
              return (
                <Button
                  type="button"
                  variant="ghost"
                  role="radio"
                  aria-checked={selected() ? "true" : "false"}
                  class="d1-theme-card"
                  data-selected={selected() ? "" : undefined}
                  onClick={() => appearance.changeTheme(mode.value)}
                >
                  <ThemePreviewThumbnail mode={mode.value} />
                  <span class="d1-theme-card-label">{i18n.t(mode.labelKey)}</span>
                </Button>
              );
            }}
          </For>
        </div>

        <Show when={appearance.palettes().length > 0 || props.platform === "darwin"}>
          <ItemGroup class="settings-modal-card">
            <Show when={appearance.palettes().length > 0}>
              <Item data-settings-row="settings.appearance.theme.description" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.appearance.theme.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.appearance.theme.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <AppearanceSelect
                    value={appearance.theme()}
                    onChange={appearance.changeTheme}
                    palettes={appearance.palettes()}
                    mount={props.selectMount}
                  />
                </ItemActions>
              </Item>
            </Show>
            <Show when={props.platform === "darwin"}>
              <SwitchField
                data-settings-row="settings.appearance.transparentWindow.title"
                checked={appearance.transparentWindow()}
                onChange={appearance.changeTransparentWindow}
                label={i18n.t("settings.appearance.transparentWindow.title")}
                description={i18n.t("settings.appearance.transparentWindow.description")}
              />
            </Show>
          </ItemGroup>
        </Show>
      </SettingsSection>

      <SettingsSection title={i18n.t("settings.appearance.interface.title")}>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="settings.interfaceSize.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>{i18n.t("settings.interfaceSize.title")}</ItemTitle>
              <ItemDescription>{i18n.t("settings.interfaceSize.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Select<AppInterfaceSize>
                class="settings-modal-select"
                options={interfaceSizeOptions}
                value={interfaceSize.percent()}
                onChange={(value) => value && interfaceSize.changePercent(value)}
                placement="bottom-end"
                itemComponent={(selectProps) => (
                  <SelectItem item={selectProps.item}>{interfaceSizeLabel(selectProps.item.rawValue)}</SelectItem>
                )}
              >
                <SelectTrigger size="sm" aria-label={i18n.t("settings.interfaceSize.title")}>
                  <SelectValue<AppInterfaceSize>>{(state) => interfaceSizeLabel(state.selectedOption())}</SelectValue>
                </SelectTrigger>
                <SelectContent mount={props.selectMount} />
              </Select>
            </ItemActions>
          </Item>
          <Item data-settings-row="settings.interfaceFont.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle id={interfaceFontTitleId}>{i18n.t("settings.interfaceFont.title")}</ItemTitle>
              <ItemDescription>{i18n.t("settings.interfaceFont.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <FontSelect
                kind="interface"
                value={appearance.interfaceFont()}
                onChange={appearance.changeInterfaceFont}
                fonts={installedFonts()}
                aria-labelledby={interfaceFontTitleId}
                mount={props.selectMount}
              />
            </ItemActions>
          </Item>
          <Item data-settings-row="settings.codeFont.title" class="settings-modal-row">
            <ItemContent>
              <ItemTitle id={codeFontTitleId}>{i18n.t("settings.codeFont.title")}</ItemTitle>
              <ItemDescription>{i18n.t("settings.codeFont.description")}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <FontSelect
                kind="code"
                value={appearance.codeFont()}
                onChange={appearance.changeCodeFont}
                fonts={installedFonts()}
                aria-labelledby={codeFontTitleId}
                mount={props.selectMount}
              />
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>
    </>
  );
}
