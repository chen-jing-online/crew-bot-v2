import type { AgentProviderId, ServerSummary } from "@crewbot/contracts/ipc";
import {
  hostSignInProviders,
  localCodeSignInProviders,
  serverCodeRouteProviders,
} from "../servers/server-capabilities";

export type ProviderSignInMethod = "browser" | "host-page" | "code" | "use-app";

export type ProviderCodeLoginMethod = Extract<ProviderSignInMethod, "host-page" | "code">;

export type ProviderConnectPlace =
  | { kind: "computer"; platform: string | undefined }
  | { kind: "app-server" | "web-server"; server: ServerSummary | undefined };

export interface ProviderConnectRoute {
  connect: ProviderSignInMethod | null;
  alternative: ProviderSignInMethod | null;
}

const NO_ROUTE: ProviderConnectRoute = { connect: null, alternative: null };

export function providerConnectRoute(
  provider: AgentProviderId,
  place: ProviderConnectPlace | null,
): ProviderConnectRoute {
  if (!place) return NO_ROUTE;
  if (place.kind === "computer") {
    return {
      connect: "browser",
      alternative: localCodeSignInProviders(place.platform).includes(provider) ? "code" : null,
    };
  }
  const code = serverCodeRouteProviders(place.server).includes(provider);
  const hostPage = hostSignInProviders(place.server).includes(provider);
  if (place.kind === "app-server") {
    const connect = hostPage ? "host-page" : code ? "code" : null;
    return { connect, alternative: connect !== "code" && code ? "code" : null };
  }
  const connect = code ? "code" : hostPage ? "host-page" : null;
  return { connect, alternative: null };
}
