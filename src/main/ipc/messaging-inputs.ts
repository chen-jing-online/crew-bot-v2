// The messaging payloads. No message here quotes the input.

import type {
  AddDirectMessagingOrchestratorInput,
  ConnectDingTalkAppInput,
  ConnectFeishuAppInput,
  ConnectQQRobotInput,
  ConnectWeComRobotInput,
  MessagingWorkspaceInput,
  SetMessagingEnabledInput,
  StartConnectorQrInput,
} from "@crewbot/contracts/ipc";
import {
  CONNECTOR_QR_PLATFORMS,
  FEISHU_QR_DOMAINS,
  isAgentModel,
  isAgentProvider,
  isReasoningEffort,
} from "@crewbot/contracts/ipc";
import { isBoolean, isOneOf } from "@crewbot/contracts/runtime-values";
import { isObject, requireString } from "./validation";

export function parseMessagingWorkspaceInput(value: unknown): MessagingWorkspaceInput {
  if (!isObject(value)) throw new Error("A messaging request is invalid.");
  return { workspaceId: requireString(value.workspaceId, "Workspace id") };
}

export function parseSetMessagingEnabledInput(value: unknown): SetMessagingEnabledInput {
  if (!isObject(value) || !isBoolean(value.enabled)) throw new Error("A messaging request is invalid.");
  return { workspaceId: requireString(value.workspaceId, "Workspace id"), enabled: value.enabled };
}

/** A QQ robot's AppID is digits. The secret is kept as typed. */
export function parseConnectQQRobotInput(value: unknown): ConnectQQRobotInput {
  if (!isObject(value)) throw new Error("A messaging request is invalid.");
  const appId = requireString(value.appId, "AppID").trim();
  const appSecret = requireString(value.appSecret, "AppSecret").trim();
  if (!/^[0-9]{5,20}$/u.test(appId) || appSecret.length < 8 || appSecret.length > 256)
    throw new Error("A messaging request is invalid.");
  return { appId, appSecret };
}

/** A WeCom smart robot's Bot ID is letters, digits and dashes. The secret is kept as typed. */
export function parseConnectWeComRobotInput(value: unknown): ConnectWeComRobotInput {
  if (!isObject(value)) throw new Error("A messaging request is invalid.");
  const botId = requireString(value.botId, "Bot ID").trim();
  const secret = requireString(value.secret, "Secret").trim();
  if (!/^[A-Za-z0-9_-]{6,128}$/u.test(botId) || secret.length < 8 || secret.length > 256)
    throw new Error("A messaging request is invalid.");
  return { botId, secret };
}

/** A DingTalk Client ID (AppKey) is letters and digits. The secret is kept as typed. */
export function parseConnectDingTalkAppInput(value: unknown): ConnectDingTalkAppInput {
  if (!isObject(value)) throw new Error("A messaging request is invalid.");
  const clientId = requireString(value.clientId, "Client ID").trim();
  const clientSecret = requireString(value.clientSecret, "Client Secret").trim();
  if (!/^[A-Za-z0-9_-]{8,64}$/u.test(clientId) || clientSecret.length < 8 || clientSecret.length > 256)
    throw new Error("A messaging request is invalid.");
  return { clientId, clientSecret };
}

/** A Feishu App ID starts with `cli_`. The secret is kept as typed: only Feishu can say it is wrong. */
export function parseConnectFeishuAppInput(value: unknown): ConnectFeishuAppInput {
  if (!isObject(value)) throw new Error("A messaging request is invalid.");
  const appId = requireString(value.appId, "App ID").trim();
  const appSecret = requireString(value.appSecret, "App Secret").trim();
  if (!/^cli_[A-Za-z0-9]{8,64}$/u.test(appId) || appSecret.length < 8 || appSecret.length > 256)
    throw new Error("A messaging request is invalid.");
  return { appId, appSecret };
}

export function parseAddDirectMessagingOrchestratorInput(value: unknown): AddDirectMessagingOrchestratorInput {
  if (!isObject(value)) throw new Error("A messaging request is invalid.");
  const result: AddDirectMessagingOrchestratorInput = {};
  if (value.provider !== undefined) {
    if (!isAgentProvider(value.provider)) throw new Error("A messaging request is invalid.");
    result.provider = value.provider;
  }
  if (value.model !== undefined) {
    if (!isAgentModel(value.model)) throw new Error("A messaging request is invalid.");
    result.model = value.model;
  }
  if (value.reasoningEffort !== undefined) {
    if (!isReasoningEffort(value.reasoningEffort)) throw new Error("A messaging request is invalid.");
    result.reasoningEffort = value.reasoningEffort;
  }
  return result;
}

export function parseStartConnectorQrInput(value: unknown): StartConnectorQrInput {
  if (!isObject(value) || !isOneOf(CONNECTOR_QR_PLATFORMS, value.platform))
    throw new Error("A messaging request is invalid.");
  if (value.feishuDomain === undefined) return { platform: value.platform };
  if (!isOneOf(FEISHU_QR_DOMAINS, value.feishuDomain)) throw new Error("A messaging request is invalid.");
  return { platform: value.platform, feishuDomain: value.feishuDomain };
}
