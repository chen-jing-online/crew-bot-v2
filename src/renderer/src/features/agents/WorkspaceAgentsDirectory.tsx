import { isKnownAgentProvider } from "@crewbot/contracts/agent-providers";
import { assignedSkillCount } from "@crewbot/contracts/ipc";
import {
  AGENT_DETAIL_CARD_KINDS,
  type AgentDetailCardKind,
  type AgentDetailCardsSummary,
  AgentDetailEditDialog,
  type AgentDetailThreadItem,
  AgentDetailView,
  type AgentsDirectoryItem,
  AgentsDirectoryView,
} from "@crewbot/ui/features/agents/AgentAvatar";
import { AgentInstructionsView } from "@crewbot/ui/features/conversation/AgentInstructionsView";
import { agentFilesLinkValue } from "@crewbot/ui/features/files/AgentFilesView";
import { useText } from "@crewbot/ui/text";
import { createEffect, createMemo, createSignal, Loading, lazy, Show, untrack } from "solid-js";
import { useNavigation } from "../../navigation";
import { useProviders } from "../../providers";
import { agentSkillCalls, skillsPort } from "../../skills-port";
import { useTurns } from "../../turns";
import { turnsPort } from "../../turns-port";
import { AgentMemoriesSettings } from "../conversation/AgentMemoriesSettings";
import { AgentRoutinesSettings } from "../conversation/AgentRoutinesSettings";
import { AgentSkillsModal } from "../conversation/AgentSkillsModal";
import { agentFolderCalls, agentInstructionsCalls } from "../conversation/agent-folders-port";
import { useConversation } from "../conversation/conversation-context";
import { conversationPort } from "../conversation/conversation-port";
import { agentSkillsMode } from "../conversation/installed-skills-source";
import { agentMemoriesPort } from "../conversation/memories-port";
import { agentRoutinesPort } from "../conversation/routines-port";
import { AgentFilesSettings } from "../files/AgentFilesSettings";
import { filesPort } from "../files/files-port";
import { createStorageUsage, serverHasStorage } from "../files/storage-usage";
import { serverCanAdminister, serverSupportsCapability } from "../servers/server-capabilities";
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { useSidebar } from "../sidebar/sidebar-context";
import { useWindowPage } from "../window/window-page-context";
import { useAgentActions } from "./agent-actions";
import { useAgents } from "./agents-context";
import { agentsPort } from "./agents-port";

const LazyAgentSettingsPanel = lazy(() => import("../conversation/AgentSettingsPanel"));
const DETAIL_DIALOG_MAX_WIDTH = 960;

export function WorkspaceAgentsDirectory() {
  const { t } = useText();
  const windowPage = useWindowPage();
  const { agentList, modelOptions, agentStatus, userHiddenAgentIds, openAgentSetup, updateAgent, setAgentAvatar } =
    useAgents();
  const { setAgentHiddenByUser } = useAgentActions();
  const { pinnedSidebarItems, pinSidebarItem, unpinSidebarItem } = useSidebar();
  const { selectAgent } = useNavigation();
  const { activeTurns } = useTurns();
  const { sendMessage } = useConversation();
  const { activeServer, activeServerId } = useServers();
  const { providerRuntimeStatuses, activeCustomProviders } = useProviders();
  const { generalSettings, setSkillsMarketplaceOpen, agentAutoApproves } = useSettings();
  const { openServerSettings } = useServerSettings();

  const [editingCard, setEditingCard] = createSignal<AgentDetailCardKind | null>(null);
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [instructionsText, setInstructionsText] = createSignal("");
  const [memoriesCount, setMemoriesCount] = createSignal(0);
  const [skillsCount, setSkillsCount] = createSignal(0);
  const [routinesCount, setRoutinesCount] = createSignal(0);

  const pinnedIds = createMemo(
    () =>
      new Set(
        pinnedSidebarItems()
          .filter((item) => item.kind === "agent")
          .map((item) => item.id),
      ),
  );

  const directoryItems = createMemo((): AgentsDirectoryItem[] => {
    const pinned = pinnedIds();
    const hidden = userHiddenAgentIds();
    const running = activeTurns();
    return agentList().map((agent) => {
      const timestamp = agent.updatedAt ? Date.parse(agent.updatedAt) : Number.NaN;
      return {
        id: agent.id,
        name: agent.name,
        title: agent.title,
        description: agent.description,
        avatarSeed: agent.avatarSeed,
        avatarUrl: agent.avatarUrl,
        updatedAtMs: Number.isFinite(timestamp) ? timestamp : 0,
        updatedLabel: agent.time || t("agent.directory.statusIdle"),
        working: Boolean(running[agent.id]),
        pinned: pinned.has(agent.id),
        hidden: hidden.has(agent.id),
      };
    });
  });

  const detailAgent = createMemo(() => {
    const id = windowPage.agentsDirectoryAgentId();
    if (!id) return undefined;
    return agentList().find((agent) => agent.id === id);
  });

  const serverId = () => activeServerId();
  const localHost = () => activeServer()?.kind === "local";

  const instructionsCalls = createMemo(() => {
    const id = serverId();
    return {
      ...agentInstructionsCalls(localHost() ? undefined : id),
      openLink: (url: string) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
    };
  });

  const memoriesPort = createMemo(() => {
    const agent = detailAgent();
    if (!agent) return undefined;
    return agentMemoriesPort(agent.id, agent.name, generalSettings().agentMemoryLimit ?? null);
  });

  const routinesPort = createMemo(() => {
    const agent = detailAgent();
    if (!agent) return undefined;
    return agentRoutinesPort(
      agent.id,
      undefined,
      localHost(),
      undefined,
      activeServer()?.kind === "remote" && serverCanAdminister(activeServer(), "routine-results-v1")
        ? activeServer()?.id
        : undefined,
      localHost() || serverSupportsCapability(activeServer(), "routines-once-v1"),
    );
  });

  const storage = createStorageUsage(
    () => {
      const agent = detailAgent();
      const server = activeServer();
      if (!agent || !server || !serverHasStorage(server)) return null;
      return { serverId: server.id, input: { scope: "agent", agentId: agent.id } };
    },
    () => filesPort(),
  );

  // Load summary metrics whenever the detail agent changes.
  createEffect(
    () => detailAgent()?.id,
    (agentId) => {
      setEditingCard(null);
      setSettingsOpen(false);
      setInstructionsText("");
      setMemoriesCount(0);
      setSkillsCount(0);
      setRoutinesCount(0);
      if (!agentId) return;

      void untrack(instructionsCalls)
        .read(agentId)
        .then((file) => {
          if (untrack(() => detailAgent()?.id) === agentId) {
            setInstructionsText(file.text.trim());
          }
        })
        .catch(() => undefined);

      const memPort = untrack(memoriesPort);
      if (memPort) {
        void memPort
          .list()
          .then((entries) => {
            if (untrack(() => detailAgent()?.id) === agentId) setMemoriesCount(entries.length);
          })
          .catch(() => undefined);
      }

      const skillsAccess = agentSkillCalls(localHost() ? undefined : serverId());
      const mode = agentSkillsMode(activeServer(), undefined);
      if (mode !== "hidden") {
        const readSkills =
          mode === "readonly" ? skillsPort().agent.listInstalledSkills(agentId) : skillsAccess.listInstalled(agentId);
        void readSkills
          .then((list) => {
            if (untrack(() => detailAgent()?.id) === agentId) setSkillsCount(assignedSkillCount(list));
          })
          .catch(() => undefined);
      }

      const rPort = untrack(routinesPort);
      if (rPort) {
        void rPort
          .list()
          .then((items) => {
            if (untrack(() => detailAgent()?.id) === agentId) setRoutinesCount(items.length);
          })
          .catch(() => undefined);
      }
    },
  );

  const detailThreads = createMemo((): AgentDetailThreadItem[] => {
    const agent = detailAgent();
    if (!agent) return [];
    const items: AgentDetailThreadItem[] = [];
    if (agent.threadId || agent.preview) {
      items.push({
        id: "main",
        title: agent.preview || agent.name,
        updatedLabel: agent.time,
        active: true,
      });
    }
    return items;
  });

  const detailCards = createMemo((): AgentDetailCardsSummary => {
    const agent = detailAgent();
    const usage = storage.state.usage;
    const filesSummary = usage
      ? `${agentFilesLinkValue(usage.breakdown)} · ${t("agent.detail.filesSummary", { count: usage.breakdown.length })}`
      : agent?.workspacePath
        ? t("agent.detail.filesEmpty")
        : undefined;
    const instrPreview = instructionsText() || agent?.description?.trim() || "";
    const ordered: AgentDetailCardsSummary = {
      ...(AGENT_DETAIL_CARD_KINDS.includes("instructions") && instrPreview ? { instructions: instrPreview } : {}),
      ...(memoriesCount() > 0 ? { memories: t("agent.detail.memoriesSummary", { count: memoriesCount() }) } : {}),
      ...(filesSummary ? { files: filesSummary } : {}),
      ...(skillsCount() > 0 ? { skills: t("agent.detail.skillsSummary", { count: skillsCount() }) } : {}),
      ...(routinesCount() > 0 ? { routines: t("agent.detail.routinesSummary", { count: routinesCount() }) } : {}),
    };
    return ordered;
  });

  function togglePin(agentId: string): void {
    const item = { kind: "agent" as const, id: agentId };
    if (pinnedIds().has(agentId)) unpinSidebarItem(item);
    else pinSidebarItem(item);
  }

  return (
    <Show
      when={detailAgent()}
      fallback={
        <AgentsDirectoryView
          items={directoryItems()}
          onSelectAgent={(agentId) => windowPage.openAgentDetail(agentId)}
          onNewAgent={() => openAgentSetup()}
          onTogglePin={togglePin}
          onUnhide={(agentId) => void setAgentHiddenByUser(agentId, false)}
        />
      }
    >
      {(agent) => (
        <>
          <AgentDetailView
            agent={{
              id: agent().id,
              name: agent().name,
              title: agent().title,
              description: agent().description,
              avatarSeed: agent().avatarSeed,
              avatarUrl: agent().avatarUrl,
              working: Boolean(activeTurns()[agent().id]),
            }}
            threads={detailThreads()}
            cards={detailCards()}
            onBack={() => windowPage.openAgentsDirectory()}
            onOpenSettings={() => setSettingsOpen(true)}
            onStartChat={async (message) => {
              const targetId = agent().id;
              if (selectAgent(targetId)) {
                await sendMessage(message, [], null, { agentId: targetId, serverId: serverId() });
              }
            }}
            onOpenThread={() => {
              selectAgent(agent().id);
            }}
            onEditCard={(kind) => setEditingCard(kind)}
          />

          <AgentDetailEditDialog
            open={editingCard() === "instructions"}
            onOpenChange={(open) => {
              if (!open) setEditingCard(null);
            }}
            title={t("agent.detail.instructionsTitle")}
            hideHeader
          >
            <AgentInstructionsView
              agentId={agent().id}
              folder={agent().workspacePath}
              working={Boolean(activeTurns()[agent().id])}
              calls={instructionsCalls()}
              onBack={() => setEditingCard(null)}
              onClose={() => setEditingCard(null)}
            />
          </AgentDetailEditDialog>

          <Show when={memoriesPort()}>
            {(port) => (
              <AgentDetailEditDialog
                open={editingCard() === "memories"}
                onOpenChange={(open) => {
                  if (!open) setEditingCard(null);
                }}
                title={t("agent.detail.memoriesTitle")}
                hideHeader
              >
                <AgentMemoriesSettings
                  port={port()}
                  open={editingCard() === "memories"}
                  onBack={() => setEditingCard(null)}
                  onClose={() => setEditingCard(null)}
                  onCountChange={(count) => setMemoriesCount(count)}
                />
              </AgentDetailEditDialog>
            )}
          </Show>

          <AgentDetailEditDialog
            open={editingCard() === "files"}
            onOpenChange={(open) => {
              if (!open) setEditingCard(null);
            }}
            title={t("agent.detail.filesTitle")}
            wide
            hideHeader
          >
            <AgentFilesSettings
              serverId={serverId()}
              agentName={agent().name}
              storage={storage}
              canManage
              onOpenWorkspace={
                localHost() ? () => void conversationPort().storage.openLocation({ agentId: agent().id }) : undefined
              }
              onPreviewFile={() => setEditingCard(null)}
              onShowMessage={() => setEditingCard(null)}
              onOpenConversation={() => {
                setEditingCard(null);
                selectAgent(agent().id);
              }}
              onBack={() => setEditingCard(null)}
              onClose={() => setEditingCard(null)}
            />
          </AgentDetailEditDialog>

          <Show when={agentSkillsMode(activeServer(), undefined) !== "hidden"}>
            <AgentSkillsModal
              agentId={agent().id}
              agentName={agent().name}
              open={editingCard() === "skills"}
              skillsMode={agentSkillsMode(activeServer(), undefined)}
              serverId={activeServer()?.id}
              onAddFromMarketplace={() => {
                setEditingCard(null);
                setSkillsMarketplaceOpen(true);
              }}
              onOpenChange={(open) => {
                if (!open) setEditingCard(null);
              }}
              onCountChange={(count) => setSkillsCount(count)}
            />
          </Show>

          <Show when={editingCard() === "routines" && routinesPort()}>
            {(port) => (
              <AgentRoutinesSettings
                entryMode="from-settings"
                agent={agent()}
                port={port()}
                onCountChange={(count) => setRoutinesCount(count)}
                onClose={() => setEditingCard(null)}
                onOpenRun={() => {
                  setEditingCard(null);
                  selectAgent(agent().id);
                }}
              />
            )}
          </Show>

          <Show when={settingsOpen()}>
            <Loading>
              <LazyAgentSettingsPanel
                agent={agent()}
                runtimeSettings={(() => {
                  const provider = agent().provider;
                  return {
                    provider: isKnownAgentProvider(provider) ? provider : "codex",
                    model: agent().model,
                    reasoningEffort: agent().reasoningEffort,
                  };
                })()}
                agentStatus={agentStatus()}
                modelOptions={modelOptions()}
                working={Boolean(activeTurns()[agent().id])}
                autoApprove={agentAutoApproves(agent().id)}
                localHost={localHost()}
                folders={localHost() ? agentFolderCalls() : undefined}
                instructionsFile={instructionsCalls()}
                busyMessageModeEditable={localHost()}
                newChatEditable={localHost()}
                quickAcknowledgementEditable={localHost()}
                backupModelsEditable={localHost()}
                defaultBusyMessageMode={generalSettings().busyMessageMode}
                agentDefaults={generalSettings().agentDefaults}
                providerRuntimeStatuses={providerRuntimeStatuses()}
                customProviders={activeCustomProviders()}
                maxWidth={() => DETAIL_DIALOG_MAX_WIDTH}
                onWidthChange={() => undefined}
                onClose={() => setSettingsOpen(false)}
                onManageProviders={(trigger) => {
                  setSettingsOpen(false);
                  openServerSettings(serverId(), trigger, "providers");
                }}
                onUpdatePermissions={
                  localHost()
                    ? async (input) => {
                        await agentsPort().agent.updateAgentAdminSettings(input);
                      }
                    : undefined
                }
                computerUseEditable={localHost()}
                automationEditable={localHost()}
                onUpdateAgent={updateAgent}
                onUpdateRuntimeSettings={async (agentId, _settings, updates) => {
                  await updateAgent(agentId, updates);
                  return true;
                }}
                onSetAgentAvatar={setAgentAvatar}
                onStartNewChat={
                  serverSupportsCapability(activeServer(), "context-reset-v1")
                    ? () => turnsPort().agent.clearContext(agent().id, serverId())
                    : undefined
                }
                onDeleteHistory={
                  serverSupportsCapability(activeServer(), "chat-history-v1")
                    ? () => turnsPort().agent.deleteHistory(agent().id, serverId())
                    : undefined
                }
              />
            </Loading>
          </Show>
        </>
      )}
    </Show>
  );
}
