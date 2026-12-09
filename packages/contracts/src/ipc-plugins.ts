import type { MacAutomationTarget } from "./ipc-app-auth";
import type { McpKeyValue, McpTransport } from "./ipc-mcp-servers";
import type { SkillCategory } from "./ipc-skills";
import type { McpAuth } from "./mcp-connect-flows";

export interface MarketplaceCatalogPluginPrompt {
  id: string;
  text: string;
}

export type MarketplaceCatalogPluginServer = {
  name: string;
  auth?: McpAuth | null;
} & (
  | {
      transport: Extract<McpTransport, "http">;
      url: string;
      earlierUrls?: readonly string[];
      /** Fixed headers the server always needs, such as a version header. A typed credential of the same name wins. */
      headers?: readonly McpKeyValue[];
    }
  | {
      transport: Extract<McpTransport, "stdio">;
      command: string;
      args: string[];
      /** Fixed environment values, such as a mail provider's host. A typed credential of the same name wins. */
      env?: readonly McpKeyValue[];
    }
);

export interface MarketplaceCatalogPluginApp {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  server: MarketplaceCatalogPluginServer;
  macAutomation?: readonly MacAutomationTarget[];
}

export interface MarketplaceCatalogPluginSkill {
  id: string;
  versionId: string;
  slug: string;
  description: string;
}

export interface MarketplaceCatalogPlugin {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  category: SkillCategory;
  creatorName: string;
  creatorAvatarUrl?: string | null;
  iconUrl: string | null;
  version: string;
  installs: number;
  featured: boolean;
  updatedAt: string;
  shareUrl: string;
  prompts: MarketplaceCatalogPluginPrompt[];
  apps: MarketplaceCatalogPluginApp[];
  skills: MarketplaceCatalogPluginSkill[];
  websiteUrl: string | null;
  privacyPolicyUrl: string | null;
  termsUrl: string | null;
  stars?: number;
  repository?: string;
}
