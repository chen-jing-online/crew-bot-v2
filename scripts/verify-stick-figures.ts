import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createCrewBotLogger } from "@crewbot/logging";
import { stickFigureProblems } from "@crewbot/ui/features/agents/stick/stick-verify";

// Checks every stick figure file: the schema, exactly three actions, each starting at t=0 and ending at
// t=1 on the resting pose, a duration of 1.6 to 3 seconds, every point inside the 100x100 box, and
// every prop a keyframe names defined by the figure. Exits non-zero and lists each broken rule.

const FIGURE_DIRECTORY = join(import.meta.dirname, "../packages/ui/src/features/agents/stick/figures");
const logger = createCrewBotLogger("verify-stick-figures");

const files = readdirSync(FIGURE_DIRECTORY).filter((name) => name.endsWith(".json"));
let failures = 0;
for (const name of files) {
  const problems: string[] = [];
  try {
    const parsed = JSON.parse(readFileSync(join(FIGURE_DIRECTORY, name), "utf8"));
    problems.push(...stickFigureProblems(parsed));
    const expectedId = name.replace(/\.json$/, "");
    if (parsed?.id !== expectedId) problems.push(`the figure id must equal the file name, "${expectedId}"`);
  } catch (error) {
    problems.push(`not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (problems.length === 0) continue;
  failures += 1;
  for (const problem of problems) logger.error(`${name}: ${problem}`);
}

if (files.length === 0) {
  logger.error(`No stick figures in ${FIGURE_DIRECTORY}.`);
  process.exit(1);
}
if (failures > 0) {
  logger.error(`${failures} of ${files.length} stick figure files are invalid.`);
  process.exit(1);
}
logger.info(`${files.length} stick figure files are valid.`);
