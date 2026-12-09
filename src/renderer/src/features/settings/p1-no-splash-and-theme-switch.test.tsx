import { render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockCrewBot } from "../../../stories/mock-crewbot";
import { App } from "../../App";
import { skipStartupSplash } from "../../AppView";
import { syncAppearance } from "../../appearance-choice";

const cleanups: Array<() => void> = [];

function stubBrowserGlobals(): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => setTimeout(callback, 0));
  if (typeof globalThis.ResizeObserver === "undefined") {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
  }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.unstubAllGlobals();
});

describe("P-1 startup splash removal & instant theme switching", () => {
  it("applies light/dark theme changes synchronously without calling startViewTransition", async () => {
    stubBrowserGlobals();
    const previousApi = window.crewbot;
    const mock = createMockCrewBot();
    window.crewbot = mock.api;
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, "startViewTransition");
    const startViewTransition = vi.fn();
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      writable: true,
      value: startViewTransition,
    });
    cleanups.push(() => {
      if (originalDescriptor) Object.defineProperty(document, "startViewTransition", originalDescriptor);
      else Reflect.deleteProperty(document, "startViewTransition");
      delete document.documentElement.dataset.crewbotColorScheme;
      window.localStorage.clear();
      mock.dispose();
      window.crewbot = previousApi;
    });

    syncAppearance({ windowGlass: true });
    await waitFor(() => expect(document.documentElement.dataset.crewbotColorScheme).toBeDefined());

    await mock.api.setAppAppearancePreference({ appearance: "light", palette: null });
    expect(document.documentElement.dataset.crewbotColorScheme).toBe("light");

    await mock.api.setAppAppearancePreference({ appearance: "dark", palette: null });
    expect(document.documentElement.dataset.crewbotColorScheme).toBe("dark");
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it("enters workspace directly without mounting AppLoadingScreen startup splash", async () => {
    stubBrowserGlobals();
    const previousApi = window.crewbot;
    const mock = createMockCrewBot();
    window.crewbot = mock.api;
    cleanups.push(() => {
      mock.dispose();
      window.crewbot = previousApi;
    });

    skipStartupSplash();
    const { unmount } = render(() => <App />);
    cleanups.push(() => {
      unmount();
    });

    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Application menu" })).toBeInTheDocument();
      expect(screen.queryByRole("status", { name: /Loading/i })).toBeNull();
    });
  });
});
