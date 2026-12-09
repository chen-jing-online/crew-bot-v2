import { Match, Switch } from "solid-js";
import type { TextValue } from "../../text";
import { messagingStateUnknown } from "../settings/ChannelParts";
import {
  DingTalkIntegrationPanel,
  type DingTalkIntegrationPanelProps,
  dingtalkIntegrationState,
  dingtalkOrchestrator,
} from "../settings/DingTalkIntegrationPanel";
import {
  FeishuIntegrationPanel,
  type FeishuIntegrationPanelProps,
  feishuIntegrationState,
  feishuOrchestrator,
} from "../settings/FeishuIntegrationPanel";
import { GITHUB_STATUS, GitHubConnectorPanel, type GitHubConnectorPanelProps } from "../settings/GitHubConnectorPanel";
import {
  type IntegrationAgent,
  type IntegrationPageSlots,
  type IntegrationStatus,
  UNKNOWN_STATUS,
} from "../settings/IntegrationLayout";
import {
  QQIntegrationPanel,
  type QQIntegrationPanelProps,
  qqIntegrationState,
  qqOrchestrator,
} from "../settings/QQIntegrationPanel";
import {
  WeComIntegrationPanel,
  type WeComIntegrationPanelProps,
  wecomIntegrationState,
  wecomOrchestrator,
} from "../settings/WeComIntegrationPanel";

/**
 * The page of one connector, with its live state and actions, as Marketplace › Apps shows it. Read the props through getters, so the page follows them.
 */
export type ConnectorDetail =
  | { id: "github"; props: GitHubConnectorPanelProps }
  | { id: "feishu"; props: FeishuIntegrationPanelProps }
  | { id: "dingtalk"; props: DingTalkIntegrationPanelProps }
  | { id: "wecom"; props: WeComIntegrationPanelProps }
  | { id: "qq"; props: QQIntegrationPanelProps };

/** What a list of connectors shows for one connector: its status and one line about it. */
export interface ConnectorSummary {
  status: IntegrationStatus;
  statusLabel: string;
  summary: string;
  /** The agents that answer through the connector, when some agents do and the others do not. */
  agents?: IntegrationAgent[] | undefined;
}

/** What a list shows for a connector whose state crew bot could not read. */
function unknownSummary(t: TextValue["t"]): ConnectorSummary {
  return { status: UNKNOWN_STATUS.status, statusLabel: t(UNKNOWN_STATUS.label), summary: t("connector.readFailed") };
}

export function connectorSummary(detail: ConnectorDetail, t: TextValue["t"]): ConnectorSummary {
  switch (detail.id) {
    case "github": {
      const status = detail.props.status;
      const header = GITHUB_STATUS[status.state];
      const host = detail.props.hostName;
      return {
        status: header.status,
        statusLabel: t(header.label),
        summary:
          status.state === "connected"
            ? `@${status.login ?? ""}`
            : status.state === "expired"
              ? t("connector.github.expiredTitle")
              : host
                ? t("connector.github.descriptionHost", { host })
                : t("connector.github.description"),
      };
    }
    case "qq": {
      if (messagingStateUnknown(detail.props)) return unknownSummary(t);
      const { connections, agents } = detail.props;
      const state = qqIntegrationState(connections, agents);
      const orchestrator = qqOrchestrator(connections, agents);
      const count = connections.length;
      return {
        status: state.status,
        statusLabel: t(state.label),
        summary:
          state.attention > 0
            ? t("connector.qq.attentionTitle", { count: state.attention })
            : count === 0
              ? t("connector.qq.description")
              : orchestrator
                ? t("connector.qq.summaryConnected", { count })
                : t("connector.qq.summaryNoAgent", { count }),
        agents: orchestrator ? [orchestrator] : [],
      };
    }
    case "wecom": {
      if (messagingStateUnknown(detail.props)) return unknownSummary(t);
      const { connections, agents } = detail.props;
      const state = wecomIntegrationState(connections, agents);
      const orchestrator = wecomOrchestrator(connections, agents);
      const count = connections.length;
      return {
        status: state.status,
        statusLabel: t(state.label),
        summary:
          state.attention > 0
            ? t("connector.wecom.attentionTitle", { count: state.attention })
            : count === 0
              ? t("connector.wecom.description")
              : orchestrator
                ? t("connector.wecom.summaryConnected", { count })
                : t("connector.wecom.summaryNoAgent", { count }),
        agents: orchestrator ? [orchestrator] : [],
      };
    }
    case "dingtalk": {
      if (messagingStateUnknown(detail.props)) return unknownSummary(t);
      const { connections, agents } = detail.props;
      const state = dingtalkIntegrationState(connections, agents);
      const orchestrator = dingtalkOrchestrator(connections, agents);
      const count = connections.length;
      return {
        status: state.status,
        statusLabel: t(state.label),
        summary:
          state.attention > 0
            ? t("connector.dingtalk.attentionTitle", { count: state.attention })
            : count === 0
              ? t("connector.dingtalk.description")
              : orchestrator
                ? t("connector.dingtalk.summaryConnected", { count })
                : t("connector.dingtalk.summaryNoAgent", { count }),
        agents: orchestrator ? [orchestrator] : [],
      };
    }
    case "feishu": {
      if (messagingStateUnknown(detail.props)) return unknownSummary(t);
      const { connections, agents } = detail.props;
      const state = feishuIntegrationState(connections, agents);
      const orchestrator = feishuOrchestrator(connections, agents);
      const count = connections.length;
      return {
        status: state.status,
        statusLabel: t(state.label),
        summary:
          state.attention > 0
            ? t("connector.feishu.attentionTitle", { count: state.attention })
            : count === 0
              ? t("connector.feishu.description")
              : orchestrator
                ? t("connector.feishu.summaryConnected", { count })
                : t("connector.feishu.summaryNoAgent", { count }),
        agents: orchestrator ? [orchestrator] : [],
      };
    }
  }
}

/** What the connector gives, for its information: the text that its page header shows without a tagline. */
export function connectorDescription(detail: ConnectorDetail, t: TextValue["t"]): string {
  switch (detail.id) {
    case "github": {
      const host = detail.props.hostName;
      return host ? t("connector.github.descriptionHost", { host }) : t("connector.github.description");
    }
    case "feishu":
      return t("connector.feishu.description");
    case "dingtalk":
      return t("connector.dingtalk.description");
    case "wecom":
      return t("connector.wecom.description");
    case "qq":
      return t("connector.qq.description");
  }
}

/**
 * The page of the connector that `detail` names. `intro` and `details` are what the page that shows it adds,
 * such as the Marketplace information.
 */
export function ConnectorDetailPanel(props: { detail: ConnectorDetail } & IntegrationPageSlots) {
  const github = () => (props.detail.id === "github" ? props.detail : undefined);
  const feishu = () => (props.detail.id === "feishu" ? props.detail : undefined);
  const dingtalk = () => (props.detail.id === "dingtalk" ? props.detail : undefined);
  const wecom = () => (props.detail.id === "wecom" ? props.detail : undefined);
  const qq = () => (props.detail.id === "qq" ? props.detail : undefined);
  return (
    <Switch>
      <Match when={github()}>
        {(detail) => (
          <GitHubConnectorPanel
            {...detail().props}
            tagline={props.tagline}
            intro={props.intro}
            details={props.details}
          />
        )}
      </Match>
      <Match when={qq()}>
        {(detail) => (
          <QQIntegrationPanel {...detail().props} tagline={props.tagline} intro={props.intro} details={props.details} />
        )}
      </Match>
      <Match when={wecom()}>
        {(detail) => (
          <WeComIntegrationPanel
            {...detail().props}
            tagline={props.tagline}
            intro={props.intro}
            details={props.details}
          />
        )}
      </Match>
      <Match when={dingtalk()}>
        {(detail) => (
          <DingTalkIntegrationPanel
            {...detail().props}
            tagline={props.tagline}
            intro={props.intro}
            details={props.details}
          />
        )}
      </Match>
      <Match when={feishu()}>
        {(detail) => (
          <FeishuIntegrationPanel
            {...detail().props}
            tagline={props.tagline}
            intro={props.intro}
            details={props.details}
          />
        )}
      </Match>
    </Switch>
  );
}

export {
  type ChannelConnectMode,
  ChannelQrConnectView,
  type ChannelQrOnboarding,
  CONNECTOR_QR_IDLE,
} from "../settings/ChannelQrConnectView";
export { DingTalkConnectDialog, DingTalkIntegrationPanel } from "../settings/DingTalkIntegrationPanel";
export { FeishuConnectDialog, FeishuIntegrationPanel } from "../settings/FeishuIntegrationPanel";
export { QQConnectDialog, QQIntegrationPanel } from "../settings/QQIntegrationPanel";
export { WeComConnectDialog, WeComIntegrationPanel } from "../settings/WeComIntegrationPanel";
