import type { ProviderAdminDesktopApi } from "@crewbot/contracts/ipc";
import type { ProviderKeyApi } from "@crewbot/ui/features/settings/OpenCodeKeyDialog";
import type { ProviderCustomEndpointApi } from "@crewbot/ui/features/settings/ProviderSettingsPage";

/**
 * The four calls the OpenCode key dialog makes, bound once.
 *
 * It is a narrow object rather than `window.crewbot` itself so the dialog's props say exactly what
 * it reaches for, and so a test hands it four functions instead of the whole bridge. Settings and
 * onboarding both open the dialog, so it lives here rather than in either.
 */
export const providerKeyApi: ProviderKeyApi = {
  getProviderApiKeyState: (provider) => window.crewbot.getProviderApiKeyState(provider),
  setProviderApiKey: (input) => window.crewbot.setProviderApiKey(input),
  clearProviderApiKey: (provider) => window.crewbot.clearProviderApiKey(provider),
  openExternal: (destination) => window.crewbot.openExternal(destination),
};

/**
 * Local-only desktop API for per-provider custom API endpoints (Claude Code, Codex, Hermes).
 * Never exposed to remote joined hosts or web clients.
 */
export const localProviderCustomEndpointApi: ProviderCustomEndpointApi = {
  get: (provider) => window.crewbot.getProviderCustomEndpoint(provider),
  set: (input) => window.crewbot.setProviderCustomEndpoint(input),
  clear: (provider) => window.crewbot.clearProviderCustomEndpoint(provider),
};

/**
 * The same four calls for the host of a joined server the account administers. The key goes to that
 * host, and only its state comes back. Links still open on this computer: in the desktop app by
 * default, or through `openExternal` where there is no desktop bridge, as in the browser client.
 */
export function hostProviderKeyApi(
  admin: () => ProviderAdminDesktopApi,
  serverId: string,
  openExternal: ProviderKeyApi["openExternal"] = (destination) => window.crewbot.openExternal(destination),
): ProviderKeyApi {
  return {
    onHost: true,
    getProviderApiKeyState: (provider) => admin().getApiKeyState(provider, serverId),
    setProviderApiKey: (input) => admin().setApiKey(input, serverId),
    clearProviderApiKey: (provider) => admin().clearApiKey(provider, serverId),
    openExternal,
  };
}
