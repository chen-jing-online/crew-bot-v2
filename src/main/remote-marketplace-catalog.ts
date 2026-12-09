import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { BRAND_PUBLIC_URLS } from "@crewbot/contracts/brand";
import type { McpKeyValue } from "@crewbot/contracts/ipc";
import {
  type AvatarHue,
  isAvatarHue,
  isSkillCategory,
  MARKETPLACE_SKILL_KINDS,
  MARKETPLACE_SKILL_SECTIONS,
  type MarketplaceAgentDetail,
  type MarketplaceAgentQuery,
  type MarketplaceAgentRoutine,
  type MarketplaceAgentSkill,
  type MarketplaceAgentSummary,
  type MarketplaceCatalogPlugin,
  type MarketplaceCatalogPluginApp,
  type MarketplaceCatalogPluginPrompt,
  type MarketplaceCatalogPluginServer,
  type MarketplaceCatalogPluginSkill,
  type MarketplaceCatalogRefreshResult,
  type MarketplaceSkillDetail,
  type MarketplaceSkillKind,
  type MarketplaceSkillPackChild,
  type MarketplaceSkillQuery,
  type MarketplaceSkillSection,
  type MarketplaceSkillSummary,
  type SkillCategory,
} from "@crewbot/contracts/ipc";
import type { McpAuth } from "@crewbot/contracts/mcp-connect-flows";
import { type DynamicRecord, isDynamicRecord, isOneOf } from "@crewbot/contracts/runtime-values";
import { createCrewBotLogger } from "@crewbot/logging";
import { Effect } from "effect";
import { app } from "electron";
import { unzipSync } from "fflate";
import type { CatalogPluginServer } from "./catalog-plugin-servers";
import type { LocalMarketplaceCatalog } from "./local-marketplace-catalog";
import { inspectArchive } from "./skill-package";

const logger = createCrewBotLogger("remote-marketplace-catalog");

export const DEFAULT_SCHOOL_CATALOG_BASE_URL =
  "https://raw.githubusercontent.com/zzyxiangnian-star/school-catalog/main";

export const DEFAULT_SCHOOL_CATALOG_FALLBACK_BASES = [
  "https://cdn.jsdelivr.net/gh/zzyxiangnian-star/school-catalog@main",
  "https://gh-proxy.org/https://raw.githubusercontent.com/zzyxiangnian-star/school-catalog/main",
] as const;

const DEFAULT_HEAD_PROBE_URL = "https://api.github.com/repos/zzyxiangnian-star/school-catalog/commits/main";
const DEFAULT_HEAD_TIMEOUT_MS = 4_000;
const SHA_PATTERN = /^[0-9a-f]{40}$/iu;
const HEAD_META_FILE = "catalog-head.meta.json";

const DEFAULT_CACHE_TTL_MS = 30 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_UPDATED_AT = "2026-01-01T00:00:00.000Z";
const DEFAULT_CREATOR_NAME = "school";
const ICON_FETCH_CONCURRENCY = 10;

interface CacheMeta {
  etag?: string;
  fetchedAt: number;
  sourceUrl: string;
  commitSha?: string;
}

interface HeadMeta {
  commitSha: string;
  etag?: string;
  checkedAt: number;
}

interface RawSkillEntry {
  id: string;
  versionId: string;
  slug: string;
  name: string;
  description: string;
  category: SkillCategory;
  icon: string | null;
  bundle: string;
  bundleSha256: string;
  version: number;
  featured: boolean;
  verified: boolean;
  installs: number;
  files: string[];
  creatorName: string;
  creatorAvatarUrl: string | null;
  updatedAt: string;
  section?: MarketplaceSkillSection;
  tagline?: string;
  stars?: number;
  kind?: MarketplaceSkillKind;
  childCount?: number;
  repository?: string;
  packChildren?: MarketplaceSkillPackChild[];
  examplePrompt?: string;
  cardUrl?: string | null;
}

interface RawAgentEntry {
  id: string;
  versionId: string;
  slug: string;
  name: string;
  title: string;
  description: string;
  category?: SkillCategory;
  creatorName: string;
  creatorAvatarUrl: string | null;
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarUrl: string | null;
  version: number;
  installs: number;
  featured: boolean;
  verified: boolean;
  skills: MarketplaceAgentSkill[];
  routines: MarketplaceAgentRoutine[];
  updatedAt: string;
  cardUrl?: string | null;
}

export type CatalogFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface RemoteMarketplaceCatalogOptions {
  /** Override base URL list (first succeeds wins, remaining act as mirrors). */
  baseUrls?: readonly string[];
  /** Override persistent disk cache directory. Defaults to userData/school-catalog-cache. */
  cacheDir?: string;
  /** Override bundled plugin-catalog directory used to backfill missing official plugin icons. */
  bundledPluginCatalogDir?: string;
  /** Custom fetch implementation for tests. */
  fetchImpl?: CatalogFetch;
  /** Manifest cache freshness TTL in milliseconds. Default: 5 minutes. */
  ttlMs?: number;
  /** Per-request HTTP timeout in milliseconds. Default: 15s. */
  requestTimeoutMs?: number;
}

export interface RemoteMarketplaceCatalog extends LocalMarketplaceCatalog {
  loadPlugins(): Promise<MarketplaceCatalogPlugin[]>;
  loadPluginServers(): Promise<CatalogPluginServer[]>;
  refresh(): Promise<MarketplaceCatalogRefreshResult>;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, "");
}

export function resolveRemoteCatalogBaseUrls(override?: readonly string[] | string): string[] {
  const candidates: string[] = [];
  if (typeof override === "string") {
    const clean = normalizeBaseUrl(override);
    if (clean) candidates.push(clean);
  } else if (Array.isArray(override) && override.length > 0) {
    for (const item of override) {
      const clean = normalizeBaseUrl(item);
      if (clean) candidates.push(clean);
    }
  } else {
    const envUrl = process.env.SCHOOL_CATALOG_BASE_URL;
    if (typeof envUrl === "string" && envUrl.trim().length > 0) {
      candidates.push(normalizeBaseUrl(envUrl));
    }
    candidates.push(DEFAULT_SCHOOL_CATALOG_BASE_URL, ...DEFAULT_SCHOOL_CATALOG_FALLBACK_BASES);
  }
  return Array.from(new Set(candidates));
}

function defaultCacheDirectory(): string {
  try {
    return join(app.getPath("userData"), "school-catalog-cache");
  } catch {
    return join(tmpdir(), "school-catalog-cache");
  }
}

const BUNDLED_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u;
const BUNDLED_VERSION_PATTERN = /^[\w.-]+$/u;

interface BundledPluginIcons {
  readonly iconUrl: string | null;
  readonly appIcons: ReadonlyMap<string, string>;
}

function defaultBundledPluginCatalogDirectory(): string {
  try {
    if (app.isPackaged) {
      return resolve(process.resourcesPath, "plugin-catalog");
    }
  } catch {
    // Standalone tests run outside packaged Electron; fall back to repository resources.
  }
  return resolve(__dirname, "../../resources/plugin-catalog");
}

async function readBundledPluginIcons(rootDir: string): Promise<ReadonlyMap<string, BundledPluginIcons>> {
  const icons = new Map<string, BundledPluginIcons>();
  try {
    const rawCatalog = JSON.parse(await readFile(join(rootDir, "catalog.json"), "utf8"));
    if (!isRecord(rawCatalog) || !Array.isArray(rawCatalog.plugins)) return icons;
    await Promise.all(
      rawCatalog.plugins.map(async (entry) => {
        if (!isRecord(entry)) return;
        const slug = stringOrUndefined(entry.slug);
        const version = stringOrUndefined(entry.version) ?? "1.0.0";
        if (!slug || !BUNDLED_SLUG_PATTERN.test(slug) || !BUNDLED_VERSION_PATTERN.test(version)) return;
        try {
          const detailPath = join(rootDir, slug, `${version}.json`);
          const detail = JSON.parse(await readFile(detailPath, "utf8"));
          if (!isRecord(detail)) return;
          const iconUrl = nullableString(detail.iconUrl);
          const appIcons = new Map<string, string>();
          if (Array.isArray(detail.apps)) {
            for (const rawApp of detail.apps) {
              if (!isRecord(rawApp)) continue;
              const appId = stringOrUndefined(rawApp.id);
              const appIconUrl = nullableString(rawApp.iconUrl);
              if (appId && appIconUrl) appIcons.set(appId, appIconUrl);
            }
          }
          if (iconUrl || appIcons.size > 0) {
            icons.set(slug, { iconUrl, appIcons });
          }
        } catch {
          // Skip missing or unreadable plugin snapshot entries silently.
        }
      }),
    );
  } catch {
    // Bundled catalog is an optional fallback for missing remote icons.
  }
  return icons;
}

function backfillMissingPluginIcons(
  plugins: readonly MarketplaceCatalogPlugin[],
  bundledIcons: ReadonlyMap<string, BundledPluginIcons>,
): MarketplaceCatalogPlugin[] {
  if (bundledIcons.size === 0) return [...plugins];
  return plugins.map((plugin) => {
    const bundled = bundledIcons.get(plugin.slug);
    if (!bundled) return plugin;
    const iconUrl = plugin.iconUrl ?? bundled.iconUrl;
    const apps = plugin.apps.map((appEntry) => {
      if (appEntry.iconUrl !== null) return appEntry;
      const fallback = bundled.appIcons.get(appEntry.id) ?? bundled.iconUrl;
      return fallback ? { ...appEntry, iconUrl: fallback } : appEntry;
    });
    return { ...plugin, iconUrl, apps };
  });
}

function resolveRemoteCreatorName(creatorName: unknown): string {
  if (typeof creatorName === "string" && creatorName.trim().length > 0) {
    return creatorName.trim();
  }
  return DEFAULT_CREATOR_NAME;
}

function assertSafeRelativeAssetPath(relPath: string): string {
  const normalized = relPath.replace(/\\/gu, "/").replace(/^\/+/u, "");
  if (!normalized || normalized.includes("..") || normalized.startsWith("/") || /^[a-zA-Z]:/u.test(normalized)) {
    throw new Error(`Unsafe catalog asset path: ${relPath}`);
  }
  return normalized;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").toLowerCase();
}

function isRecord(value: unknown): value is DynamicRecord {
  return isDynamicRecord(value);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function finiteNumberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function stripFrontmatter(markdown: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/u.exec(markdown);
  return (match?.[1] ?? markdown).trim();
}

function extractArchiveDetails(
  bytes: Uint8Array,
  expectedSlug: string,
): { instructions: string; extractedPackChildren?: MarketplaceSkillPackChild[] } {
  const unpacked = unzipSync(bytes);
  let rootSkillContent = "";
  const children: MarketplaceSkillPackChild[] = [];

  const entries = Object.entries(unpacked).sort(([a], [b]) => a.localeCompare(b));
  for (const [entryPath, data] of entries) {
    const cleanPath = entryPath.replace(/\\/gu, "/").replace(/^\/+/u, "");
    const stripped = cleanPath.startsWith(`${expectedSlug}/`) ? cleanPath.slice(expectedSlug.length + 1) : cleanPath;

    if (stripped.toLowerCase() === "skill.md") {
      rootSkillContent = Buffer.from(data).toString("utf8");
      continue;
    }

    const childMatch = /^skills\/([^/]+)\/skill\.md$/iu.exec(stripped);
    const childSlug = childMatch?.[1];
    if (childSlug) {
      const text = Buffer.from(data).toString("utf8");
      const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
      let childName = childSlug;
      let childDescription = "";
      const frontmatterBody = fmMatch?.[1];
      if (frontmatterBody) {
        const nameLine = /^name:\s*["']?(.+?)["']?\s*$/mu.exec(frontmatterBody);
        const descLine = /^description:\s*["']?(.+?)["']?\s*$/mu.exec(frontmatterBody);
        if (nameLine?.[1]) childName = nameLine[1].trim();
        if (descLine?.[1]) childDescription = descLine[1].trim();
      }
      if (!childDescription) {
        childDescription =
          stripFrontmatter(text)
            .split(/\r?\n/u)
            .find((line) => line.trim().length > 0) ?? "";
      }
      children.push({ slug: childSlug, name: childName, description: childDescription });
    }
  }

  return {
    instructions: rootSkillContent ? stripFrontmatter(rootSkillContent) : "",
    ...(children.length > 0 ? { extractedPackChildren: children } : {}),
  };
}

function parseCatalogEntries(raw: unknown): RawSkillEntry[] {
  if (!isRecord(raw) || !Array.isArray(raw.skills)) {
    throw new Error("Invalid remote catalog.json payload: missing skills array.");
  }
  const result: RawSkillEntry[] = [];
  for (const item of raw.skills) {
    if (!isRecord(item)) continue;
    const id = stringOrUndefined(item.id);
    const slug = stringOrUndefined(item.slug);
    const name = stringOrUndefined(item.name);
    const bundle = stringOrUndefined(item.bundle);
    const bundleSha256 = stringOrUndefined(item.bundleSha256);
    if (!id || !slug || !name || !bundle || !bundleSha256) continue;

    const category: SkillCategory = isSkillCategory(item.category) ? item.category : "other";
    const stars = finiteNumberOrUndefined(item.stars);
    const installs = finiteNumberOrUndefined(item.installs) ?? stars ?? 0;
    const section = isOneOf(MARKETPLACE_SKILL_SECTIONS, item.section) ? item.section : undefined;
    const kind = isOneOf(MARKETPLACE_SKILL_KINDS, item.kind) ? item.kind : undefined;
    const childCount = finiteNumberOrUndefined(item.childCount);
    const sourceRepo = isRecord(item.source) ? stringOrUndefined(item.source.repository) : undefined;
    const repository = stringOrUndefined(item.repository) ?? sourceRepo;
    const tagline = stringOrUndefined(item.tagline);
    const files = Array.isArray(item.files) ? item.files.filter((f): f is string => typeof f === "string") : [];
    const packChildren = Array.isArray(item.packChildren)
      ? item.packChildren.flatMap((child): MarketplaceSkillPackChild[] => {
          if (!isRecord(child)) return [];
          const { slug: childSlug, name: childName, description: childDescription } = child;
          return typeof childSlug === "string" && typeof childName === "string" && typeof childDescription === "string"
            ? [{ slug: childSlug, name: childName, description: childDescription }]
            : [];
        })
      : undefined;

    result.push({
      id,
      versionId: stringOrUndefined(item.versionId) ?? `${id}-v${finiteNumberOrUndefined(item.version) ?? 1}`,
      slug,
      name,
      description: typeof item.description === "string" ? item.description : (tagline ?? ""),
      category,
      icon: nullableString(item.icon),
      bundle,
      bundleSha256: bundleSha256.toLowerCase(),
      version: finiteNumberOrUndefined(item.version) ?? 1,
      featured: Boolean(item.featured),
      verified: Boolean(item.verified),
      installs,
      files,
      creatorName: resolveRemoteCreatorName(item.creatorName),
      creatorAvatarUrl: nullableString(item.creatorAvatarUrl),
      updatedAt: stringOrUndefined(item.updatedAt) ?? DEFAULT_UPDATED_AT,
      ...(section ? { section } : {}),
      ...(tagline ? { tagline } : {}),
      ...(stars !== undefined ? { stars } : {}),
      ...(kind ? { kind } : {}),
      ...(childCount !== undefined ? { childCount } : {}),
      ...(repository ? { repository } : {}),
      ...(packChildren && packChildren.length > 0 ? { packChildren } : {}),
      ...(typeof item.examplePrompt === "string" ? { examplePrompt: item.examplePrompt } : {}),
      ...(item.cardUrl === null || typeof item.cardUrl === "string" ? { cardUrl: item.cardUrl } : {}),
    });
  }
  return result;
}

function parseAgentEntries(raw: unknown): RawAgentEntry[] {
  if (!isRecord(raw) || !Array.isArray(raw.agents)) {
    throw new Error("Invalid remote agents.json payload: missing agents array.");
  }
  const result: RawAgentEntry[] = [];
  for (const item of raw.agents) {
    if (!isRecord(item)) continue;
    const id = stringOrUndefined(item.id);
    const name = stringOrUndefined(item.name);
    if (!id || !name) continue;
    const slug = stringOrUndefined(item.slug) ?? id;
    const stars = finiteNumberOrUndefined(item.stars);
    const installs = finiteNumberOrUndefined(item.installs) ?? stars ?? 0;
    const avatarSeed = stringOrUndefined(item.avatarSeed) ?? slug;
    const avatarHue: AvatarHue | null = isAvatarHue(item.avatarHue) ? item.avatarHue : null;
    const skills: MarketplaceAgentSkill[] = Array.isArray(item.skills)
      ? item.skills.flatMap((s): MarketplaceAgentSkill[] => {
          if (!isRecord(s)) return [];
          const { slug: skillSlug, name: skillName } = s;
          if (typeof skillSlug !== "string" || typeof skillName !== "string") return [];
          return [
            {
              skillId: stringOrUndefined(s.skillId) ?? `school-skill-${skillSlug}`,
              versionId: stringOrUndefined(s.versionId) ?? `${skillSlug}-v1`,
              slug: skillSlug,
              name: skillName,
              version: finiteNumberOrUndefined(s.version) ?? 1,
            },
          ];
        })
      : [];
    const routines: MarketplaceAgentRoutine[] = Array.isArray(item.routines) ? item.routines : [];

    result.push({
      id,
      versionId: stringOrUndefined(item.versionId) ?? `${id}-v${finiteNumberOrUndefined(item.version) ?? 1}`,
      slug,
      name,
      title: typeof item.title === "string" ? item.title : "",
      description: typeof item.description === "string" ? item.description : "",
      ...(isSkillCategory(item.category) ? { category: item.category } : {}),
      creatorName: resolveRemoteCreatorName(item.creatorName),
      creatorAvatarUrl: nullableString(item.creatorAvatarUrl),
      avatarSeed,
      avatarHue,
      avatarUrl: nullableString(item.avatarUrl),
      version: finiteNumberOrUndefined(item.version) ?? 1,
      installs,
      featured: Boolean(item.featured),
      verified: Boolean(item.verified),
      skills,
      routines,
      updatedAt: stringOrUndefined(item.updatedAt) ?? DEFAULT_UPDATED_AT,
      ...(item.cardUrl === null || typeof item.cardUrl === "string" ? { cardUrl: item.cardUrl } : {}),
    });
  }
  return result;
}

function keyValuesOrUndefined(raw: unknown): McpKeyValue[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const pairs = raw.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const key = stringOrUndefined(entry.key);
    return key && typeof entry.value === "string" ? [{ key, value: entry.value }] : [];
  });
  return pairs.length > 0 ? pairs : undefined;
}

function normalizePluginServer(raw: unknown): MarketplaceCatalogPluginServer | null {
  if (!isRecord(raw)) return null;
  const name = stringOrUndefined(raw.name);
  if (!name) return null;
  const auth: McpAuth | null | undefined = Array.isArray(raw.auth) ? raw.auth : raw.auth === null ? null : undefined;
  if (raw.transport === "http") {
    const url = stringOrUndefined(raw.url);
    if (!url) return null;
    const headers = keyValuesOrUndefined(raw.headers);
    const earlierUrls = Array.isArray(raw.earlierUrls)
      ? raw.earlierUrls.filter((u): u is string => typeof u === "string")
      : undefined;
    return {
      name,
      ...(auth !== undefined ? { auth } : {}),
      transport: "http",
      url,
      ...(earlierUrls && earlierUrls.length > 0 ? { earlierUrls } : {}),
      ...(headers ? { headers } : {}),
    };
  }
  if (raw.transport === "stdio") {
    const command = stringOrUndefined(raw.command);
    if (!command) return null;
    const args = Array.isArray(raw.args) ? raw.args.filter((a): a is string => typeof a === "string") : [];
    const env = keyValuesOrUndefined(raw.env);
    return {
      name,
      ...(auth !== undefined ? { auth } : {}),
      transport: "stdio",
      command,
      args,
      ...(env ? { env } : {}),
    };
  }
  return null;
}

export function parsePluginEntries(raw: unknown): MarketplaceCatalogPlugin[] {
  if (!isRecord(raw) || !Array.isArray(raw.plugins)) {
    throw new Error("Invalid remote plugins.json payload: missing plugins array.");
  }
  const plugins: MarketplaceCatalogPlugin[] = [];
  for (const item of raw.plugins) {
    if (!isRecord(item)) continue;
    const slug = stringOrUndefined(item.slug);
    const name = stringOrUndefined(item.name);
    if (!slug || !name) continue;
    const id = stringOrUndefined(item.id) ?? `plugin-${slug}`;
    const stars = finiteNumberOrUndefined(item.stars);
    const repository = stringOrUndefined(item.repository);
    const tagline = typeof item.tagline === "string" ? item.tagline : "";
    const description = typeof item.description === "string" ? item.description : tagline;
    const category: SkillCategory = isSkillCategory(item.category) ? item.category : "other";
    const apps: MarketplaceCatalogPluginApp[] = Array.isArray(item.apps)
      ? item.apps.flatMap((rawApp): MarketplaceCatalogPluginApp[] => {
          if (!isRecord(rawApp)) return [];
          const appId = stringOrUndefined(rawApp.id);
          const appName = stringOrUndefined(rawApp.name);
          const server = normalizePluginServer(rawApp.server);
          if (!appId || !appName || !server) return [];
          return [
            {
              id: appId,
              name: appName,
              description: typeof rawApp.description === "string" ? rawApp.description : "",
              iconUrl: nullableString(rawApp.iconUrl),
              server,
            },
          ];
        })
      : [];
    const prompts: MarketplaceCatalogPluginPrompt[] = Array.isArray(item.prompts)
      ? item.prompts.flatMap((p): MarketplaceCatalogPluginPrompt[] => {
          if (!isRecord(p)) return [];
          const { id: promptId, text } = p;
          return typeof promptId === "string" && typeof text === "string" ? [{ id: promptId, text }] : [];
        })
      : [];
    const skills: MarketplaceCatalogPluginSkill[] = Array.isArray(item.skills)
      ? item.skills.flatMap((s): MarketplaceCatalogPluginSkill[] => {
          if (!isRecord(s)) return [];
          const { id: skillId, versionId, slug: skillSlug, description } = s;
          return typeof skillId === "string" &&
            typeof versionId === "string" &&
            typeof skillSlug === "string" &&
            typeof description === "string"
            ? [{ id: skillId, versionId, slug: skillSlug, description }]
            : [];
        })
      : [];

    const websiteOrigin = BRAND_PUBLIC_URLS.website?.replace(/\/+$/u, "") ?? "";
    const shareUrl =
      stringOrUndefined(item.shareUrl) ?? (websiteOrigin ? `${websiteOrigin}/plugins/${encodeURIComponent(slug)}` : "");

    plugins.push({
      id,
      slug,
      name,
      tagline: tagline || description,
      description,
      category,
      creatorName: resolveRemoteCreatorName(item.creatorName),
      creatorAvatarUrl: nullableString(item.creatorAvatarUrl),
      iconUrl: nullableString(item.iconUrl),
      version: typeof item.version === "string" ? item.version : String(item.version ?? "1.0.0"),
      installs: finiteNumberOrUndefined(item.installs) ?? stars ?? 0,
      featured: Boolean(item.featured),
      updatedAt: stringOrUndefined(item.updatedAt) ?? DEFAULT_UPDATED_AT,
      shareUrl,
      prompts,
      apps,
      skills,
      websiteUrl: nullableString(item.websiteUrl) ?? repository ?? null,
      privacyPolicyUrl: nullableString(item.privacyPolicyUrl),
      termsUrl: nullableString(item.termsUrl),
      ...(stars !== undefined ? { stars } : {}),
      ...(repository ? { repository } : {}),
    });
  }
  return plugins;
}

export function toCatalogPluginServers(plugins: readonly MarketplaceCatalogPlugin[]): CatalogPluginServer[] {
  const servers: CatalogPluginServer[] = [];
  for (const plugin of plugins) {
    for (const appEntry of plugin.apps) {
      if (appEntry.server.transport === "stdio") {
        servers.push({
          slug: plugin.slug,
          name: appEntry.server.name,
          transport: "stdio",
          url: "",
          command: appEntry.server.command,
          args: [...appEntry.server.args],
          setupSteps: [],
        });
      } else {
        servers.push({
          slug: plugin.slug,
          name: appEntry.server.name,
          transport: "http",
          url: appEntry.server.url,
          command: "",
          args: [],
          setupSteps: [],
        });
      }
    }
  }
  return servers;
}

function windowOf<T>(items: readonly T[], cursor: string | undefined, limitInput: number | undefined) {
  const limit = Math.max(1, Math.min(limitInput ?? 50, 200));
  const parsed = cursor ? Number.parseInt(cursor, 10) : 0;
  const start = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  const slice = items.slice(start, start + limit);
  const next = start + slice.length < items.length ? String(start + slice.length) : null;
  return { slice, nextCursor: next };
}

function filterSkills(items: readonly RawSkillEntry[], query: MarketplaceSkillQuery): RawSkillEntry[] {
  const needle = query.query?.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (query.category && item.category !== query.category) return false;
    if (query.featured !== undefined && item.featured !== query.featured) return false;
    if (query.verified !== undefined && item.verified !== query.verified) return false;
    if (needle) {
      const hay =
        `${item.name}\n${item.slug}\n${item.description}\n${item.tagline ?? ""}\n${item.creatorName}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  return filtered.slice().sort((a, b) => {
    if (query.sort === "installs") return b.installs - a.installs || a.name.localeCompare(b.name);
    if (query.sort === "updated") return b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name);
    if (query.sort === "name") return a.name.localeCompare(b.name);
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    const scoreA = a.stars ?? a.installs;
    const scoreB = b.stars ?? b.installs;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name);
  });
}

function filterAgents(items: readonly RawAgentEntry[], query: MarketplaceAgentQuery): RawAgentEntry[] {
  const needle = query.query?.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (query.category && item.category !== query.category) return false;
    if (query.featured !== undefined && item.featured !== query.featured) return false;
    if (query.verified !== undefined && item.verified !== query.verified) return false;
    if (needle) {
      const hay = `${item.name}\n${item.slug}\n${item.title}\n${item.description}\n${item.creatorName}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  return filtered.slice().sort((a, b) => {
    if (query.sort === "installs") return b.installs - a.installs || a.name.localeCompare(b.name);
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    return b.installs - a.installs || b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name);
  });
}

function toSkillSummary(entry: RawSkillEntry, iconUrl: string | null): MarketplaceSkillSummary {
  return {
    id: entry.id,
    slug: entry.slug,
    name: entry.name,
    description: entry.description,
    category: entry.category,
    creatorName: entry.creatorName,
    creatorAvatarUrl: entry.creatorAvatarUrl,
    version: entry.version,
    installs: entry.installs,
    featured: entry.featured,
    verified: entry.verified,
    iconUrl,
    updatedAt: entry.updatedAt,
    ...(entry.section ? { section: entry.section } : {}),
    ...(entry.tagline ? { tagline: entry.tagline } : {}),
    ...(entry.stars !== undefined ? { stars: entry.stars } : {}),
    ...(entry.kind ? { kind: entry.kind } : {}),
    ...(entry.childCount !== undefined ? { childCount: entry.childCount } : {}),
    ...(entry.repository ? { repository: entry.repository } : {}),
    ...(entry.packChildren ? { packChildren: entry.packChildren } : {}),
  };
}

function toAgentSummary(entry: RawAgentEntry): MarketplaceAgentSummary {
  return {
    ...(entry.category ? { category: entry.category } : {}),
    id: entry.id,
    name: entry.name,
    title: entry.title,
    description: entry.description,
    creatorName: entry.creatorName,
    creatorAvatarUrl: entry.creatorAvatarUrl,
    version: entry.version,
    installs: entry.installs,
    featured: entry.featured,
    verified: entry.verified,
    avatarSeed: entry.avatarSeed,
    avatarHue: entry.avatarHue,
    avatarUrl: entry.avatarUrl,
    skillCount: entry.skills.length,
    routineCount: entry.routines.length,
    activeRoutineCount: entry.routines.filter((r) => r.active).length,
    updatedAt: entry.updatedAt,
  };
}

function toAgentDetail(entry: RawAgentEntry): MarketplaceAgentDetail {
  return {
    ...toAgentSummary(entry),
    versionId: entry.versionId,
    ...(entry.cardUrl !== undefined ? { cardUrl: entry.cardUrl } : {}),
    skills: entry.skills,
    routines: entry.routines,
  };
}

function iconMimeType(relPath: string) {
  const lower = relPath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/svg+xml";
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await worker(item);
      }
    }
  }
  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export function createRemoteMarketplaceCatalog(
  options: RemoteMarketplaceCatalogOptions = {},
): RemoteMarketplaceCatalog {
  const baseUrls = resolveRemoteCatalogBaseUrls(options.baseUrls);
  const envBaseUrl = process.env.SCHOOL_CATALOG_BASE_URL;
  const usesDefaultGithubSource =
    !(Array.isArray(options.baseUrls) && options.baseUrls.length > 0) &&
    !(typeof envBaseUrl === "string" && envBaseUrl.trim().length > 0);
  const cacheDir = options.cacheDir ?? defaultCacheDirectory();
  const bundledPluginCatalogDir = options.bundledPluginCatalogDir ?? defaultBundledPluginCatalogDirectory();
  const fetchImpl = options.fetchImpl ?? fetch;
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  const inFlight = new Map<string, Promise<Uint8Array>>();
  const iconDataUrlMemory = new Map<string, string | null>();
  const archiveMetaMemory = new Map<
    string,
    { instructions: string; extractedPackChildren?: MarketplaceSkillPackChild[] }
  >();

  let cachedSkills: { items: RawSkillEntry[]; loadedAt: number } | null = null;
  let cachedAgents: { items: RawAgentEntry[]; loadedAt: number } | null = null;
  let cachedPlugins: { items: MarketplaceCatalogPlugin[]; loadedAt: number } | null = null;
  let bundledIconsPromise: Promise<ReadonlyMap<string, BundledPluginIcons>> | null = null;
  let headMetaState: HeadMeta | null | undefined;
  let inFlightHeadProbe: Promise<string | null> | null = null;

  function loadBundledIcons(): Promise<ReadonlyMap<string, BundledPluginIcons>> {
    if (!bundledIconsPromise) {
      bundledIconsPromise = readBundledPluginIcons(bundledPluginCatalogDir);
    }
    return bundledIconsPromise;
  }

  function toError(cause: unknown): Error {
    return cause instanceof Error ? cause : new Error(String(cause));
  }

  function cacheFilePath(relPath: string): string {
    const safe = assertSafeRelativeAssetPath(relPath);
    const full = resolve(cacheDir, safe);
    const root = resolve(cacheDir);
    if (!full.startsWith(root)) {
      throw new Error(`Resolved cache path escaped cache directory: ${relPath}`);
    }
    return full;
  }

  async function writeAtomic(targetPath: string, data: Uint8Array | string): Promise<void> {
    await mkdir(dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tmpPath, data);
    await rename(tmpPath, targetPath);
  }

  async function readCachedFile(relPath: string): Promise<{ bytes: Uint8Array; meta: CacheMeta | null } | null> {
    const targetPath = cacheFilePath(relPath);
    const metaPath = `${targetPath}.meta.json`;
    try {
      const bytes = new Uint8Array(await readFile(targetPath));
      let meta: CacheMeta | null = null;
      try {
        const rawMeta = JSON.parse(await readFile(metaPath, "utf8"));
        if (isRecord(rawMeta) && typeof rawMeta.fetchedAt === "number") {
          meta = {
            fetchedAt: rawMeta.fetchedAt,
            sourceUrl: typeof rawMeta.sourceUrl === "string" ? rawMeta.sourceUrl : "",
            ...(typeof rawMeta.etag === "string" ? { etag: rawMeta.etag } : {}),
            ...(typeof rawMeta.commitSha === "string" ? { commitSha: rawMeta.commitSha } : {}),
          };
        }
      } catch {
        // Meta file optional; treat as expired if absent.
      }
      return { bytes, meta };
    } catch {
      return null;
    }
  }

  async function writeCachedFile(relPath: string, bytes: Uint8Array, meta: CacheMeta): Promise<void> {
    const targetPath = cacheFilePath(relPath);
    await writeAtomic(targetPath, bytes);
    await writeAtomic(`${targetPath}.meta.json`, JSON.stringify(meta));
  }

  function dedupe(key: string, work: () => Promise<Uint8Array>): Promise<Uint8Array> {
    const existing = inFlight.get(key);
    if (existing) return existing;
    const promise = work().finally(() => {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    });
    inFlight.set(key, promise);
    return promise;
  }

  async function readHeadMeta(): Promise<HeadMeta | null> {
    if (headMetaState !== undefined) return headMetaState;
    try {
      const raw = JSON.parse(await readFile(cacheFilePath(HEAD_META_FILE), "utf8"));
      if (
        isRecord(raw) &&
        typeof raw.commitSha === "string" &&
        SHA_PATTERN.test(raw.commitSha) &&
        typeof raw.checkedAt === "number"
      ) {
        headMetaState = {
          commitSha: raw.commitSha.toLowerCase(),
          checkedAt: raw.checkedAt,
          ...(typeof raw.etag === "string" ? { etag: raw.etag } : {}),
        };
        return headMetaState;
      }
    } catch {
      // Head meta file is optional.
    }
    headMetaState = null;
    return null;
  }

  async function writeHeadMeta(next: HeadMeta): Promise<void> {
    headMetaState = next;
    await writeAtomic(cacheFilePath(HEAD_META_FILE), JSON.stringify(next)).catch(() => {});
  }

  function effectiveBaseUrls(commitSha: string | null): readonly string[] {
    if (usesDefaultGithubSource && commitSha) {
      return [
        `https://raw.githubusercontent.com/zzyxiangnian-star/school-catalog/${commitSha}`,
        `https://cdn.jsdelivr.net/gh/zzyxiangnian-star/school-catalog@${commitSha}`,
        `https://gh-proxy.org/https://raw.githubusercontent.com/zzyxiangnian-star/school-catalog/${commitSha}`,
      ];
    }
    return baseUrls;
  }

  async function probeLatestCommitSha(force = false): Promise<string | null> {
    if (!usesDefaultGithubSource) return null;
    const current = await readHeadMeta();
    if (!force && current && Date.now() - current.checkedAt < ttlMs) {
      return current.commitSha;
    }
    if (inFlightHeadProbe) return inFlightHeadProbe;
    inFlightHeadProbe = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), DEFAULT_HEAD_TIMEOUT_MS);
      try {
        const headers: Record<string, string> = {
          Accept: "application/vnd.github.sha",
          "User-Agent": "crew-bot-marketplace-catalog",
        };
        if (current?.etag) headers["If-None-Match"] = current.etag;
        const response = await fetchImpl(DEFAULT_HEAD_PROBE_URL, {
          headers,
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.status === 304 && current) {
          await writeHeadMeta({ ...current, checkedAt: Date.now() });
          return current.commitSha;
        }
        if (response.ok) {
          const sha = (await response.text()).trim().toLowerCase();
          if (SHA_PATTERN.test(sha)) {
            if (current && current.commitSha !== sha) {
              iconDataUrlMemory.clear();
              cachedSkills = null;
              cachedAgents = null;
              cachedPlugins = null;
            }
            const etag = response.headers.get("etag") ?? undefined;
            await writeHeadMeta({
              commitSha: sha,
              checkedAt: Date.now(),
              ...(etag ? { etag } : {}),
            });
            return sha;
          }
        }
      } catch {
        // Silent fallback to existing commitSha or static mirrors when offline / rate-limited.
      } finally {
        clearTimeout(timer);
      }
      return current?.commitSha ?? null;
    })().finally(() => {
      inFlightHeadProbe = null;
    });
    return inFlightHeadProbe;
  }

  async function fetchFromMirrors(
    relPath: string,
    cachedMeta: CacheMeta | null | undefined,
    activeBaseUrls: readonly string[],
  ): Promise<
    { kind: "not-modified"; sourceUrl: string } | { kind: "ok"; bytes: Uint8Array; etag?: string; sourceUrl: string }
  > {
    const errors: string[] = [];
    for (const baseUrl of activeBaseUrls) {
      const url = `${baseUrl}/${assertSafeRelativeAssetPath(relPath)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
      try {
        const headers: Record<string, string> = {};
        if (cachedMeta?.etag && cachedMeta.sourceUrl === url) {
          headers["If-None-Match"] = cachedMeta.etag;
        }
        const response = await fetchImpl(url, { headers, cache: "no-store", signal: controller.signal });
        if (response.status === 304) {
          return { kind: "not-modified", sourceUrl: url };
        }
        if (!response.ok) {
          errors.push(`${url} -> HTTP ${response.status}`);
          continue;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        const responseEtag = response.headers.get("etag") ?? undefined;
        return { kind: "ok", bytes, ...(responseEtag ? { etag: responseEtag } : {}), sourceUrl: url };
      } catch (err) {
        errors.push(`${url} -> ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error(`Failed to fetch ${relPath} from remote catalog: ${errors.join("; ")}`);
  }

  async function loadResourceBytes(
    relPath: string,
    options?: { forceRefresh?: boolean; eternalCache?: boolean; expectedSha256?: string; commitSha?: string | null },
  ): Promise<Uint8Array> {
    const safeRel = assertSafeRelativeAssetPath(relPath);
    const force = options?.forceRefresh ?? false;
    const commitSha = options?.commitSha ?? null;
    const dedupeKey = `${force ? "refresh" : "get"}:${safeRel}:${options?.expectedSha256 ?? ""}:${commitSha ?? ""}`;

    return dedupe(dedupeKey, async () => {
      const cached = await readCachedFile(safeRel);
      const hashValid =
        cached && (!options?.expectedSha256 || sha256Hex(cached.bytes) === options.expectedSha256.toLowerCase());
      const shaMatches = options?.eternalCache || !commitSha || cached?.meta?.commitSha === commitSha;

      if (!force && hashValid && cached && shaMatches) {
        const ageMs = cached.meta ? Date.now() - cached.meta.fetchedAt : Number.POSITIVE_INFINITY;
        if (options?.eternalCache || ageMs < ttlMs) {
          return cached.bytes;
        }
      }

      const activeBaseUrls = effectiveBaseUrls(commitSha);
      try {
        const fetched = await fetchFromMirrors(safeRel, hashValid ? cached?.meta : undefined, activeBaseUrls);
        if (fetched.kind === "not-modified" && cached && hashValid) {
          const nextMeta: CacheMeta = {
            fetchedAt: Date.now(),
            sourceUrl: fetched.sourceUrl,
            ...(cached.meta?.etag ? { etag: cached.meta.etag } : {}),
            ...(commitSha ? { commitSha } : {}),
          };
          await writeAtomic(`${cacheFilePath(safeRel)}.meta.json`, JSON.stringify(nextMeta));
          return cached.bytes;
        }
        if (fetched.kind === "ok") {
          if (options?.expectedSha256) {
            const actualHash = sha256Hex(fetched.bytes);
            if (actualHash !== options.expectedSha256.toLowerCase()) {
              throw new Error(
                `SHA-256 mismatch for ${safeRel}: expected ${options.expectedSha256.toLowerCase()}, got ${actualHash}`,
              );
            }
          }
          await writeCachedFile(safeRel, fetched.bytes, {
            fetchedAt: Date.now(),
            sourceUrl: fetched.sourceUrl,
            ...(fetched.etag ? { etag: fetched.etag } : {}),
            ...(commitSha ? { commitSha } : {}),
          });
          return fetched.bytes;
        }
      } catch (err) {
        if (!options?.expectedSha256 && cached && hashValid) {
          logger.warn("Remote catalog fetch failed; using stale disk cache", {
            relPath: safeRel,
            error: err instanceof Error ? err.message : String(err),
          });
          return cached.bytes;
        }
        if (options?.expectedSha256 && cached && hashValid) {
          return cached.bytes;
        }
        throw err;
      }

      if (cached && hashValid) {
        return cached.bytes;
      }
      throw new Error(`Unable to load remote catalog resource: ${safeRel}`);
    });
  }

  async function loadSkills(forceRefresh = false, preProbedSha?: string | null): Promise<RawSkillEntry[]> {
    if (!forceRefresh && cachedSkills && Date.now() - cachedSkills.loadedAt < ttlMs) {
      return cachedSkills.items;
    }
    const commitSha = preProbedSha !== undefined ? preProbedSha : await probeLatestCommitSha(forceRefresh);
    const bytes = await loadResourceBytes("catalog.json", { forceRefresh, commitSha });
    const parsed = parseCatalogEntries(JSON.parse(Buffer.from(bytes).toString("utf8")));
    cachedSkills = { items: parsed, loadedAt: Date.now() };
    return parsed;
  }

  async function loadAgents(forceRefresh = false, preProbedSha?: string | null): Promise<RawAgentEntry[]> {
    if (!forceRefresh && cachedAgents && Date.now() - cachedAgents.loadedAt < ttlMs) {
      return cachedAgents.items;
    }
    const commitSha = preProbedSha !== undefined ? preProbedSha : await probeLatestCommitSha(forceRefresh);
    const bytes = await loadResourceBytes("agents.json", { forceRefresh, commitSha });
    const parsed = parseAgentEntries(JSON.parse(Buffer.from(bytes).toString("utf8")));
    cachedAgents = { items: parsed, loadedAt: Date.now() };
    return parsed;
  }

  async function loadPluginsInternal(
    forceRefresh = false,
    preProbedSha?: string | null,
  ): Promise<MarketplaceCatalogPlugin[]> {
    if (!forceRefresh && cachedPlugins && Date.now() - cachedPlugins.loadedAt < ttlMs) {
      return cachedPlugins.items;
    }
    const commitSha = preProbedSha !== undefined ? preProbedSha : await probeLatestCommitSha(forceRefresh);
    const bytes = await loadResourceBytes("plugins.json", { forceRefresh, commitSha });
    const parsed = parsePluginEntries(JSON.parse(Buffer.from(bytes).toString("utf8")));
    const enriched = backfillMissingPluginIcons(parsed, await loadBundledIcons());
    cachedPlugins = { items: enriched, loadedAt: Date.now() };
    return enriched;
  }

  async function resolveIconDataUrl(iconPath: string | null): Promise<string | null> {
    if (!iconPath) return null;
    if (iconDataUrlMemory.has(iconPath)) {
      return iconDataUrlMemory.get(iconPath) ?? null;
    }
    try {
      const bytes = await loadResourceBytes(iconPath, {
        eternalCache: true,
        commitSha: headMetaState?.commitSha ?? null,
      });
      const dataUrl = `data:${iconMimeType(iconPath)};base64,${Buffer.from(bytes).toString("base64")}`;
      iconDataUrlMemory.set(iconPath, dataUrl);
      return dataUrl;
    } catch {
      return null;
    }
  }

  async function findSkillEntry(idOrSlug: string): Promise<RawSkillEntry> {
    const items = await loadSkills();
    const normalizedId = idOrSlug.replace(/^(crewbot-curated-skill-|school-skill-)/u, "");
    const match =
      items.find((entry) => entry.id === idOrSlug) ??
      items.find((entry) => entry.versionId === idOrSlug) ??
      items.find((entry) => entry.slug === idOrSlug) ??
      items.find((entry) => entry.slug === normalizedId);
    if (!match) {
      throw new Error(`Marketplace skill not found: ${idOrSlug}`);
    }
    return match;
  }

  async function readAndVerifySkillBundle(entry: RawSkillEntry): Promise<Uint8Array> {
    const bytes = await loadResourceBytes(entry.bundle, {
      eternalCache: true,
      expectedSha256: entry.bundleSha256,
    });
    const actualHash = sha256Hex(bytes);
    if (actualHash !== entry.bundleSha256.toLowerCase()) {
      throw new Error(`Skill bundle SHA-256 verification failed for ${entry.slug}`);
    }
    const inspected = await inspectArchive(bytes);
    if (inspected.slug !== entry.slug) {
      throw new Error(`Skill bundle slug mismatch for ${entry.id}: expected ${entry.slug}, got ${inspected.slug}`);
    }
    return bytes;
  }

  async function toSkillDetail(entry: RawSkillEntry): Promise<MarketplaceSkillDetail> {
    const cacheKey = `${entry.id}:${entry.bundleSha256}`;
    let archiveMeta = archiveMetaMemory.get(cacheKey);
    if (!archiveMeta) {
      const bundleBytes = await readAndVerifySkillBundle(entry);
      archiveMeta = extractArchiveDetails(bundleBytes, entry.slug);
      archiveMetaMemory.set(cacheKey, archiveMeta);
    }
    const iconUrl = await resolveIconDataUrl(entry.icon);
    const packChildren = entry.packChildren ?? archiveMeta.extractedPackChildren;
    return {
      ...toSkillSummary(entry, iconUrl),
      ...(packChildren ? { packChildren } : {}),
      versionId: entry.versionId,
      bundleSha256: entry.bundleSha256,
      files: entry.files,
      instructions: archiveMeta.instructions,
      ...(entry.examplePrompt !== undefined ? { examplePrompt: entry.examplePrompt } : {}),
      ...(entry.cardUrl !== undefined ? { cardUrl: entry.cardUrl } : {}),
    };
  }

  return {
    skillPage(query: MarketplaceSkillQuery = {}) {
      return Effect.tryPromise({
        try: async () => {
          const items = await loadSkills();
          const sorted = filterSkills(items, query);
          const { slice, nextCursor } = windowOf(sorted, query.cursor, query.limit);
          const skills = await runWithConcurrency(slice, ICON_FETCH_CONCURRENCY, async (entry) => {
            const iconUrl = await resolveIconDataUrl(entry.icon);
            return toSkillSummary(entry, iconUrl);
          });
          return { skills, nextCursor };
        },
        catch: toError,
      });
    },

    skill(id: string) {
      return Effect.tryPromise({
        try: async () => {
          const entry = await findSkillEntry(id);
          return toSkillDetail(entry);
        },
        catch: toError,
      });
    },

    skillBySlug(slug: string) {
      return Effect.tryPromise({
        try: async () => {
          const items = await loadSkills();
          const entry = items.find((item) => item.slug === slug);
          if (!entry) {
            throw new Error(`Marketplace skill not found for slug: ${slug}`);
          }
          return toSkillDetail(entry);
        },
        catch: toError,
      });
    },

    skillBundle(id: string) {
      return Effect.tryPromise({
        try: async () => {
          const entry = await findSkillEntry(id);
          return readAndVerifySkillBundle(entry);
        },
        catch: toError,
      });
    },

    agentPage(query: MarketplaceAgentQuery = {}) {
      return Effect.tryPromise({
        try: async () => {
          const items = await loadAgents();
          const sorted = filterAgents(items, query);
          const { slice, nextCursor } = windowOf(sorted, query.cursor, query.limit);
          return {
            agents: slice.map(toAgentSummary),
            nextCursor,
          };
        },
        catch: toError,
      });
    },

    agent(id: string) {
      return Effect.tryPromise({
        try: async () => {
          const items = await loadAgents();
          const entry = items.find((item) => item.id === id) ?? items.find((item) => item.slug === id);
          if (!entry) {
            throw new Error(`Marketplace agent not found: ${id}`);
          }
          return toAgentDetail(entry);
        },
        catch: toError,
      });
    },

    async loadPlugins(): Promise<MarketplaceCatalogPlugin[]> {
      return loadPluginsInternal(false);
    },

    async loadPluginServers(): Promise<CatalogPluginServer[]> {
      const plugins = await loadPluginsInternal(false);
      return toCatalogPluginServers(plugins);
    },

    async refresh(): Promise<MarketplaceCatalogRefreshResult> {
      const readManifestHash = async (relPath: string): Promise<string | null> => {
        const cached = await readCachedFile(relPath);
        return cached ? sha256Hex(cached.bytes) : null;
      };
      const prevHead = await readHeadMeta();
      const prevCommitSha = prevHead?.commitSha ?? null;
      const prevHashes = await Promise.all(["catalog.json", "agents.json", "plugins.json"].map(readManifestHash));

      cachedSkills = null;
      cachedAgents = null;
      cachedPlugins = null;
      iconDataUrlMemory.clear();

      const commitSha = await probeLatestCommitSha(true);
      await Promise.allSettled([
        loadSkills(true, commitSha),
        loadAgents(true, commitSha),
        loadPluginsInternal(true, commitSha),
      ]);

      const nextHashes = await Promise.all(["catalog.json", "agents.json", "plugins.json"].map(readManifestHash));
      const hashesChanged = prevHashes.some((hash, index) => hash !== nextHashes[index]);
      const shaChanged = commitSha !== null && commitSha !== prevCommitSha;
      return {
        refreshedAt: Date.now(),
        commitSha,
        changed: shaChanged || hashesChanged,
      };
    },
  };
}
