import { StickFigureSvg } from "@crewbot/ui/features/agents/stick/StickFigureSvg";
import { STICK_FIGURES } from "@crewbot/ui/features/agents/stick/stick-figures";
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

const figure = STICK_FIGURES[0];

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function mount(count: number, interactive: boolean) {
  const host = document.createElement("div");
  document.body.append(host);
  if (!figure) throw new Error("No stick figure ships.");
  const shown = figure;
  const dispose = render(
    () => (
      <>
        {Array.from({ length: count }, () => (
          <StickFigureSvg figure={shown} size={48} interactive={interactive} />
        ))}
      </>
    ),
    host,
  );
  return {
    host,
    dispose: () => {
      dispose();
      host.remove();
    },
  };
}

describe("StickFigureSvg", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("draws filled paths only, in the theme ink, with no strokes", async () => {
    const { host, dispose } = mount(1, false);
    await settle();
    const svg = host.querySelector("svg.stick-figure");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 100 100");
    const paths = host.querySelectorAll("path");
    expect(paths.length).toBeGreaterThan(6);
    for (const path of paths) {
      expect(path.getAttribute("stroke")).toBeNull();
      expect(path.getAttribute("stroke-linecap")).toBeNull();
      expect(path.getAttribute("fill")).toBeNull();
    }
    dispose();
  });

  it("keeps fifty resting avatars out of the animation frame loop", async () => {
    const frames = vi.spyOn(window, "requestAnimationFrame");
    const { dispose } = mount(50, false);
    await settle();
    expect(frames).not.toHaveBeenCalled();
    dispose();
  });

  it("acts on hover when interactive", async () => {
    const frames = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    const { host, dispose } = mount(1, true);
    await settle();
    host.querySelector(".stick-figure")?.dispatchEvent(new Event("pointerenter"));
    expect(frames).toHaveBeenCalled();
    dispose();
  });

  it("stays at rest on hover under reduced motion", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    const frames = vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    const { host, dispose } = mount(1, true);
    await settle();
    host.querySelector(".stick-figure")?.dispatchEvent(new Event("pointerenter"));
    host.querySelector(".stick-figure")?.dispatchEvent(new Event("click"));
    await settle();
    expect(frames).not.toHaveBeenCalled();
    dispose();
  });
});
