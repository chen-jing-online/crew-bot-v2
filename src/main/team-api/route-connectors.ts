import { CONNECTORS_CAPABILITY, CONNECTORS_ROUTES } from "@crewbot/contracts/team-protocol/connectors-v1";
import { sourceText } from "@crewbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { TeamApiConnectors } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, requireAdmin } from "./request-helpers";

const ROUTES: ReadonlySet<string> = new Set(Object.values(CONNECTORS_ROUTES));

/**
 * The GitHub connection of this host that an administrator manages from their own computer.
 * Frozen by `connectors-v1`. No answer carries a token. `requireAdmin` runs on every route.
 */
export async function routeConnectors(
  context: TeamApiRequestContext,
  connectors: TeamApiConnectors | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  if (method !== "POST" || !ROUTES.has(url.pathname)) return "unmatched";
  if (!connectors || !capabilities.has(CONNECTORS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.connectorsUnsupported"));
  requireAdmin(member);
  await readJson(request);
  const { github } = connectors;
  const status = (current: ReturnType<typeof github.status>) => ({ ...current, ...github.pages() });
  switch (url.pathname) {
    case CONNECTORS_ROUTES.githubStatus:
      return json(200, status(github.status()));
    case CONNECTORS_ROUTES.githubConnect:
      return json(200, status(await runCauseEffect(github.connect(false))));
    case CONNECTORS_ROUTES.githubCancel:
      return json(200, status(github.cancel()));
    case CONNECTORS_ROUTES.githubDisconnect:
      return json(200, status(await runCauseEffect(github.disconnect(false))));
    case CONNECTORS_ROUTES.githubRepositories:
      return json(200, await runCauseEffect(github.repositories()));
    default:
      return "unmatched";
  }
}
