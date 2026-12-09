import type { MessagingConnection } from "@crewbot/contracts/ipc";
import type { ConnectorDetail } from "@crewbot/ui/features/connectors/ConnectorDetailPanel";
import type { ChannelAgent } from "@crewbot/ui/features/settings/ChannelParts";
import { fn } from "storybook/test";
import type { ConnectorController } from "../src/features/connectors/connector-controller";
import type { ConnectorSet } from "../src/features/connectors/connector-registry";

const channelApp = {
  agents: [],
  connections: [],
  busy: false,
  onConnectApp: fn(async () => true),
  onDisconnectApp: fn(),
  onDisconnectAll: fn(),
  onReconnect: fn(),
  onSetEnabled: fn(),
  onAddOrchestrator: fn(),
};

/** GitHub is connected; Feishu, DingTalk, WeCom and QQ are not set up. */
export const STORY_CONNECTOR_DETAILS: readonly ConnectorDetail[] = [
  { id: "feishu", props: { ...channelApp } },
  { id: "dingtalk", props: { ...channelApp } },
  { id: "wecom", props: { ...channelApp } },
  { id: "qq", props: { ...channelApp } },
  {
    id: "github",
    props: {
      status: {
        available: true,
        state: "connected",
        login: "octocat",
        avatarUrl: null,
        userCode: null,
        verificationUri: null,
        error: null,
      },
      busy: false,
      repositories: {
        repositories: [
          { fullName: "octocat/hello-world", private: false },
          { fullName: "octocat/private-notes", private: true },
        ],
        total: 2,
      },
      repositoriesError: null,
      onConnect: fn(),
      onCancel: fn(),
      onDisconnect: fn(),
      onOpenVerification: fn(),
      onOpenInstall: fn(),
    },
  },
];

const ORCHESTRATOR: ChannelAgent = {
  id: "agent-orchestrator",
  name: "Orchestrator",
  title: "Answers in the channel and asks the team",
  avatarSeed: "orchestrator",
  avatarHue: 280,
  avatarUrl: null,
};

function channel(update: Partial<MessagingConnection> & Pick<MessagingConnection, "platform">): MessagingConnection {
  return {
    workspaceId: "T0STORY",
    enabled: true,
    state: "connected",
    workspaceName: "Acme Inc.",
    botUserId: "U0STORY",
    missingScopes: [],
    retryAt: null,
    credentials: "saved",
    orchestratorAgentId: ORCHESTRATOR.id,
    ...update,
  };
}

/** Every connector is set up: Feishu, DingTalk, WeCom, QQ and GitHub. */
export const CONNECTED_CONNECTOR_DETAILS: readonly ConnectorDetail[] = STORY_CONNECTOR_DETAILS.map((detail) => {
  switch (detail.id) {
    case "feishu":
      return {
        ...detail,
        props: { ...detail.props, agents: [ORCHESTRATOR], connections: [channel({ platform: "feishu" })] },
      };
    case "dingtalk":
      return {
        ...detail,
        props: {
          ...detail.props,
          agents: [ORCHESTRATOR],
          connections: [channel({ platform: "dingtalk", workspaceId: "ding-1", workspaceName: "Acme team" })],
        },
      };
    case "wecom":
      return {
        ...detail,
        props: {
          ...detail.props,
          agents: [ORCHESTRATOR],
          connections: [channel({ platform: "wecom", workspaceId: "wecom-1", workspaceName: "Acme Corp" })],
        },
      };
    case "qq":
      return {
        ...detail,
        props: {
          ...detail.props,
          agents: [ORCHESTRATOR],
          connections: [channel({ platform: "qq", workspaceId: "qq-1", workspaceName: "Acme bot" })],
        },
      };
    default:
      return detail;
  }
});

/** A controller over fixed props. Its actions only record the call. */
function storyConnector(detail: ConnectorDetail): ConnectorController {
  return {
    id: detail.id,
    ready: () => true,
    available: () => true,
    busy: () => false,
    detail,
    connect: detail.id === "github" ? detail.props.onConnect : undefined,
    reload: fn(),
    watch: () => () => undefined,
  };
}

export function storyConnectorSet(details: readonly ConnectorDetail[] = STORY_CONNECTOR_DETAILS): ConnectorSet {
  return Object.fromEntries(details.map((detail) => [detail.id, storyConnector(detail)]));
}
