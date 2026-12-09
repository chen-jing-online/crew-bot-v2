// What main answers for the messaging apps (Feishu, DingTalk, WeCom, QQ) of this computer.
// These guard the renderer.

import {
  type AddMessagingOrchestratorResult,
  type ConnectorQrState,
  isAddMessagingOrchestratorResult,
  isConnectorQrState,
  isMessagingOverview,
  type MessagingOverview,
} from "@crewbot/contracts/ipc";

/** The orchestrator that main created, and the sidebar section it went to. */
export function decodeAddOrchestratorReply(value: unknown): AddMessagingOrchestratorResult {
  if (!isAddMessagingOrchestratorResult(value)) throw new Error("Invalid messaging orchestrator response.");
  return value;
}

export function decodeMessagingOverviewReply(value: unknown): MessagingOverview {
  if (!isMessagingOverview(value)) throw new Error("Invalid messaging overview response.");
  return value;
}

export function decodeConnectorQrStateReply(value: unknown): ConnectorQrState {
  if (!isConnectorQrState(value)) throw new Error("Invalid connector QR state response.");
  return value;
}
