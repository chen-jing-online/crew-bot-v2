import type { MarketplaceCatalogPlugin } from "@crewbot/contracts/ipc";
import { handler, type IpcGroupHandlers } from "./define-ipc-group";

interface PluginIpcDependencies {
  /** Lists remote MCP catalog plugins normalized to MarketplaceCatalogPlugin[]. */
  listCatalogPlugins: () => Promise<MarketplaceCatalogPlugin[]>;
  /** The slug of a plugin link that arrived before a window could be told, taken exactly once. */
  takePendingPluginSlug: () => string | null;
}

/**
 * The plugin deep link and remote catalog listing.
 *
 * There is no install endpoint here on purpose. A link names a listing; installing it is still a
 * press of Install inside the dialog, against an agent the user picks. Adding an endpoint that
 * installed from a slug would make a web page able to install software.
 */
export function pluginIpcHandlers({
  listCatalogPlugins,
  takePendingPluginSlug,
}: PluginIpcDependencies): Pick<IpcGroupHandlers, "plugins"> {
  return {
    plugins: {
      listCatalog: handler(listCatalogPlugins),
      takePendingListing: handler(takePendingPluginSlug),
    },
  };
}
