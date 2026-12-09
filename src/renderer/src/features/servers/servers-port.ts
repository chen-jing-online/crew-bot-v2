import type { CrewBotDesktopApi, ServerSummary } from "@crewbot/contracts/ipc";

/**
 * What the servers domain reaches in main: the server list and selection, the account changes, the local host, the
 * settings of one server, the name, logo and update of a joined server's host, the servers that
 * run on this computer, and the remote desktop setup of a server.
 */
export interface ServersPort {
  agent: Pick<
    CrewBotDesktopApi["agent"],
    | "getStatus"
    | "listAgents"
    | "listConversationReads"
    | "listHiddenAgents"
    | "listAgentNotificationLevels"
    | "listMcpServers"
    | "listModels"
    | "removeMcpServer"
    | "saveMcpServer"
    | "setMcpServerEnabled"
    | "testMcpServer"
    | "signInMcpServer"
    | "mcpSignInPage"
    | "cancelMcpSignIn"
    | "signOutMcpServer"
    | "listMcpSignIns"
    | "mcpSignInApp"
    | "saveMcpSignInApp"
    | "removeMcpSignInApp"
  >;
  events: CrewBotDesktopApi["events"];
  auth: Pick<CrewBotDesktopApi["auth"], "onEvent">;
  browser: Pick<CrewBotDesktopApi["browser"], "setVisible">;
  hostAdmin: Pick<
    CrewBotDesktopApi["hostAdmin"],
    "cancelUpdate" | "getUpdateStatus" | "restartHost" | "rotateHostKey" | "startUpdate" | "updateIdentity"
  >;
  localServers: CrewBotDesktopApi["localServers"];
  host: Pick<
    CrewBotDesktopApi["host"],
    "configure" | "getStatus" | "onEvent" | "rotateIdentityKey" | "start" | "stop" | "updateIdentity"
  >;
  notifications: Pick<CrewBotDesktopApi["notifications"], "onOpened" | "onWorkflowOpened">;
  servers: Pick<
    CrewBotDesktopApi["servers"],
    | "getPresenceFor"
    | "join"
    | "list"
    | "onEvent"
    | "onPresence"
    | "refreshIdentity"
    | "remove"
    | "reorder"
    | "retryConnection"
    | "select"
    | "setMuted"
    | "setNotificationLevel"
  >;
}

/** Read on each call: tests and stories replace `window.crewbot` per case. */
export function serversPort(): ServersPort {
  return window.crewbot;
}

/**
 * The member and invite calls for one server. This computer answers them for the local server
 * through `host`; a remote server answers them through `servers`, addressed by its id.
 */
export type ServerAdminPort = Pick<
  CrewBotDesktopApi["host"],
  "getPresence" | "listMembers" | "listInvites" | "createInvite" | "updateMember" | "removeMember" | "revokeInvite"
>;

export function serverAdminPort(server: Pick<ServerSummary, "id" | "kind">): ServerAdminPort {
  if (server.kind === "local") return window.crewbot.host;
  const serverId = server.id;
  return {
    getPresence: () => window.crewbot.servers.getPresenceFor(serverId),
    listMembers: () => window.crewbot.servers.listMembers(serverId),
    listInvites: () => window.crewbot.servers.listInvites(serverId),
    createInvite: (input) => window.crewbot.servers.createInvite(input, serverId),
    updateMember: (input) => window.crewbot.servers.updateMember(input, serverId),
    removeMember: (memberId) => window.crewbot.servers.removeMember(memberId, serverId),
    revokeInvite: (inviteId) => window.crewbot.servers.revokeInvite(inviteId, serverId),
  };
}

/** The server main marks active. A test teardown can remove the bridge while a join is pending. */
export async function activeServerId(): Promise<string> {
  if (!window.crewbot) return "local";
  return (await window.crewbot.servers.list()).find((item) => item.active)?.id ?? "local";
}
