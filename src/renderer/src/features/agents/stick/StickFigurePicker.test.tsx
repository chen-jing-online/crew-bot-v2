import { StickFigurePicker } from "@crewbot/ui/features/agents/stick/StickFigurePicker";
import { STICK_FIGURES } from "@crewbot/ui/features/agents/stick/stick-figures";
import { screen } from "@solidjs/testing-library";
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("StickFigurePicker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("offers every registered figure in its category, and selects one on click", async () => {
    const chosen: string[] = [];
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => <StickFigurePicker selectedId="guitarist" onSelect={(figure) => chosen.push(figure.id)} />,
      host,
    );
    await settle();
    const labels = {
      daily: "Daily life",
      work: "Work",
      music: "Music",
      sport: "Sports",
      outdoor: "Outdoors",
      yoga: "Yoga and dance",
    } as const;
    // A category shows exactly when some registered figure is in it.
    for (const [category, label] of Object.entries(labels)) {
      const has = STICK_FIGURES.some((figure) => figure.category === category);
      if (has) expect(screen.getByRole("group", { name: label })).toBeInTheDocument();
      else expect(screen.queryByRole("group", { name: label })).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Guitarist" })).toHaveAttribute("aria-pressed", "true");
    screen.getByRole("button", { name: "Umbrella walker" }).click();
    expect(chosen).toEqual(["umbrella-walker"]);
    expect(screen.getAllByRole("button").length).toBe(STICK_FIGURES.length);
    dispose();
    host.remove();
  });

  it("keeps a screen of resting figures out of the animation frame loop", async () => {
    const frames = vi.spyOn(window, "requestAnimationFrame");
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => (
        <>
          {Array.from({ length: 12 }, () => (
            <StickFigurePicker selectedId={null} onSelect={() => {}} />
          ))}
        </>
      ),
      host,
    );
    await settle();
    expect(frames).not.toHaveBeenCalled();
    dispose();
    host.remove();
  });
});
