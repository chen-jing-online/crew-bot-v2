import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BRAND_NAME } from "@crewbot/contracts/brand";
import { Effect } from "effect";
import { zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createLocalMarketplaceCatalog, resolveLocalCreatorName } from "./local-marketplace-catalog";
import { normalizedFiles } from "./skill-package";

const repositoryRoot = resolve(import.meta.dirname, "../..");
const bundledCatalogRoot = join(repositoryRoot, "resources", "marketplace-catalog");

const tempRoots: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function makeSkillZip(markdown: string, extraFiles: Record<string, string> = {}): Uint8Array {
  const encoder = new TextEncoder();
  const entries: Record<string, Uint8Array> = {
    "SKILL.md": encoder.encode(markdown),
  };
  for (const [name, content] of Object.entries(extraFiles)) {
    entries[name] = encoder.encode(content);
  }
  return zipSync(entries);
}

const SAMPLE_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"></svg>';

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("local-marketplace-catalog", () => {
  it("loads the bundled v4 catalog with authentic creator names and non-forged verified flags", async () => {
    const catalog = createLocalMarketplaceCatalog({ root: bundledCatalogRoot });

    const allSkills = await Effect.runPromise(catalog.skillPage({}));
    const allAgents = await Effect.runPromise(catalog.agentPage({}));

    expect(allSkills.skills.length).toBe(17);
    expect(allAgents.agents.length).toBe(6);
    expect(allSkills.skills.every((skill) => skill.verified === false)).toBe(true);
    expect(allAgents.agents.every((agent) => agent.verified === false)).toBe(true);

    const openaiSkill = await Effect.runPromise(catalog.skillBySlug("secure-code-guidance"));
    const anthropicSkill = await Effect.runPromise(catalog.skillBySlug("distinctive-frontend-design"));
    const cursorSkill = await Effect.runPromise(catalog.skillBySlug("pstack"));
    const schoolSkill = await Effect.runPromise(catalog.skillBySlug("cn-office-doc-suite"));
    const grokbotSkill = await Effect.runPromise(catalog.skillBySlug("crawl4ai-web-harvest"));

    expect(openaiSkill.id.startsWith("crewbot-bundled-")).toBe(true);
    expect(anthropicSkill.id.startsWith("crewbot-bundled-")).toBe(true);
    expect(cursorSkill.id.startsWith("crewbot-bundled-")).toBe(true);

    expect(openaiSkill.creatorName).toBe("OpenAI");
    expect(anthropicSkill.creatorName).toBe("Anthropic");
    expect(cursorSkill.creatorName).toBe("Cursor");
    expect(schoolSkill.creatorName).toBe("school");
    expect(grokbotSkill.creatorName).toBe("grokbot");

    const bundleBytes = await Effect.runPromise(catalog.skillBundle(schoolSkill.id));
    const unpacked = normalizedFiles(bundleBytes);
    expect(unpacked["SKILL.md"]).toBeDefined();
    expect(schoolSkill.instructions).toContain("办公文档助手");

    const byId = await Effect.runPromise(catalog.skill(openaiSkill.id));
    expect(byId.slug).toBe("secure-code-guidance");

    const crawlerAgent = await Effect.runPromise(catalog.agent("web-crawler-bot"));
    expect(crawlerAgent.creatorName).toBe("grokbot");
    expect(crawlerAgent.verified).toBe(false);
    expect(crawlerAgent.routineCount).toBe(1);
    const crawlerById = await Effect.runPromise(catalog.agent(crawlerAgent.id));
    expect(crawlerById.name).toBe(crawlerAgent.name);

    const officeAgent = await Effect.runPromise(catalog.agent("office-doc-assistant"));
    expect(officeAgent.creatorName).toBe("school");
    expect(officeAgent.skillCount).toBe(5);
  });

  it("contains valid manifests and catalog notices", async () => {
    const rawCatalogText = await readFile(join(bundledCatalogRoot, "catalog.json"), "utf8");
    const rawAgentsText = await readFile(join(bundledCatalogRoot, "agents.json"), "utf8");
    const rawNoticesText = await readFile(join(bundledCatalogRoot, "UPSTREAM_NOTICES.md"), "utf8");

    expect(rawNoticesText.trim().length).toBeGreaterThan(0);

    const manifestItemSchema = z.object({
      id: z.string(),
      versionId: z.string(),
      creatorName: z.string().optional(),
      license: z.string().optional(),
    });
    const catalogJson = z.object({ skills: z.array(manifestItemSchema) }).parse(JSON.parse(rawCatalogText));
    const agentsJson = z.object({ agents: z.array(manifestItemSchema) }).parse(JSON.parse(rawAgentsText));

    expect(catalogJson.skills.length).toBeGreaterThan(0);
    expect(agentsJson.agents.length).toBeGreaterThan(0);

    const catalog = createLocalMarketplaceCatalog({ root: bundledCatalogRoot });
    const allSkills = await Effect.runPromise(catalog.skillPage({}));
    const allAgents = await Effect.runPromise(catalog.agentPage({}));
    expect(allSkills.skills.length).toBeGreaterThan(0);
    expect(allAgents.agents.length).toBeGreaterThan(0);
  });

  it("maps creator names from source provider, repository, or license", () => {
    expect(resolveLocalCreatorName({ source: { provider: "openai" }, license: "Apache-2.0" })).toBe("OpenAI");
    expect(resolveLocalCreatorName({ source: { provider: "anthropic" }, license: "Apache-2.0" })).toBe("Anthropic");
    expect(resolveLocalCreatorName({ source: { provider: "cursor" }, license: "MIT" })).toBe("Cursor");
    expect(resolveLocalCreatorName({ source: { provider: "school" }, license: "MIT" })).toBe("school");
    expect(resolveLocalCreatorName({ source: { provider: "grokbot" }, license: "MIT" })).toBe("grokbot");
    expect(resolveLocalCreatorName({ source: { provider: "crewbot" }, license: "MIT" })).toBe(BRAND_NAME);
    expect(
      resolveLocalCreatorName({
        source: { repository: "https://github.com/anthropics/skills" },
        license: "Apache-2.0",
      }),
    ).toBe("Anthropic");
    expect(resolveLocalCreatorName({})).toBe(BRAND_NAME);
    expect(resolveLocalCreatorName({ license: "MIT" })).toBe("MIT");
  });

  it("skips corrupt skills, path-traversal records, unsafe zip entries, and agents referencing skipped skills", async () => {
    const parentDir = await makeTempDir("local-catalog-parent-");
    const rootDir = join(parentDir, "catalog");
    await mkdir(join(rootDir, "skills"), { recursive: true });

    await writeFile(join(parentDir, "secret.svg"), SAMPLE_ICON, "utf8");
    await writeFile(join(parentDir, "secret.zip"), makeSkillZip("---\nname: Secret\ndescription: Outside root\n---\n"));

    const goodBundle = makeSkillZip("---\nname: Good Skill\ndescription: Safe bundled skill\n---\nHello world\n");
    const unsafeZipEntryBundle = zipSync({
      "SKILL.md": new TextEncoder().encode("---\nname: Bad Archive\ndescription: Escapes zip\n---\n"),
      "../escape.txt": new TextEncoder().encode("boom"),
    });
    const missingSkillMdBundle = zipSync({
      "README.md": new TextEncoder().encode("no skill markdown"),
    });

    await writeFile(join(rootDir, "skills/good.zip"), goodBundle);
    await writeFile(join(rootDir, "skills/good.icon.svg"), SAMPLE_ICON, "utf8");
    await writeFile(join(rootDir, "skills/corrupt.zip"), Buffer.from("not-a-zip"));
    await writeFile(join(rootDir, "skills/corrupt.icon.svg"), SAMPLE_ICON, "utf8");
    await writeFile(join(rootDir, "skills/unsafe-entry.zip"), unsafeZipEntryBundle);
    await writeFile(join(rootDir, "skills/unsafe-entry.icon.svg"), SAMPLE_ICON, "utf8");
    await writeFile(join(rootDir, "skills/no-md.zip"), missingSkillMdBundle);
    await writeFile(join(rootDir, "skills/no-md.icon.svg"), SAMPLE_ICON, "utf8");

    await writeFile(
      join(rootDir, "catalog.json"),
      JSON.stringify({
        schemaVersion: 1,
        catalogVersion: "v4",
        skills: [
          {
            id: "skill-good",
            versionId: "skill-good-v1",
            slug: "good-skill",
            name: "Good Skill",
            description: "Works offline",
            category: "coding",
            icon: "skills/good.icon.svg",
            bundle: "skills/good.zip",
            bundleSha256: "sha-good",
            version: 1,
            featured: false,
            files: ["SKILL.md"],
            source: { provider: "openai" },
            license: "Apache-2.0",
          },
          {
            id: "skill-traversal-dotdot",
            versionId: "skill-traversal-v1",
            slug: "traversal-dotdot",
            name: "Traversal",
            description: "Should fail insideRoot",
            category: "coding",
            icon: "../secret.svg",
            bundle: "../secret.zip",
            bundleSha256: "sha-traversal",
            version: 1,
            featured: false,
            files: ["SKILL.md"],
          },
          {
            id: "skill-traversal-abs",
            versionId: "skill-abs-v1",
            slug: "traversal-abs",
            name: "Absolute Path",
            description: "Should reject absolute paths",
            category: "coding",
            icon: join(parentDir, "secret.svg"),
            bundle: join(parentDir, "secret.zip"),
            bundleSha256: "sha-abs",
            version: 1,
            featured: false,
            files: ["SKILL.md"],
          },
          {
            id: "skill-corrupt",
            versionId: "skill-corrupt-v1",
            slug: "corrupt-skill",
            name: "Corrupt",
            description: "Corrupt zip",
            category: "coding",
            icon: "skills/corrupt.icon.svg",
            bundle: "skills/corrupt.zip",
            bundleSha256: "sha-corrupt",
            version: 1,
            featured: false,
            files: ["SKILL.md"],
          },
          {
            id: "skill-unsafe-entry",
            versionId: "skill-unsafe-entry-v1",
            slug: "unsafe-entry",
            name: "Unsafe Archive",
            description: "Unsafe archive member",
            category: "coding",
            icon: "skills/unsafe-entry.icon.svg",
            bundle: "skills/unsafe-entry.zip",
            bundleSha256: "sha-unsafe",
            version: 1,
            featured: false,
            files: ["SKILL.md"],
          },
          {
            id: "skill-no-md",
            versionId: "skill-no-md-v1",
            slug: "no-md",
            name: "Missing SKILL.md",
            description: "Missing SKILL.md",
            category: "coding",
            icon: "skills/no-md.icon.svg",
            bundle: "skills/no-md.zip",
            bundleSha256: "sha-nomd",
            version: 1,
            featured: false,
            files: ["README.md"],
          },
          {
            id: "skill-bad-schema",
            slug: "bad-schema",
          },
        ],
      }),
      "utf8",
    );

    await writeFile(
      join(rootDir, "agents.json"),
      JSON.stringify({
        schemaVersion: 1,
        catalogVersion: "v4",
        agents: [
          {
            id: "agent-good",
            versionId: "agent-good-v1",
            slug: "good-agent",
            name: "Good Agent",
            title: "Safe agent",
            description: "Uses valid skill",
            category: "coding",
            avatarSeed: "good-agent",
            avatarHue: 215,
            version: 1,
            featured: true,
            skills: [
              {
                skillId: "skill-good",
                versionId: "skill-good-v1",
                slug: "good-skill",
                name: "Good Skill",
                version: 1,
              },
            ],
            routines: [],
          },
          {
            id: "agent-broken-dep",
            versionId: "agent-broken-dep-v1",
            slug: "broken-dep-agent",
            name: "Broken Dep Agent",
            title: "References skipped skill",
            description: "Should be skipped",
            category: "coding",
            avatarSeed: "broken-dep-agent",
            avatarHue: 215,
            version: 1,
            featured: false,
            skills: [
              {
                skillId: "skill-traversal-dotdot",
                versionId: "skill-traversal-v1",
                slug: "traversal-dotdot",
                name: "Traversal",
                version: 1,
              },
            ],
            routines: [],
          },
        ],
      }),
      "utf8",
    );

    const catalog = createLocalMarketplaceCatalog({ root: rootDir });
    const skillsPage = await Effect.runPromise(catalog.skillPage({}));
    const agentsPage = await Effect.runPromise(catalog.agentPage({}));

    expect(skillsPage.skills.map((skill) => skill.slug)).toEqual(["good-skill"]);
    expect(skillsPage.skills[0]?.creatorName).toBe("OpenAI");
    expect(skillsPage.skills[0]?.verified).toBe(false);
    expect(agentsPage.agents.map((agent) => agent.name)).toEqual(["Good Agent"]);
  });

  it("deduplicates concurrent loads into one read and clears cached promise after failure for retry", async () => {
    let catalogReads = 0;
    let shouldFailFirst = true;
    const firstGate = Promise.withResolvers<void>();
    const secondGate = Promise.withResolvers<void>();

    const catalog = createLocalMarketplaceCatalog({
      root: bundledCatalogRoot,
      readText: async (filePath) => {
        if (filePath.endsWith("catalog.json")) {
          catalogReads += 1;
          if (shouldFailFirst) {
            await firstGate.promise;
            shouldFailFirst = false;
            throw new Error("Transient I/O error");
          }
          await secondGate.promise;
        }
        return readFile(filePath, "utf8");
      },
      readBinary: async (filePath) => new Uint8Array(await readFile(filePath)),
      modifiedAt: async (filePath) => (await stat(filePath)).mtime.toISOString(),
    });

    const firstAttemptPromise = Promise.allSettled([
      Effect.runPromise(catalog.skillPage({})),
      Effect.runPromise(catalog.agentPage({})),
      Effect.runPromise(catalog.skillBySlug("cn-office-doc-suite")),
    ]);
    firstGate.resolve();
    const firstAttempt = await firstAttemptPromise;

    expect(catalogReads).toBe(1);
    expect(firstAttempt.every((result) => result.status === "rejected")).toBe(true);

    const secondAttemptPromise = Promise.all([
      Effect.runPromise(catalog.skillPage({})),
      Effect.runPromise(catalog.agentPage({})),
      Effect.runPromise(catalog.skillBySlug("cn-office-doc-suite")),
    ]);
    secondGate.resolve();
    const secondAttempt = await secondAttemptPromise;

    expect(catalogReads).toBe(2);
    expect(secondAttempt[0].skills.length).toBe(17);
    expect(secondAttempt[1].agents.length).toBe(6);
    expect(secondAttempt[2].slug).toBe("cn-office-doc-suite");
  });

  it("supports category, featured, verified, keyword filters and cursor pagination", async () => {
    const catalog = createLocalMarketplaceCatalog({ root: bundledCatalogRoot });

    const page1 = await Effect.runPromise(catalog.skillPage({ limit: 6 }));
    const page2 = await Effect.runPromise(catalog.skillPage({ cursor: page1.nextCursor ?? undefined, limit: 6 }));
    const page3 = await Effect.runPromise(catalog.skillPage({ cursor: page2.nextCursor ?? undefined, limit: 6 }));

    expect(page1.skills.length).toBe(6);
    expect(page2.skills.length).toBe(6);
    expect(page3.skills.length).toBe(5);
    expect(page3.nextCursor).toBeNull();

    const featuredAgents = await Effect.runPromise(catalog.agentPage({ featured: true }));
    expect(featuredAgents.agents.length).toBe(4);
    expect(featuredAgents.agents.every((agent) => agent.featured)).toBe(true);

    const codingSkills = await Effect.runPromise(catalog.skillPage({ category: "coding", query: "secure" }));
    expect(codingSkills.skills.some((skill) => skill.slug === "secure-code-guidance")).toBe(true);

    const documentSkills = await Effect.runPromise(catalog.skillPage({ category: "documents", query: "办公文档" }));
    expect(documentSkills.skills.some((skill) => skill.slug === "cn-office-doc-suite")).toBe(true);

    const verifiedOnly = await Effect.runPromise(catalog.skillPage({ verified: true }));
    expect(verifiedOnly.skills).toEqual([]);

    const unverifiedOnly = await Effect.runPromise(catalog.skillPage({ verified: false }));
    expect(unverifiedOnly.skills.length).toBe(17);
  });
});
