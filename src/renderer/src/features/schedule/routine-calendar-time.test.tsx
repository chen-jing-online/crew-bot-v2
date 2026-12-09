import { timeZoneLabel } from "@crewbot/ui/features/conversation/RoutineCalendar";
import { describe, expect, it } from "vitest";

const AT = new Date("2026-11-30T06:00:00.000Z");

describe("timeZoneLabel", () => {
  it("names the zone in words and gives its offset, never the IANA id", () => {
    const label = timeZoneLabel("zh", "Asia/Taipei", AT);
    expect(label.offset).toBe("UTC+8");
    expect(label.zone).not.toContain("Asia/");
    expect(label.zone).toContain("台北");
  });

  it("gives UTC a name instead of a bare offset", () => {
    const label = timeZoneLabel("en", "UTC", AT);
    expect(label.offset).toMatch(/^UTC(\+0)?$/);
    expect(label.zone).not.toMatch(/^GMT/);
  });

  it("writes half-hour offsets", () => {
    expect(timeZoneLabel("en", "Asia/Kolkata", AT).offset).toBe("UTC+5:30");
  });
});
