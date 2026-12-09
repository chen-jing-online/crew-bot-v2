import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isDynamicRecord, isString } from "@crewbot/contracts/runtime-values";
import { createCrewBotLogger } from "@crewbot/logging";
import { releaseNotesProblems } from "./release-notes";
import { whatsNewTranslationProblems } from "./whats-new-translations";

const logger = createCrewBotLogger("release-preflight");

const packageJson = JSON.parse(await readFile("package.json", "utf8"));
if (!isDynamicRecord(packageJson) || !isString(packageJson.version)) {
  throw new Error("package.json has no valid version.");
}
const changelog = await readFile("CHANGELOG.md", "utf8");
const failures: string[] = [];

if (!/^\d+\.\d+\.\d+$/.test(packageJson.version)) failures.push("package version is not semver");
failures.push(...releaseNotesProblems(changelog, packageJson.version));
failures.push(...whatsNewTranslationProblems(packageJson.version));
if (run("git", ["status", "--porcelain"])) failures.push("working tree is not clean");
if (run("git", ["tag", "--list", `v${packageJson.version}`])) {
  failures.push(`tag v${packageJson.version} already exists`);
}

if (failures.length > 0) {
  logger.error("crew bot release preflight failed:\n");
  for (const failure of failures) logger.error(`- ${failure}`);
  logger.error("\nNo release tag was created.");
  process.exitCode = 1;
} else {
  logger.info(`crew bot v${packageJson.version} release preflight passed.`);
}

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: "utf8" }).trim();
}
