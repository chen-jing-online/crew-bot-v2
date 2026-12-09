import { KnowledgeWorkbench } from "@crewbot/ui/features/knowledge/KnowledgeWorkbench";
import { createEffect, createMemo, Show } from "solid-js";
import { appPort } from "../../app-port";
import { useAgents } from "../agents/agents-context";
import { useChannels } from "../channels/channels-context";
import { useServers } from "../servers/servers-context";
import { useUsage } from "../usage/usage-context";
import { useWindowPage } from "../window/window-page-context";
import { KnowledgeArchitectSlot } from "./architect-slot";
import { createDesktopKnowledgePort } from "./knowledge-port-desktop";
import { requestAttachKbToChat } from "./pending-chat-kb";

/**
 * First-level Knowledge Workbench page for the desktop window. Connects the shared
 * `KnowledgeWorkbench` to Electron preload IPC, agent/channel rosters, citation deep links,
 * and the Commit 2 bottom KB Architect Bar slot. Strictly scoped to the local server so a joined
 * remote server never mounts this computer's private KnowledgeService.
 */
export function KnowledgePanel(props: { serverId: string }) {
  const { servers } = useServers();
  const { agentList } = useAgents();
  const channels = useChannels();
  const usage = useUsage();
  const windowPage = useWindowPage();

  const server = createMemo(() => servers().find((candidate) => candidate.id === props.serverId));
  const isLocalServer = createMemo(() => server()?.kind === "local");

  createEffect(
    () => server()?.kind,
    (kind) => {
      if (kind === "remote") {
        windowPage.showAgents();
      }
    },
  );

  const port = createMemo(() =>
    isLocalServer() ? createDesktopKnowledgePort(props.serverId, { canManage: true }) : null,
  );
  const agents = createMemo(() => agentList().map((agent) => ({ id: agent.id, name: agent.name })));
  const channelOptions = createMemo(() =>
    channels.state.channels.map((channel) => ({ id: channel.id, name: channel.name })),
  );

  return (
    <Show when={port()}>
      {(localPort) => (
        <div class="knowledge-panel">
          <KnowledgeWorkbench
            port={localPort()}
            agents={agents()}
            channels={channelOptions()}
            deepLinkTarget={usage.knowledgeTarget()}
            onConsumeDeepLink={() => {
              usage.takeKnowledgeTarget();
            }}
            onAddToChat={(kbId) => {
              requestAttachKbToChat(kbId);
              windowPage.showAgents();
            }}
            onOpenLink={(url) => void appPort().openUrl(url)}
            architectSlot={(context) => <KnowledgeArchitectSlot context={context} />}
          />
        </div>
      )}
    </Show>
  );
}
