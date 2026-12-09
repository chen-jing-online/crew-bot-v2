import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

const repositoryRoot = resolve(import.meta.dirname, "..");
const resourcesRoot = join(repositoryRoot, "resources", "marketplace-catalog");

const CatalogSkillSchema = z.object({
  id: z.string(),
  versionId: z.string(),
  slug: z.string(),
  bundle: z.string(),
  bundleSha256: z.string(),
  icon: z.string(),
  iconSha256: z.string(),
  files: z.array(z.string()),
});

const CatalogManifestSchema = z.object({
  catalogVersion: z.string(),
  skills: z.array(CatalogSkillSchema),
});

const AgentsManifestSchema = z.object({
  catalogVersion: z.string(),
  agents: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      skills: z.array(
        z.object({
          skillId: z.string(),
          versionId: z.string(),
        }),
      ),
    }),
  ),
});

const BuilderConfigSchema = z.object({
  extraResources: z
    .array(
      z.object({
        from: z.string().optional(),
        to: z.string().optional(),
      }),
    )
    .optional(),
});

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function collectRelativeFiles(root: string, prefix = ""): string[] {
  const dir = prefix ? join(root, prefix) : root;
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...collectRelativeFiles(root, rel));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files.sort();
}

describe("resources/marketplace-catalog", () => {
  it("contains complete catalog manifests, notices, checksums, and skill artifacts matching SHA256SUMS", () => {
    expect(statSync(resourcesRoot).isDirectory()).toBe(true);
    expect(statSync(join(resourcesRoot, "UPSTREAM_NOTICES.md")).isFile()).toBe(true);

    const checksumRaw = readFileSync(join(resourcesRoot, "SHA256SUMS"), "utf8");
    const checksumLines = checksumRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const recordedChecksums = new Map<string, string>();
    for (const line of checksumLines) {
      const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
      expect(match, `Invalid SHA256SUMS line: ${line}`).not.toBeNull();
      const digest = match?.[1];
      const filePath = match?.[2];
      if (digest && filePath) {
        recordedChecksums.set(filePath, digest);
      }
    }

    const diskFiles = collectRelativeFiles(resourcesRoot).filter((rel) => rel !== "SHA256SUMS");
    expect(diskFiles).toEqual([...recordedChecksums.keys()].sort());

    for (const rel of diskFiles) {
      const actual = sha256Hex(readFileSync(join(resourcesRoot, rel)));
      expect(actual, `Checksum mismatch for ${rel}`).toBe(recordedChecksums.get(rel));
    }
  });

  it("ships valid skill bundles with matching manifest SHA-256 digests, icons, LICENSE, and NOTICE files", () => {
    const catalog = CatalogManifestSchema.parse(JSON.parse(readFileSync(join(resourcesRoot, "catalog.json"), "utf8")));
    const agentsManifest = AgentsManifestSchema.parse(
      JSON.parse(readFileSync(join(resourcesRoot, "agents.json"), "utf8")),
    );

    expect(catalog.catalogVersion).toBe("v4");
    expect(agentsManifest.catalogVersion).toBe(catalog.catalogVersion);
    expect(catalog.skills.length).toBeGreaterThan(0);
    expect(agentsManifest.agents.length).toBeGreaterThan(0);

    const skillVersionIds = new Set<string>();
    for (const skill of catalog.skills) {
      skillVersionIds.add(skill.versionId);

      const bundleBytes = readFileSync(join(resourcesRoot, skill.bundle));
      const iconBytes = readFileSync(join(resourcesRoot, skill.icon));
      expect(sha256Hex(bundleBytes), `Bundle SHA-256 mismatch for ${skill.slug}`).toBe(skill.bundleSha256);
      expect(sha256Hex(iconBytes), `Icon SHA-256 mismatch for ${skill.slug}`).toBe(skill.iconSha256);

      const archiveEntries = unzipSync(bundleBytes);
      const entryNames = Object.keys(archiveEntries).sort();
      expect(entryNames).toEqual([...skill.files].sort());
      expect(entryNames).toContain("SKILL.md");

      const hasNotice = entryNames.includes("NOTICE.txt") || entryNames.includes("NOTICE.md");
      const hasLicense = entryNames.includes("LICENSE.txt") || entryNames.includes("LICENSE");
      expect(hasNotice, `Missing NOTICE file in ${skill.bundle}`).toBe(true);
      expect(hasLicense, `Missing LICENSE file in ${skill.bundle}`).toBe(true);
    }

    for (const agent of agentsManifest.agents) {
      for (const ref of agent.skills) {
        expect(
          skillVersionIds.has(ref.versionId),
          `Agent ${agent.slug} references unknown skill ${ref.versionId}`,
        ).toBe(true);
      }
    }
  });

  it("packages resources/marketplace-catalog via electron-builder extraResources", () => {
    const builderConfig = BuilderConfigSchema.parse(
      parseYaml(readFileSync(join(repositoryRoot, "electron-builder.yml"), "utf8")),
    );
    expect(builderConfig.extraResources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: "resources/marketplace-catalog",
          to: "marketplace-catalog",
        }),
      ]),
    );
  });
});
