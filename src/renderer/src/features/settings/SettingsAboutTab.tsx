import { AppLogo } from "@crewbot/brand";
import { BRAND_COPYRIGHT } from "@crewbot/contracts/brand";
import type { AppInfo } from "@crewbot/contracts/ipc";
import { Button, Item, ItemActions, ItemContent, ItemGroup, ItemTitle, SettingsSection } from "@crewbot/ui";
import { Show } from "solid-js";
import { useI18n } from "../../i18n-context";

export interface SettingsAboutTabProps {
  appInfo: AppInfo | null;
  version?: string | null | undefined;
  onOpenWhatsNew?: (() => void) | undefined;
  onOpenChangelog?: (() => void) | undefined;
  onOpenGuides?: (() => void) | undefined;
}

export function SettingsAboutTab(props: SettingsAboutTabProps) {
  const i18n = useI18n();
  const versionText = () => props.version?.trim() || props.appInfo?.version?.trim() || "—";
  const hasLinks = () => Boolean(props.onOpenWhatsNew || props.onOpenChangelog || props.onOpenGuides);

  return (
    <SettingsSection title={i18n.t("settings.tab.about.title")}>
      <div class="d0-about-identity" data-settings-row="settings.about.versionLabel">
        <div class="d0-about-logo-box">
          <AppLogo variant={props.appInfo?.variant ?? "production"} size={36} />
        </div>
        <div class="d0-about-identity-copy">
          <span class="d0-about-brand">{i18n.t("menu.trayTooltip")}</span>
          <span class="d0-about-version">
            {i18n.t("settings.about.versionLabel")} {versionText()}
          </span>
          <span class="d0-about-version">{BRAND_COPYRIGHT}</span>
        </div>
      </div>

      <Show when={hasLinks()}>
        <ItemGroup class="settings-modal-card" role="group" aria-label={i18n.t("app.rail.help")}>
          <Show when={props.onOpenWhatsNew}>
            {(openWhatsNew) => (
              <Item data-settings-row="app.help.whatsNew" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("app.help.whatsNew")}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button type="button" variant="secondary" size="sm" onClick={() => openWhatsNew()()}>
                    {i18n.t("app.help.whatsNew")}
                  </Button>
                </ItemActions>
              </Item>
            )}
          </Show>
          <Show when={props.onOpenChangelog}>
            {(openChangelog) => (
              <Item data-settings-row="app.help.changelog" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("app.help.changelog")}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button type="button" variant="secondary" size="sm" onClick={() => openChangelog()()}>
                    {i18n.t("app.help.changelog")}
                  </Button>
                </ItemActions>
              </Item>
            )}
          </Show>
          <Show when={props.onOpenGuides}>
            {(openGuides) => (
              <Item data-settings-row="app.help.guides" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("app.help.guides")}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button type="button" variant="secondary" size="sm" onClick={() => openGuides()()}>
                    {i18n.t("app.help.guides")}
                  </Button>
                </ItemActions>
              </Item>
            )}
          </Show>
        </ItemGroup>
      </Show>
    </SettingsSection>
  );
}
