import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BRAND_NAME } from "@crewbot/contracts/brand";
import type { AgentSummary, AvatarImageInput, MarketplaceAgentDetail, RoutineSchedule } from "@crewbot/contracts/ipc";
import { sourceText } from "@crewbot/i18n/source";
import { Effect } from "effect";
import { zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { runCauseEffect } from "../backend/effect-boundary";
import { AgentMarketplaceService } from "./agent-marketplace-service";
import { CentralAuthOperationError } from "./central-auth-effects";
import type { GitHubFetch } from "./github-device-flow";
import { githubSkillSource } from "./github-skill-source";
import { createLocalMarketplaceCatalog, type LocalMarketplaceCatalog } from "./local-marketplace-catalog";
import { LocalSkillLibrary } from "./local-skill-library";
import { SkillMarketplaceService } from "./skill-marketplace-service";

const repositoryRoot = resolve(import.meta.dirname, "../..");
const bundledCatalogRoot = join(repositoryRoot, "resources", "marketplace-catalog");

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

function createSpyAuth() {
  const requests: Array<{ path: string; method: string }> = [];
  const downloads: string[] = [];

  return {
    requests,
    downloads,
    requestAuthorized<T>(path: string, init: RequestInit): Effect.Effect<T, CentralAuthOperationError> {
      requests.push({ path, method: init.method ?? "GET" });
      return Effect.fail(new CentralAuthOperationError({ cause: new Error(`Unexpected remote request: ${path}`) }));
    },
    downloadAuthorized(path: string): Effect.Effect<Uint8Array, CentralAuthOperationError> {
      downloads.push(path);
      return Effect.fail(new CentralAuthOperationError({ cause: new Error(`Unexpected remote download: ${path}`) }));
    },
    resolveApiUrl(path: string): string {
      return `https://auth.example.invalid${path}`;
    },
  };
}

function makeAgentSummary(id: string, workspacePath: string, name = "Test Agent"): AgentSummary {
  return {
    id,
    name,
    title: "",
    description: "",
    notifications: false,
    provider: "codex",
    model: "gpt-5",
    reasoningEffort: "medium",
    threadId: null,
    workspacePath,
    preview: "",
    updatedAt: null,
    avatarSeed: id,
    avatarHue: null,
    avatarUrl: null,
  };
}

describe("marketplace services in personal local mode", () => {
  it("browses, queries, installs skills, and lists installed skills without calling requestAuthorized", async () => {
    const workspace = await makeTempDir("local-skill-ws-");
    const agent = makeAgentSummary("agent-local-1", workspace);
    const auth = createSpyAuth();
    const localCatalog = createLocalMarketplaceCatalog({ root: bundledCatalogRoot });
    const service = new SkillMarketplaceService(
      auth,
      () => [agent],
      () => Effect.void,
      undefined,
      undefined,
      localCatalog,
    );

    const page = await Effect.runPromise(service.list({ query: "办公文档" }));
    expect(page.skills.some((skill) => skill.slug === "cn-office-doc-suite")).toBe(true);
    expect(page.skills.every((skill) => !skill.id.startsWith("crewbot-") && skill.creatorName !== "crew bot")).toBe(
      true,
    );

    const bySlug = await Effect.runPromise(service.getBySlug("cn-office-doc-suite"));
    const byId = await Effect.runPromise(service.get(bySlug.id));
    expect(byId.id).toBe(bySlug.id);
    expect(byId.verified).toBe(false);

    const mine = await Effect.runPromise(service.listMine());
    expect(mine).toEqual([]);

    const installed = await Effect.runPromise(service.install({ agentId: agent.id, skillId: byId.id }));
    expect(installed.skillId).toBe(byId.id);
    expect(installed.slug).toBe("cn-office-doc-suite");
    expect(installed.state).toBe("installed");

    const installedList = await Effect.runPromise(service.listInstalled(agent.id));
    expect(installedList.map((entry) => entry.skillId)).toContain(byId.id);

    const writtenSkill = await readFile(
      join(workspace, ".agents", "skills", "cn-office-doc-suite", "SKILL.md"),
      "utf8",
    );
    expect(writtenSkill).toContain("办公文档助手");
    const claudeSkill = await readFile(join(workspace, ".claude", "skills", "cn-office-doc-suite", "SKILL.md"), "utf8");
    expect(claudeSkill).toContain("办公文档助手");

    expect(auth.requests).toEqual([]);
    expect(auth.downloads).toEqual([]);
  });

  it("installs an agent template with bundled skills and routines without calling requestAuthorized", async () => {
    const baseDir = await makeTempDir("local-agent-tpl-");
    const auth = createSpyAuth();
    const localCatalog = createLocalMarketplaceCatalog({ root: bundledCatalogRoot });

    const createdAgents = new Map<string, AgentSummary>();
    const createdRoutines: Array<{
      id: string;
      agentId: string;
      name: string;
      instruction: string;
      active: boolean;
      timezone: string;
      schedule: RoutineSchedule;
    }> = [];

    const skillService = new SkillMarketplaceService(
      auth,
      () => [...createdAgents.values()],
      () => Effect.void,
      undefined,
      undefined,
      localCatalog,
    );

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
        return Effect.tryPromise(async () => {
          const id = `agent-${randomUUID()}`;
          const workspacePath = join(baseDir, id);
          await mkdir(workspacePath, { recursive: true });
          const summary: AgentSummary = {
            ...makeAgentSummary(id, workspacePath, input.name),
            title: input.title ?? "",
            description: input.description,
            avatarSeed: input.avatarSeed,
            avatarHue: input.avatarHue,
          };
          createdAgents.set(id, summary);
          return summary;
        }).pipe(Effect.orDie);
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
      createRoutine(input: {
        agentId: string;
        name: string;
        instruction: string;
        active: boolean;
        timezone: string;
        schedule: RoutineSchedule;
      }) {
        const id = `routine-${randomUUID()}`;
        createdRoutines.push({ id, ...input });
        return { id };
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

    const agentMarketplace = new AgentMarketplaceService(auth, agentStore, skillService, localCatalog);

    const agentPage = await Effect.runPromise(agentMarketplace.list({}));
    expect(
      agentPage.agents.every((entry) => !entry.id.startsWith("crewbot-") && entry.creatorName !== "crew bot"),
    ).toBe(true);
    const targetSummary = agentPage.agents.find((entry) => entry.id === "grokbot-agent-web-crawler-bot");
    expect(targetSummary).toBeDefined();
    expect(targetSummary?.routineCount).toBe(1);
    expect(targetSummary?.skillCount).toBe(1);
    if (!targetSummary) return;

    const detail = await Effect.runPromise(agentMarketplace.get(targetSummary.id));
    const listing = await Effect.runPromise(agentMarketplace.getListing(targetSummary.id));
    expect(listing.id).toBe(detail.id);
    expect(detail.routines.length).toBe(1);
    expect(await Effect.runPromise(agentMarketplace.listMine())).toEqual([]);

    const result = await Effect.runPromise(
      agentMarketplace.install({
        listingId: detail.id,
        timezone: "Asia/Shanghai",
        receiptId: randomUUID(),
      }),
    );

    expect(result.agent.name).toBe(detail.name);
    expect(result.agent.marketplaceSource?.listingId).toBe(detail.id);
    expect(result.agent.marketplaceSource?.skillIds).toEqual(detail.skills.map((skill) => skill.skillId));
    expect(createdRoutines.length).toBe(1);

    const installedSkills = await Effect.runPromise(skillService.listInstalled(result.agent.id));
    expect(installedSkills.length).toBe(detail.skills.length);
    for (const skill of detail.skills) {
      const skillFile = await readFile(
        join(result.agent.workspacePath, ".agents", "skills", skill.slug, "SKILL.md"),
        "utf8",
      );
      expect(skillFile.length).toBeGreaterThan(0);
    }

    // Also verify a multi-skill bundled agent (office-doc-assistant) installs all 5 skills cleanly.
    const officeResult = await Effect.runPromise(
      agentMarketplace.install({
        listingId: "school-agent-office-doc-assistant",
        timezone: "Asia/Shanghai",
        receiptId: randomUUID(),
      }),
    );
    const officeSkills = await Effect.runPromise(skillService.listInstalled(officeResult.agent.id));
    expect(officeSkills.length).toBe(5);

    expect(auth.requests).toEqual([]);
    expect(auth.downloads).toEqual([]);
  });

  it("keeps SHA-256, slug, versionId, and existing-symlink guards intact for local catalog installs", async () => {
    const workspace = await makeTempDir("local-skill-guards-");
    const outsideTarget = await makeTempDir("local-skill-outside-");
    await writeFile(join(outsideTarget, "secret.txt"), "do not overwrite", "utf8");
    const agent = makeAgentSummary("agent-guard-1", workspace);
    const auth = createSpyAuth();

    const validBundle = zipSync({
      "SKILL.md": new TextEncoder().encode("---\nname: Guard Skill\ndescription: Guard check\n---\nBody\n"),
    });
    const wrongSlugBundle = zipSync({
      "SKILL.md": new TextEncoder().encode("---\nname: Wrong Slug\ndescription: Wrong slug\n---\nBody\n"),
    });
    const validSha = createHash("sha256").update(validBundle).digest("hex");
    const wrongSlugSha = createHash("sha256").update(wrongSlugBundle).digest("hex");

    const fakeCatalog: LocalMarketplaceCatalog = {
      skillPage: () => Effect.succeed({ skills: [], nextCursor: null }),
      skill(skillId) {
        if (skillId === "bad-sha") {
          return Effect.succeed({
            id: "bad-sha",
            versionId: "v1",
            slug: "guard-skill",
            name: "Guard Skill",
            description: "Guard check",
            category: "coding",
            creatorName: BRAND_NAME,
            version: 1,
            installs: 0,
            featured: false,
            verified: false,
            iconUrl: null,
            updatedAt: "2026-10-14T00:00:00.000Z",
            bundleSha256: "0".repeat(64),
            files: ["SKILL.md"],
            instructions: "Body",
          });
        }
        if (skillId === "bad-slug") {
          return Effect.succeed({
            id: "bad-slug",
            versionId: "v1",
            slug: "guard-skill",
            name: "Guard Skill",
            description: "Guard check",
            category: "coding",
            creatorName: BRAND_NAME,
            version: 1,
            installs: 0,
            featured: false,
            verified: false,
            iconUrl: null,
            updatedAt: "2026-10-14T00:00:00.000Z",
            bundleSha256: wrongSlugSha,
            files: ["SKILL.md"],
            instructions: "Body",
          });
        }
        return Effect.succeed({
          id: "symlink-skill",
          versionId: "v1",
          slug: "guard-skill",
          name: "Guard Skill",
          description: "Guard check",
          category: "coding",
          creatorName: BRAND_NAME,
          version: 1,
          installs: 0,
          featured: false,
          verified: false,
          iconUrl: null,
          updatedAt: "2026-10-14T00:00:00.000Z",
          bundleSha256: validSha,
          files: ["SKILL.md"],
          instructions: "Body",
        });
      },
      skillBySlug: () => Effect.fail(new Error("not used")),
      skillBundle(skillId) {
        return Effect.succeed(skillId === "bad-slug" ? wrongSlugBundle : validBundle);
      },
      agentPage: () => Effect.succeed({ agents: [], nextCursor: null }),
      agent: () => Effect.fail(new Error("not used")),
    };

    const service = new SkillMarketplaceService(
      auth,
      () => [agent],
      () => Effect.void,
      undefined,
      undefined,
      fakeCatalog,
    );

    await expect(runCauseEffect(service.install({ agentId: agent.id, skillId: "bad-sha" }))).rejects.toThrow(
      sourceText("error.skill.bundleMismatch"),
    );

    await expect(runCauseEffect(service.install({ agentId: agent.id, skillId: "bad-slug" }))).rejects.toThrow(
      sourceText("error.skill.metadataMismatch"),
    );

    await expect(
      runCauseEffect(
        service.installVersion({ agentId: agent.id, skillId: "symlink-skill", versionId: "wrong-version" }),
      ),
    ).rejects.toThrow(sourceText("error.skill.notFound"));

    await mkdir(join(workspace, ".agents", "skills"), { recursive: true });
    await symlink(outsideTarget, join(workspace, ".agents", "skills", "guard-skill"), "junction");
    await expect(runCauseEffect(service.install({ agentId: agent.id, skillId: "symlink-skill" }))).rejects.toThrow(
      sourceText("error.skill.installPathSymlink"),
    );

    expect(auth.requests).toEqual([]);
    expect(auth.downloads).toEqual([]);
  });

  it("still uses requestAuthorized when no local catalog is injected", async () => {
    const auth = createSpyAuth();
    const skillService = new SkillMarketplaceService(auth, () => []);
    const agentService = new AgentMarketplaceService(
      auth,
      {
        listAgents: () => [],
        listRoutines: () => [],
        resolveAvatar: () => null,
        createAgentProfile: () => Effect.die("unused"),
        updateAgent: () => Effect.die("unused"),
        setAvatar: () => Effect.die("unused"),
        createRoutine: () => ({ id: "unused" }),
        deleteRoutine: () => Effect.void,
        setMarketplaceSource: () => {
          throw new Error("unused");
        },
        deleteAgent: () => Effect.void,
      },
      skillService,
    );

    await Effect.runPromiseExit(skillService.list({}));
    await Effect.runPromiseExit(agentService.list({}));

    expect(auth.requests).toEqual([
      { path: "/v1/skills/?", method: "GET" },
      { path: "/v1/marketplace/agents/?", method: "GET" },
    ]);
  });

  it("keeps GitHub direct link skill install working in personal local mode without requestAuthorized", async () => {
    const workspace = await makeTempDir("local-github-ws-");
    const agent = makeAgentSummary("agent-github-1", workspace);
    const auth = createSpyAuth();
    const localCatalog = createLocalMarketplaceCatalog({ root: bundledCatalogRoot });
    const commitSha = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
    const skillMarkdown =
      "---\nname: github-demo-skill\ndescription: Demo skill from GitHub.\n---\nRun the GitHub demo workflow.\n";
    const githubUrls: string[] = [];

    const githubFetch: GitHubFetch = async (url) => {
      githubUrls.push(url);
      if (url === "https://api.github.com/repos/acme/demo-repo/commits/HEAD") {
        return new Response(
          JSON.stringify({ sha: commitSha, commit: { committer: { date: "2026-01-15T00:00:00.000Z" } } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === `https://api.github.com/repos/acme/demo-repo/git/trees/${commitSha}?recursive=1`) {
        return new Response(
          JSON.stringify({
            truncated: false,
            tree: [
              { path: "skills/github-demo-skill/SKILL.md", type: "blob", size: skillMarkdown.length, mode: "100644" },
              { path: "skills/github-demo-skill/notes.txt", type: "blob", size: 11, mode: "100644" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === `https://raw.githubusercontent.com/acme/demo-repo/${commitSha}/skills/github-demo-skill/SKILL.md`) {
        return new Response(skillMarkdown, { status: 200 });
      }
      if (url === `https://raw.githubusercontent.com/acme/demo-repo/${commitSha}/skills/github-demo-skill/notes.txt`) {
        return new Response("hello note\n", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const service = new SkillMarketplaceService(
      auth,
      () => [agent],
      () => Effect.void,
      undefined,
      githubSkillSource(githubFetch),
      localCatalog,
    );

    const source = await runCauseEffect(service.readGithub("https://github.com/acme/demo-repo"));
    expect(source.owner).toBe("acme");
    expect(source.repo).toBe("demo-repo");
    expect(source.skills).toHaveLength(1);
    const targetSkill = source.skills[0];
    expect(targetSkill?.slug).toBe("github-demo-skill");
    if (!targetSkill) throw new Error("Expected GitHub skill to be discovered");

    const installed = await runCauseEffect(service.install({ agentId: agent.id, skillId: targetSkill.id }));
    expect(installed.skillId).toBe(targetSkill.id);
    expect(installed.origin).toBe("marketplace");
    expect(await readFile(join(workspace, ".agents", "skills", "github-demo-skill", "notes.txt"), "utf8")).toBe(
      "hello note\n",
    );
    expect(await readFile(join(workspace, ".claude", "skills", "github-demo-skill", "SKILL.md"), "utf8")).toContain(
      "github-demo-skill",
    );
    expect(githubUrls.length).toBeGreaterThanOrEqual(3);
    expect(auth.requests).toEqual([]);
    expect(auth.downloads).toEqual([]);
  });

  it("keeps local library and workspace folder skills working in personal local mode without requestAuthorized", async () => {
    const root = await makeTempDir("local-folder-skill-");
    const libraryRoot = join(root, "library");
    const workspace = join(root, "workspace");
    const sourceFolder = join(workspace, "drafts", "folder-imported-skill");
    const unmanagedFolder = join(workspace, ".agents", "skills", "direct-folder-skill");
    await mkdir(sourceFolder, { recursive: true });
    await mkdir(unmanagedFolder, { recursive: true });
    await writeFile(
      join(sourceFolder, "SKILL.md"),
      "---\nname: folder-imported-skill\ndescription: Imported from local folder.\n---\nFollow local instructions.\n",
    );
    await writeFile(join(sourceFolder, "script.sh"), "#!/bin/sh\necho ok\n");
    await writeFile(
      join(unmanagedFolder, "SKILL.md"),
      "---\nname: direct-folder-skill\ndescription: Placed directly in workspace skills folder.\n---\nUse direct folder skill.\n",
    );

    const agent = makeAgentSummary("agent-folder-1", workspace);
    const auth = createSpyAuth();
    const localCatalog = createLocalMarketplaceCatalog({ root: bundledCatalogRoot });
    const library = new LocalSkillLibrary(libraryRoot, () => [agent]);
    const service = new SkillMarketplaceService(
      auth,
      () => [agent],
      () => Effect.void,
      library,
      undefined,
      localCatalog,
    );

    const created = await runCauseEffect(library.create(agent.id, "drafts/folder-imported-skill"));
    expect(created.slug).toBe("folder-imported-skill");
    expect(created.version).toBe(1);

    const installedLocal = await runCauseEffect(
      service.installLocal({ agentId: agent.id, skillId: created.id, revision: created.version }),
    );
    expect(installedLocal.skillId).toBe(created.id);
    expect(installedLocal.origin).toBe("local");

    const installedList = await runCauseEffect(service.listInstalled(agent.id));
    expect(installedList.some((skill) => skill.skillId === created.id && skill.origin === "local")).toBe(true);
    expect(installedList.some((skill) => skill.slug === "direct-folder-skill" && skill.origin === "workspace")).toBe(
      true,
    );
    expect(auth.requests).toEqual([]);
    expect(auth.downloads).toEqual([]);
  });
});
