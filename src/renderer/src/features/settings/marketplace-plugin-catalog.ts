/**
 * Remote marketplace plugin catalog helpers and reactive store.
 *
 * Runtime plugin listings are fetched from `window.crewbot.plugins.listCatalog()` (backed by the
 * remote `school-catalog/plugins.json` service) rather than compiled statically into the renderer.
 */

import type { MarketplaceCatalogPlugin, McpServerConfig } from "@crewbot/contracts/ipc";
import type { MarketplacePluginApp, MarketplacePluginDetail } from "@crewbot/ui/features/settings/marketplace-plugins";
import { createEffect, createSignal } from "solid-js";
import { skillsPort } from "../../skills-port";

/**
 * The configuration an app installs as. The catalog states the name and how the server is reached -
 * an address, or a command and its words; the rest of the record and `enabled` are made here rather
 * than stored as catalog data that could disagree with `normalizeMcpConfig`.
 *
 * A credential is never among them. What a server asks for is declared in `server.auth`, and the
 * value is typed by the user in the connect dialog, which hands back the configuration that
 * connected.
 *
 * The id is empty, which is what the store reads as "new". An id it does not hold is an edit of a
 * row that is gone, and the save is refused.
 */
export function createPluginAppConfig(app: MarketplacePluginApp): McpServerConfig {
  return {
    id: "",
    name: app.server.name,
    transport: app.server.transport,
    enabled: true,
    command: app.server.transport === "stdio" ? app.server.command : "",
    args: app.server.transport === "stdio" ? [...app.server.args] : [],
    env: app.server.transport === "stdio" ? (app.server.env ?? []).map((pair) => ({ ...pair })) : [],
    envPassthrough: [],
    workingDirectory: "",
    url: app.server.transport === "http" ? app.server.url : "",
    headers: app.server.transport === "http" ? (app.server.headers ?? []).map((pair) => ({ ...pair })) : [],
  };
}

/** Empty fallback kept only so legacy imports fail safe while remote `plugins.json` loads dynamically. */
export const MARKETPLACE_PLUGINS: readonly MarketplacePluginDetail[] = [];

const [catalogPlugins, setCatalogPlugins] = createSignal<readonly MarketplaceCatalogPlugin[]>([]);
let loadedCatalog = false;
let catalogRequestSeq = 0;
let inflightCatalog: Promise<readonly MarketplaceCatalogPlugin[]> | null = null;

/**
 * Fetch the remote plugin catalog from Electron IPC (`window.crewbot.plugins.listCatalog`) and
 * publish it reactively to subscribers. When `force` is true, bypasses cached state and starts a
 * fresh request even if `loadedCatalog` is already true.
 */
export async function loadCatalogPlugins(force = false): Promise<readonly MarketplaceCatalogPlugin[]> {
  if (loadedCatalog && !force) return catalogPlugins();
  if (inflightCatalog && !force) return inflightCatalog;
  const loader = typeof window !== "undefined" ? skillsPort()?.plugins?.listCatalog : undefined;
  if (!loader) return catalogPlugins();
  const seq = ++catalogRequestSeq;
  const promise = loader()
    .then((items) => {
      if (seq === catalogRequestSeq) {
        loadedCatalog = true;
        setCatalogPlugins(items);
      }
      return catalogPlugins();
    })
    .catch(() => catalogPlugins())
    .finally(() => {
      if (inflightCatalog === promise) {
        inflightCatalog = null;
      }
    });
  inflightCatalog = promise;
  return promise;
}

/** Force-reloads `plugins.json` from the main process regardless of prior load state. */
export function refreshCatalogPlugins(): Promise<readonly MarketplaceCatalogPlugin[]> {
  return loadCatalogPlugins(true);
}

export { catalogPlugins };

/** Reactive accessor that triggers loading remote `plugins.json` when mounted or when `when()` becomes true. */
export function useCatalogPlugins(when?: () => boolean): () => readonly MarketplaceCatalogPlugin[] {
  createEffect(
    () => (when ? when() : true),
    (active) => {
      if (active) void loadCatalogPlugins();
    },
  );
  return catalogPlugins;
}
