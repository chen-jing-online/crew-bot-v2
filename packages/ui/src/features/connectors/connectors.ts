import { CONNECTOR_IDS, type ConnectorId } from "@crewbot/contracts/ipc";
import { CONNECTORS_CAPABILITY } from "@crewbot/contracts/team-protocol/connectors-v1";
import type { TeamCurrentCapability } from "@crewbot/contracts/team-protocol/current";

export { CONNECTOR_IDS, type ConnectorId } from "@crewbot/contracts/ipc";

export interface ConnectorDefinition {
  /**
   * The capability that lets a joined server run the connector for an owner or admin. Null when the
   * connector works only on the computer that runs crew bot, because its app or browser runs there.
   */
  server: TeamCurrentCapability | null;
}

export const CONNECTORS: Readonly<Record<ConnectorId, ConnectorDefinition>> = {
  // The app's long connection runs on the computer that holds its credentials.
  feishu: { server: null },
  // The app's Stream connection runs on the computer that holds its credentials.
  dingtalk: { server: null },
  // The robot's long connection runs on the computer that holds its credentials.
  wecom: { server: null },
  // The robot's gateway connection runs on the computer that holds its credentials.
  qq: { server: null },
  github: { server: CONNECTORS_CAPABILITY },
};

const CONNECTOR_ID_SET = new Set<string>(CONNECTOR_IDS);

export function isConnectorId(value: string): value is ConnectorId {
  return CONNECTOR_ID_SET.has(value);
}
