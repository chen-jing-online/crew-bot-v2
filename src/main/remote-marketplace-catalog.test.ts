import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSummary, AvatarImageInput, MarketplaceAgentDetail, RoutineSchedule } from "@crewbot/contracts/ipc";
import { Effect } from "effect";
import { zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentMarketplaceService } from "./agent-marketplace-service";
import { CentralAuthOperationError } from "./central-auth-effects";
import {
  type CatalogFetch,
  createRemoteMarketplaceCatalog,
  DEFAULT_SCHOOL_CATALOG_BASE_URL,
  resolveRemoteCatalogBaseUrls,
  toCatalogPluginServers,
} from "./remote-marketplace-catalog";
import { SkillMarketplaceService } from "./skill-marketplace-service";

vi.mock("electron", () => ({
  app: {
    getPath: () => tmpdir(),
  },
}));

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  delete process.env.SCHOOL_CATALOG_BASE_URL;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function makeSkillZip(slugName: string, description: string, extraFiles: Record<string, string> = {}): Uint8Array {
  const entries: Record<string, Uint8Array> = {
    "SKILL.md": new TextEncoder().encode(
      `---\nname: ${slugName}\ndescription: ${description}\n---\n# ${slugName}\n\nUse this skill cleanly.\n`,
    ),
  };
  for (const [path, body] of Object.entries(extraFiles)) {
    entries[path] = new TextEncoder().encode(body);
  }
  return zipSync(entries);
}

function createMockAuth() {
  return {
    requestAuthorized<T>(path: string): Effect.Effect<T, CentralAuthOperationError> {
      return Effect.fail(new CentralAuthOperationError({ cause: new Error(`Unexpected remote call: ${path}`) }));
    },
    downloadAuthorized(path: string): Effect.Effect<Uint8Array, CentralAuthOperationError> {
      return Effect.fail(new CentralAuthOperationError({ cause: new Error(`Unexpected remote download: ${path}`) }));
    },
    resolveApiUrl(path: string): string {
      return `https://auth.example.invalid${path}`;
    },
  };
}

describe("remote-marketplace-catalog", () => {
  it("resolves default source, SCHOOL_CATALOG_BASE_URL override, and fallback mirrors without duplicates", () => {
    delete process.env.SCHOOL_CATALOG_BASE_URL;
    const defaults = resolveRemoteCatalogBaseUrls();
    expect(defaults[0]).toBe(DEFAULT_SCHOOL_CATALOG_BASE_URL);
    expect(defaults.length).toBeGreaterThanOrEqual(3);

    process.env.SCHOOL_CATALOG_BASE_URL = "https://mirror.school.local/catalog/";
    const withEnv = resolveRemoteCatalogBaseUrls();
    expect(withEnv[0]).toBe("https://mirror.school.local/catalog");
    expect(withEnv[1]).toBe(DEFAULT_SCHOOL_CATALOG_BASE_URL);

    const explicit = resolveRemoteCatalogBaseUrls(["https://a.test/", "https://a.test", "https://b.test/"]);
    expect(explicit).toEqual(["https://a.test", "https://b.test"]);
  });

  it("loads remote catalog, preserves extended metadata and sean creatorName, defaults blank creatorName to school, and caches to disk", async () => {
    const cacheDir = await makeTempDir("school-remote-cache-");
    const zipBytes = makeSkillZip("pack-demo", "Pack skill demo", {
      "skills/sub-one/SKILL.md": "---\nname: Sub One\ndescription: First child skill\n---\nChild body",
    });
    const zipHash = sha256(zipBytes);
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';

    const routes = new Map<string, { body: string | Uint8Array; etag?: string }>([
      [
        "https://primary.test/catalog.json",
        {
          etag: '"cat-v1"',
          body: JSON.stringify({
            schemaVersion: 1,
            catalogVersion: "v1",
            skills: [
              {
                id: "school-skill-pack-demo",
                versionId: "school-skill-pack-demo-v1",
                slug: "pack-demo",
                name: "Pack Demo",
                description: "Pack skill demo",
                category: "coding",
                icon: "skills/pack-demo.icon.svg",
                bundle: "skills/pack-demo.zip",
                bundleSha256: zipHash,
                version: 1,
                featured: true,
                files: ["SKILL.md", "skills/sub-one/SKILL.md"],
                creatorName: "",
                kind: "pack",
                childCount: 1,
                stars: 12345,
                section: "hero",
                tagline: "Hero pack tagline",
                source: { repository: "https://github.com/example/pack-demo" },
              },
            ],
          }),
        },
      ],
      ["https://primary.test/skills/pack-demo.icon.svg", { body: svgText }],
      ["https://primary.test/skills/pack-demo.zip", { body: zipBytes }],
    ]);

    let calls = 0;
    const fetchImpl: CatalogFetch = async (input) => {
      calls += 1;
      const url = typeof input === "string" ? input : input.toString();
      const entry = routes.get(url);
      if (!entry) return new Response("Not Found", { status: 404 });
      const headers = new Headers();
      if (entry.etag) headers.set("etag", entry.etag);
      const bytes = typeof entry.body === "string" ? new TextEncoder().encode(entry.body) : entry.body;
      return new Response(new Uint8Array(bytes), { status: 200, headers });
    };

    const catalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://primary.test"],
      cacheDir,
      fetchImpl,
      ttlMs: 60_000,
    });

    const page = await Effect.runPromise(catalog.skillPage({}));
    expect(page.skills).toHaveLength(1);
    expect(page.skills[0]).toMatchObject({
      slug: "pack-demo",
      creatorName: "school",
      section: "hero",
      tagline: "Hero pack tagline",
      stars: 12345,
      kind: "pack",
      childCount: 1,
      repository: "https://github.com/example/pack-demo",
    });
    expect(page.skills[0]?.iconUrl?.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(calls).toBe(2);

    // Within TTL: second call hits memory/disk cache with 0 network requests.
    const secondPage = await Effect.runPromise(catalog.skillPage({}));
    expect(secondPage.skills).toHaveLength(1);
    expect(calls).toBe(2);

    // Fresh catalog instance pointing at the same disk cache still reads without network.
    const coldCatalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://primary.test"],
      cacheDir,
      fetchImpl,
      ttlMs: 60_000,
    });
    const coldPage = await Effect.runPromise(coldCatalog.skillPage({}));
    expect(coldPage.skills[0]?.slug).toBe("pack-demo");
    expect(calls).toBe(2);

    // Detail fetches zip on-demand, verifies SHA-256 + slug, and extracts instructions & packChildren.
    const detail = await Effect.runPromise(catalog.skill("school-skill-pack-demo"));
    expect(detail.instructions).toContain("Use this skill cleanly.");
    expect(detail.packChildren).toEqual([{ slug: "sub-one", name: "Sub One", description: "First child skill" }]);
    expect(calls).toBe(3);
  });

  it("falls back to secondary mirror on primary error, handles ETag 304, and degrades to stale cache offline", async () => {
    const cacheDir = await makeTempDir("school-mirror-cache-");
    const seenHeaders: Array<string | null> = [];
    let mode: "mirror-fallback" | "etag-304" | "offline" = "mirror-fallback";

    const catalogPayload = JSON.stringify({
      schemaVersion: 1,
      catalogVersion: "v1",
      skills: [
        {
          id: "skill-1",
          versionId: "skill-1-v1",
          slug: "skill-one",
          name: "Skill One",
          description: "Cached skill",
          category: "research",
          icon: null,
          bundle: "skills/skill-one.zip",
          bundleSha256: "a".repeat(64),
          version: 1,
          featured: false,
          files: ["SKILL.md"],
          creatorName: "sean",
        },
      ],
    });

    const fetchImpl: CatalogFetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      seenHeaders.push(headers.get("If-None-Match"));

      if (mode === "offline") {
        throw new Error("ENETUNREACH");
      }
      if (mode === "etag-304" && url.endsWith("/catalog.json")) {
        expect(headers.get("If-None-Match")).toBe('"etag-mirror-1"');
        return new Response(null, { status: 304 });
      }
      if (url.startsWith("https://primary.test")) {
        return new Response("Upstream Down", { status: 503 });
      }
      if (url === "https://mirror.test/catalog.json") {
        return new Response(catalogPayload, {
          status: 200,
          headers: { etag: '"etag-mirror-1"' },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    // ttlMs = 0 forces conditional check on each top-level load while preserving disk cache.
    const catalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://primary.test", "https://mirror.test"],
      cacheDir,
      fetchImpl,
      ttlMs: 0,
    });

    const p1 = await Effect.runPromise(catalog.skillPage({}));
    expect(p1.skills[0]?.creatorName).toBe("sean");

    mode = "etag-304";
    const p2 = await Effect.runPromise(catalog.skillPage({}));
    expect(p2.skills[0]?.slug).toBe("skill-one");
    expect(seenHeaders.includes('"etag-mirror-1"')).toBe(true);

    mode = "offline";
    const p3 = await Effect.runPromise(catalog.skillPage({}));
    expect(p3.skills[0]?.slug).toBe("skill-one");
  });

  it("rejects SHA-256 tampered bundles and archive slug mismatches without poisoning disk cache", async () => {
    const cacheDir = await makeTempDir("school-verify-cache-");
    const goodZip = makeSkillZip("expected-slug", "Good description");
    const tamperedZip = makeSkillZip("expected-slug", "Tampered description");
    const mismatchSlugZip = makeSkillZip("wrong-slug", "Mismatch slug");

    const catalogPayload = JSON.stringify({
      schemaVersion: 1,
      skills: [
        {
          id: "tamper-id",
          versionId: "tamper-v1",
          slug: "expected-slug",
          name: "Expected Skill",
          description: "Desc",
          category: "coding",
          icon: null,
          bundle: "skills/expected-slug.zip",
          bundleSha256: sha256(goodZip),
          version: 1,
          featured: false,
          files: ["SKILL.md"],
        },
        {
          id: "mismatch-id",
          versionId: "mismatch-v1",
          slug: "other-slug",
          name: "Other Skill",
          description: "Desc",
          category: "coding",
          icon: null,
          bundle: "skills/mismatch.zip",
          bundleSha256: sha256(mismatchSlugZip),
          version: 1,
          featured: false,
          files: ["SKILL.md"],
        },
      ],
    });

    const fetchImpl: CatalogFetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/catalog.json")) return new Response(catalogPayload, { status: 200 });
      if (url.endsWith("/skills/expected-slug.zip")) return new Response(new Uint8Array(tamperedZip), { status: 200 });
      if (url.endsWith("/skills/mismatch.zip")) return new Response(new Uint8Array(mismatchSlugZip), { status: 200 });
      return new Response("Not Found", { status: 404 });
    };

    const catalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://primary.test"],
      cacheDir,
      fetchImpl,
    });

    await expect(Effect.runPromise(catalog.skillBundle("tamper-id"))).rejects.toThrow(/SHA-256 mismatch/i);
    await expect(stat(join(cacheDir, "skills", "expected-slug.zip"))).rejects.toThrow();

    await expect(Effect.runPromise(catalog.skillBundle("mismatch-id"))).rejects.toThrow(/slug mismatch/i);
  });

  it("normalizes remote plugins.json into MarketplaceCatalogPlugin[] and extracts stdio CatalogPluginServer[]", async () => {
    const cacheDir = await makeTempDir("school-plugins-cache-");
    const pluginsJson = JSON.stringify({
      schemaVersion: 1,
      catalogVersion: "v1",
      plugins: [
        {
          slug: "context7",
          name: "Context7",
          tagline: "实时开源库文档检索",
          description: "实时拉取文档",
          category: "research",
          creatorName: "Upstash",
          repository: "https://github.com/upstash/context7",
          stars: 64825,
          featured: true,
          version: "1.0.0",
          apps: [
            {
              id: "app-context7-mcp",
              name: "Context7",
              description: "HTTP MCP",
              server: { name: "context7", transport: "http", url: "https://mcp.context7.com/mcp" },
            },
          ],
        },
        {
          slug: "chrome-devtools",
          name: "Chrome DevTools",
          tagline: "Chrome 调试",
          description: "官方调试 MCP",
          category: "coding",
          creatorName: "Chrome",
          repository: "https://github.com/ChromeDevTools/chrome-devtools-mcp",
          stars: 56482,
          featured: true,
          version: "1.0.0",
          apps: [
            {
              id: "app-chrome-devtools-mcp",
              name: "Chrome DevTools",
              description: "npx stdio MCP",
              server: {
                name: "chrome-devtools",
                transport: "stdio",
                command: "npx",
                args: ["-y", "chrome-devtools-mcp@latest"],
              },
            },
          ],
        },
      ],
    });

    const fetchImpl: CatalogFetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/plugins.json")) return new Response(pluginsJson, { status: 200 });
      return new Response("Not Found", { status: 404 });
    };

    const catalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://primary.test"],
      cacheDir,
      fetchImpl,
    });

    const plugins = await catalog.loadPlugins();
    expect(plugins).toHaveLength(2);
    expect(plugins[0]).toMatchObject({
      id: "plugin-context7",
      slug: "context7",
      installs: 64825,
      stars: 64825,
      websiteUrl: "https://github.com/upstash/context7",
      shareUrl: "",
    });

    const servers = toCatalogPluginServers(plugins);
    expect(servers).toEqual([
      {
        slug: "context7",
        name: "context7",
        transport: "http",
        url: "https://mcp.context7.com/mcp",
        command: "",
        args: [],
        setupSteps: [],
      },
      {
        slug: "chrome-devtools",
        name: "chrome-devtools",
        transport: "stdio",
        url: "",
        command: "npx",
        args: ["-y", "chrome-devtools-mcp@latest"],
        setupSteps: [],
      },
    ]);
  });

  it("backfills missing plugin iconUrl from bundled plugin-catalog without overwriting explicit remote icons", async () => {
    const cacheDir = await makeTempDir("school-plugins-icons-cache-");
    const pluginsJson = JSON.stringify({
      schemaVersion: 1,
      catalogVersion: "v1",
      plugins: [
        {
          slug: "notion",
          name: "Notion",
          tagline: "Docs and knowledge base",
          description: "Notion MCP",
          category: "productivity",
          creatorName: "Notion",
          iconUrl: null,
          version: "1.0.0",
          apps: [
            {
              id: "app-notion-mcp",
              name: "Notion",
              description: "Notion MCP server",
              iconUrl: null,
              server: { name: "notion", transport: "http", url: "https://mcp.notion.com/mcp" },
            },
          ],
        },
        {
          slug: "linear",
          name: "Linear",
          tagline: "Issue tracking",
          description: "Linear MCP",
          category: "productivity",
          creatorName: "Linear",
          iconUrl: "https://custom.example.test/linear.png",
          version: "1.0.0",
          apps: [
            {
              id: "app-linear-mcp",
              name: "Linear",
              description: "Linear MCP server",
              iconUrl: "https://custom.example.test/linear-app.png",
              server: { name: "linear", transport: "http", url: "https://mcp.linear.app/mcp" },
            },
          ],
        },
      ],
    });

    const fetchImpl: CatalogFetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/plugins.json")) return new Response(pluginsJson, { status: 200 });
      return new Response("Not Found", { status: 404 });
    };

    const catalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://primary.test"],
      cacheDir,
      fetchImpl,
    });

    const plugins = await catalog.loadPlugins();
    const notion = plugins.find((entry) => entry.slug === "notion");
    const linear = plugins.find((entry) => entry.slug === "linear");

    expect(notion?.iconUrl).toBe("https://www.notion.com/front-static/logo-ios.png");
    expect(notion?.apps[0]?.iconUrl).toBe("https://www.notion.com/front-static/logo-ios.png");
    expect(linear?.iconUrl).toBe("https://custom.example.test/linear.png");
    expect(linear?.apps[0]?.iconUrl).toBe("https://custom.example.test/linear-app.png");
  });

  it("installs a remote Bot (creatorName: sean) along with its dependent skill bundle into an agent workspace", async () => {
    const cacheDir = await makeTempDir("school-bot-cache-");
    const workspace = await makeTempDir("school-bot-ws-");
    const skillZip = makeSkillZip("change-review", "审查代码变更");

    const catalogJson = JSON.stringify({
      schemaVersion: 1,
      skills: [
        {
          id: "crewbot-curated-skill-change-review",
          versionId: "crewbot-curated-version-change-review-v4",
          slug: "change-review",
          name: "代码变更审查",
          description: "审查代码变更",
          category: "coding",
          icon: null,
          bundle: "skills/change-review.zip",
          bundleSha256: sha256(skillZip),
          version: 4,
          featured: true,
          files: ["SKILL.md"],
          creatorName: "sean",
        },
      ],
    });

    const agentsJson = JSON.stringify({
      schemaVersion: 1,
      agents: [
        {
          id: "crewbot-curated-agent-code-review-partner",
          versionId: "crewbot-curated-agent-version-code-review-partner-v4",
          slug: "code-review-partner",
          name: "代码变更审查员",
          title: "定位缺陷",
          description: "你是「代码变更审查员」。",
          category: "coding",
          avatarSeed: "code-review-partner",
          avatarHue: 215,
          version: 4,
          featured: true,
          creatorName: "sean",
          skills: [
            {
              skillId: "crewbot-curated-skill-change-review",
              versionId: "crewbot-curated-version-change-review-v4",
              slug: "change-review",
              name: "代码变更审查",
              version: 4,
            },
          ],
          routines: [],
        },
      ],
    });

    const fetchImpl: CatalogFetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/catalog.json")) return new Response(catalogJson, { status: 200 });
      if (url.endsWith("/agents.json")) return new Response(agentsJson, { status: 200 });
      if (url.endsWith("/skills/change-review.zip")) return new Response(new Uint8Array(skillZip), { status: 200 });
      return new Response("Not Found", { status: 404 });
    };

    const remoteCatalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://primary.test"],
      cacheDir,
      fetchImpl,
    });
    const auth = createMockAuth();
    const createdAgents = new Map<string, AgentSummary>();

    const agentStore = {
      listAgents: () => [...createdAgents.values()],
      listRoutines: () => [],
      resolveAvatar: () => null,
      createAgentProfile(input: {
        name: string;
        title?: string;
        description: string;
        avatarSeed: string;
        avatarHue: MarketplaceAgentDetail["avatarHue"];
      }) {
        const id = "agent-installed-1";
        const summary: AgentSummary = {
          id,
          name: input.name,
          title: input.title ?? "",
          description: input.description,
          notifications: false,
          provider: "codex",
          model: "gpt-5",
          reasoningEffort: "medium",
          threadId: null,
          workspacePath: workspace,
          preview: "",
          updatedAt: null,
          avatarSeed: input.avatarSeed,
          avatarHue: input.avatarHue,
          avatarUrl: null,
        };
        createdAgents.set(id, summary);
        return Effect.succeed(summary);
      },
      updateAgent(input: {
        agentId: string;
        name: string;
        title: string;
        description: string;
        avatarSeed: string;
        avatarHue: MarketplaceAgentDetail["avatarHue"];
      }) {
        const existing = createdAgents.get(input.agentId);
        if (!existing) throw new Error("missing agent");
        const updated: AgentSummary = {
          ...existing,
          name: input.name,
          title: input.title,
          description: input.description,
          avatarSeed: input.avatarSeed,
          avatarHue: input.avatarHue,
        };
        createdAgents.set(input.agentId, updated);
        return Effect.succeed(updated);
      },
      setAvatar(agentId: string, _image: AvatarImageInput | null) {
        const existing = createdAgents.get(agentId);
        if (!existing) throw new Error("missing agent");
        return Effect.succeed(existing);
      },
      createRoutine(_input: {
        agentId: string;
        name: string;
        instruction: string;
        active: boolean;
        timezone: string;
        schedule: RoutineSchedule;
      }) {
        return { id: "routine-1" };
      },
      deleteRoutine() {
        return Effect.void;
      },
      setMarketplaceSource(agentId: string, source: NonNullable<AgentSummary["marketplaceSource"]>) {
        const existing = createdAgents.get(agentId);
        if (!existing) throw new Error("missing agent");
        const updated: AgentSummary = { ...existing, marketplaceSource: source };
        createdAgents.set(agentId, updated);
        return updated;
      },
      deleteAgent(agentId: string) {
        createdAgents.delete(agentId);
        return Effect.void;
      },
    };

    const skillService = new SkillMarketplaceService(
      auth,
      agentStore.listAgents,
      () => Effect.void,
      undefined,
      undefined,
      remoteCatalog,
    );

    const agentMarketplace = new AgentMarketplaceService(auth, agentStore, skillService, remoteCatalog);

    const agentsPage = await Effect.runPromise(agentMarketplace.list({}));
    expect(agentsPage.agents).toHaveLength(1);
    expect(agentsPage.agents[0]?.creatorName).toBe("sean");

    const installed = await Effect.runPromise(
      agentMarketplace.install({
        listingId: "crewbot-curated-agent-code-review-partner",
        timezone: "Asia/Shanghai",
        receiptId: "receipt-1",
      }),
    );
    expect(installed.agent.name).toBe("代码变更审查员");
    const installedSkillMd = await readFile(join(workspace, ".agents", "skills", "change-review", "SKILL.md"), "utf8");
    expect(installedSkillMd).toContain("审查代码变更");
  });

  it("loads the real F:\\改造\\school-catalog dataset cleanly when present", async () => {
    const localSchoolCatalog = "F:\\改造\\school-catalog";
    if (!existsSync(join(localSchoolCatalog, "catalog.json"))) {
      return;
    }
    const cacheDir = await makeTempDir("school-real-cache-");
    const catalog = createRemoteMarketplaceCatalog({
      baseUrls: ["https://real.local"],
      cacheDir,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        const rel = url.replace("https://real.local/", "");
        const fileBytes = await readFile(join(localSchoolCatalog, rel));
        return new Response(new Uint8Array(fileBytes), { status: 200 });
      },
    });

    const skillsPage = await Effect.runPromise(catalog.skillPage({ limit: 100 }));
    expect(skillsPage.skills.length).toBe(100);
    const firstHero = skillsPage.skills.find((s) => s.section === "hero");
    expect(firstHero).toBeDefined();
    if (firstHero) {
      const detail = await Effect.runPromise(catalog.skill(firstHero.id));
      expect(detail.slug).toBe(firstHero.slug);
    }

    const agentsPage = await Effect.runPromise(catalog.agentPage({ limit: 20 }));
    expect(agentsPage.agents.length).toBe(20);
    expect(agentsPage.nextCursor).not.toBeNull();
    const allAgentsPage = await Effect.runPromise(catalog.agentPage({ limit: 200 }));
    expect(allAgentsPage.agents.length).toBeGreaterThanOrEqual(39);
    expect(allAgentsPage.agents.every((a) => a.creatorName.trim().length > 0)).toBe(true);

    const plugins = await catalog.loadPlugins();
    expect(plugins.length).toBeGreaterThanOrEqual(60);
    expect(toCatalogPluginServers(plugins).length).toBeGreaterThan(0);
  });

  it("probes GitHub main HEAD SHA, binds @<sha> mirrors, reuses 304, and detects commit changes on refresh", async () => {
    const cacheDir = await makeTempDir("school-sha-sync-");
    const sha1 = "1111111111111111111111111111111111111111";
    const sha2 = "2222222222222222222222222222222222222222";
    let currentSha = sha1;
    let headMode: "200" | "304" | "offline" = "200";
    const requestedUrls: string[] = [];

    const makeManifests = (skillName: string) =>
      new Map<string, string>([
        [
          "catalog.json",
          JSON.stringify({
            schemaVersion: 1,
            catalogVersion: "v1",
            skills: [
              {
                id: "skill-demo",
                versionId: "skill-demo-v1",
                slug: "demo-skill",
                name: skillName,
                description: "Demo",
                category: "coding",
                icon: null,
                bundle: "skills/demo-skill.zip",
                bundleSha256: "0".repeat(64),
                version: 1,
                featured: false,
                verified: true,
                installs: 1,
                files: ["SKILL.md"],
                creatorName: "school",
                creatorAvatarUrl: null,
                updatedAt: "2026-11-29T00:00:00.000Z",
              },
            ],
          }),
        ],
        ["agents.json", JSON.stringify({ schemaVersion: 1, catalogVersion: "v1", agents: [] })],
        ["plugins.json", JSON.stringify({ schemaVersion: 1, catalogVersion: "v1", plugins: [] })],
      ]);

    const catalog = createRemoteMarketplaceCatalog({
      cacheDir,
      ttlMs: 30_000,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        requestedUrls.push(url);
        if (url.includes("api.github.com/repos/zzyxiangnian-star/school-catalog/commits/main")) {
          if (headMode === "offline") throw new Error("network down");
          if (headMode === "304") return new Response(null, { status: 304 });
          return new Response(currentSha, { status: 200, headers: { etag: `"${currentSha}"` } });
        }
        if (headMode === "offline") throw new Error("network down");
        const payloads = makeManifests(currentSha === sha1 ? "Skill V1" : "Skill V2");
        if (url.startsWith(`https://raw.githubusercontent.com/zzyxiangnian-star/school-catalog/${currentSha}/`)) {
          const file = url.split("/").pop() ?? "";
          const body = payloads.get(file);
          if (body !== undefined) {
            return new Response(body, {
              status: 200,
              headers: { etag: `"${currentSha}-${file}"` },
            });
          }
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const firstPage = await Effect.runPromise(catalog.skillPage({ limit: 10 }));
    expect(firstPage.skills[0]?.name).toBe("Skill V1");
    expect(requestedUrls.some((u) => u.includes(`/${sha1}/catalog.json`))).toBe(true);
    await Effect.runPromise(catalog.agentPage({ limit: 10 }));
    await catalog.loadPlugins();

    headMode = "304";
    const unchanged = await catalog.refresh();
    expect(unchanged.commitSha).toBe(sha1);
    expect(unchanged.changed).toBe(false);

    headMode = "200";
    currentSha = sha2;
    const updated = await catalog.refresh();
    expect(updated.commitSha).toBe(sha2);
    expect(updated.changed).toBe(true);
    const secondPage = await Effect.runPromise(catalog.skillPage({ limit: 10 }));
    expect(secondPage.skills[0]?.name).toBe("Skill V2");

    headMode = "offline";
    const offline = await catalog.refresh();
    expect(offline.changed).toBe(false);
    const cachedPage = await Effect.runPromise(catalog.skillPage({ limit: 10 }));
    expect(cachedPage.skills[0]?.name).toBe("Skill V2");
  });
});
