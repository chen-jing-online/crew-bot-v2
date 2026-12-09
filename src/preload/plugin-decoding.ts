import type { McpKeyValue } from "@crewbot/contracts/ipc";
import {
  isSkillCategory,
  type MarketplaceCatalogPlugin,
  type MarketplaceCatalogPluginApp,
  type MarketplaceCatalogPluginPrompt,
  type MarketplaceCatalogPluginServer,
  type MarketplaceCatalogPluginSkill,
} from "@crewbot/contracts/ipc";
import { decodeRecord, nullableString, requiredBoolean, requiredString } from "@crewbot/contracts/ipc-decoding";
import type { McpAuth, McpAuthField, McpConnectFlow } from "@crewbot/contracts/mcp-connect-flows";
import { isBoolean, isNumber, isString } from "@crewbot/contracts/runtime-values";

function decodeAuthField(value: unknown): McpAuthField {
  const item = decodeRecord(value, "MCP auth field");
  return {
    id: requiredString(item, "id"),
    label: requiredString(item, "label"),
    ...(isBoolean(item.url) ? { url: item.url } : {}),
    ...(isString(item.header) ? { header: item.header } : {}),
    ...(isString(item.env) ? { env: item.env } : {}),
    ...(isString(item.prefix) ? { prefix: item.prefix } : {}),
    ...(isString(item.placeholder) ? { placeholder: item.placeholder } : {}),
    ...(isString(item.hint) ? { hint: item.hint } : {}),
    ...(isBoolean(item.optional) ? { optional: item.optional } : {}),
  };
}

function decodeConnectFlow(value: unknown): McpConnectFlow {
  const item = decodeRecord(value, "MCP connect flow");
  const id = requiredString(item, "id");
  const label = requiredString(item, "label");
  if (item.kind === "link") {
    return { id, label, kind: "link" };
  }
  if (item.kind === "key") {
    if (!Array.isArray(item.fields)) throw new Error("Invalid MCP key flow fields.");
    return {
      id,
      label,
      kind: "key",
      fields: item.fields.map(decodeAuthField),
      ...(item.docsUrl === null || isString(item.docsUrl) ? { docsUrl: item.docsUrl } : {}),
      ...(isString(item.docsLabel) ? { docsLabel: item.docsLabel } : {}),
    };
  }
  if (item.kind === "local") {
    if (!Array.isArray(item.steps) || !item.steps.every(isString)) {
      throw new Error("Invalid MCP local flow steps.");
    }
    return {
      id,
      label,
      kind: "local",
      steps: item.steps,
      ...(isString(item.note) ? { note: item.note } : {}),
      ...(item.docsUrl === null || isString(item.docsUrl) ? { docsUrl: item.docsUrl } : {}),
      ...(isString(item.docsLabel) ? { docsLabel: item.docsLabel } : {}),
    };
  }
  throw new Error("Invalid MCP connect flow kind.");
}

function decodeMcpAuth(value: unknown): McpAuth | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Array.isArray(value)) throw new Error("Invalid MCP auth flows.");
  return value.map(decodeConnectFlow);
}

function decodeKeyValues(value: unknown, label: string): McpKeyValue[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error(`Invalid plugin server ${label}.`);
  if (value.length === 0) return undefined;
  return value.map((entry) => {
    const pair = decodeRecord(entry, `plugin server ${label}`);
    return { key: requiredString(pair, "key"), value: requiredString(pair, "value") };
  });
}

function decodePluginServer(value: unknown): MarketplaceCatalogPluginServer {
  const item = decodeRecord(value, "plugin server");
  const name = requiredString(item, "name");
  const auth = decodeMcpAuth(item.auth);
  if (item.transport === "http") {
    const headers = decodeKeyValues(item.headers, "headers");
    const earlierUrls =
      Array.isArray(item.earlierUrls) && item.earlierUrls.every(isString) ? item.earlierUrls : undefined;
    return {
      name,
      ...(auth !== undefined ? { auth } : {}),
      transport: "http",
      url: requiredString(item, "url"),
      ...(earlierUrls ? { earlierUrls } : {}),
      ...(headers ? { headers } : {}),
    };
  }
  if (item.transport === "stdio") {
    if (!Array.isArray(item.args) || !item.args.every(isString)) {
      throw new Error("Invalid stdio server args.");
    }
    const env = decodeKeyValues(item.env, "env");
    return {
      name,
      ...(auth !== undefined ? { auth } : {}),
      transport: "stdio",
      command: requiredString(item, "command"),
      args: item.args,
      ...(env ? { env } : {}),
    };
  }
  throw new Error("Invalid plugin server transport.");
}

function decodePluginApp(value: unknown): MarketplaceCatalogPluginApp {
  const item = decodeRecord(value, "plugin app");
  return {
    id: requiredString(item, "id"),
    name: requiredString(item, "name"),
    description: requiredString(item, "description"),
    iconUrl: item.iconUrl === undefined ? null : nullableString(item, "iconUrl"),
    server: decodePluginServer(item.server),
  };
}

function decodePluginPrompt(value: unknown): MarketplaceCatalogPluginPrompt {
  const item = decodeRecord(value, "plugin prompt");
  return {
    id: requiredString(item, "id"),
    text: requiredString(item, "text"),
  };
}

function decodePluginSkill(value: unknown): MarketplaceCatalogPluginSkill {
  const item = decodeRecord(value, "plugin skill");
  return {
    id: requiredString(item, "id"),
    versionId: requiredString(item, "versionId"),
    slug: requiredString(item, "slug"),
    description: requiredString(item, "description"),
  };
}

export function decodeCatalogPlugin(value: unknown): MarketplaceCatalogPlugin {
  const item = decodeRecord(value, "catalog plugin");
  if (!isSkillCategory(item.category)) throw new Error("Invalid catalog plugin category.");
  if (!Array.isArray(item.prompts)) throw new Error("Invalid catalog plugin prompts.");
  if (!Array.isArray(item.apps)) throw new Error("Invalid catalog plugin apps.");
  if (!Array.isArray(item.skills)) throw new Error("Invalid catalog plugin skills.");
  return {
    id: requiredString(item, "id"),
    slug: requiredString(item, "slug"),
    name: requiredString(item, "name"),
    tagline: requiredString(item, "tagline"),
    description: requiredString(item, "description"),
    category: item.category,
    creatorName: requiredString(item, "creatorName"),
    creatorAvatarUrl: item.creatorAvatarUrl === undefined ? null : nullableString(item, "creatorAvatarUrl"),
    iconUrl: item.iconUrl === undefined ? null : nullableString(item, "iconUrl"),
    version: isString(item.version) ? item.version : String(item.version ?? "1"),
    installs: isNumber(item.installs) ? item.installs : 0,
    featured: requiredBoolean(item, "featured"),
    updatedAt: requiredString(item, "updatedAt"),
    shareUrl: requiredString(item, "shareUrl"),
    prompts: item.prompts.map(decodePluginPrompt),
    apps: item.apps.map(decodePluginApp),
    skills: item.skills.map(decodePluginSkill),
    websiteUrl: item.websiteUrl === undefined ? null : nullableString(item, "websiteUrl"),
    privacyPolicyUrl: item.privacyPolicyUrl === undefined ? null : nullableString(item, "privacyPolicyUrl"),
    termsUrl: item.termsUrl === undefined ? null : nullableString(item, "termsUrl"),
    ...(isNumber(item.stars) ? { stars: item.stars } : {}),
    ...(isString(item.repository) ? { repository: item.repository } : {}),
  };
}

export function decodeCatalogPlugins(value: unknown): MarketplaceCatalogPlugin[] {
  if (!Array.isArray(value)) throw new Error("Invalid catalog plugin list.");
  return value.map(decodeCatalogPlugin);
}
