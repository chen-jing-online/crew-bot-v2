import { type AgentSummary, CREWBOT_COMMIT_TRAILER, DEFAULT_AGENT_DEFAULTS } from "@crewbot/contracts/ipc";
import { describe, expect, it } from "vitest";
import { CREWBOT_TOOL_DEFINITIONS } from "../crewbot-tools";
import { developerInstructions } from "./developer-instructions";

describe("personal local mode developer instructions", () => {
  it("does not include the commit trailer", () => {
    const text = developerInstructions(agent(), "/tmp/shared", [], "/tmp/automation", {
      ...DEFAULT_AGENT_DEFAULTS,
      commitCoAuthor: true,
    });
    expect(CREWBOT_COMMIT_TRAILER).toContain("Co-authored-by: crew bot");
    expect(text).not.toContain(CREWBOT_COMMIT_TRAILER);
    expect(text).not.toContain("Co-authored-by");
    expect(text).not.toContain("send_feedback");
    expect(CREWBOT_TOOL_DEFINITIONS.map((tool) => tool.name)).not.toContain("send_feedback");
  });
});

function agent(): AgentSummary {
  return {
    id: "chief",
    provider: "codex",
    name: "Chief",
    title: "Coordinator",
    description: "",
    notifications: true,
    model: "gpt-5.6-luna",
    reasoningEffort: "medium",
    threadId: "crewbot-thread-chief",
    workspacePath: "/tmp/crewbot-chief",
    preview: "42",
    updatedAt: "2026-08-18T10:00:01.000Z",
    avatarSeed: "chief",
    avatarHue: null,
    avatarUrl: null,
  };
}
