import { describe, expect, it } from "vitest";
import { settingsTabAvailable, settingsTabSelection, settingsTabShown } from "./settings-tabs";

describe("settings tabs", () => {
  const window = { platform: "win32" as const, chatWindow: false };

  it("keeps the updates tab available for self-hosted updates", () => {
    expect(settingsTabAvailable("updates")).toBe(true);
    expect(settingsTabShown("updates", window)).toBe(true);
    expect(settingsTabSelection("updates")).toBe("updates");
  });

  it("rejects removed billing, hosted-servers, mobile-connect, dynamic-island, and agent-dock tabs", () => {
    expect(settingsTabAvailable("billing")).toBe(false);
    expect(settingsTabAvailable("hosted-servers")).toBe(false);
    expect(settingsTabAvailable("mobile-connect")).toBe(false);
    expect(settingsTabAvailable("dynamic-island")).toBe(false);
    expect(settingsTabAvailable("agent-dock")).toBe(false);
    expect(settingsTabSelection("general")).toBe("general");
  });

  it("keeps the local tabs", () => {
    for (const tab of [
      "general",
      "appearance",
      "notifications",
      "voice",
      "computer-use",
      "profile",
      "about",
    ] as const) {
      expect(settingsTabShown(tab, window)).toBe(true);
    }
  });
});
