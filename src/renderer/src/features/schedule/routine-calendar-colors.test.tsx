import { routineColorSlots } from "@crewbot/ui/features/conversation/RoutineCalendar";
import { describe, expect, it } from "vitest";

describe("routineColorSlots", () => {
  it("gives each of up to four routines its own slot", () => {
    const slots = routineColorSlots(["morning", "weekly", "digest", "backup"]);
    expect(new Set(slots.values()).size).toBe(4);
    expect([...slots.values()]).not.toContain("muted");
  });

  it("does not depend on the order of the ids", () => {
    const ids = ["a-1", "b-2", "c-3", "d-4", "e-5", "f-6"];
    const forward = routineColorSlots(ids);
    const backward = routineColorSlots([...ids].reverse());
    for (const id of ids) expect(backward.get(id)).toBe(forward.get(id));
  });

  it("mutes the routines after the fourth", () => {
    const slots = routineColorSlots(["r1", "r2", "r3", "r4", "r5", "r6"]);
    expect([...slots.values()].filter((slot) => slot === "muted")).toHaveLength(2);
    expect(slots.get("r5")).toBe("muted");
    expect(slots.get("r6")).toBe("muted");
  });

  it("keeps a routine's slot when it is the only one", () => {
    expect(routineColorSlots(["solo"]).get("solo")).toBe(routineColorSlots(["solo"]).get("solo"));
    expect(routineColorSlots(["solo"]).get("solo")).not.toBe("muted");
  });

  it("counts a repeated id once", () => {
    expect(routineColorSlots(["x", "x", "y"]).size).toBe(2);
  });
});
