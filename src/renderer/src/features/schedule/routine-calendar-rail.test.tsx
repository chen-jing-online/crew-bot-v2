import { RoutineCalendar } from "@crewbot/ui/features/conversation/RoutineCalendar";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { FILES_AGENTS } from "../../../stories/files-fixtures";

const NOW = new Date("2026-11-26T10:00:00.000Z");
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000 - 3_600_000).toISOString();

describe("schedule side column", () => {
  it("lists a daily routine once, not once a run, with its recent results", () => {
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
        runs={[1, 2, 3, 4, 5, 6].map((offset) => ({
          id: `next-${offset}`,
          routineId: "r-1",
          at: day(offset),
          status: "active",
        }))}
        nearbyRuns={[
          { id: "past-1", routineId: "r-1", at: day(-2), status: "completed" },
          { id: "past-2", routineId: "r-1", at: day(-1), status: "failed" },
          { id: "next-1", routineId: "r-1", at: day(1), status: "active" },
        ]}
        agents={FILES_AGENTS}
        now={NOW}
        timeZone="UTC"
        onOpenRoutine={onOpenRoutine}
        onOpenAgent={vi.fn()}
      />
    ));
    // The countdown and one row in the next 7 days, whatever the number of runs.
    expect(screen.getAllByRole("button", { name: "Open routine Morning digest" })).toHaveLength(2);
    const [open] = screen.getAllByRole("button", { name: "Open routine Morning digest" });
    if (!open) throw new Error("Missing routine button");
    fireEvent.click(open);
    expect(onOpenRoutine).toHaveBeenCalledWith("r-1");
  });
});
