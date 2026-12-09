// The Feishu, DingTalk, WeCom and QQ connections where this computer's agents answer. Tokens
// only travel towards the host; no result carries one.

import { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { MessagingService } from "../../backend/messaging/messaging-service";
import type { ConnectorQrOnboardingService } from "../connector-qr-onboarding";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import {
  parseAddDirectMessagingOrchestratorInput,
  parseConnectDingTalkAppInput,
  parseConnectFeishuAppInput,
  parseConnectQQRobotInput,
  parseConnectWeComRobotInput,
  parseMessagingWorkspaceInput,
  parseSetMessagingEnabledInput,
  parseStartConnectorQrInput,
} from "./messaging-inputs";

interface MessagingIpcDependencies {
  messaging: Pick<
    MessagingService,
    | "reconnect"
    | "setEnabled"
    | "qqOverview"
    | "connectQQRobot"
    | "disconnectQQRobot"
    | "addQQOrchestrator"
    | "wecomOverview"
    | "connectWeComRobot"
    | "disconnectWeComRobot"
    | "addWeComOrchestrator"
    | "dingtalkOverview"
    | "connectDingTalkApp"
    | "disconnectDingTalkApp"
    | "addDingTalkOrchestrator"
    | "feishuOverview"
    | "connectFeishuApp"
    | "disconnectFeishuApp"
    | "addFeishuOrchestrator"
  >;
  connectorQr: Pick<ConnectorQrOnboardingService, "start" | "getState" | "cancel">;
}

export function messagingIpcHandlers({
  messaging,
  connectorQr,
}: MessagingIpcDependencies): Pick<IpcGroupHandlers, "messaging"> {
  return {
    messaging: {
      getQQOverview: handler(() => messaging.qqOverview()),
      connectQQRobot: payloadHandler(parseConnectQQRobotInput, ({ appId, appSecret }) =>
        runCauseEffect(Effect.asVoid(messaging.connectQQRobot(appId, appSecret))),
      ),
      disconnectQQRobot: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectQQRobot(workspaceId)),
      ),
      reconnectQQRobot: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("qq", workspaceId, true))),
      ),
      setQQEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("qq", workspaceId, enabled)),
      ),
      addQQOrchestrator: payloadHandler(parseAddDirectMessagingOrchestratorInput, (input) =>
        runCauseEffect(messaging.addQQOrchestrator(input)),
      ),
      getWeComOverview: handler(() => messaging.wecomOverview()),
      connectWeComRobot: payloadHandler(parseConnectWeComRobotInput, ({ botId, secret }) =>
        runCauseEffect(Effect.asVoid(messaging.connectWeComRobot(botId, secret))),
      ),
      disconnectWeComRobot: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectWeComRobot(workspaceId)),
      ),
      reconnectWeComRobot: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("wecom", workspaceId, true))),
      ),
      setWeComEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("wecom", workspaceId, enabled)),
      ),
      addWeComOrchestrator: payloadHandler(parseAddDirectMessagingOrchestratorInput, (input) =>
        runCauseEffect(messaging.addWeComOrchestrator(input)),
      ),
      getDingTalkOverview: handler(() => messaging.dingtalkOverview()),
      connectDingTalkApp: payloadHandler(parseConnectDingTalkAppInput, ({ clientId, clientSecret }) =>
        runCauseEffect(Effect.asVoid(messaging.connectDingTalkApp(clientId, clientSecret))),
      ),
      disconnectDingTalkApp: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectDingTalkApp(workspaceId)),
      ),
      reconnectDingTalkApp: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("dingtalk", workspaceId, true))),
      ),
      setDingTalkEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("dingtalk", workspaceId, enabled)),
      ),
      addDingTalkOrchestrator: payloadHandler(parseAddDirectMessagingOrchestratorInput, (input) =>
        runCauseEffect(messaging.addDingTalkOrchestrator(input)),
      ),
      getFeishuOverview: handler(() => messaging.feishuOverview()),
      connectFeishuApp: payloadHandler(parseConnectFeishuAppInput, ({ appId, appSecret }) =>
        runCauseEffect(Effect.asVoid(messaging.connectFeishuApp(appId, appSecret))),
      ),
      disconnectFeishuApp: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(messaging.disconnectFeishuApp(workspaceId)),
      ),
      reconnectFeishuApp: payloadHandler(parseMessagingWorkspaceInput, ({ workspaceId }) =>
        runCauseEffect(Effect.asVoid(messaging.reconnect("feishu", workspaceId, true))),
      ),
      setFeishuEnabled: payloadHandler(parseSetMessagingEnabledInput, ({ workspaceId, enabled }) =>
        runCauseEffect(messaging.setEnabled("feishu", workspaceId, enabled)),
      ),
      addFeishuOrchestrator: payloadHandler(parseAddDirectMessagingOrchestratorInput, (input) =>
        runCauseEffect(messaging.addFeishuOrchestrator(input)),
      ),
      startConnectorQrOnboarding: payloadHandler(parseStartConnectorQrInput, (input) => connectorQr.start(input)),
      getConnectorQrState: handler(() => connectorQr.getState()),
      cancelConnectorQrOnboarding: handler(() => {
        connectorQr.cancel();
      }),
    },
  };
}
