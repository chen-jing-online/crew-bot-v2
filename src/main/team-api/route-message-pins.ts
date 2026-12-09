import { MESSAGE_PINS_CAPABILITY, MESSAGE_PINS_ROUTES } from "@crewbot/contracts/team-protocol/message-pins-v1";
import { sourceText } from "@crewbot/i18n/source";
import { MessagePinRefusedError, runMessagePin } from "../message-pin-refusal";
import type { TeamApiAgents } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { memberSender, readJson, requireAgentLevel, stringField } from "./request-helpers";

const REFUSED_STATUS = { "not-found": 404, limit: 409 } as const;
const ROUTES: ReadonlySet<string> = new Set(Object.values(MESSAGE_PINS_ROUTES));

/**
 * The pinned messages of an agent chat, and Pin and Unpin on one message, for a member of a joined
 * server. A member who can send the agent a message can use them, and all members of the chat see
 * the same pins. The host records the member as the pinner. Frozen by `message-pins-v1`.
 */
export async function routeMessagePins(
  context: TeamApiRequestContext,
  agents: Pick<TeamApiAgents, "listPinnedMessages" | "setMessagePinned" | "listAgents">,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  const path = url.pathname;
  if (method !== "POST" || !ROUTES.has(path)) return "unmatched";
  if (!capabilities.has(MESSAGE_PINS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.messagePinsUnsupported"));
  const body = await readJson(request);
  const agentId = stringField(body, "agentId");
  if (hiddenAgentIds.has(agentId) || !agents.listAgents().some((agent) => agent.id === agentId))
    throw new HttpError(404, sourceText("error.team.agentNotFound"));
  requireAgentLevel(context, agentId, "chat");
  if (path === MESSAGE_PINS_ROUTES.list) return json(200, agents.listPinnedMessages(agentId));
  if (typeof body.pinned !== "boolean") throw new HttpError(400, "Invalid pinned.");
  try {
    return json(
      200,
      await runMessagePin(
        agents.setMessagePinned(
          { agentId, messageId: stringField(body, "messageId"), pinned: body.pinned },
          { kind: "person", sender: memberSender(context.member) ?? null },
        ),
      ),
    );
  } catch (error) {
    if (error instanceof MessagePinRefusedError) throw new HttpError(REFUSED_STATUS[error.reason], error.message);
    throw error;
  }
}
