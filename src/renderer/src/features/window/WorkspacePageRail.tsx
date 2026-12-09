import { isUpdateActivePhase } from "@crewbot/contracts/ipc";
import { PageRail, type PageRailPage } from "@crewbot/ui/features/window/PageRail";
import { useText } from "@crewbot/ui/text";
import { createEffect, Show } from "solid-js";
import { savePanelWidth } from "../../components/panel-width-storage";
import { useLayout } from "../../layout";
import {
  RAIL_COLLAPSE_THRESHOLD,
  RAIL_WIDTH_DEFAULT,
  RAIL_WIDTH_MAX,
  RAIL_WIDTH_MIN,
  RAIL_WIDTH_STORAGE_KEY,
} from "../../layout-constants";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { serverHasStorage } from "../files/storage-usage";
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { createSidebarAlertCards, SidebarAlertCards } from "../sidebar/SidebarAlertCards";
import { usePresence } from "../team/team-context";
import { useUpdates } from "../updates/updates-context";
import { RailAccountMenu } from "./RailAccountMenu";
import { useWindowPage } from "./window-page-context";

/**
 * The page rail of the desktop window. Keeps main navigation on Search, Chats, Schedule, Usage,
 * Library, and Marketplace; moves Settings, Help, Language, and Sign out into the bottom-left
 * F1 account menu (1A+2A).
 */
export function WorkspacePageRail(props: { hidden: boolean }) {
  const text = useText();
  const windowPage = useWindowPage();
  const { setSkillsMarketplaceOpen, setPendingPluginSlug, setPendingPluginConnect } = useSettings();
  const updates = useUpdates();
  const layout = useLayout();
  const { setGlobalSearchVisibility } = useNavigation();
  const { activeServer } = useServers();
  const { openServerSettings, serverSettingsOpen } = useServerSettings();
  const { teamPresence } = usePresence();
  const platform = usePlatform();
  const alertCards = createSidebarAlertCards(activeServer);
  createEffect(serverSettingsOpen, (open, wasOpen) => {
    if (!open && wasOpen) alertCards.refresh();
  });
  /** macOS draws the window buttons in the top row of the rail. Windows and Linux show the logo there. */
  const logo = () => {
    const info = platform.appInfo();
    return info && info.platform !== "darwin" ? { variant: info.variant } : undefined;
  };
  /** Shows the Chats page and keeps the sidebar on the agent list. */
  function showAgents() {
    windowPage.showAgents();
    layout.setSidebarView("agents");
  }
  /** The avatar row marks an active update phase with a 6px dot. */
  const updateNotice = () => {
    const phase = updates.status().phase;
    if (!isUpdateActivePhase(phase)) return undefined;
    return text.t(phase === "ready" || phase === "installing" ? "account.update.ready" : "account.update.available");
  };
  const current = (): PageRailPage | null => {
    const page = windowPage.page();
    if (page === "agents" || page === "agents-directory") return "agents";
    return page === "server-settings" ? null : page;
  };
  // Electron preload `window.crewbot.knowledge` only serves this computer's local KnowledgeService;
  // remote `knowledge-v1` access is handled by WebWorkspace / Mobile PWA (`createRemoteKnowledgePort`).
  const serverHasKnowledge = () => activeServer()?.kind === "local";
  return (
    <PageRail
      hidden={props.hidden}
      current={current()}
      pinned={layout.railPinned()}
      onPinChange={layout.setRailPinned}
      expanded={layout.railExpanded()}
      onExpandedChange={layout.setRailExpanded}
      expandedWidth={layout.railWidth()}
      defaultExpandedWidth={RAIL_WIDTH_DEFAULT}
      minExpandedWidth={RAIL_WIDTH_MIN}
      maxExpandedWidth={RAIL_WIDTH_MAX}
      collapseThreshold={RAIL_COLLAPSE_THRESHOLD}
      onResizeWidth={layout.setRailWidth}
      onResizeWidthEnd={(width) => {
        try {
          savePanelWidth(RAIL_WIDTH_STORAGE_KEY, width);
        } catch {
          // Blocked or full storage keeps the width for this window only.
        }
      }}
      showExpandButton={false}
      showMoreMenu={false}
      usageRows={[]}
      customAgentUsage={[]}
      mediaCredits={[]}
      onMediaCredits={(provider) => {
        setPendingPluginConnect(false);
        setPendingPluginSlug(provider);
        setSkillsMarketplaceOpen(true);
      }}
      onAgents={showAgents}
      onSchedule={windowPage.openSchedule}
      onUsage={windowPage.openUsage}
      // An older joined server has no storage routes, so it has no Library.
      onLibrary={serverHasStorage(activeServer()) ? windowPage.openLibrary : undefined}
      onKnowledge={serverHasKnowledge() ? (button) => windowPage.openKnowledge(button) : undefined}
      onMarketplace={() => {
        setSkillsMarketplaceOpen(true);
      }}
      onOpenSearch={() => setGlobalSearchVisibility(true)}
      settingsNotice={updateNotice()}
      alertCard={
        <Show when={alertCards.shown()}>
          <SidebarAlertCards
            cards={alertCards}
            serverName={activeServer()?.name ?? text.t("sidebar.topbar.localServer")}
            members={teamPresence().members}
            onOpenStorage={(serverId) => openServerSettings(serverId, null, "storage")}
          />
        </Show>
      }
      logo={logo()}
      account={
        <Show when={platform.appInfo()}>
          <RailAccountMenu expanded={layout.railExpanded()} updateNotice={updateNotice()} />
        </Show>
      }
    />
  );
}
