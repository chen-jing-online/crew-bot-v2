import type { AppLanguage } from "@crewbot/contracts/app-language";
import { BRAND_PUBLIC_URLS } from "@crewbot/contracts/brand";
import type { CentralAuthUser } from "@crewbot/contracts/ipc";
import { isLocalAccount, LOCAL_ACCOUNT_EMAIL, PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";
import {
  BookOpen,
  Bug,
  Button,
  ChevronRight,
  CircleQuestionMark,
  DropdownMenu,
  Gift,
  LogOut,
  MotionTooltip,
  Settings,
  UserAvatar,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createSignal, Show } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { appPort } from "../../app-port";
import { usePlatform } from "../../platform";
import { useAuth } from "../account/account-context";
import { useSettings } from "../settings/settings-context";
import { useUpdates } from "../updates/updates-context";
import { useWhatsNew } from "../updates/whats-new-context";

type HelpLink = "changelog" | "guides" | "report-problem";

export interface RailAccountMenuViewProps {
  account: Pick<CentralAuthUser, "name" | "email" | "avatarUrl">;
  expanded: boolean;
  platform?: "darwin" | "win32" | "linux" | undefined;
  updateNotice?: string | undefined;
  canRestartToUpdate?: boolean | undefined;
  onRestartToUpdate?: (() => void) | undefined;
  onOpenSettings: (trigger: HTMLElement | null) => void;
  /** Opens the Profile section directly when local mode has no extra account menu items. */
  onOpenProfile?: ((trigger: HTMLElement | null) => void) | undefined;
  onOpenUsage?: ((trigger: HTMLElement | null) => void) | undefined;
  /** @deprecated Language selection lives inside Settings -> General. Retained for legacy story compatibility. */
  language?: AppLanguage | undefined;
  /** @deprecated Language selection lives inside Settings -> General. Retained for legacy story compatibility. */
  onChangeLanguage?: ((language: AppLanguage) => void) | undefined;
  onOpenWhatsNew?: (() => void) | undefined;
  onOpenLink?: ((destination: HelpLink) => void) | undefined;
  onSignOut?: (() => void) | undefined;
  defaultOpen?: boolean | undefined;
  menuMount?: HTMLElement | undefined;
}

/**
 * Bottom-left rail footer: `[Avatar] Name` on the left and a standalone settings gear icon on the right.
 * Language selection lives exclusively inside Settings -> General.
 * Shared by the desktop `WorkspacePageRail` and Storybook/unit tests.
 */
export function RailAccountMenuView(props: RailAccountMenuViewProps) {
  const { t } = useText();
  const [open, setOpen] = createSignal(props.defaultOpen ?? false);

  const local = () => isLocalAccount(props.account) || props.account.email.endsWith(".invalid");
  const displayName = () => {
    const trimmed = props.account.name?.trim();
    if (trimmed) return trimmed;
    if (local()) return t("settings.profile.localMode.title");
    return props.account.email.split("@")[0] || t("app.rail.accountMenu");
  };
  const headerEmail = () => (local() ? t("settings.profile.localMode.title") : props.account.email);
  const shortcutLabel = () => (props.platform === "darwin" ? "⌘," : "Ctrl+,");
  const showWhatsNew = () =>
    Boolean(props.onOpenWhatsNew) && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null);
  const showChangelog = () =>
    Boolean(props.onOpenLink) && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null);
  const showGuides = () => Boolean(props.onOpenLink) && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.guides !== null);
  const showCommunity = () => Boolean(props.onOpenLink) && !PERSONAL_LOCAL_MODE;
  const hasHelpItems = () => showWhatsNew() || showChangelog() || showGuides() || showCommunity();
  const showSignOut = () => !local() && Boolean(props.onSignOut);
  const hasAccountMenuItems = () =>
    Boolean(props.canRestartToUpdate && props.onRestartToUpdate) || hasHelpItems() || showSignOut();

  const profileContent = () => (
    <>
      <span class="rail-account-avatar-wrap">
        <UserAvatar user={props.account} class="rail-account-avatar" decorative />
      </span>
      <span class="rail-account-name" hidden={!props.expanded}>
        {displayName()}
      </span>
    </>
  );

  return (
    <div class="rail-account-row">
      <Show
        when={hasAccountMenuItems()}
        fallback={
          <MotionTooltip content={displayName()} suppressed={props.expanded}>
            <Button
              variant="ghost"
              type="button"
              class="rail-account-trigger rail-account-profile"
              aria-label={displayName()}
              onClick={(event) => (props.onOpenProfile ?? props.onOpenSettings)(event.currentTarget)}
            >
              {profileContent()}
            </Button>
          </MotionTooltip>
        }
      >
        <DropdownMenu.Root open={open()} onOpenChange={setOpen} placement="top-start" gutter={8} modal={false}>
          <MotionTooltip content={displayName()} suppressed={open() || props.expanded}>
            <DropdownMenu.Trigger
              type="button"
              class="rail-account-trigger rail-account-profile"
              aria-label={t("app.rail.accountMenu")}
            >
              {profileContent()}
            </DropdownMenu.Trigger>
          </MotionTooltip>

          <DropdownMenu.Portal {...(props.menuMount ? { mount: props.menuMount } : {})}>
            <DropdownMenu.Content class="ui-action-menu rail-account-menu" aria-label={t("app.rail.accountMenu")}>
              <Show when={props.canRestartToUpdate && props.onRestartToUpdate}>
                {(restartToUpdate) => (
                  <>
                    <DropdownMenu.Item onSelectAfterClose={() => restartToUpdate()()}>
                      <span>{t("app.help.restartToUpdate")}</span>
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator />
                  </>
                )}
              </Show>

              <div class="rail-account-menu-header" title={headerEmail()}>
                {headerEmail()}
              </div>

              <Show when={hasHelpItems()}>
                <DropdownMenu.Sub gutter={6}>
                  <DropdownMenu.SubTrigger class="ui-menu-item">
                    <CircleQuestionMark class="agent-context-icon size-4" aria-hidden="true" />
                    <span>{t("app.rail.help")}</span>
                    <ChevronRight
                      class="agent-context-icon size-4 rail-account-menu-trailing-icon"
                      aria-hidden="true"
                    />
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.Portal {...(props.menuMount ? { mount: props.menuMount } : {})}>
                    <DropdownMenu.SubContent class="ui-action-menu rail-account-menu-subcontent">
                      <Show when={showWhatsNew() ? props.onOpenWhatsNew : undefined}>
                        {(openWhatsNew) => (
                          <DropdownMenu.Item onSelectAfterClose={() => openWhatsNew()()}>
                            <Gift class="agent-context-icon size-4" aria-hidden="true" />
                            <span>{t("app.help.whatsNew")}</span>
                          </DropdownMenu.Item>
                        )}
                      </Show>
                      <Show when={showChangelog() ? props.onOpenLink : undefined}>
                        {(openLink) => (
                          <DropdownMenu.Item onSelectAfterClose={() => openLink()("changelog")}>
                            <Gift class="agent-context-icon size-4" aria-hidden="true" />
                            <span>{t("app.help.changelog")}</span>
                          </DropdownMenu.Item>
                        )}
                      </Show>
                      <Show when={showGuides() ? props.onOpenLink : undefined}>
                        {(openLink) => (
                          <DropdownMenu.Item onSelectAfterClose={() => openLink()("guides")}>
                            <BookOpen class="agent-context-icon size-4" aria-hidden="true" />
                            <span>{t("app.help.guides")}</span>
                          </DropdownMenu.Item>
                        )}
                      </Show>
                      <Show when={showCommunity() ? props.onOpenLink : undefined}>
                        {(openLink) => (
                          <>
                            <DropdownMenu.Separator />
                            <DropdownMenu.Item onSelectAfterClose={() => openLink()("report-problem")}>
                              <Bug class="agent-context-icon size-4" aria-hidden="true" />
                              <span>{t("app.help.reportProblem")}</span>
                            </DropdownMenu.Item>
                          </>
                        )}
                      </Show>
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Portal>
                </DropdownMenu.Sub>
              </Show>

              <Show when={!local() && props.onSignOut}>
                {(onSignOut) => (
                  <>
                    <DropdownMenu.Separator />
                    <DropdownMenu.Item onSelectAfterClose={() => onSignOut()()}>
                      <LogOut class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("account.menu.signOut")}</span>
                    </DropdownMenu.Item>
                  </>
                )}
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </Show>

      <MotionTooltip content={`${t("app.rail.settings")}  ${shortcutLabel()}`}>
        <Button
          variant="ghost"
          type="button"
          class="rail-account-settings-button"
          aria-label={t("app.rail.settings")}
          onClick={(event) => props.onOpenSettings(event.currentTarget)}
        >
          <Settings class="rail-account-settings-icon" aria-hidden="true" />
          <Show when={props.updateNotice}>
            <span class="rail-account-update-dot" role="status" aria-label={props.updateNotice} />
          </Show>
        </Button>
      </MotionTooltip>
    </div>
  );
}

/** Context-connected desktop account row + settings gear button at the bottom of `WorkspacePageRail`. */
export function RailAccountMenu(props: { expanded: boolean; updateNotice?: string | undefined }) {
  const auth = useAuth();
  const platform = usePlatform();
  const { openAppSettings } = useSettings();
  const updates = useUpdates();
  const whatsNew = useWhatsNew();

  const fallbackAccount = (): CentralAuthUser => ({
    id: "local-account",
    email: LOCAL_ACCOUNT_EMAIL,
    name: null,
    avatarUrl: null,
  });
  const account = () => auth.signedInAccount() ?? fallbackAccount();

  const openLink = (destination: HelpLink) => {
    desktopAnalytics.track("help_link_opened", { destination });
    void appPort().openExternal(destination);
  };

  return (
    <RailAccountMenuView
      account={account()}
      expanded={props.expanded}
      platform={platform.appInfo()?.platform}
      updateNotice={props.updateNotice}
      canRestartToUpdate={updates.status().phase === "ready"}
      onRestartToUpdate={() => void updates.restartWhenIdle()}
      onOpenSettings={(trigger) =>
        props.updateNotice ? openAppSettings(trigger, "updates") : openAppSettings(trigger)
      }
      onOpenProfile={(trigger) => openAppSettings(trigger, "profile")}
      onOpenWhatsNew={
        whatsNew.state.version && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null)
          ? whatsNew.reopen
          : undefined
      }
      onOpenLink={openLink}
      onSignOut={
        !platform.landingPreview && !isLocalAccount(account()) ? () => void auth.logoutCentralAccount() : undefined
      }
    />
  );
}
