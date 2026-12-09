import { BRAND_PUBLIC_URLS } from "@crewbot/contracts/brand";
import { type CentralAuthUser, LOCAL_SERVER_ID, LOCAL_SERVER_LIMIT, type ServerSummary } from "@crewbot/contracts/ipc";
import { PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";
import { BROWSER_PROFILES_CAPABILITY } from "@crewbot/contracts/team-protocol/browser-profiles-v1";
import { PROVIDER_DETECTION_CAPABILITY } from "@crewbot/contracts/team-protocol/provider-detection-v1";
import { VAULT_IMPORT_CAPABILITY } from "@crewbot/contracts/team-protocol/vault-import-v1";
import { VAULT_CAPABILITY } from "@crewbot/contracts/team-protocol/vault-v1";
import { VAULT_V2_CAPABILITY } from "@crewbot/contracts/team-protocol/vault-v2";
import { VAULT_V3_CAPABILITY } from "@crewbot/contracts/team-protocol/vault-v3";
import { classifyFailure } from "@crewbot/telemetry";
import { isAgentAccount } from "@crewbot/ui/components/provider-accounts";
import type { AcpRegistrySettingsApi } from "@crewbot/ui/features/custom-providers/AcpRegistrySettings";
import type { CustomAgentSettingsApi } from "@crewbot/ui/features/custom-providers/CustomAgentSettings";
import { providerDiagnosticsText } from "@crewbot/ui/features/provider-diagnostics/provider-diagnostics";
import { LeaveServerDialog } from "@crewbot/ui/features/servers/LeaveServerDialog";
import { RestartServerDialog } from "@crewbot/ui/features/servers/RestartServerDialog";
import { sidebarAgentOrder } from "@crewbot/ui/features/sidebar/sidebar-agent-order";
import { currentText } from "@crewbot/ui/text";
import { createEffect, createMemo, createSignal, Loading, Show, untrack } from "solid-js";
import { actionToast } from "./action-toast";
import { appPort } from "./app-port";
import { useAuth } from "./features/account/account-context";
import { useAgents } from "./features/agents/agents-context";
import { desktopBrowserProfileCalls } from "./features/browser/browser-profiles-port";
import { createBrowserProfilesStore } from "./features/browser/stores/browser-profiles-store";
import { useConnectors } from "./features/connectors/connectors-context";
import { conversationPort } from "./features/conversation/conversation-port";
import { useCustomAgents } from "./features/custom-agents/custom-agents-context";
import { useCustomProviders } from "./features/custom-providers/custom-providers-context";
import { desktopProviderDetectionCalls } from "./features/custom-providers/custom-providers-port";
import { useProviderDetection } from "./features/custom-providers/provider-detection-context";
import { createProviderDetectionStore } from "./features/custom-providers/stores/provider-detection-store";
import type { ServerStorageOptions } from "./features/files/ServerStoragePanel";
import { canManageStorage, serverHasStorage } from "./features/files/storage-usage";
import { useSetup } from "./features/onboarding/onboarding-context";
import { mcpToolRuntimeNote } from "./features/servers/mcp-servers";
import {
  remoteMcpSignIn,
  serverCanAdminister,
  serverRotatesHostKey,
  serverSupportsCapability,
} from "./features/servers/server-capabilities";
import { useServerSelection } from "./features/servers/server-selection";
import { useServerSettings } from "./features/servers/server-settings";
import { useServerSwitch } from "./features/servers/server-switch";
import { useServers } from "./features/servers/servers-context";
import type { HostProviderSettings } from "./features/settings/ProviderSettingsSection";
import { localProviderCustomEndpointApi } from "./features/settings/provider-key-api";
import { useSettings } from "./features/settings/settings-context";
import {
  mapPersonalTabToUnified,
  mapServerSectionToUnified,
  type UnifiedHostProps,
  type UnifiedPersonalProps,
  UnifiedSettingsDialog,
  type UnifiedSettingsSectionId,
} from "./features/settings/UnifiedSettingsDialog";
import { useSidebar } from "./features/sidebar/sidebar-context";
import { codexLiveAccess as codexLiveAccessOf } from "./features/speech/codex-live-access";
import { useUpdates } from "./features/updates/updates-context";
import { useWhatsNew } from "./features/updates/whats-new-context";
import { usePlanLimitRows } from "./features/usage/plan-limit-rows";
import { UsageMachine } from "./features/usage/UsageMachine";
import { createVaultStore } from "./features/vault/stores/vault-store";
import { desktopVaultCalls, hostVaultCalls } from "./features/vault/vault-port";
import { useGlobalSearchSources } from "./global-search-sources";
import { AgentUsagePanel, CreateLocalServerDialog } from "./lazy-views";
import { useNavigation } from "./navigation";
import { usePlatform } from "./platform";
import { useProviders } from "./providers";
import {
  ChannelCreateOverlay,
  GlobalSearchOverlay,
  JoinServerOverlay,
  MarketplaceOverlay,
  SharedAgentInstallOverlay,
} from "./WorkspaceOverlayViews";

interface AccountProps {
  account: () => CentralAuthUser;
}

/**
 * Everything the workspace raises over itself: modals, dialogs and the two
 * full-window takeovers.
 *
 * They are one module because they share a shape rather than a domain - each is
 * one open flag over one lazily loaded chunk, none of them is laid out by the
 * frame, and none of them reads another - and separate components inside it for
 * the same reason the panes are separate files: an overlay should see the
 * domains it opens over and no others. They stay here rather than in seven
 * single-use modules at the renderer root because each is a dozen lines of
 * wiring, and the list of what can cover the workspace is worth reading in one
 * place.
 *
 * The overlays the web client also raises are views in `WorkspaceOverlayViews`, which take props:
 * the components here read the desktop contexts and pass them on.
 */
export function WorkspaceOverlays(props: AccountProps) {
  const { skillsMarketplaceOpen } = useSettings();
  const connectors = useConnectors();
  /* The overlays mount with the app. A first read that failed then must not hide a connector for
     good, and a sign-in can change outside this window, so the Marketplace reads them again when it opens. */
  createEffect(skillsMarketplaceOpen, (open) => {
    if (!open) return;
    connectors.active.reload();
  });
  return (
    <>
      <SharedAgentInstall />
      <JoinServer account={props.account} />
      <CreateLocalServer />
      <LeaveServer />
      <RestartServer />
      <UnifiedSettings account={props.account} />
      <GlobalMessageSearch />
      <ChannelCreateOverlay />
    </>
  );
}

/**
 * Skills and marketplace agents, which install into an Agent's workspace on the host. The picker
 * lists the agents of this computer, or of a joined server this account administers; a member
 * browses and installs nothing. A marketplace agent is added to that joined server when its host
 * serves `agent-install-v1`, otherwise to this computer. An agent of a joined server is updated from
 * its listing only when its host serves `agent-update-v1`.
 *
 * It is a page of the window, so the shell shows it in the card rather than over the workspace.
 */
export function SkillsMarketplace() {
  const {
    skillsMarketplaceOpen,
    setSkillsMarketplaceOpen,
    pendingPluginSlug,
    setPendingPluginSlug,
    pendingPluginConnect,
    setPendingPluginConnect,
    pendingMarketplaceListing,
    setPendingMarketplaceListing,
  } = useSettings();
  const { agentList, activeAgent, agentStatus, agentSetupOpen, creatingAgent } = useAgents();
  const { selectAgent } = useNavigation();
  const { activeServer } = useServers();
  const { openInstalledMarketplaceAgent } = useServerSelection();
  const { openMcpAdd } = useServerSettings();
  const connectors = useConnectors();
  const platform = usePlatform();

  return (
    <MarketplaceOverlay
      open={skillsMarketplaceOpen()}
      onOpenChange={setSkillsMarketplaceOpen}
      server={activeServer()}
      agents={agentList()}
      activeAgentId={activeAgent()?.id ?? ""}
      composerAvailable={agentStatus().phase === "ready" && !(agentSetupOpen() && creatingAgent())}
      onOpenAgent={selectAgent}
      onAgentInstalled={openInstalledMarketplaceAgent}
      pluginSlug={pendingPluginSlug()}
      pluginConnect={pendingPluginConnect()}
      onPluginSlugConsumed={() => {
        setPendingPluginSlug(null);
        setPendingPluginConnect(false);
      }}
      marketplaceListing={pendingMarketplaceListing()}
      onMarketplaceListingConsumed={() => setPendingMarketplaceListing(null)}
      connectors={connectors.active}
      macOS={platform.appInfo()?.platform === "darwin"}
      onAddServer={(serverId) => {
        setSkillsMarketplaceOpen(false);
        openMcpAdd(serverId, null);
      }}
    />
  );
}

/**
 * A shared agent from a `crewbot://agents/<id>` link. It is added where a marketplace agent is: on
 * the selected joined server when this account administers it, otherwise on this computer.
 */
function SharedAgentInstall() {
  const { pendingAgentTemplateId, setPendingAgentTemplateId } = useSettings();
  const { openInstalledMarketplaceAgent } = useServerSelection();
  const { activeServer } = useServers();

  return (
    <SharedAgentInstallOverlay
      templateId={pendingAgentTemplateId()}
      server={activeServer()}
      onOpenLink={(url) => void appPort().openUrl(url)}
      onClose={() => setPendingAgentTemplateId(null)}
      onInstalled={openInstalledMarketplaceAgent}
    />
  );
}

/** Joining a team server from an invite link. */
function JoinServer(props: AccountProps) {
  const setup = useSetup();
  const { joinServerOpen, setJoinServerOpen } = useServers();
  const { joinServer } = useServerSelection();

  return (
    <JoinServerOverlay
      open={joinServerOpen()}
      inviteUrl={setup.pendingInviteUrl()}
      accountEmail={props.account().email}
      onClose={() => {
        setJoinServerOpen(false);
        setup.setPendingInviteUrl("");
      }}
      onPreview={setup.previewInvite}
      onJoin={joinServer}
    />
  );
}

/** A new server on this computer, with its own agents, chats and files. */
function CreateLocalServer() {
  const { servers, createLocalServerOpen, setCreateLocalServerOpen } = useServers();
  const { createLocalServer } = useServerSelection();
  // Main refuses one more server too. This only tells the user before they type a name.
  const limitReached = () => servers().filter((server) => server.thisComputer).length >= LOCAL_SERVER_LIMIT;
  return (
    <Show when={createLocalServerOpen()}>
      <Loading>
        <CreateLocalServerDialog
          limitReached={limitReached()}
          onClose={() => setCreateLocalServerOpen(false)}
          onCreate={createLocalServer}
        />
      </Loading>
    </Show>
  );
}

/** The leave or owner removal confirmation that the server menu opens. */
function LeaveServer() {
  const { leaveConfirmServer, leaveRestoreTarget, cancelLeaveServer, leaveConfirmedServer } = useServerSettings();
  return (
    <LeaveServerDialog
      server={leaveConfirmServer()}
      removeOwned={leaveConfirmServer()?.role === "owner"}
      deleteLocal={leaveConfirmServer()?.thisComputer === true}
      onClose={cancelLeaveServer}
      onLeave={leaveConfirmedServer}
      restoreFocusTarget={leaveRestoreTarget()}
    />
  );
}

/** The restart of a hosted server, or of a server on this computer, that the server menu opens. */
function RestartServer() {
  const { servers } = useServers();
  const { restartConfirmServer, restartRestoreTarget, cancelRestartServer, restartConfirmedServer } =
    useServerSettings();
  return (
    <RestartServerDialog
      server={restartConfirmServer()}
      servers={servers()}
      onClose={cancelRestartServer}
      onRestart={restartConfirmedServer}
      restoreFocusTarget={restartRestoreTarget()}
    />
  );
}

/**
 * Unified 1024px D0 desktop settings modal, merging personal preferences and active/target host
 * settings into one centered dialog without window-page takeover.
 */
function UnifiedSettings(props: AccountProps) {
  const usageRows = usePlanLimitRows();
  const platform = usePlatform();
  const auth = useAuth();
  const updates = useUpdates();
  const whatsNew = useWhatsNew();
  const { servers, activeServer, hostStatus, setServerMuted, setServerNotificationLevel } = useServers();
  const { selectAgent, selectGlobalSearchMessage } = useNavigation();
  const { selectServer } = useServerSelection();
  const { setPendingAgentSelection } = useServerSwitch();
  const { agentList, agentStatus } = useAgents();
  const { setupState, saveSetup } = useSetup();
  const {
    toolRuntimeStatuses,
    providerAdminServerId,
    providerRuntimeStatuses,
    providerAvailableVersions,
    providerRuntimeDownloadsAvailable,
    downloadProviderRuntime,
    startProviderUpdate,
    cancelProviderRuntimeDownload,
    cancelProviderSignIn,
    openProviderInstallGuide,
    setProviderOn,
    providerUseServerId,
    hostOffProviders,
    refreshHostProviderUse,
    measureProviderDownload,
    removeProviderDownload,
    providerAccounts,
    restartProvider,
    cancelProviderRestart,
    chooseInstalledCli,
    connection,
    providerKeys,
    hostCustomProviders,
    customAgentsServerId,
    hostCustomAgents,
  } = useProviders();
  const localEndpoints = useCustomProviders();
  const localAgents = useCustomAgents();
  const detection = useProviderDetection();

  const hostDetectionServerId = createMemo(() => {
    const serverId = customAgentsServerId();
    const server = activeServer();
    return serverId !== undefined &&
      serverId === providerAdminServerId() &&
      server?.id === serverId &&
      serverCanAdminister(server, PROVIDER_DETECTION_CAPABILITY)
      ? serverId
      : undefined;
  });
  const hostDetection = createMemo(() => {
    const serverId = hostDetectionServerId();
    if (serverId === undefined) return undefined;
    return createProviderDetectionStore({
      api: () => desktopProviderDetectionCalls(serverId),
      endpoints: hostCustomProviders,
      agents: { customAgents: hostCustomAgents.customAgents, saveCustomAgent: hostCustomAgents.saveCustomAgent },
    });
  });

  const customAgents: CustomAgentSettingsApi = {
    get agents() {
      return localAgents.customAgents();
    },
    save: localAgents.saveCustomAgent,
    remove: localAgents.deleteCustomAgent,
    check: localAgents.checkCustomAgent,
    get restartPending() {
      return agentStatus().providers?.some((provider) => provider.id === "acp" && provider.restartPending) === true;
    },
    get lastError() {
      return agentStatus().providers?.find((provider) => provider.id === "acp")?.lastError;
    },
    get diagnostics() {
      const status = agentStatus().providers?.find((provider) => provider.id === "acp");
      return status ? providerDiagnosticsText(status) : undefined;
    },
    restart: () => restartProvider("acp"),
    cancelRestart: () => cancelProviderRestart("acp"),
  };

  const hostAgentSettings: CustomAgentSettingsApi = {
    host: true,
    get agents() {
      return hostCustomAgents.customAgents();
    },
    save: hostCustomAgents.saveCustomAgent,
    remove: hostCustomAgents.deleteCustomAgent,
    get restartPending() {
      return customAgents.restartPending;
    },
    get lastError() {
      return customAgents.lastError;
    },
    get diagnostics() {
      return customAgents.diagnostics;
    },
  };

  const holdsToolRuntimes = (server: ServerSummary) =>
    server.kind === "local" ? providerAdminServerId() === undefined : server.id === providerAdminServerId();

  const {
    openServerSettings,
    serverSettingsTarget,
    serverSettingsSection,
    serverSettingsOpen,
    setServerSettingsOpen,
    serverSettingsOpenRequest,
    serverSettingsRestoreTarget,
    ensureServerSettingsTarget,
    serverSettingsMembers,
    serverSettingsInvites,
    serverSettingsLoading,
    serverSettingsError,
    refreshServerSettings,
    saveServerIdentity,
    rotateHostKey,
    setServerPublished,
    createServerInvite,
    updateServerMember,
    removeServerMember,
    leaveServer,
    revokeServerInvite,
    serverSettingsMcp,
    serverSettingsMcpError,
    serverSettingsMcpSignIns,
    serverSettingsMcpSignInRequest,
    clearMcpSignInRequest,
    serverSettingsMcpAddRequest,
    clearMcpAddRequest,
    serverSettingsMcpSignInPages,
    signInMcpServer,
    cancelMcpSignIn,
    signOutMcpServer,
    mcpSignInApp,
    saveMcpSignInApp,
    removeMcpSignInApp,
    refreshMcpServers,
    saveMcpServer,
    removeMcpServer,
    setMcpServerEnabled,
    testMcpServer,
  } = useServerSettings();

  const {
    appSettingsOpen,
    setAppSettingsOpen,
    appSettingsOpenRequest,
    appSettingsTab,
    notificationFocusRequest,
    generalSettings,
    updateGeneralSettings,
    appSettingsRestoreTarget,
    sendTestNotification,
    openNotificationSettings,
    preferencesLoadFailed,
    reloadPreferences,
  } = useSettings();

  const unifiedOpen = () => appSettingsOpen() || serverSettingsOpen();
  const [requestSection, setRequestSection] = createSignal<UnifiedSettingsSectionId | null>(null);
  const [requestNonce, setRequestNonce] = createSignal(0);
  const [latestRestoreTarget, setLatestRestoreTarget] = createSignal<HTMLElement | null>(null);

  createEffect(appSettingsOpenRequest, (request, previous) => {
    if (previous === undefined || request === previous) return;
    setLatestRestoreTarget(appSettingsRestoreTarget());
    setRequestSection(mapPersonalTabToUnified(appSettingsTab()));
    setRequestNonce((count) => count + 1);
  });

  createEffect(serverSettingsOpenRequest, (request, previous) => {
    if (previous === undefined || request === previous) return;
    setLatestRestoreTarget(serverSettingsRestoreTarget());
    setRequestSection(mapServerSectionToUnified(serverSettingsSection()));
    setRequestNonce((count) => count + 1);
  });

  createEffect(unifiedOpen, (open) => {
    if (!open) return;
    const fallbackId = activeServer()?.id ?? servers()[0]?.id ?? LOCAL_SERVER_ID;
    ensureServerSettingsTarget(fallbackId);
  });

  const effectiveServer = createMemo(() => serverSettingsTarget() ?? activeServer() ?? servers()[0] ?? null);
  const browserProfileServerId = createMemo(() => effectiveServer()?.id);
  const browserProfiles = createMemo(() => {
    const calls = desktopBrowserProfileCalls(browserProfileServerId());
    return createBrowserProfilesStore(() => calls);
  });

  const vaultServerId = createMemo(() => {
    const target = effectiveServer();
    return target && serverCanAdminister(target, VAULT_CAPABILITY) ? target.id : undefined;
  });
  const vaultApiKeys = createMemo(() => serverCanAdminister(effectiveServer() ?? undefined, VAULT_V2_CAPABILITY));
  const vaultTwoStep = createMemo(() => serverCanAdminister(effectiveServer() ?? undefined, VAULT_V3_CAPABILITY));
  const vaultImport = createMemo(() => serverCanAdminister(effectiveServer() ?? undefined, VAULT_IMPORT_CAPABILITY));
  const vault = createMemo(() => {
    const serverId = vaultServerId();
    if (serverId === undefined) return undefined;
    const local = untrack(effectiveServer)?.kind === "local";
    return {
      store: createVaultStore(local ? desktopVaultCalls() : hostVaultCalls(serverId, vaultImport())),
      apiKeys: vaultApiKeys(),
      twoStep: vaultTwoStep(),
      listAgents: () => appPort().agent.listAgents(serverId),
    };
  });

  const openOnServer = (server: ServerSummary, agentId: string, open: () => void) => {
    setAppSettingsOpen(false);
    setServerSettingsOpen(false);
    if (server.active) return open();
    void selectServer(server.id).then((selected) => {
      if (selected) setPendingAgentSelection(agentId);
    });
  };

  const registryApis = new Map<string, AcpRegistrySettingsApi>();
  function registryFor(server: ServerSummary): AcpRegistrySettingsApi {
    const existing = registryApis.get(server.id);
    if (existing) return existing;
    const api: AcpRegistrySettingsApi = {
      search: (query) => appPort().acpRegistry.search(query, server.id),
      status: () => appPort().acpRegistry.status(server.id),
      install: async (input) => {
        const result = await appPort().acpRegistry.install(input, server.id);
        if (server.kind === "local") await localAgents.refreshCustomAgents();
        else if (server.id === customAgentsServerId()) await hostCustomAgents.refreshCustomAgents();
        return result;
      },
      cancel: (id) => appPort().acpRegistry.cancel(id, server.id),
      remove: (id) => appPort().acpRegistry.remove(id, server.id),
    };
    registryApis.set(server.id, api);
    return api;
  }

  const providerSettings = (server: ServerSummary): HostProviderSettings | undefined => {
    const local = server.kind === "local";
    if (!server.active || (!local && server.id !== providerAdminServerId())) return undefined;
    const endpoints = local ? localEndpoints : hostCustomProviders;
    const detectionOf = () => (local ? detection : hostDetection());
    return {
      get defaultProvider() {
        const state = setupState();
        return local && state ? { ...state, save: saveSetup } : undefined;
      },
      get agentStatus() {
        return agentStatus();
      },
      get providerRuntimeStatuses() {
        return providerRuntimeDownloadsAvailable() ? providerRuntimeStatuses() : undefined;
      },
      get providerAvailableVersions() {
        return providerRuntimeDownloadsAvailable() ? providerAvailableVersions() : undefined;
      },
      get onUpdateProvider() {
        return providerRuntimeDownloadsAvailable() ? startProviderUpdate : undefined;
      },
      get onDownloadProvider() {
        return providerRuntimeDownloadsAvailable() ? downloadProviderRuntime : undefined;
      },
      get onCancelProviderDownload() {
        return providerRuntimeDownloadsAvailable() ? cancelProviderRuntimeDownload : undefined;
      },
      get customProviders() {
        return endpoints.customProviders();
      },
      onAddCustomProvider: endpoints.saveCustomProvider,
      onDeleteCustomProvider: endpoints.deleteCustomProvider,
      get onUpdateCustomProvider() {
        if (local) return endpoints.updateCustomProvider;
        const editable =
          serverSupportsCapability(server, "custom-provider-edit-v1") &&
          endpoints.customProviders().every((provider) => provider.headerNames !== undefined);
        return editable ? endpoints.updateCustomProvider : undefined;
      },
      get providerKeys() {
        return providerRuntimeDownloadsAvailable() ? providerKeys() : undefined;
      },
      customEndpointApi: local ? localProviderCustomEndpointApi : undefined,
      get connection() {
        return providerRuntimeDownloadsAvailable() ? connection : undefined;
      },
      get onCancelProviderSignIn() {
        return local && providerRuntimeDownloadsAvailable() ? cancelProviderSignIn : undefined;
      },
      get onInstallProvider() {
        return local && providerRuntimeDownloadsAvailable() ? openProviderInstallGuide : undefined;
      },
      get onSetProviderOn() {
        return local || server.id === providerUseServerId() ? setProviderOn : undefined;
      },
      get offProviders() {
        return local ? undefined : hostOffProviders();
      },
      onMeasureProviderDownload: local ? measureProviderDownload : undefined,
      onRemoveProviderDownload: local ? removeProviderDownload : undefined,
      get providerUsers() {
        return Object.fromEntries(
          (agentStatus().providers ?? []).map((provider) => [
            provider.id,
            agentList()
              .filter((agent) => agent.provider === provider.id)
              .map((agent) => agent.name),
          ]),
        );
      },
      get providerAccountUsers() {
        return Object.fromEntries(
          (agentStatus().providers ?? []).map((provider) => [
            provider.id,
            Object.fromEntries(
              (provider.accounts ?? []).map((account) => [
                account.id,
                agentList()
                  .filter(
                    (agent) => agent.provider === provider.id && isAgentAccount(agent.providerAccountId, account.id),
                  )
                  .map((agent) => agent.name),
              ]),
            ),
          ]),
        );
      },
      get accountActions() {
        return providerAccounts();
      },
      get usage() {
        return usageRows();
      },
      onRestartProvider: local ? restartProvider : undefined,
      onCancelProviderRestart: local ? cancelProviderRestart : undefined,
      onChooseInstalledCli: local ? chooseInstalledCli : undefined,
      get providerDetection() {
        return detectionOf()?.detection();
      },
      get detectedProviderApi() {
        return detectionOf()?.api;
      },
      get takenAgentIds() {
        return detectionOf()?.takenAgentIds() ?? hostCustomAgents.customAgents().map((agent) => agent.id);
      },
      get customAgents() {
        if (local) return customAgents;
        return server.id === customAgentsServerId() ? hostAgentSettings : undefined;
      },
      acpRegistry: serverCanAdminister(server, "acp-registry-v1") ? registryFor(server) : undefined,
      get detectionSettings() {
        return detectionOf()?.settingsValue() ?? undefined;
      },
      get onDetectionSettingsChange() {
        return detectionOf()?.setSettings;
      },
      get detectionSettingsError() {
        return detectionOf()?.settingsError() ?? null;
      },
      get onShown() {
        const store = detectionOf();
        const readsUse = !local && server.id === providerUseServerId();
        if (!store && !readsUse) return undefined;
        return () => {
          if (store) void store.scan();
          if (readsUse) refreshHostProviderUse();
        };
      },
    };
  };

  const switchToManageProviders = (server: ServerSummary) => {
    setAppSettingsOpen(false);
    setServerSettingsOpen(false);
    void selectServer(server.id).then(
      (selected) => {
        if (selected) openServerSettings(server.id, null, "providers");
      },
      (error: unknown) => {
        const text = currentText();
        actionToast.error(text.t("server.select.failedTitle"), {
          ...{
            description: text.errorMessage(error, text.t("server.select.failedDescription")),
          },
          report: { operation: "other", source: "action", cause_code: classifyFailure(error) },
        });
        openServerSettings(server.id, null, "providers");
      },
    );
  };

  const storageOptions = (server: ServerSummary): Omit<ServerStorageOptions, "canManage"> => ({
    hostName:
      server.kind === "local"
        ? platform.appInfo()?.platform === "darwin"
          ? currentText().t("app.host.thisMac")
          : currentText().t("app.host.thisComputer")
        : server.name,
    onOpenAgent: (agentId) => openOnServer(server, agentId, () => selectAgent(agentId)),
    onShowMessage: (agentId, messageId) =>
      openOnServer(server, agentId, () => selectGlobalSearchMessage(agentId, messageId)),
  });

  const codexLiveAccess = () =>
    activeServer()?.kind === "local" ? codexLiveAccessOf(agentStatus().providers) : undefined;

  const personalProps = createMemo(
    (): UnifiedPersonalProps => ({
      value: generalSettings(),
      onValueChange: updateGeneralSettings,
      preferencesLoadFailed: preferencesLoadFailed(),
      onRetryPreferencesLoad: reloadPreferences,
      appInfo: platform.appInfo(),
      chatWindow: platform.chatWindow !== null,
      servers: servers(),
      updateStatus: updates.status(),
      onUpdateAction: updates.runAction,
      onOpenWhatsNew:
        whatsNew.state.version && (!PERSONAL_LOCAL_MODE || BRAND_PUBLIC_URLS.changelog !== null)
          ? () => {
              setAppSettingsOpen(false);
              setServerSettingsOpen(false);
              whatsNew.reopen();
            }
          : undefined,
      onOpenExternal: (destination) => void appPort().openExternal(destination),
      onCancelScheduledRestart: updates.cancelScheduledRestart,
      onRestartWhenIdle: updates.restartWhenIdle,
      onCancelIdleRestart: updates.cancelIdleRestart,
      account: props.account(),
      onUpdateAccountName: auth.updateAccountName,
      onUpdateAccountAvatar: auth.updateAccountAvatar,
      onSetChatColor: auth.setChatColor,
      onSignOut: platform.landingPreview ? undefined : auth.logoutCentralAccount,
      onRequestPasswordCode: platform.landingPreview || !PERSONAL_LOCAL_MODE ? undefined : auth.requestPasswordCode,
      onSetPassword: platform.landingPreview || !PERSONAL_LOCAL_MODE ? undefined : auth.setAccountPassword,
      codexLiveAccess: codexLiveAccess(),
      onConnectCodex: () => openServerSettings(LOCAL_SERVER_ID, null, "providers"),
      onTestNotification: sendTestNotification,
      onOpenNotificationSettings: openNotificationSettings,
      onSetServerNotificationLevel: setServerNotificationLevel,
      onSetServerMuted: setServerMuted,
      notificationFocusRequest: notificationFocusRequest(),
    }),
  );

  const hostProps = createMemo((): UnifiedHostProps | null => {
    const server = effectiveServer();
    if (!server) return null;
    return {
      platform: platform.appInfo()?.platform ?? "darwin",
      server,
      hostStatus: server.kind === "local" ? hostStatus() : null,
      members: serverSettingsMembers(),
      invites: serverSettingsInvites(),
      loading: serverSettingsLoading(),
      loadError: serverSettingsError(),
      onRetry: () => refreshServerSettings(server.id),
      onSaveIdentity: saveServerIdentity,
      onSetPublished: setServerPublished,
      onRotateHostKey: serverRotatesHostKey(server) ? rotateHostKey : undefined,
      onCreateInvite: createServerInvite,
      companySignIn: appPort().auth,
      onUpdateMember: updateServerMember,
      onRemoveMember: removeServerMember,
      onRevokeInvite: revokeServerInvite,
      onLeaveServer: leaveServer,
      onRemoveServer: leaveServer,
      mcpServers: serverSettingsMcp(),
      mcpToolRuntimeNote: holdsToolRuntimes(server) ? mcpToolRuntimeNote(toolRuntimeStatuses().bun) : null,
      mcpLoadError: serverSettingsMcpError(),
      onMcpSectionShown: () => void refreshMcpServers(),
      onRetryMcpServers: () => void refreshMcpServers(),
      onSaveMcpServer: saveMcpServer,
      onRemoveMcpServer: removeMcpServer,
      onSetMcpServerEnabled: setMcpServerEnabled,
      onTestMcpServer: testMcpServer,
      mcpAddRequest: serverSettingsMcpAddRequest(),
      onMcpAddRequestHandled: clearMcpAddRequest,
      mcpSignInRequest: serverSettingsMcpSignInRequest(),
      onMcpSignInRequestHandled: clearMcpSignInRequest,
      mcpSignIn:
        server.kind === "local" || remoteMcpSignIn(server)
          ? {
              states: serverSettingsMcpSignIns(),
              remote:
                server.kind === "remote"
                  ? {
                      hostName: server.name,
                      runtime: conversationPort().browser,
                      clipboard: serverSupportsCapability(server, "browser-view-clipboard"),
                      pages: serverSettingsMcpSignInPages(),
                    }
                  : undefined,
              start: signInMcpServer,
              cancel: cancelMcpSignIn,
              signOut: signOutMcpServer,
              app: serverSupportsCapability(server, "mcp-sign-in-app-v1")
                ? { load: mcpSignInApp, save: saveMcpSignInApp, remove: removeMcpSignInApp }
                : undefined,
            }
          : undefined,
      storage: serverHasStorage(server)
        ? { ...storageOptions(server), canManage: canManageStorage(server) }
        : undefined,
      providers: providerSettings(server),
      onSwitchToManageProviders:
        !server.active && serverCanAdminister(server, "providers-v1")
          ? () => switchToManageProviders(server)
          : undefined,
      hostUpdate: {},
      hostTimezone: {},
      hostTurnLimits: {},
      hostPersonality: {},
      hostMemoryLimit: {},
      memoryReview: {},
      skillLearning: {},
      browsingMemory: {},
      hostPromptCacheTtl: {},
      claudeUserSetup: {},
      claudeCompactWindow: {},
      hostModelVisibility: {},
      hostDefaultProvider: {},
      agentAccess: { listAgents: () => appPort().agent.listAgents(server.id) },
      serverAudit: { listAgents: () => appPort().agent.listAgents(server.id) },
      agentDefaults: { listAgents: () => appPort().agent.listAgents(server.id) },
      browserProfiles: serverCanAdminister(server, BROWSER_PROFILES_CAPABILITY)
        ? { store: browserProfiles(), listAgents: () => appPort().agent.listAgents(server.id) }
        : undefined,
      vault: vault(),
    };
  });

  return (
    <UnifiedSettingsDialog
      open={unifiedOpen()}
      onClose={() => {
        setAppSettingsOpen(false);
        setServerSettingsOpen(false);
      }}
      restoreFocusTarget={latestRestoreTarget()}
      requestSection={requestSection()}
      requestNonce={requestNonce()}
      personal={personalProps()}
      server={hostProps()}
      onMcpShown={() => void refreshMcpServers()}
      renderUsage={(info) => (
        <Loading>
          <AgentUsagePanel
            serverId={info.serverId}
            hostName={info.hostName}
            onBack={info.onBack}
            machine={<UsageMachine serverId={info.serverId} />}
            planLimitRows={usageRows()}
          />
        </Loading>
      )}
    />
  );
}

/** Search across the agents, channels, conversations, routines and commands of the active server. */
function GlobalMessageSearch() {
  const { agentList, userHiddenAgentIds } = useAgents();
  const { sidebarLayout, pinnedSidebarItems } = useSidebar();
  // In sidebar order, so that ⌘1-9 opens the agents the user put at the top.
  const agents = createMemo(() =>
    sidebarAgentOrder(agentList(), {
      layout: sidebarLayout(),
      pinnedItems: pinnedSidebarItems(),
      hiddenAgentIds: userHiddenAgentIds(),
    }),
  );
  const { globalSearchOpen, searchGlobalMessages, setGlobalSearchVisibility, selectAgent, selectGlobalSearchMessage } =
    useNavigation();
  const sources = useGlobalSearchSources(globalSearchOpen);

  return (
    <GlobalSearchOverlay
      open={globalSearchOpen()}
      agents={agents()}
      channels={sources.channels()}
      routines={sources.routines()}
      routinesLoading={sources.routinesLoading()}
      actions={sources.actions()}
      onSearchMessages={searchGlobalMessages}
      onSearchFiles={sources.searchFiles()}
      onOpenChange={setGlobalSearchVisibility}
      onSelectAgent={selectAgent}
      onSelectChannel={sources.openChannel}
      onSelectMessage={selectGlobalSearchMessage}
      onSelectRoutine={sources.selectRoutine}
    />
  );
}
