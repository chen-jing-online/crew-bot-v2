import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ConversationHeader } from "@crewbot/ui/features/conversation/ConversationHeader";
import {
  CONVERSATION_MIN_WIDTH,
  normalizeSidePanelAddress,
  SIDE_PANEL_DEFAULT_WIDTH,
  SIDE_PANEL_MIN_WIDTH,
  SidePanelHeader,
  SidePanelLauncher,
  SidePanelResizer,
} from "@crewbot/ui/features/conversation/SidePanel";
import { cleanup, fireEvent, render, screen, within } from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS } from "../../../stories/fixtures";

const demoAgent = {
  ...STORY_AGENT,
  id: "agent-1",
  name: "新助手",
  title: "竞品资料对比",
};

describe("SidePanel overview, resizer, and header toggle", () => {
  afterEach(() => {
    cleanup();
  });

  it("normalizes browser URLs while keeping file names and search phrases as plain filters", () => {
    expect(normalizeSidePanelAddress("https://github.com/solidjs/solid")).toBe("https://github.com/solidjs/solid");
    expect(normalizeSidePanelAddress("http://127.0.0.1:8080/health")).toBe("http://127.0.0.1:8080/health");
    expect(normalizeSidePanelAddress("localhost:3000/docs")).toBe("http://localhost:3000/docs");
    expect(normalizeSidePanelAddress("36kr.com/newsflashes")).toBe("https://36kr.com/newsflashes");
    expect(normalizeSidePanelAddress("github.com")).toBe("https://github.com");

    expect(normalizeSidePanelAddress("")).toBeNull();
    expect(normalizeSidePanelAddress("竞品对比分析.md")).toBeNull();
    expect(normalizeSidePanelAddress("report.pdf")).toBeNull();
    expect(normalizeSidePanelAddress("index.tsx")).toBeNull();
    expect(normalizeSidePanelAddress("search multiple words")).toBeNull();
  });

  it("omits the permanent Overview tab, triggers direct home/search focus on +, and hides ConversationHeader toggle when open", () => {
    const onCollapse = vi.fn();
    const onToggleMaximized = vi.fn();
    const onFocusSearch = vi.fn();
    const onSelectOverview = vi.fn();
    const { unmount } = render(() => (
      <SidePanelHeader
        panes={[]}
        selected={null}
        overviewSelected={true}
        available={["browser", "files"]}
        maximized={false}
        onSelect={vi.fn()}
        onSelectOverview={onSelectOverview}
        onFocusSearch={onFocusSearch}
        onClose={vi.fn()}
        onToggleMaximized={onToggleMaximized}
        onCollapse={onCollapse}
      />
    ));

    expect(screen.queryByRole("tab", { name: "Overview" })).toBeNull();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    const addButton = screen.getByRole("button", { name: "Add pane" });
    expect(addButton).toBeInTheDocument();
    expect(addButton).not.toHaveAttribute("aria-haspopup", "menu");
    fireEvent.click(addButton);
    expect(onFocusSearch).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("button", { name: "Maximize side panel" })).toBeInTheDocument();
    const collapseButton = screen.getByRole("button", { name: "Close side panel" });
    expect(collapseButton).toBeInTheDocument();
    fireEvent.click(collapseButton);
    expect(onCollapse).toHaveBeenCalledOnce();
    unmount();

    const onSelectPane = vi.fn();
    const onFallbackOverview = vi.fn();
    const { unmount: unmountWithOpenTab } = render(() => (
      <SidePanelHeader
        panes={["browser"]}
        selected={null}
        overviewSelected={true}
        available={["browser", "files"]}
        maximized={false}
        onSelect={onSelectPane}
        onSelectOverview={onFallbackOverview}
        onClose={vi.fn()}
        onToggleMaximized={vi.fn()}
        onCollapse={vi.fn()}
      />
    ));
    expect(screen.queryByRole("tab", { name: "Overview" })).toBeNull();
    const browserTab = screen.getByRole("tab", { name: "Browser" });
    expect(browserTab).toHaveAttribute("aria-selected", "false");
    fireEvent.click(screen.getByRole("button", { name: "Add pane" }));
    expect(onFallbackOverview).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(browserTab);
    expect(onSelectPane).toHaveBeenCalledWith("browser");
    unmountWithOpenTab();

    const modelPicker = {
      provider: "codex" as const,
      value: STORY_MODELS[0]?.id ?? "gpt-5.4",
      reasoningEffort: "medium" as const,
      modelOptions: STORY_MODELS,
      agentStatus: STORY_AGENT_STATUS,
      onChange: vi.fn(),
      onReasoningEffortChange: vi.fn(),
    };

    const { unmount: unmountOpenHeader } = render(() => (
      <ConversationHeader
        agent={demoAgent}
        modelPicker={modelPicker}
        onSettingsIntent={vi.fn()}
        onOpenSettings={vi.fn()}
        sidePanel={{ open: true, onToggle: vi.fn() }}
      />
    ));
    expect(screen.queryByRole("button", { name: /side panel/i })).toBeNull();
    unmountOpenHeader();

    render(() => (
      <ConversationHeader
        agent={demoAgent}
        modelPicker={modelPicker}
        onSettingsIntent={vi.fn()}
        onOpenSettings={vi.fn()}
        sidePanel={{ open: false, onToggle: vi.fn() }}
      />
    ));
    expect(screen.getByRole("button", { name: "Open side panel" })).toBeInTheDocument();
  });

  it("navigates on Enter for URLs, filters live for text queries, hides empty groups, omits Skills & plugins, and caps groups at 5 rows", async () => {
    const onOpen = vi.fn();
    const onOpenUrl = vi.fn();
    const onOpenSideQuestion = vi.fn();

    const sixFiles = Array.from({ length: 6 }, (_, index) => ({
      id: `file-${index + 1}`,
      name: `analysis-part-${index + 1}.md`,
      meta: "12 KB",
      onSelect: vi.fn(),
    }));

    render(() => (
      <SidePanelLauncher
        available={["browser", "files", "voice"]}
        onOpen={onOpen}
        onOpenUrl={onOpenUrl}
        onOpenSideQuestion={onOpenSideQuestion}
        recentFiles={sixFiles}
        subagents={[
          {
            id: "sub-1",
            title: "抓 36 氪近一周新闻稿",
            status: "running",
            meta: "Running",
            onSelect: vi.fn(),
          },
        ]}
        threadsAndQuestions={[]}
        tasks={[]}
      />
    ));

    expect(screen.queryByRole("button", { name: /skills/i })).toBeNull();
    expect(screen.getByRole("region", { name: "Recent files" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Subagents" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Side threads & questions" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Queued & waiting tasks" })).toBeNull();
    expect(screen.queryByText(/appear here/i)).toBeNull();

    const filesSection = screen.getByRole("region", { name: "Recent files" });
    expect(within(filesSection).getByText("analysis-part-5.md")).toBeInTheDocument();
    expect(within(filesSection).queryByText("analysis-part-6.md")).toBeNull();
    const viewAllBtn = within(filesSection).getByRole("button", { name: /All 6/i });
    await fireEvent.click(viewAllBtn);
    expect(within(filesSection).getByText("analysis-part-6.md")).toBeInTheDocument();

    const searchInput = screen.getByRole("textbox", { name: "Search files, threads, or enter a URL" });
    await fireEvent.input(searchInput, { target: { value: "36kr.com/newsflashes" } });
    await fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onOpenUrl).toHaveBeenCalledWith("https://36kr.com/newsflashes");
    expect(searchInput).toHaveValue("");

    await fireEvent.input(searchInput, { target: { value: "36 氪" } });
    expect(screen.queryByRole("region", { name: "Recent files" })).toBeNull();
    expect(screen.getByRole("region", { name: "Subagents" })).toBeInTheDocument();
  });

  it("focuses the overview search box when + returns from an active tab or is clicked on overview", async () => {
    const [overview, setOverview] = createSignal(false);
    const [focusRequest, setFocusRequest] = createSignal(0);
    const selectedPane = () => (overview() ? null : "browser");

    render(() => (
      <div>
        <SidePanelHeader
          panes={["browser"]}
          selected={selectedPane()}
          overviewSelected={overview()}
          available={["browser", "files"]}
          maximized={false}
          onSelect={() => setOverview(false)}
          onSelectOverview={() => setOverview(true)}
          onFocusSearch={() => {
            setOverview(true);
            setFocusRequest((count) => count + 1);
          }}
          onClose={vi.fn()}
          onToggleMaximized={vi.fn()}
          onCollapse={vi.fn()}
        />
        <Show when={overview()}>
          <SidePanelLauncher
            available={["browser", "files"]}
            onOpen={() => setOverview(false)}
            searchFocusRequest={focusRequest()}
          />
        </Show>
      </div>
    ));

    const addButton = screen.getByRole("button", { name: "Add pane" });
    addButton.focus();
    await fireEvent.click(addButton);
    const searchInput = screen.getByRole("textbox", { name: "Search files, threads, or enter a URL" });
    expect(searchInput).toHaveFocus();

    addButton.focus();
    expect(addButton).toHaveFocus();
    await fireEvent.click(addButton);
    expect(searchInput).toHaveFocus();
  });

  it("shows empty hint when all dynamic groups are empty and enforces 320px/380px width bounds on resizer", () => {
    expect(SIDE_PANEL_MIN_WIDTH).toBe(320);
    expect(SIDE_PANEL_DEFAULT_WIDTH).toBe(380);
    expect(CONVERSATION_MIN_WIDTH).toBe(320);

    render(() => (
      <aside id="side-panel-overview">
        <SidePanelResizer
          controls="side-panel-overview"
          value={380}
          max={720}
          onResize={vi.fn()}
          onResizeEnd={vi.fn()}
        />
        <SidePanelLauncher available={["browser", "files"]} onOpen={vi.fn()} />
      </aside>
    ));

    expect(screen.getByText("Files, subagents, and queued tasks from this chat appear here.")).toBeInTheDocument();
    const separator = screen.getByRole("separator", { name: "Resize side panel" });
    expect(separator).toHaveAttribute("aria-valuemin", "320");
    expect(separator).toHaveAttribute("aria-valuenow", "380");
  });

  it("clamps docked side panel width and shrinks conversation layout to prevent overlap on narrow windows while keeping maximized full-width", () => {
    const panelLayoutCss = readFileSync(
      resolve(process.cwd(), "packages/ui/src/features/conversation/styles/panel-layout.css"),
      "utf8",
    );
    const sidePanelCss = readFileSync(
      resolve(process.cwd(), "packages/ui/src/features/conversation/styles/side-panel.css"),
      "utf8",
    );

    expect(panelLayoutCss).toMatch(
      /--effective-side-panel-width:\s*min\(\s*var\(--side-panel-width,\s*var\(--browser-panel-width,\s*380px\)\),\s*max\(220px,\s*calc\(100%\s*-\s*300px\)\)\s*\);/u,
    );
    expect(panelLayoutCss).toContain("width: calc(100% - var(--effective-side-panel-width));");
    expect(panelLayoutCss).toContain("inset-inline-end: calc(var(--effective-side-panel-width) + 16px);");
    expect(panelLayoutCss).toContain("max-width: calc(100% - var(--effective-side-panel-width) - 32px);");
    expect(panelLayoutCss).not.toMatch(/\.conversation-panel\[data-browser-side-panel\][^{]*\{\s*width:\s*100%;/u);

    expect(sidePanelCss).toContain("width: var(--effective-side-panel-width);");
    expect(sidePanelCss).toMatch(
      /\.side-panel-maximized\s*>\s*:is\(\.browser-panel,\s*\.file-preview-panel,\s*\.settings-panel,\s*\.side-panel-header\)\s*\{[^}]*width:\s*100%;/u,
    );
  });
});
