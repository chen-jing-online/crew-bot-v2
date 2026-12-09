import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const DEFAULT_OUT_PATH = resolve(REPO_ROOT, "..", "phone-relay-deploy.tar.gz");

const stringMapSchema = z.record(z.string(), z.string());
const packageManifestSchema = z.object({
  name: z.string().min(1),
  version: z.string().optional(),
  private: z.boolean().optional(),
  type: z.string().optional(),
  exports: z.union([z.string(), stringMapSchema]).optional(),
  scripts: stringMapSchema.optional(),
  dependencies: stringMapSchema.optional(),
  peerDependencies: stringMapSchema.optional(),
  optionalDependencies: stringMapSchema.optional(),
});

type PackageManifest = z.output<typeof packageManifestSchema>;

interface RootDeployManifest {
  readonly name: string;
  readonly private: true;
  readonly type: "module";
  readonly workspaces: readonly string[];
}

function parseOutPath(argv: readonly string[]): string {
  let outPath: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg === "--out") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error("Missing path argument after --out.");
      }
      outPath = resolve(process.cwd(), value);
      index += 1;
      continue;
    }
    if (arg.startsWith("--out=")) {
      const value = arg.slice("--out=".length);
      if (value.length === 0) {
        throw new Error("Missing path argument in --out=<path>.");
      }
      outPath = resolve(process.cwd(), value);
      continue;
    }
    throw new Error(`Unknown CLI argument: ${arg}`);
  }
  return outPath ?? DEFAULT_OUT_PATH;
}

function runCommand(command: string, args: readonly string[], cwd: string): void {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.error) {
    throw new Error(`Failed to execute ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with status ${String(result.status)}`);
  }
}

function ensureMobilePwaBuilt(): string {
  const mobilePwaDir = join(REPO_ROOT, "out", "mobile-pwa");
  const indexHtmlPath = join(mobilePwaDir, "index.html");
  const themeInitPath = join(mobilePwaDir, "theme-init.js");

  if (!existsSync(indexHtmlPath) || !existsSync(themeInitPath)) {
    process.stdout.write("Building out/mobile-pwa via bun run build:mobile-pwa...\n");
    runCommand("bun", ["run", "build:mobile-pwa"], REPO_ROOT);
  }

  if (!existsSync(indexHtmlPath)) {
    throw new Error(`Missing built Mobile PWA entry: ${indexHtmlPath}`);
  }
  if (!existsSync(themeInitPath) || statSync(themeInitPath).size === 0) {
    throw new Error(`Missing or empty Mobile PWA theme-init.js: ${themeInitPath}`);
  }

  const html = readFileSync(indexHtmlPath, "utf8");
  if (html.includes("<script>")) {
    throw new Error("out/mobile-pwa/index.html contains a literal <script> tag.");
  }
  const inlineScriptTag = /<script\b(?![^>]*\bsrc=)[^>]*>/iu.exec(html);
  if (inlineScriptTag !== null) {
    throw new Error(`out/mobile-pwa/index.html contains an inline script tag: ${inlineScriptTag[0]}`);
  }

  return mobilePwaDir;
}

function sanitizePackageManifest(sourcePath: string): string {
  const parsed: PackageManifest = packageManifestSchema.parse(JSON.parse(readFileSync(sourcePath, "utf8")));
  const serialized = `${JSON.stringify(parsed, null, 2)}\n`;
  if (serialized.includes('"catalog:')) {
    throw new Error(`Sanitized manifest still contains catalog: reference: ${sourcePath}`);
  }
  return serialized;
}

function transformComposeFile(sourcePath: string): string {
  const source = readFileSync(sourcePath, "utf8");
  const buildBlockPattern =
    /^( {4})build:\r?\n\1 {2}context: \.\.\/\.\.\r?\n\1 {2}dockerfile: services\/phone-relay\/Dockerfile$/m;
  if (!buildBlockPattern.test(source)) {
    throw new Error(`Expected monorepo build block not found in ${sourcePath}`);
  }
  const volumePattern = /\.\.\/\.\.\/out\/mobile-pwa:\/app\/mobile-pwa:ro/u;
  if (!volumePattern.test(source)) {
    throw new Error(`Expected monorepo mobile-pwa volume mount not found in ${sourcePath}`);
  }

  const transformed = source
    .replace(buildBlockPattern, "$1build: .")
    .replaceAll("../../out/mobile-pwa:/app/mobile-pwa:ro", "./mobile-pwa:/app/mobile-pwa:ro");

  if (transformed.includes("../..")) {
    throw new Error(`Transformed docker-compose.yml still contains '../..': ${sourcePath}`);
  }
  return transformed;
}

function packPhoneRelayDeploy(outPath: string): void {
  const mobilePwaDir = ensureMobilePwaBuilt();
  const stagingRoot = mkdtempSync(join(tmpdir(), "crewbot-phone-relay-pack-"));
  const deployRoot = join(stagingRoot, "phone-relay");

  try {
    mkdirSync(join(deployRoot, "packages", "phone-e2e"), { recursive: true });
    mkdirSync(join(deployRoot, "services", "phone-relay"), { recursive: true });
    mkdirSync(join(deployRoot, "deploy"), { recursive: true });

    const rootManifest: RootDeployManifest = {
      name: "crewbot-phone-relay-deploy",
      private: true,
      type: "module",
      workspaces: ["packages/phone-e2e", "services/phone-relay"],
    };
    writeFileSync(join(deployRoot, "package.json"), `${JSON.stringify(rootManifest, null, 2)}\n`, "utf8");

    writeFileSync(
      join(deployRoot, "packages", "phone-e2e", "package.json"),
      sanitizePackageManifest(join(REPO_ROOT, "packages", "phone-e2e", "package.json")),
      "utf8",
    );
    writeFileSync(
      join(deployRoot, "services", "phone-relay", "package.json"),
      sanitizePackageManifest(join(REPO_ROOT, "services", "phone-relay", "package.json")),
      "utf8",
    );

    cpSync(join(REPO_ROOT, "packages", "phone-e2e", "src"), join(deployRoot, "packages", "phone-e2e", "src"), {
      recursive: true,
    });
    cpSync(join(REPO_ROOT, "services", "phone-relay", "src"), join(deployRoot, "services", "phone-relay", "src"), {
      recursive: true,
    });
    cpSync(mobilePwaDir, join(deployRoot, "mobile-pwa"), { recursive: true });

    copyFileSync(join(REPO_ROOT, "services", "phone-relay", "Dockerfile"), join(deployRoot, "Dockerfile"));
    copyFileSync(join(REPO_ROOT, "services", "phone-relay", ".env.example"), join(deployRoot, ".env.example"));
    copyFileSync(
      join(REPO_ROOT, "services", "phone-relay", "deploy", "nginx-relay.conf"),
      join(deployRoot, "deploy", "nginx-relay.conf"),
    );

    writeFileSync(
      join(deployRoot, "docker-compose.yml"),
      transformComposeFile(join(REPO_ROOT, "services", "phone-relay", "docker-compose.yml")),
      "utf8",
    );

    const outDir = dirname(outPath);
    const outFile = basename(outPath);
    mkdirSync(outDir, { recursive: true });
    rmSync(outPath, { force: true });

    runCommand("tar", ["-czf", outFile, "-C", stagingRoot, "phone-relay"], outDir);

    if (!existsSync(outPath) || statSync(outPath).size === 0) {
      throw new Error(`Tarball was not created or is empty: ${outPath}`);
    }
    process.stdout.write(`Packed standalone phone-relay deploy bundle at ${outPath}\n`);
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }
}

const targetOutPath = parseOutPath(process.argv.slice(2));
packPhoneRelayDeploy(targetOutPath);
