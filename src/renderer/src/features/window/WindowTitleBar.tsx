import { APP_INTERFACE_SIZES, DEFAULT_APP_INTERFACE_SIZE } from "@crewbot/contracts/ipc";
import { PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";
import { Button, ChevronLeft, ChevronRight, DropdownMenu, Menu, MotionTooltip, PanelLeft } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createSignal, Show } from "solid-js";
import { useInterfaceSizeChoice } from "../../interface-size";
import { useLayout } from "../../layout";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { useAuth } from "../account/account-context";
import { useAgents } from "../agents/agents-context";
import { useSettings } from "../settings/settings-context";
import { useUpdates } from "../updates/updates-context";
import { useWhatsNew } from "../updates/whats-new-context";

type DocumentEditCommand = "undo" | "redo" | "cut" | "copy" | "selectAll";

function runDocumentEditCommand(command: DocumentEditCommand): void {
  try {
    document.execCommand(command);
  } catch {
    // Clipboard or history commands may not apply outside a focused editable control.
  }
}

/**
 * The top 43px desktop window chrome strip: application menu (`File`, `Edit`, `View`, `Help`),
 * page-drawer toggle, and navigation history controls on the start side, with caption-button
 * clearance at the end (or macOS traffic lights at the start).
 */
export function WindowTitleBar() {
  const { t } = useText();
  const auth = useAuth();
  const platform = usePlatform();
  const layout = useLayout();
  const settings = useSettings();
  const updates = useUpdates();
  const whatsNew = useWhatsNew();
  const agents = useAgents();
  const navigation = useNavigation();
  const interfaceSize = useInterfaceSizeChoice();

  const [menuOpen, setMenuOpen] = createSignal(false);
  let menuTrigger: HTMLElement | undefined;
  let menuAnchor: DOMRect | undefined;

  const info = () => platform.appInfo();
  const visible = () => info() !== null && !platform.landingPreview;
  const signedIn = () => Boolean(auth.visibleSignedInAccount());

  const changeMenuOpen = (next: boolean) => {
    menuAnchor = next ? menuTrigger?.getBoundingClientRect() : undefined;
    setMenuOpen(next);
  };

  const stepZoom = (delta: -1 | 1) => {
    const currentIndex = APP_INTERFACE_SIZES.indexOf(interfaceSize.percent());
    const safeIndex = currentIndex >= 0 ? currentIndex : APP_INTERFACE_SIZES.indexOf(DEFAULT_APP_INTERFACE_SIZE);
    const nextIndex = Math.max(0, Math.min(APP_INTERFACE_SIZES.length - 1, safeIndex + delta));
    const nextSize = APP_INTERFACE_SIZES[nextIndex];
    if (nextSize !== undefined) interfaceSize.changePercent(nextSize);
  };

  const canGoBack = () => Boolean(navigation.chatHistory.pageBack() || navigation.chatHistory.previous());
  const canGoForward = () => Boolean(navigation.chatHistory.next());
  const backLabel = () => {
    const back = navigation.chatHistory.pageBack();
    return back ? t("sidebar.topbar.backTo", { name: back.name }) : t("sidebar.topbar.back");
  };
  const railToggleLabel = () => (layout.railExpanded() ? t("app.rail.collapse") : t("app.rail.expand"));
  const updateReady = () => !PERSONAL_LOCAL_MODE && updates.status().phase === "ready";

  return (
    <Show when={visible()}>
      <header
        class={["window-titlebar", { "window-titlebar-signed-out": !signedIn() }]}
        data-platform={info()?.platform}
      >
        <Show when={signedIn()}>
          <div class="window-titlebar-controls">
            <DropdownMenu.Root
              placement="bottom-start"
              gutter={6}
              onOpenChange={changeMenuOpen}
              getAnchorRect={(element?: HTMLElement) => menuAnchor ?? element?.getBoundingClientRect()}
            >
              <MotionTooltip content={t("menu.appMenu")} suppressed={menuOpen()}>
                <DropdownMenu.Trigger
                  ref={(element: HTMLElement) => {
                    menuTrigger = element;
                  }}
                  class="window-titlebar-button window-titlebar-menu-trigger"
                  aria-label={t("menu.appMenu")}
                >
                  <Menu aria-hidden="true" />
                </DropdownMenu.Trigger>
              </MotionTooltip>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  class="ui-action-menu agent-context-menu window-titlebar-menu"
                  aria-label={t("menu.appMenu")}
                >
                  <DropdownMenu.Sub>
                    <DropdownMenu.SubTrigger>{t("menu.file")}</DropdownMenu.SubTrigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.SubContent class="ui-action-menu agent-context-menu">
                        <Show when={!platform.chatWindow}>
                          <DropdownMenu.Item onSelectAfterClose={() => agents.openAgentSetup()}>
                            {t("sidebar.new.agent")}
                          </DropdownMenu.Item>
                        </Show>
                        <DropdownMenu.Item onSelectAfterClose={() => settings.openAppSettings()}>
                          {t("menu.preferences")}
                        </DropdownMenu.Item>
                      </DropdownMenu.SubContent>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Sub>

                  <DropdownMenu.Sub>
                    <DropdownMenu.SubTrigger>{t("menu.edit")}</DropdownMenu.SubTrigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.SubContent class="ui-action-menu agent-context-menu">
                        <DropdownMenu.Item onSelectAfterClose={() => runDocumentEditCommand("undo")}>
                          {t("menu.undo")}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelectAfterClose={() => runDocumentEditCommand("redo")}>
                          {t("menu.redo")}
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator />
                        <DropdownMenu.Item onSelectAfterClose={() => runDocumentEditCommand("cut")}>
                          {t("menu.cut")}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelectAfterClose={() => runDocumentEditCommand("copy")}>
                          {t("menu.copy")}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelectAfterClose={() => runDocumentEditCommand("selectAll")}>
                          {t("menu.selectAll")}
                        </DropdownMenu.Item>
                      </DropdownMenu.SubContent>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Sub>

                  <DropdownMenu.Sub>
                    <DropdownMenu.SubTrigger>{t("menu.view")}</DropdownMenu.SubTrigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.SubContent class="ui-action-menu agent-context-menu">
                        <Show when={!platform.chatWindow}>
                          <DropdownMenu.Item onSelectAfterClose={() => layout.setRailExpanded(!layout.railExpanded())}>
                            {railToggleLabel()}
                          </DropdownMenu.Item>
                        </Show>
                        <DropdownMenu.Item onSelectAfterClose={() => navigation.setGlobalSearchVisibility(true)}>
                          {t("common.search")}
                        </DropdownMenu.Item>
                        <DropdownMenu.Separator />
                        <DropdownMenu.Item
                          onSelectAfterClose={() => interfaceSize.changePercent(DEFAULT_APP_INTERFACE_SIZE)}
                        >
                          {t("menu.actualSize")}
                        </DropdownMenu.Item>
                        <DropdownMenu.Item onSelectAfterClose={() => stepZoom(1)}>{t("menu.zoomIn")}</DropdownMenu.Item>
                        <DropdownMenu.Item onSelectAfterClose={() => stepZoom(-1)}>
                          {t("menu.zoomOut")}
                        </DropdownMenu.Item>
                      </DropdownMenu.SubContent>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Sub>

                  <DropdownMenu.Sub>
                    <DropdownMenu.SubTrigger>{t("menu.help")}</DropdownMenu.SubTrigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.SubContent class="ui-action-menu agent-context-menu">
                        <Show when={updateReady()}>
                          <DropdownMenu.Item onSelectAfterClose={() => void updates.restartWhenIdle()}>
                            {t("app.help.restartToUpdate")}
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                        </Show>
                        <DropdownMenu.Item onSelectAfterClose={() => whatsNew.reopen()}>
                          {t("app.help.whatsNew")}
                        </DropdownMenu.Item>
                      </DropdownMenu.SubContent>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Sub>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>

            <Show when={!platform.chatWindow}>
              <MotionTooltip content={railToggleLabel()}>
                <Button
                  variant="ghost"
                  type="button"
                  class="window-titlebar-button"
                  aria-label={railToggleLabel()}
                  aria-expanded={layout.railExpanded() ? "true" : "false"}
                  onClick={() => layout.setRailExpanded(!layout.railExpanded())}
                >
                  <PanelLeft aria-hidden="true" />
                </Button>
              </MotionTooltip>
            </Show>

            <MotionTooltip content={backLabel()}>
              <Button
                variant="ghost"
                type="button"
                class="window-titlebar-button"
                aria-label={backLabel()}
                disabled={!canGoBack()}
                onClick={() => navigation.chatHistory.goBack()}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
            </MotionTooltip>

            <MotionTooltip content={t("sidebar.topbar.forward")}>
              <Button
                variant="ghost"
                type="button"
                class="window-titlebar-button"
                aria-label={t("sidebar.topbar.forward")}
                disabled={!canGoForward()}
                onClick={() => navigation.chatHistory.goForward()}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </MotionTooltip>
          </div>
        </Show>
      </header>
    </Show>
  );
}
