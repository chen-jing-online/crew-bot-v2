import type { ServerSummary } from "@crewbot/contracts/ipc";
import { HelpMenu } from "@crewbot/ui/features/updates/HelpMenu";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { canPublishAgentTemplate } from "./PublishAgent";

function makeServer(kind: "local" | "remote"): ServerSummary {
  return {
    id: kind === "local" ? "local" : "remote-1",
    kind,
    name: kind === "local" ? "Local" : "Remote",
    state: "online",
    apiUrl: kind === "local" ? null : "https://remote.example.com",
    logoUrl: null,
    role: "owner",
    active: true,
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    compatibility: {
      localAppVersion: "0.69.0",
      hostAppVersion: "0.69.0",
      localProtocol: { minimum: 1, maximum: 9 },
      hostProtocol: { minimum: 1, maximum: 9 },
      negotiatedProtocol: 9,
      capabilities: ["agent-publish-v1"],
    },
  };
}

describe("publish and report visibility in personal local mode", () => {
  it("hides agent template publish entry in personal local mode", () => {
    const localServer = makeServer("local");
    const remoteServer = makeServer("remote");

    expect(canPublishAgentTemplate(localServer, false, false)).toBe(false);
    expect(canPublishAgentTemplate(remoteServer, false, false)).toBe(false);
    expect(canPublishAgentTemplate(remoteServer, true, true)).toBe(false);

    expect(canPublishAgentTemplate(localServer, false, false, false)).toBe(true);
    expect(canPublishAgentTemplate(remoteServer, false, false, false)).toBe(true);
    expect(canPublishAgentTemplate(remoteServer, true, true, false)).toBe(true);
    expect(canPublishAgentTemplate(remoteServer, true, false, false)).toBe(false);
  });

  it("renders Guides without removed Discord, report problem, or feedback items", async () => {
    render(() => (
      <HelpMenu
        news={[]}
        onOpen={() => undefined}
        onOpenWhatsNew={vi.fn()}
        onOpenChangelog={vi.fn()}
        onOpenGuides={vi.fn()}
      />
    ));

    const trigger = screen.getByRole("button", { name: "Help" });
    await fireEvent.keyDown(trigger, { key: "Enter" });
    await fireEvent.keyUp(trigger, { key: "Enter" });

    expect(await screen.findByText("Guides")).toBeInTheDocument();
    expect(screen.queryByText("Report a problem")).toBeNull();
    expect(screen.queryByText("Send feedback")).toBeNull();
    expect(screen.queryByText("Join Discord")).toBeNull();
  });
});
