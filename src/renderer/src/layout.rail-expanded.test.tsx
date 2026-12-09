import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { AppInfo } from "@crewbot/contracts/ipc";
import { PageRail } from "@crewbot/ui/features/window/PageRail";
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savePanelWidth } from "./components/panel-width-storage";
import { LayoutProvider, useLayout } from "./layout";
import {
  LEFT_PANEL_DEFAULT,
  RAIL_COLLAPSE_THRESHOLD,
  RAIL_EXPANDED_STORAGE_KEY,
  RAIL_WIDTH_DEFAULT,
  RAIL_WIDTH_MAX,
  RAIL_WIDTH_MIN,
  RAIL_WIDTH_STORAGE_KEY,
} from "./layout-constants";
import { PlatformProvider } from "./platform";

const appInfo = {
  name: "crew bot",
  version: "0.0.0",
  platform: "win32",
  variant: "production",
} satisfies AppInfo;

function Probe() {
  const layout = useLayout();
  return (
    <>
      <span>{layout.railExpanded() ? "drawer-open" : "drawer-closed"}</span>
      <span>{`rail-width:${layout.railWidth()}`}</span>
      <button type="button" onClick={() => layout.setRailExpanded(true)}>
        Save expanded
      </button>
      <button type="button" onClick={() => layout.setRailExpanded(false)}>
        Save collapsed
      </button>
      <button type="button" onClick={() => layout.setSidebarCollapsed(true)}>
        Narrow window
      </button>
      <button type="button" onClick={() => layout.setSidebarCollapsed(false)}>
        Wide window
      </button>
      <PageRail
        hidden={false}
        current="agents"
        pinned={layout.railPinned()}
        onPinChange={layout.setRailPinned}
        expanded={layout.railExpanded()}
        onExpandedChange={layout.setRailExpanded}
        expandedWidth={layout.railWidth()}
        defaultExpandedWidth={RAIL_WIDTH_DEFAULT}
        minExpandedWidth={RAIL_WIDTH_MIN}
        maxExpandedWidth={RAIL_WIDTH_MAX}
        collapseThreshold={RAIL_COLLAPSE_THRESHOLD}
        onResizeWidth={layout.setRailWidth}
        onResizeWidthEnd={(width) => {
          try {
            savePanelWidth(RAIL_WIDTH_STORAGE_KEY, width);
          } catch {
            // Ignore blocked storage in tests.
          }
        }}
        usageRows={[]}
        onAgents={() => undefined}
      />
    </>
  );
}

function mount(): void {
  render(() => (
    <PlatformProvider appInfo={appInfo}>
      <LayoutProvider>
        <Probe />
      </LayoutProvider>
    </PlatformProvider>
  ));
}

describe("page rail drawer choice", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1400 });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("reads a saved open drawer", () => {
    window.localStorage.setItem(RAIL_EXPANDED_STORAGE_KEY, "true");
    mount();
    expect(screen.getByText("drawer-open")).toBeInTheDocument();
  });

  it("saves the choice and the next mount reads it", async () => {
    mount();
    expect(screen.getByText("drawer-closed")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Save expanded" }));

    expect(screen.getByText("drawer-open")).toBeInTheDocument();
    expect(window.localStorage.getItem(RAIL_EXPANDED_STORAGE_KEY)).toBe("true");
    cleanup();
    mount();
    expect(screen.getByText("drawer-open")).toBeInTheDocument();
  });

  it("draws the icon rail in a narrow window without replacing the saved choice", async () => {
    mount();
    await fireEvent.click(screen.getByRole("button", { name: "Save expanded" }));
    await fireEvent.click(screen.getByRole("button", { name: "Narrow window" }));

    expect(screen.getByText("drawer-closed")).toBeInTheDocument();
    expect(window.localStorage.getItem(RAIL_EXPANDED_STORAGE_KEY)).toBe("true");

    await fireEvent.click(screen.getByRole("button", { name: "Wide window" }));
    expect(screen.getByText("drawer-open")).toBeInTheDocument();
  });

  it("keeps the choice for this window when storage is blocked", async () => {
    mount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    await fireEvent.click(screen.getByRole("button", { name: "Save expanded" }));

    expect(screen.getByText("drawer-open")).toBeInTheDocument();
    expect(window.localStorage.getItem(RAIL_EXPANDED_STORAGE_KEY)).toBeNull();
  });

  it("reads a blocked store as the icon rail", () => {
    const read = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function mockGetItem(this: Storage, key: string) {
      if (key === RAIL_EXPANDED_STORAGE_KEY) throw new Error("blocked");
      return read.call(this, key);
    });
    mount();
    expect(screen.getByText("drawer-closed")).toBeInTheDocument();
  });

  it("follows the choice saved by another window", () => {
    mount();
    expect(screen.getByText("drawer-closed")).toBeInTheDocument();

    window.localStorage.setItem(RAIL_EXPANDED_STORAGE_KEY, "true");
    window.dispatchEvent(new StorageEvent("storage", { key: RAIL_EXPANDED_STORAGE_KEY }));

    expect(screen.getByText("drawer-open")).toBeInTheDocument();
  });

  it("defaults the expanded rail to 150px while keeping LEFT_PANEL_DEFAULT at 280px", () => {
    expect(LEFT_PANEL_DEFAULT).toBe(280);
    expect(RAIL_WIDTH_DEFAULT).toBe(150);
    expect(RAIL_WIDTH_MIN).toBe(124);
    expect(RAIL_WIDTH_MAX).toBe(260);
    expect(RAIL_COLLAPSE_THRESHOLD).toBe(96);

    const railCss = readFileSync(resolve(process.cwd(), "packages/ui/src/features/window/page-rail.css"), "utf8");
    expect(railCss).toContain("--window-rail-expanded: 150px;");

    window.localStorage.setItem(RAIL_EXPANDED_STORAGE_KEY, "true");
    mount();
    expect(screen.getByText("rail-width:150")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Pages" });
    expect(nav.style.getPropertyValue("--window-rail-expanded")).toBe("150px");
    const resizer = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    expect(resizer).toHaveAttribute("aria-valuenow", "150");
    expect(resizer).toHaveAttribute("aria-valuemax", "260");
  });

  it("persists rail width via resize handle, restores on remount, snaps closed below threshold, and syncs across storage events", async () => {
    window.localStorage.setItem(RAIL_EXPANDED_STORAGE_KEY, "true");
    mount();

    const nav = screen.getByRole("navigation", { name: "Pages" });
    const resizer = screen.getByRole("separator", { name: "Resize navigation sidebar" });

    await fireEvent.pointerDown(resizer, { button: 0, pointerId: 1, clientX: 150 });
    await fireEvent.pointerMove(window, { pointerId: 1, clientX: 192 });
    await fireEvent.pointerUp(window, { pointerId: 1, clientX: 192 });

    expect(screen.getByText("rail-width:192")).toBeInTheDocument();
    expect(nav.style.getPropertyValue("--window-rail-expanded")).toBe("192px");
    expect(window.localStorage.getItem(RAIL_WIDTH_STORAGE_KEY)).toBe("192");

    cleanup();
    mount();
    expect(screen.getByText("rail-width:192")).toBeInTheDocument();

    window.localStorage.setItem(RAIL_WIDTH_STORAGE_KEY, "220");
    window.dispatchEvent(new StorageEvent("storage", { key: RAIL_WIDTH_STORAGE_KEY }));
    expect(screen.getByText("rail-width:220")).toBeInTheDocument();

    const remountedResizer = screen.getByRole("separator", { name: "Resize navigation sidebar" });
    await fireEvent.dblClick(remountedResizer);
    expect(screen.getByText("rail-width:150")).toBeInTheDocument();
    expect(window.localStorage.getItem(RAIL_WIDTH_STORAGE_KEY)).toBe("150");

    await fireEvent.pointerDown(remountedResizer, { button: 0, pointerId: 2, clientX: 150 });
    await fireEvent.pointerMove(window, { pointerId: 2, clientX: 80 });
    await fireEvent.pointerUp(window, { pointerId: 2, clientX: 80 });

    expect(screen.getByText("drawer-closed")).toBeInTheDocument();
    expect(screen.queryByRole("separator", { name: "Resize navigation sidebar" })).toBeNull();
    expect(window.localStorage.getItem(RAIL_WIDTH_STORAGE_KEY)).toBe("150");
  });
});
