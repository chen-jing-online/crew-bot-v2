import { describe, expect, it } from "vitest";
import { CREWBOT_DYNAMIC_TOOLS, CREWBOT_TOOL_DEFINITIONS } from "./crewbot-tools";

const SITE_TOOLS = ["list_sites", "publish_site", "replace_site", "delete_site"];

describe("personal local mode site tools", () => {
  it("registers no site publish tool", () => {
    const names = CREWBOT_TOOL_DEFINITIONS.map((tool) => tool.name);
    const catalog = CREWBOT_DYNAMIC_TOOLS.tools.map((tool) => tool.name);
    for (const tool of SITE_TOOLS) {
      expect(names).not.toContain(tool);
      expect(catalog).not.toContain(tool);
    }
  });
});
