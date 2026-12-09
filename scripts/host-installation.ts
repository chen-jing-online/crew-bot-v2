import { z } from "zod";
import { HOST_MANAGER_DIRECTORY } from "../src/main/host-update-files";

export const HOST_TEAM_ID = process.env.APPLE_TEAM_ID?.trim() ?? "";
export const HOST_PACKAGE_ID = "xyz.zzyxiangnian.crewbot.host";
export const HOST_DAEMON_PLIST = "/Library/LaunchDaemons/xyz.zzyxiangnian.crewbot.host-manager.plist";
export const HOST_AGENT_PLIST = "/Library/LaunchAgents/xyz.zzyxiangnian.crewbot.relaunch.plist";
export const HOST_EXECUTABLES = ["host-manager", "crewbot-host", "create-tenants"] as const;
export const HOST_FILES = [
  ...HOST_EXECUTABLES.map((name) => `${HOST_MANAGER_DIRECTORY}/${name}`),
  `${HOST_MANAGER_DIRECTORY}/crewbot-relaunch.sh`,
  `${HOST_MANAGER_DIRECTORY}/host-release.json`,
  HOST_DAEMON_PLIST,
  HOST_AGENT_PLIST,
  "/usr/local/bin/crewbot-host",
] as const;
export const hostReleaseSchema = z
  .object({
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    commit: z.string().regex(/^[a-f0-9]{40}$/),
    arch: z.literal("arm64"),
  })
  .strict();

export function hostExecutableRequirement(name: string): string {
  if (!HOST_EXECUTABLES.some((entry) => entry === name)) throw new Error("Unknown host executable.");
  const teamClause = HOST_TEAM_ID ? ` and certificate leaf[subject.OU] = "${HOST_TEAM_ID}"` : "";
  return `=anchor apple generic and identifier "xyz.zzyxiangnian.crewbot.host.${name}"${teamClause} and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`;
}

export function hostFileMode(path: string) {
  return path.endsWith(".plist") || path.endsWith(".json") ? 0o644 : 0o755;
}
