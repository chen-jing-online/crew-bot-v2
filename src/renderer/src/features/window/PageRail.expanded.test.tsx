import { PERSONAL_LOCAL_MODE } from "@crewbot/contracts/personal-local-mode";
import { Button } from "@crewbot/ui";
import { PageRail, type PageRailPinnablePage } from "@crewbot/ui/features/window/PageRail";
import { fireEvent, render, screen, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";

const drawerPages = ["Routines", "Workflows", "Schedule", "Usage", "Library"] as const;

function RailHarness() {
  const [expanded, setExpanded] = createSignal(false);
  const [pinned, setPinned] = createSignal<readonly PageRailPinnablePage[]>(["usage"]);
  return (
    <PageRail
      hidden={false}
      current={null}
      expanded={expanded()}
      onExpandedChange={setExpanded}
      pinned={pinned()}
      onPinChange={(page, pin) =>
        setPinned((pages) => (pin ? [...pages, page] : pages.filter((other) => other !== page)))
      }
      usageRows={[]}
      onAgents={() => undefined}
      onRoutines={() => undefined}
      onWorkflows={() => undefined}
      onSchedule={() => undefined}
      onUsage={() => undefined}
      onLibrary={() => undefined}
      onMarketplace={() => undefined}
      onSettings={() => undefined}
      help={
        <Button type="button" class="window-rail-button" aria-label="Help">
          ?
        </Button>
      }
      server={<span>Local server</span>}
    />
  );
}

const toggleNames = new Set(["Expand sidebar", "Collapse sidebar"]);

function railButtonNames(): string[] {
  const nav = screen.getByRole("navigation", { name: "Pages" });
  return within(nav)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? "")
    .filter((name) => !toggleNames.has(name));
}

describe("page rail drawer", () => {
  it("toggles aria-expanded without adding rows or group titles", async () => {
    render(() => <RailHarness />);
    const nav = screen.getByRole("navigation", { name: "Pages" });
    const toggle = screen.getByRole("button", { name: "Expand sidebar" });

    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(nav).not.toHaveAttribute("data-expanded");
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    for (const name of drawerPages) {
      if (name === "Usage") continue;
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByText("Workspace", { selector: ":not([hidden])" })).toBeNull();
    expect(screen.queryByText("Tools", { selector: ":not([hidden])" })).toBeNull();

    toggle.focus();
    expect(toggle).toHaveFocus();
    await fireEvent.click(toggle);

    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-expanded", "true");
    expect(nav).toHaveAttribute("data-expanded", "");
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    expect(screen.getByText("Chats")).toBeInTheDocument();
    expect(screen.getByText("Usage")).toBeInTheDocument();
    expect(screen.getByText("More")).toBeInTheDocument();
    expect(screen.queryByText("Workspace")).toBeNull();
    expect(screen.queryByText("Tools")).toBeNull();
    expect(screen.queryByText("Server")).toBeNull();
    expect(screen.queryByRole("button", { name: "View all usage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Routines" })).toBeNull();
    expect(screen.getByRole("button", { name: "Help" })).toBeInTheDocument();
  });

  it("pins a More menu row onto the rail", async () => {
    render(() => <RailHarness />);
    expect(screen.queryByRole("button", { name: "Schedule" })).toBeNull();

    const more = screen.getByRole("button", { name: "More" });
    await fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" });
    const pin = screen.getByRole("menuitemcheckbox", { name: "Pin Schedule to the rail" });
    expect(pin).not.toBeChecked();
    await fireEvent.pointerUp(pin, { button: 0, pointerType: "mouse" });
    expect(pin).toBeChecked();
    await fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Schedule" })).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Schedule" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pin Schedule to the rail" })).toBeNull();
  });

  it("keeps the same buttons in both states and opens search from either", async () => {
    const onOpenSearch = vi.fn();
    const [expanded, setExpanded] = createSignal(false);
    render(() => (
      <PageRail
        hidden={false}
        current={null}
        expanded={expanded()}
        onExpandedChange={setExpanded}
        pinned={["usage"]}
        onPinChange={() => undefined}
        usageRows={[]}
        onOpenSearch={onOpenSearch}
        onAgents={() => undefined}
        onRoutines={() => undefined}
        onWorkflows={() => undefined}
        onSchedule={() => undefined}
        onUsage={() => undefined}
        onLibrary={() => undefined}
        onMarketplace={() => undefined}
        onSettings={() => undefined}
        help={
          <Button type="button" class="window-rail-button" aria-label="Help">
            ?
          </Button>
        }
      />
    ));

    const collapsed = railButtonNames();
    expect(collapsed[0]).toBe("Search");
    expect(collapsed).toContain("Marketplace");
    expect(collapsed).toContain("More");
    expect(collapsed.indexOf("Marketplace")).toBeLessThan(collapsed.indexOf("More"));
    const nav = screen.getByRole("navigation", { name: "Pages" });
    const endRegion = nav.querySelector(".window-rail-end");
    expect(endRegion?.querySelector('[aria-label="Marketplace"]')).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(onOpenSearch).toHaveBeenCalledOnce();

    await fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    const opened = railButtonNames();
    expect(opened).toEqual(collapsed);
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(onOpenSearch).toHaveBeenCalledTimes(2);
  });

  it("omits Workflows from the rail and the More menu in personal local mode", async () => {
    const [expanded, setExpanded] = createSignal(false);
    render(() => (
      <PageRail
        hidden={false}
        current={null}
        expanded={expanded()}
        onExpandedChange={setExpanded}
        pinned={["routines", "workflows", "schedule", "usage", "library"]}
        onPinChange={() => undefined}
        usageRows={[]}
        onAgents={() => undefined}
        onRoutines={() => undefined}
        onWorkflows={PERSONAL_LOCAL_MODE ? undefined : () => undefined}
        onSchedule={() => undefined}
        onUsage={() => undefined}
        onLibrary={() => undefined}
        onMarketplace={() => undefined}
        onSettings={() => undefined}
        help={
          <Button type="button" class="window-rail-button" aria-label="Help">
            ?
          </Button>
        }
        server={<span>Local server</span>}
      />
    ));

    const kept = ["Chats", "Routines", "Schedule", "Usage", "Library"] as const;
    expect(screen.queryByRole("button", { name: "Workflows" })).toBeNull();
    for (const name of kept) expect(screen.getByRole("button", { name })).toBeInTheDocument();

    const more = screen.getByRole("button", { name: "More" });
    await fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" });
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("menuitem", { name: "Workflows" })).toBeNull();
    expect(screen.queryByRole("menuitemcheckbox", { name: "Pin Workflows to the rail" })).toBeNull();
    for (const name of ["Routines", "Schedule", "Usage", "Library"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }

    await fireEvent.pointerDown(more, { button: 0, pointerType: "mouse" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.queryByRole("button", { name: "Workflows" })).toBeNull();
    expect(screen.queryByText("Workflows")).toBeNull();
    expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
    for (const name of kept) {
      expect(within(screen.getByRole("button", { name })).getByText(name)).toBeInTheDocument();
    }
  });
});
