import {
  COMPUTER_ACTIVITY_CAPABILITY,
  COMPUTER_ACTIVITY_ROUTES,
} from "@crewbot/contracts/team-protocol/computer-activity-v1";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson } from "./request-helpers";

/**
 * The computer of the calling member's desktop app had input. Frozen by `computer-activity-v1`.
 */
export async function routeComputerActivity(context: TeamApiRequestContext): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || url.pathname !== COMPUTER_ACTIVITY_ROUTES.report) return "unmatched";
  if (!capabilities.has(COMPUTER_ACTIVITY_CAPABILITY)) return "unmatched";
  const { idleSeconds } = await readJson(request);
  if (typeof idleSeconds !== "number") return "unmatched";
  return json(200, { phones: false });
}
