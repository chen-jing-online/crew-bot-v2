import { join } from "node:path";
import type { McpServerConfig } from "@crewbot/contracts/ipc";

/** The server one catalog plugin installs, as the plugin catalog states it. */
export interface CatalogPluginServer {
  slug: string;
  name: string;
  transport: "http" | "stdio";
  url: string;
  command: string;
  args: string[];
  /** The listing's steps to start a server that runs on this computer, such as Figma's. */
  setupSteps: string[];
}

/**
 * The catalog slug of a configured server, or `null` for the user's own server.
 */
export function catalogPluginSlug(
  config: McpServerConfig,
  servers: readonly CatalogPluginServer[],
  homeDirectory: string,
): string | null {
  for (const server of servers) {
    if (config.name !== server.name || config.transport !== server.transport) continue;
    if (
      server.transport === "http"
        ? isListingAddress(config.url, server.url)
        : isListingCommand(config, server, homeDirectory)
    ) {
      return server.slug;
    }
  }
  return null;
}

function isListingAddress(configured: string, listed: string): boolean {
  if (configured === listed) return true;
  try {
    const url = new URL(configured);
    const listing = new URL(listed);
    return (
      url.protocol === "https:" &&
      listing.protocol === "https:" &&
      (url.hostname === listing.hostname || url.hostname.endsWith(`.${listing.hostname}`))
    );
  } catch {
    return false;
  }
}

function isListingCommand(config: McpServerConfig, server: CatalogPluginServer, homeDirectory: string): boolean {
  const command = server.command.startsWith("~/") ? join(homeDirectory, server.command.slice(2)) : server.command;
  return (
    (config.command === server.command || config.command === command) &&
    config.args.length === server.args.length &&
    config.args.every((arg, index) => arg === server.args[index])
  );
}
