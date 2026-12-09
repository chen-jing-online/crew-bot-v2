import { readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { BRAND_NAME } from "@crewbot/contracts/brand";
import type {
  MarketplaceAgentDetail,
  MarketplaceAgentPage,
  MarketplaceAgentQuery,
  MarketplaceAgentRoutine,
  MarketplaceAgentSummary,
  MarketplaceSkillDetail,
  MarketplaceSkillPage,
  MarketplaceSkillQuery,
  MarketplaceSkillSort,
  MarketplaceSkillSummary,
} from "@crewbot/contracts/ipc";
import { isAgentTemplateRoutine, isAvatarHue, isSkillCategory } from "@crewbot/contracts/ipc";
import { isDynamicRecord } from "@crewbot/contracts/runtime-values";
import { sourceText } from "@crewbot/i18n/source";
import { createCrewBotLogger, toLogValue } from "@crewbot/logging";
import { Effect } from "effect";
import { app } from "electron";
import { z } from "zod";
import { normalizedFiles } from "./skill-package";

const logger = createCrewBotLogger("local-marketplace-catalog");

const CREATOR_BY_PROVIDER: Readonly<Record<string, string>> = {
  crewbot: BRAND_NAME,
  school: "school",
  grokbot: "grokbot",
  openai: "OpenAI",
  anthropic: "Anthropic",
  cursor: "Cursor",
};

const REPOSITORY_OWNER_CREATORS: Readonly<Record<string, string>> = {
  openai: "OpenAI",
  anthropics: "Anthropic",
  cursor: "Cursor",
};

const SkillSourceObjectSchema = z.object({
  provider: z.string().optional(),
  repository: z.string().optional(),
});

const SkillManifestEntrySchema = z.object({
  id: z.string().min(1),
  versionId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  category: z.string().refine(isSkillCategory, "Invalid skill category"),
  icon: z.string().min(1),
  bundle: z.string().min(1),
  bundleSha256: z.string().min(1),
  version: z.number(),
  featured: z.boolean(),
  files: z.array(z.string()),
  creatorName: z.string().optional(),
  license: z.string().optional(),
  source: z.union([z.string(), SkillSourceObjectSchema]).optional(),
});

const AgentSkillRefSchema = z.object({
  skillId: z.string().min(1),
  versionId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  version: z.number(),
});

const AgentManifestEntrySchema = z.object({
  id: z.string().min(1),
  versionId: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  title: z.string(),
  description: z.string(),
  category: z.string().refine(isSkillCategory, "Invalid agent category"),
  avatarSeed: z.string().min(1),
  avatarHue: z.number().refine(isAvatarHue, "Invalid avatar hue"),
  version: z.number(),
  featured: z.boolean(),
  skills: z.array(AgentSkillRefSchema),
  routines: z.array(z.unknown()),
  creatorName: z.string().optional(),
  license: z.string().optional(),
  source: z.union([z.string(), SkillSourceObjectSchema]).optional(),
});

type SkillSourceInput = z.infer<typeof SkillManifestEntrySchema>["source"];

interface CreatorMetadata {
  readonly creatorName?: string | undefined;
  readonly license?: string | undefined;
  readonly source?: SkillSourceInput;
}

interface StoredSkill {
  readonly detail: MarketplaceSkillDetail;
  readonly bundlePath: string;
}

interface StoredAgent {
  readonly slug: string;
  readonly detail: MarketplaceAgentDetail;
}

interface StoredCatalog {
  readonly skills: readonly StoredSkill[];
  readonly agents: readonly StoredAgent[];
}

export interface LocalMarketplaceCatalogOptions {
  readonly root?: string | (() => string);
  readonly readText?: (filePath: string) => Promise<string>;
  readonly readBinary?: (filePath: string) => Promise<Uint8Array>;
  readonly modifiedAt?: (filePath: string) => Promise<string>;
}

export interface LocalMarketplaceCatalog {
  skillPage(query?: MarketplaceSkillQuery): Effect.Effect<MarketplaceSkillPage, Error>;
  skill(skillId: string): Effect.Effect<MarketplaceSkillDetail, Error>;
  skillBySlug(slug: string): Effect.Effect<MarketplaceSkillDetail, Error>;
  skillBundle(skillId: string): Effect.Effect<Uint8Array, Error>;
  agentPage(query?: MarketplaceAgentQuery): Effect.Effect<MarketplaceAgentPage, Error>;
  agent(listingId: string): Effect.Effect<MarketplaceAgentDetail, Error>;
}

/** The built catalog shipped with the app. Dev reads the repo copy; a package reads `resourcesPath`. */
export function localMarketplaceCatalogRoot(): string {
  return app.isPackaged
    ? resolve(process.resourcesPath, "marketplace-catalog")
    : resolve(__dirname, "../../resources/marketplace-catalog");
}

/**
 * Resolves the real creator attribution from explicit metadata, `source`, or `license` without
 * rewriting upstream entries to a hardcoded brand.
 */
export function resolveLocalCreatorName(metadata: CreatorMetadata, fallback = BRAND_NAME): string {
  if (metadata.creatorName?.trim()) return metadata.creatorName.trim();

  const source = metadata.source;
  if (typeof source === "string") {
    const trimmed = source.trim();
    if (trimmed) return CREATOR_BY_PROVIDER[trimmed.toLowerCase()] ?? trimmed;
  } else if (source) {
    if (source.provider?.trim()) {
      const provider = source.provider.trim();
      return CREATOR_BY_PROVIDER[provider.toLowerCase()] ?? provider;
    }
    if (source.repository?.trim()) {
      const owner = githubRepositoryOwner(source.repository.trim());
      if (owner) return REPOSITORY_OWNER_CREATORS[owner.toLowerCase()] ?? owner;
    }
  }

  if (metadata.license?.trim()) {
    return metadata.license.trim();
  }

  return fallback;
}

export function createLocalMarketplaceCatalog(options: LocalMarketplaceCatalogOptions = {}): LocalMarketplaceCatalog {
  const configuredRoot = options.root;
  const resolveRoot =
    typeof configuredRoot === "function" ? configuredRoot : () => configuredRoot ?? localMarketplaceCatalogRoot();
  const readText = options.readText ?? ((filePath: string) => readFile(filePath, "utf8"));
  const readBinary = options.readBinary ?? (async (filePath: string) => new Uint8Array(await readFile(filePath)));
  const modifiedAt = options.modifiedAt ?? (async (filePath: string) => (await stat(filePath)).mtime.toISOString());

  let pendingCatalog: Promise<StoredCatalog> | null = null;

  async function loadCatalog(): Promise<StoredCatalog> {
    if (!pendingCatalog) {
      const loading = readCatalog(resolveRoot(), { readText, readBinary, modifiedAt }).catch((error) => {
        // Clear the failed promise so subsequent requests can retry after a transient failure.
        if (pendingCatalog === loading) pendingCatalog = null;
        throw error;
      });
      pendingCatalog = loading;
    }
    return pendingCatalog;
  }

  async function findSkill(match: (item: StoredSkill) => boolean): Promise<MarketplaceSkillDetail> {
    const found = (await loadCatalog()).skills.find(match);
    if (!found) throw new Error(sourceText("error.skill.notFound"));
    return found.detail;
  }

  return {
    skillPage(query: MarketplaceSkillQuery = {}) {
      return Effect.tryPromise(async () => {
        const filtered = filterSkills(
          (await loadCatalog()).skills.map((item) => item.detail),
          query,
        );
        const { slice, nextCursor } = windowOf(filtered, query.cursor, query.limit);
        return { skills: slice.map(skillSummary), nextCursor };
      });
    },
    skill(skillId: string) {
      return Effect.tryPromise(() => findSkill((item) => item.detail.id === skillId));
    },
    skillBySlug(slug: string) {
      return Effect.tryPromise(() => findSkill((item) => item.detail.slug === slug));
    },
    skillBundle(skillId: string) {
      return Effect.tryPromise(async () => {
        const found = (await loadCatalog()).skills.find((item) => item.detail.id === skillId);
        if (!found) throw new Error(sourceText("error.skill.notFound"));
        return new Uint8Array(await readBinary(found.bundlePath));
      });
    },
    agentPage(query: MarketplaceAgentQuery = {}) {
      return Effect.tryPromise(async () => {
        const filtered = filterAgents(
          (await loadCatalog()).agents.map((item) => item.detail),
          query,
        );
        const { slice, nextCursor } = windowOf(filtered, query.cursor, query.limit);
        return { agents: slice.map(agentSummary), nextCursor };
      });
    },
    agent(listingId: string) {
      return Effect.tryPromise(async () => {
        const found = (await loadCatalog()).agents.find(
          (item) => item.detail.id === listingId || item.slug === listingId,
        );
        if (!found) throw new Error(sourceText("error.marketplace.templateUnreadable"));
        return found.detail;
      });
    },
  };
}

let defaultCatalog: LocalMarketplaceCatalog | null = null;

function sharedCatalog(): LocalMarketplaceCatalog {
  defaultCatalog ??= createLocalMarketplaceCatalog();
  return defaultCatalog;
}

export function localMarketplaceSkillPage(
  query: MarketplaceSkillQuery = {},
): Effect.Effect<MarketplaceSkillPage, Error> {
  return sharedCatalog().skillPage(query);
}

export function localMarketplaceSkill(skillId: string): Effect.Effect<MarketplaceSkillDetail, Error> {
  return sharedCatalog().skill(skillId);
}

export function localMarketplaceSkillBySlug(slug: string): Effect.Effect<MarketplaceSkillDetail, Error> {
  return sharedCatalog().skillBySlug(slug);
}

export function localMarketplaceSkillBundle(skillId: string): Effect.Effect<Uint8Array, Error> {
  return sharedCatalog().skillBundle(skillId);
}

export function localMarketplaceAgentPage(
  query: MarketplaceAgentQuery = {},
): Effect.Effect<MarketplaceAgentPage, Error> {
  return sharedCatalog().agentPage(query);
}

export function localMarketplaceAgent(listingId: string): Effect.Effect<MarketplaceAgentDetail, Error> {
  return sharedCatalog().agent(listingId);
}

interface CatalogReaders {
  readonly readText: (filePath: string) => Promise<string>;
  readonly readBinary: (filePath: string) => Promise<Uint8Array>;
  readonly modifiedAt: (filePath: string) => Promise<string>;
}

async function readCatalog(root: string, readers: CatalogReaders): Promise<StoredCatalog> {
  const catalogPath = resolve(root, "catalog.json");
  const agentsPath = resolve(root, "agents.json");
  const [updatedAt, rawCatalogText, rawAgentsText] = await Promise.all([
    readers.modifiedAt(catalogPath),
    readers.readText(catalogPath),
    readers.readText(agentsPath),
  ]);

  const rawSkills = extractArrayProperty(JSON.parse(rawCatalogText), "skills");
  const rawAgents = extractArrayProperty(JSON.parse(rawAgentsText), "agents");

  const skills: StoredSkill[] = [];
  for (const record of rawSkills) {
    try {
      skills.push(await readSkill(root, record, updatedAt, readers));
    } catch (error) {
      logger.warn("Skipping invalid local marketplace skill record.", {
        id: recordIdentifier(record),
        error: toLogValue(error),
      });
    }
  }
  if (skills.length === 0) throw new Error(sourceText("error.marketplace.catalogLoadFailed"));

  const knownSkillIds = new Set(skills.map((skill) => skill.detail.id));
  const agents: StoredAgent[] = [];
  for (const record of rawAgents) {
    try {
      agents.push(readAgent(record, knownSkillIds, updatedAt));
    } catch (error) {
      logger.warn("Skipping invalid local marketplace agent record.", {
        id: recordIdentifier(record),
        error: toLogValue(error),
      });
    }
  }

  return { skills, agents };
}

async function readSkill(
  root: string,
  record: unknown,
  updatedAt: string,
  readers: Pick<CatalogReaders, "readText" | "readBinary">,
): Promise<StoredSkill> {
  const parsed = SkillManifestEntrySchema.safeParse(record);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? sourceText("error.marketplace.catalogLoadFailed"));
  }
  const entry = parsed.data;
  const bundlePath = insideRoot(root, entry.bundle);
  const iconPath = insideRoot(root, entry.icon);
  const [bundleBytes, iconSvg] = await Promise.all([readers.readBinary(bundlePath), readers.readText(iconPath)]);
  const files = normalizedFiles(bundleBytes);
  const markdownBytes = files["SKILL.md"];
  if (!markdownBytes) throw new Error(sourceText("error.skill.missingSkillFile"));
  const instructions = new TextDecoder("utf-8", { fatal: true }).decode(markdownBytes);

  return {
    bundlePath,
    detail: {
      id: entry.id,
      versionId: entry.versionId,
      slug: entry.slug,
      name: entry.name,
      description: entry.description,
      category: entry.category,
      creatorName: resolveLocalCreatorName(entry),
      version: entry.version,
      installs: 0,
      featured: entry.featured,
      verified: false,
      iconUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg)}`,
      updatedAt,
      bundleSha256: entry.bundleSha256,
      files: entry.files,
      instructions,
    },
  };
}

function readAgent(record: unknown, knownSkillIds: ReadonlySet<string>, updatedAt: string): StoredAgent {
  const parsed = AgentManifestEntrySchema.safeParse(record);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? sourceText("error.marketplace.catalogLoadFailed"));
  }
  const entry = parsed.data;
  for (const skill of entry.skills) {
    if (!knownSkillIds.has(skill.skillId)) {
      throw new Error(`Agent ${entry.slug} references missing or skipped skill ${skill.skillId}.`);
    }
  }
  const routines = entry.routines.flatMap((routine): MarketplaceAgentRoutine[] =>
    isAgentTemplateRoutine(routine) ? [routine] : [],
  );
  if (routines.length !== entry.routines.length) {
    throw new Error(`Agent ${entry.slug} contains an invalid routine definition.`);
  }

  return {
    slug: entry.slug,
    detail: {
      id: entry.id,
      versionId: entry.versionId,
      name: entry.name,
      title: entry.title,
      description: entry.description,
      category: entry.category,
      creatorName: resolveLocalCreatorName(entry),
      version: entry.version,
      installs: 0,
      featured: entry.featured,
      verified: false,
      avatarSeed: entry.avatarSeed,
      avatarHue: entry.avatarHue,
      avatarUrl: null,
      skillCount: entry.skills.length,
      routineCount: routines.length,
      activeRoutineCount: routines.filter((routine) => routine.active).length,
      updatedAt,
      skills: entry.skills,
      routines,
    },
  };
}

function filterSkills(
  skills: readonly MarketplaceSkillDetail[],
  query: MarketplaceSkillQuery,
): MarketplaceSkillDetail[] {
  const text = query.query?.trim().toLowerCase();
  return skills
    .filter((skill) => {
      if (query.category && skill.category !== query.category) return false;
      if (query.featured !== undefined && skill.featured !== query.featured) return false;
      if (query.verified !== undefined && (skill.verified === true) !== query.verified) return false;
      if (!text) return true;
      return `${skill.name}\n${skill.description}\n${skill.slug}\n${skill.creatorName}`.toLowerCase().includes(text);
    })
    .sort((left, right) => compareSkills(left, right, query.sort));
}

function filterAgents(
  agents: readonly MarketplaceAgentDetail[],
  query: MarketplaceAgentQuery,
): MarketplaceAgentDetail[] {
  const text = query.query?.trim().toLowerCase();
  return agents
    .filter((agent) => {
      if (query.category && agent.category !== query.category) return false;
      if (query.featured !== undefined && agent.featured !== query.featured) return false;
      if (query.verified !== undefined && (agent.verified === true) !== query.verified) return false;
      if (!text) return true;
      return `${agent.name}\n${agent.title}\n${agent.description}\n${agent.creatorName}`.toLowerCase().includes(text);
    })
    .sort((left, right) => compareFeatured(left, right) || left.name.localeCompare(right.name));
}

function compareSkills(
  left: MarketplaceSkillDetail,
  right: MarketplaceSkillDetail,
  sort: MarketplaceSkillSort | undefined,
): number {
  if (sort === "name" || sort === "installs" || sort === "updated") return left.name.localeCompare(right.name);
  return compareFeatured(left, right) || left.name.localeCompare(right.name);
}

function compareFeatured(left: { featured: boolean }, right: { featured: boolean }): number {
  return Number(right.featured) - Number(left.featured);
}

function windowOf<T>(
  items: readonly T[],
  cursor: string | undefined,
  limit: number | undefined,
): { slice: readonly T[]; nextCursor: string | null } {
  const start = cursorOffset(cursor);
  if (limit === undefined) return { slice: items.slice(start), nextCursor: null };
  const pageSize = Math.max(0, Math.floor(limit));
  if (pageSize === 0) return { slice: [], nextCursor: null };
  const slice = items.slice(start, start + pageSize);
  const nextCursor = start + pageSize >= items.length ? null : String(start + pageSize);
  return { slice, nextCursor };
}

function skillSummary(skill: MarketplaceSkillDetail): MarketplaceSkillSummary {
  return {
    id: skill.id,
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    category: skill.category,
    creatorName: skill.creatorName,
    version: skill.version,
    installs: skill.installs,
    featured: skill.featured,
    ...(skill.verified === undefined ? {} : { verified: skill.verified }),
    iconUrl: skill.iconUrl,
    updatedAt: skill.updatedAt,
  };
}

function agentSummary(agent: MarketplaceAgentDetail): MarketplaceAgentSummary {
  return {
    ...(agent.category === undefined ? {} : { category: agent.category }),
    id: agent.id,
    name: agent.name,
    title: agent.title,
    description: agent.description,
    creatorName: agent.creatorName,
    version: agent.version,
    installs: agent.installs,
    featured: agent.featured,
    ...(agent.verified === undefined ? {} : { verified: agent.verified }),
    avatarSeed: agent.avatarSeed,
    avatarHue: agent.avatarHue,
    avatarUrl: agent.avatarUrl,
    skillCount: agent.skillCount,
    routineCount: agent.routineCount,
    activeRoutineCount: agent.activeRoutineCount,
    updatedAt: agent.updatedAt,
  };
}

function cursorOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const offset = Number(cursor);
  return Number.isInteger(offset) && offset > 0 ? offset : 0;
}

function insideRoot(root: string, candidatePath: string): string {
  if (!candidatePath || candidatePath.includes("\0") || isAbsolute(candidatePath) || /^[a-zA-Z]:/.test(candidatePath)) {
    throw new Error(sourceText("error.marketplace.catalogLoadFailed"));
  }
  const resolvedRoot = resolve(root);
  const full = resolve(resolvedRoot, candidatePath);
  const rel = relative(resolvedRoot, full);
  if (!rel || rel === "." || isAbsolute(rel) || rel.startsWith("..") || rel.split(sep).includes("..")) {
    throw new Error(sourceText("error.marketplace.catalogLoadFailed"));
  }
  return full;
}

function extractArrayProperty(value: unknown, property: "skills" | "agents"): readonly unknown[] {
  if (!isDynamicRecord(value)) throw new Error(sourceText("error.marketplace.catalogLoadFailed"));
  const candidate = value[property];
  if (!Array.isArray(candidate)) throw new Error(sourceText("error.marketplace.catalogLoadFailed"));
  return candidate;
}

function githubRepositoryOwner(repository: string): string | null {
  try {
    const parsed = new URL(repository);
    if (parsed.hostname.toLowerCase() !== "github.com") return null;
    const owner = parsed.pathname.split("/").filter(Boolean)[0];
    return owner || null;
  } catch {
    return null;
  }
}

function recordIdentifier(record: unknown): string {
  if (!isDynamicRecord(record)) return "unknown";
  if (typeof record.slug === "string" && record.slug) return record.slug;
  if (typeof record.id === "string" && record.id) return record.id;
  return "unknown";
}
