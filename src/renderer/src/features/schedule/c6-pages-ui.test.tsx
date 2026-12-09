import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RoutineCalendar } from "@crewbot/ui/features/conversation/RoutineCalendar";
import { LibraryPage } from "@crewbot/ui/features/files/LibraryPage";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FILES_AGENTS, FILES_NOW, FILES_ROWS } from "../../../stories/files-fixtures";
import { MarketplaceStory } from "../../../stories/marketplace-story-support";

describe("C-6 Schedule and Library UI", () => {
  afterEach(() => {
    cleanup();
  });
  it("renders RoutineCalendar month view by default with tabs and G8 empty state", async () => {
    const onCreate = vi.fn();
    const { unmount } = render(() => (
      <RoutineCalendar
        routines={[]}
        runs={[]}
        agents={FILES_AGENTS.slice(0, 1)}
        now={new Date("2026-11-26T10:00:00.000Z")}
        timeZone="UTC"
        onOpenRoutine={vi.fn()}
        onOpenAgent={vi.fn()}
        onCreateRoutine={onCreate}
      />
    ));
    expect(screen.getByRole("heading", { name: "No scheduled tasks yet" })).toBeInTheDocument();
    const createButton = screen.getAllByRole("button", { name: /New scheduled task/i })[0];
    if (!createButton) throw new Error("Missing create button");
    fireEvent.click(createButton);
    expect(onCreate).toHaveBeenCalledWith(FILES_AGENTS[0]?.id);
    unmount();

    const onOpenRoutine = vi.fn();
    render(() => (
      <RoutineCalendar
        routines={[
          {
            id: "r-1",
            name: "Morning digest",
            agentIds: [FILES_AGENTS[0]?.id ?? "chief"],
            schedule: { kind: "daily", time: "09:00" },
          },
        ]}
        runs={[
          {
            id: "run-1",
            routineId: "r-1",
            at: "2026-11-26T09:00:00.000Z",
            status: "active",
          },
        ]}
        agents={FILES_AGENTS}
        now={new Date("2026-11-26T08:00:00.000Z")}
        timeZone="UTC"
        onOpenRoutine={onOpenRoutine}
        onOpenAgent={vi.fn()}
      />
    ));
    expect(screen.getByRole("tab", { name: "Month" })).toHaveAttribute("aria-selected", "true");
    const routinesTab = screen.getByRole("tab", { name: "Scheduled tasks" });
    expect(routinesTab).toHaveTextContent(/^Scheduled tasks$/u);
    fireEvent.click(routinesTab);
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Scheduled tasks" })).toHaveAttribute("aria-selected", "true"),
    );
    const routineButton = screen.getAllByText("Morning digest")[0];
    if (!routineButton) throw new Error("Missing routine button");
    fireEvent.click(routineButton);
    expect(onOpenRoutine).toHaveBeenCalledWith("r-1");
  });

  it("renders Schedule title with display heading styles in desktop window mode without a routines tab count badge", () => {
    render(() => (
      <RoutineCalendar
        routines={[
          {
            id: "r-1",
            name: "Morning digest",
            agentIds: [FILES_AGENTS[0]?.id ?? "chief"],
            schedule: { kind: "daily", time: "09:00" },
          },
        ]}
        runs={[]}
        agents={FILES_AGENTS}
        now={new Date("2026-11-26T08:00:00.000Z")}
        timeZone="UTC"
        onOpenRoutine={vi.fn()}
        onOpenAgent={vi.fn()}
        onBack={vi.fn()}
        frame="window"
      />
    ));

    const region = screen.getByRole("region", { name: "Schedule" });
    expect(region).toHaveAttribute("data-frame", "window");
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("heading", { name: "Schedule" })).toBeInTheDocument();
    expect(within(header).getByText(/1 scheduled task/i)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Scheduled tasks" })).toHaveTextContent(/^Scheduled tasks$/u);

    const calendarCss = readFileSync(
      resolve(process.cwd(), "packages/ui/src/features/conversation/styles/routine-calendar.css"),
      "utf8",
    );
    expect(calendarCss).toContain(".routine-planner-title .page-header-title");
    expect(calendarCss).toContain("font-family: var(--crewbot-font-serif);");
    expect(calendarCss).toContain("font-size: var(--crewbot-text-title);");
    expect(calendarCss).toContain("line-height: var(--crewbot-leading-title);");
    expect(calendarCss).toContain("letter-spacing: var(--crewbot-tracking-tight);");
    expect(calendarCss).not.toContain(".routine-planner-tab-count");
  });

  it("renders LibraryPage in grid view with assistant picker and floating selection pill", async () => {
    render(() => (
      <LibraryPage
        files={FILES_ROWS}
        agents={FILES_AGENTS}
        now={FILES_NOW}
        canDelete={true}
        initialView="grid"
        initialSelectedIds={[FILES_ROWS[0]?.id ?? "f1"]}
        onOpen={vi.fn()}
        onAction={vi.fn()}
        onSaveFiles={vi.fn(async () => 0)}
        onDeleteFiles={vi.fn(async () => 0)}
      />
    ));
    expect(screen.getByRole("button", { name: "Filter by assistant" })).toHaveTextContent("All assistants");
    expect(screen.getByRole("tab", { name: "Grid" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("1 selected")).toBeInTheDocument();
  });

  it("renders Marketplace G8 empty state without mascot when query matches nothing", async () => {
    render(() => (
      <MarketplaceStory
        outcome="connects"
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "apps";
            draft.query = "zzznomatch";
          })
        }
      />
    ));
    expect(await screen.findByRole("heading", { name: "Marketplace" })).toBeInTheDocument();
    expect(await screen.findByText(/No .* match/i)).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
