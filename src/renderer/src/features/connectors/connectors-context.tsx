import type { ServerSummary } from "@crewbot/contracts/ipc";
import { createMemo } from "solid-js";
import { createSimpleContext } from "../../simple-context";
import { resolveCreationModel } from "../agents/agent-creation-model";
import { useAgents } from "../agents/agents-context";
import { useCustomAgents } from "../custom-agents/custom-agents-context";
import { useCustomProviders } from "../custom-providers/custom-providers-context";
import { useSetup } from "../onboarding/onboarding-context";
import { remoteAdminServer } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import { useSidebar } from "../sidebar/sidebar-context";
import type { MessagingConnectorOptions } from "./connector-controller";
import {
  type ConnectorRegistry,
  createConnectorRegistry,
  createConnectorSet,
  LOCAL_CONNECTOR_TRANSPORTS,
} from "./connector-registry";
import { dingtalkPort } from "./dingtalk-connector";
import { feishuPort } from "./feishu-connector";
import { githubConnectorPort, hostGitHubConnectorPort } from "./github-connector-port";
import { qqPort } from "./qq-connector";
import { wecomPort } from "./wecom-connector";

const context = createSimpleContext({
  name: "ConnectorsProvider",
  init: () => {
    const { activeServer } = useServers();
    const { agentList, agentStatus, modelOptions, serverSetupChoice, developmentCreation } = useAgents();
    const { setupState } = useSetup();
    const endpoints = useCustomProviders();
    const localAgents = useCustomAgents();
    const { collapseSidebarSection } = useSidebar();

    const models = () => {
      const options = modelOptions();
      if (activeServer()?.kind !== "local" || options.length === 0) return undefined;
      return {
        modelOptions: options,
        agentStatus: agentStatus(),
        initial: resolveCreationModel(
          serverSetupChoice() ?? setupState(),
          options,
          agentStatus(),
          developmentCreation(),
        ),
        customProviders: endpoints.customProviders(),
        customAgents: localAgents.customAgents(),
      };
    };

    const computer = createConnectorSet(
      {
        github: githubConnectorPort,
        ...LOCAL_CONNECTOR_TRANSPORTS,
        feishu: feishuPort,
        dingtalk: dingtalkPort,
        wecom: wecomPort,
        qq: qqPort,
      },
      {
        agents: agentList,
        models,
        onOrchestratorSection: (sectionId) => {
          if (activeServer()?.kind === "local") collapseSidebarSection(sectionId);
        },
      },
    );

    const registry = (server: () => ServerSummary | undefined): ConnectorRegistry => {
      const target = createMemo(() => remoteAdminServer(server(), "connectors-v1"));
      const options: MessagingConnectorOptions = {
        agents: agentList,
        hostName: () => target()?.name,
        serverId: () => target()?.id,
      };
      const github = hostGitHubConnectorPort(() => target()?.id);
      const host = createConnectorSet({ github: () => github }, options);
      return createConnectorRegistry(server, { computer, server: host });
    };

    return {
      active: registry(activeServer),
    };
  },
});
export const ConnectorsProvider = context.provider;
export const useConnectors = context.use;
