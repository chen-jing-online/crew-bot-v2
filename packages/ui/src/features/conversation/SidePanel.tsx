import type { AppTextKey } from "@crewbot/i18n";
import {
  AudioLines,
  Button,
  buttonVariants,
  CircleAlert,
  CircleCheck,
  Clock3,
  DropdownMenu,
  EllipsisVertical,
  FileText,
  Folder,
  Input,
  LoaderCircle,
  Maximize2,
  MessageCircleQuestionMark,
  MessageSquare,
  Minimize2,
  Monitor,
  PanelRight,
  Plus,
  Search,
  Settings,
  Tabs,
  Workflow,
  X,
} from "@crewbot/ui";
import { PanelResizer } from "@crewbot/ui/components/PanelResizer";
import {
  AttachmentReferenceVisual,
  attachmentReferenceTone,
} from "@crewbot/ui/features/conversation/AttachmentReference";
import { ComputerIcon } from "@crewbot/ui/features/conversation/ConversationIcons";
import { type TextValue, useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, flush, onSettled, Show } from "solid-js";

/** Shared width bounds for all docked right-side panels. */
export const SIDE_PANEL_DEFAULT_WIDTH = 380;
export const SIDE_PANEL_MIN_WIDTH = 320;
export const SIDE_PANEL_MAX_WIDTH = 1600;
export const CONVERSATION_MIN_WIDTH = 320;
export const SIDE_PANEL_RESIZER_WIDTH = 6;

/** Max rows shown per dynamic group in the overview before folding behind "All N ›". */
const GROUP_ROW_LIMIT = 5;

/** A tab starts to move after the pointer moves this far, so a click stays a click. */
const DRAG_START = 4;
/** The prefix of a file tab's value. */
const FILE_VALUE = "file:";

/** Drops the click that immediately follows a completed file-tab drag. */
function swallowNextClick(): void {
  const stop = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  queueMicrotask(() => window.removeEventListener("click", stop, { capture: true }));
}

/** Common file extensions so searching a bare file name like `report.md` filters instead of navigating. */
const FILE_EXTENSION_SET = new Set([
  "md",
  "mdx",
  "txt",
  "log",
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "csv",
  "tsv",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "ico",
  "bmp",
  "json",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "xml",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "css",
  "scss",
  "py",
  "rs",
  "go",
  "java",
  "kt",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "sh",
  "bash",
  "ps1",
  "sql",
  "zip",
  "tar",
  "gz",
  "7z",
  "rar",
  "mp3",
  "wav",
  "ogg",
  "mp4",
  "mov",
  "webm",
]);

/**
 * Normalizes a URL-like input entered into the side-panel search bar.
 * Returns a navigable `http:` / `https:` URL when the query looks like an address, or `null` when
 * it should act as a plain text filter.
 */
export function normalizeSidePanelAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/u.test(trimmed)) return null;
  if (/^https?:\/\//iu.test(trimmed)) {
    return URL.canParse(trimmed) ? trimmed : null;
  }
  if (/^localhost(?::\d+)?(?:\/.*)?$/iu.test(trimmed)) {
    const candidate = `http://${trimmed}`;
    return URL.canParse(candidate) ? candidate : null;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/.*)?$/u.test(trimmed)) {
    const candidate = `http://${trimmed}`;
    return URL.canParse(candidate) ? candidate : null;
  }
  const slashIndex = trimmed.indexOf("/");
  const hostAndPort = slashIndex >= 0 ? trimmed.slice(0, slashIndex) : trimmed;
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d+)?$/iu.test(hostAndPort)) {
    return null;
  }
  if (slashIndex < 0 && !hostAndPort.includes(":")) {
    const lastDot = hostAndPort.lastIndexOf(".");
    const suffix = lastDot >= 0 ? hostAndPort.slice(lastDot + 1).toLowerCase() : "";
    if (FILE_EXTENSION_SET.has(suffix) || suffix.length < 2) return null;
  }
  const candidate = `https://${trimmed}`;
  return URL.canParse(candidate) ? candidate : null;
}

/**
 * The value of a file tab. Kobalte finds the selected tab with an unescaped `[data-key="…"]`
 * selector, and a path can hold a quote, so the key is encoded.
 */
function fileValue(key: string): string {
  return `${FILE_VALUE}${encodeURIComponent(key)}`;
}

/**
 * The panes of the side panel, with the label and icon of each. Each open pane has a tab at the top
 * of the panel. The icons are the same glyphs as the rest of the app: the browser is the computer.
 * The feature that owns a pane decides when it is available and renders its content.
 */
const SIDE_PANEL_PANES = {
  browser: { label: "conversation.sidePanel.pane.browser", icon: () => <ComputerIcon /> },
  files: { label: "conversation.sidePanel.pane.files", icon: () => <Folder aria-hidden="true" /> },
  settings: { label: "conversation.sidePanel.pane.settings", icon: () => <Settings aria-hidden="true" /> },
  question: {
    label: "conversation.sidePanel.pane.question",
    icon: () => <MessageCircleQuestionMark aria-hidden="true" />,
  },
  voice: { label: "conversation.sidePanel.pane.voice", icon: () => <AudioLines aria-hidden="true" /> },
  subagent: { label: "conversation.sidePanel.pane.subagent", icon: () => <Workflow aria-hidden="true" /> },
} as const satisfies Record<string, { label: AppTextKey; icon: () => JSX.Element }>;

/**
 * A pane of the side panel.
 */
export type SidePanelPane = keyof typeof SIDE_PANEL_PANES;

/** True when a value, such as a panel mode, is the id of a side panel pane. */
export function isSidePanelPane(value: string): value is SidePanelPane {
  return Object.hasOwn(SIDE_PANEL_PANES, value);
}

function PaneIcon(props: { pane: SidePanelPane }): JSX.Element {
  return SIDE_PANEL_PANES[props.pane].icon();
}

/** The tab and launcher name of a pane. An agent or a channel can give the settings pane its own name. */
function paneLabel(t: TextValue["t"], pane: SidePanelPane, settingsLabel: string | undefined): string {
  return pane === "settings" && settingsLabel !== undefined ? settingsLabel : t(SIDE_PANEL_PANES[pane].label);
}

export interface RightPanelResizerProps {
  value: number;
  defaultValue?: number | undefined;
  min?: number | (() => number) | undefined;
  max: number | (() => number);
  onResize: (width: number) => void;
  onResizeEnd: (width: number) => void;
  onParentResize?: (() => void) | undefined;
  onReset?: (() => void) | undefined;
}

/** Shared drag handle mounted on the leading edge of every right-side panel. */
export function SidePanelResizer(props: RightPanelResizerProps & { controls: string }) {
  const { t } = useText();
  return (
    <PanelResizer
      class="right-panel-resizer"
      label={t("conversation.sidePanel.resize")}
      controls={props.controls}
      direction="right"
      value={props.value}
      defaultValue={props.defaultValue ?? SIDE_PANEL_DEFAULT_WIDTH}
      min={props.min ?? SIDE_PANEL_MIN_WIDTH}
      max={props.max}
      onResize={props.onResize}
      onResizeEnd={props.onResizeEnd}
      onParentResize={props.onParentResize}
      onReset={props.onReset}
    />
  );
}

export interface SidePanelToggleProps {
  open: boolean;
  /** The name of the agent that controls the browser now. */
  actingAgentName?: string | undefined;
  onToggle: () => void;
}

/** The panel button at the end of the chat header when the side panel is closed. */
export function SidePanelToggle(props: SidePanelToggleProps) {
  const { t } = useText();
  const label = () => {
    if (props.actingAgentName !== undefined)
      return t("conversation.header.browserActing", { name: props.actingAgentName });
    if (props.open) return t("conversation.sidePanel.close");
    return t("conversation.sidePanel.open");
  };
  return (
    <Button
      variant="ghost"
      type="button"
      class={[
        "header-panel-toggle side-panel-toggle",
        { "computer-button-agent-active": props.actingAgentName !== undefined },
      ]}
      aria-label={label()}
      title={label()}
      aria-expanded={props.open ? "true" : "false"}
      onClick={() => props.onToggle()}
    >
      <PanelRight aria-hidden="true" class="size-[14px]" />
      <Show when={props.actingAgentName !== undefined}>
        <span class="computer-control-dot" aria-hidden="true" />
      </Show>
    </Button>
  );
}

export interface SidePanelHeaderProps {
  /** The open panes, in tab order. */
  panes: readonly SidePanelPane[];
  selected: SidePanelPane | null;
  /** True when the Overview workbench is currently shown. */
  overviewSelected?: boolean | undefined;
  /** The panes that this chat can open. */
  available: readonly SidePanelPane[];
  maximized: boolean;
  /** The name of the settings pane, when it holds other settings than an agent's. */
  settingsLabel?: string | undefined;
  /** The name of the agent that controls the browser now, shown on the side panel while open. */
  actingAgentName?: string | undefined;
  onSelect: (pane: SidePanelPane) => void;
  onSelectOverview?: (() => void) | undefined;
  onClose: (pane: SidePanelPane) => void;
  onToggleMaximized: () => void;
  onCollapse: () => void;
  /** Focuses the overview search bar when `+` is pressed with no closed panes left. */
  onFocusSearch?: (() => void) | undefined;
  /** Opens a new browser tab. While the Browser pane is open, Add lists it first. */
  onNewBrowserTab?: (() => void) | undefined;
  /** The open files. Missing when the chat cannot open files. */
  files?: SidePanelFiles | undefined;
}

/** A file or folder with a tab in the side panel. */
export interface SidePanelFileTab {
  key: string;
  name: string;
  folder: boolean;
}

/** The file tabs of the side panel. They come after the pane tabs. */
export interface SidePanelFiles {
  items: readonly SidePanelFileTab[];
  /** The file that the panel shows, or null while a pane shows. */
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  /** Puts the file at `index` of the file tabs. */
  onMove: (key: string, index: number) => void;
}

interface TabHold {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  moving: boolean;
  target: number;
}

const FILE_TAB_SELECTOR = ":scope > .side-panel-file-tab";

/**
 * The top row of the side panel: open pane/file tabs in a horizontally scrollable strip, and
 * the fixed right-side action cluster (`+` to return to the overview and focus search,
 * Maximize/Restore, Collapse).
 */
export function SidePanelHeader(props: SidePanelHeaderProps) {
  const { t } = useText();
  let tabList: HTMLDivElement | undefined;
  const files = () => props.files?.items ?? [];
  const overviewSelected = () =>
    props.overviewSelected ?? (props.selected === null && props.files?.selectedKey == null);
  const labelOf = (pane: SidePanelPane) => paneLabel(t, pane, props.settingsLabel);
  const collapseLabel = () =>
    props.actingAgentName !== undefined
      ? t("conversation.header.browserActing", { name: props.actingAgentName })
      : t("conversation.sidePanel.close");
  const selectedValue = () => {
    if (overviewSelected()) return "__none";
    const file = props.files?.selectedKey;
    if (file) return fileValue(file);
    return props.selected ?? "__none";
  };
  /** The value of each tab, in tab order. */
  const tabValues = () => [...props.panes, ...files().map((file) => fileValue(file.key))];
  /** Delete closes a closable tab and moves focus to the tab that takes its place. */
  const onTabKeyDown = (event: KeyboardEvent, value: string, close: () => void) => {
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    event.preventDefault();
    const index = tabValues().indexOf(value);
    flush(close);
    const values = tabValues();
    const next = values[Math.min(index, values.length - 1)];
    if (next) tabList?.querySelector<HTMLElement>(`[data-key="${CSS.escape(next)}"]`)?.focus();
  };
  const keyboardFocus = (event: FocusEvent) =>
    event.relatedTarget !== null &&
    event.currentTarget instanceof Element &&
    event.currentTarget.matches(":focus-visible");

  onSettled(() => {
    const element = tabList;
    if (!element) return;
    let hold: TabHold | null = null;
    const fileTabs = () => [...element.querySelectorAll<HTMLElement>(FILE_TAB_SELECTOR)];
    const tabOf = (current: TabHold) => fileTabs().find((tab) => tab.dataset.fileKey === current.id);
    const clearShifts = () => {
      for (const tab of fileTabs()) tab.style.transform = "";
    };
    const follow = (current: TabHold, x: number) => {
      const items = fileTabs().map((tab) => ({ tab, left: tab.offsetLeft, width: tab.offsetWidth }));
      const index = items.findIndex((item) => item.tab.dataset.fileKey === current.id);
      const self = items[index];
      const first = items[0];
      const last = items.at(-1);
      if (!self || !first || !last) return;
      const offset = Math.min(
        Math.max(x - current.startX, first.left - self.left),
        last.left + last.width - self.left - self.width,
      );
      const edge = offset < 0 ? self.left + offset : self.left + self.width + offset;
      current.target = items.filter((item, i) => i !== index && item.left + item.width / 2 < edge).length;
      const room = self.width + Number.parseFloat(getComputedStyle(element).columnGap || "0");
      items.forEach((item, i) => {
        if (i === index) {
          item.tab.style.transform = `translateX(${offset}px)`;
          return;
        }
        const shift = i > index && i <= current.target ? -room : i < index && i >= current.target ? room : 0;
        item.tab.style.transform = shift === 0 ? "" : `translateX(${shift}px)`;
      });
    };
    const reorder = (current: TabHold, index: number) => {
      const focused = element.contains(document.activeElement) ? document.activeElement : null;
      const before = new Map(fileTabs().map((tab) => [tab, tab.getBoundingClientRect().left]));
      for (const tab of before.keys()) {
        tab.style.transition = "none";
        tab.style.transform = "";
      }
      props.files?.onMove(current.id, index);
      flush();
      if (focused instanceof HTMLElement && focused !== document.activeElement) focused.focus({ preventScroll: true });
      for (const [tab, left] of before) {
        const offset = left - tab.getBoundingClientRect().left;
        if (Math.abs(offset) > 0.5) tab.style.transform = `translateX(${offset}px)`;
      }
      element.getBoundingClientRect();
      for (const tab of before.keys()) {
        tab.style.transition = "";
        tab.style.transform = "";
      }
    };
    const onMove = (event: PointerEvent) => {
      const current = hold;
      if (!current || event.pointerId !== current.pointerId) return;
      if (!current.moving) {
        if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < DRAG_START) return;
        current.moving = true;
        element.setAttribute("data-dragging", "");
      }
      tabOf(current)?.setAttribute("data-dragged", "");
      follow(current, event.clientX);
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
    const onEnd = (event: PointerEvent) => {
      const current = hold;
      if (!current || event.pointerId !== current.pointerId) return;
      hold = null;
      stop();
      if (!current.moving) return;
      element.removeAttribute("data-dragging");
      tabOf(current)?.removeAttribute("data-dragged");
      swallowNextClick();
      if (event.type === "pointercancel") {
        clearShifts();
      } else {
        reorder(current, current.target);
      }
    };
    const onStart = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || hold || !(event.target instanceof Element)) return;
      if (event.target.closest(".side-panel-tab-close")) return;
      const fileKey = event.target.closest<HTMLElement>(".side-panel-file-tab")?.dataset.fileKey;
      const file = files().find((item) => item.key === fileKey);
      if (!file) return;
      hold = {
        id: file.key,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moving: false,
        target: 0,
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    };
    element.addEventListener("pointerdown", onStart);
    return () => {
      element.removeEventListener("pointerdown", onStart);
      stop();
    };
  });

  return (
    <Tabs.Root class="window-drag side-panel-header" value={selectedValue()} activationMode="automatic">
      <Tabs.List ref={tabList} class="side-panel-tabs" aria-label={t("conversation.sidePanel.label")}>
        <For each={props.panes}>
          {(pane) => {
            const label = () => labelOf(pane);
            const selected = () => !overviewSelected() && props.files?.selectedKey == null && props.selected === pane;
            return (
              <div role="presentation" class="side-panel-tab no-drag" data-selected={selected() ? "true" : undefined}>
                <Button
                  variant="ghost"
                  type="button"
                  class="side-panel-tab-close"
                  tabindex={-1}
                  aria-hidden="true"
                  title={t("conversation.sidePanel.closePane", { name: label() })}
                  onClick={() => props.onClose(pane)}
                >
                  <span class="side-panel-tab-icon">
                    <PaneIcon pane={pane} />
                  </span>
                  <X class="side-panel-tab-x" aria-hidden="true" />
                </Button>
                <Tabs.Trigger
                  as="button"
                  type="button"
                  value={pane}
                  class={buttonVariants({ variant: "ghost", class: "side-panel-tab-select" })}
                  aria-keyshortcuts="Delete"
                  title={label()}
                  onClick={() => props.onSelect(pane)}
                  onFocus={(event) => keyboardFocus(event) && !selected() && props.onSelect(pane)}
                  onKeyDown={(event) => onTabKeyDown(event, pane, () => props.onClose(pane))}
                >
                  <span class="side-panel-tab-label">{label()}</span>
                </Tabs.Trigger>
              </div>
            );
          }}
        </For>
        <For each={files()} keyed={(file) => file.key}>
          {(file) => {
            const value = () => fileValue(file().key);
            const selected = () => !overviewSelected() && props.files?.selectedKey === file().key;
            const select = () => props.files?.onSelect(file().key);
            const close = () => props.files?.onClose(file().key);
            return (
              <div
                role="presentation"
                class="side-panel-tab side-panel-file-tab no-drag"
                data-file-key={file().key}
                data-selected={selected() ? "true" : undefined}
              >
                <Button
                  variant="ghost"
                  type="button"
                  class="side-panel-tab-close"
                  tabindex={-1}
                  aria-hidden="true"
                  title={t("conversation.sidePanel.closePane", { name: file().name })}
                  onClick={close}
                >
                  <span class="side-panel-tab-icon">
                    <Show
                      when={file().folder}
                      fallback={
                        <span class="side-panel-file-badge" data-file-tone={attachmentReferenceTone(file().name)}>
                          <AttachmentReferenceVisual name={file().name} />
                        </span>
                      }
                    >
                      <Folder aria-hidden="true" />
                    </Show>
                  </span>
                  <X class="side-panel-tab-x" aria-hidden="true" />
                </Button>
                <Tabs.Trigger
                  as="button"
                  type="button"
                  value={value()}
                  class={buttonVariants({ variant: "ghost", class: "side-panel-tab-select" })}
                  aria-keyshortcuts="Delete"
                  title={file().name}
                  onClick={select}
                  onAuxClick={(event: MouseEvent) => {
                    if (event.button === 1) close();
                  }}
                  onFocus={(event) => keyboardFocus(event) && !selected() && select()}
                  onKeyDown={(event) => onTabKeyDown(event, value(), close)}
                >
                  <span class="side-panel-tab-label">{file().name}</span>
                </Tabs.Trigger>
              </div>
            );
          }}
        </For>
      </Tabs.List>
      <div class="side-panel-actions no-drag">
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={t("conversation.sidePanel.add")}
          title={t("conversation.sidePanel.add")}
          onClick={() => {
            if (props.onFocusSearch) {
              props.onFocusSearch();
            } else {
              props.onSelectOverview?.();
            }
          }}
        >
          <Plus aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={t(props.maximized ? "conversation.sidePanel.restore" : "conversation.sidePanel.maximize")}
          title={t(props.maximized ? "conversation.sidePanel.restore" : "conversation.sidePanel.maximize")}
          aria-pressed={props.maximized ? "true" : "false"}
          onClick={() => props.onToggleMaximized()}
        >
          <Show when={props.maximized} fallback={<Maximize2 aria-hidden="true" />}>
            <Minimize2 aria-hidden="true" />
          </Show>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          class={[
            "side-panel-collapse-button",
            { "computer-button-agent-active": props.actingAgentName !== undefined },
          ]}
          aria-label={collapseLabel()}
          title={collapseLabel()}
          onClick={() => props.onCollapse()}
        >
          <PanelRight aria-hidden="true" />
          <Show when={props.actingAgentName !== undefined}>
            <span class="computer-control-dot" aria-hidden="true" />
          </Show>
        </Button>
      </div>
    </Tabs.Root>
  );
}

export interface SidePanelRecentFileItem {
  id: string;
  name: string;
  folder?: boolean | undefined;
  meta?: string | undefined;
  onSelect: () => void;
}

export interface SidePanelSubagentItem {
  id: string;
  title: string;
  status: "running" | "completed" | "failed" | "stopped";
  meta?: string | undefined;
  onSelect: () => void;
}

export interface SidePanelThreadOrQuestionItem {
  id: string;
  title: string;
  kind: "thread" | "question";
  meta?: string | undefined;
  active?: boolean | undefined;
  onSelect: () => void;
}

export interface SidePanelTaskItem {
  id: string;
  title: string;
  kind: "queued" | "waiting";
  meta?: string | undefined;
  onSelect?: (() => void) | undefined;
}

export interface SidePanelLauncherProps {
  available: readonly SidePanelPane[];
  /** As in `SidePanelHeader`. */
  settingsLabel?: string | undefined;
  onOpen: (pane: SidePanelPane) => void;
  /** Opens a normalized URL in the built-in browser when Enter is pressed in the search bar. */
  onOpenUrl?: ((url: string) => void) | undefined;
  /** Opens the Side Question pane. */
  onOpenSideQuestion?: (() => void) | undefined;
  /** Opens Agent Settings from the ⋮ menu. */
  onOpenAgentSettings?: (() => void) | undefined;
  /** Closes all open tabs from the ⋮ menu. */
  onCloseAllTabs?: (() => void) | undefined;
  /** Collapses the side panel from the ⋮ menu. */
  onCollapse?: (() => void) | undefined;
  /** Opens the full Chat Files pane when "All N ›" is clicked on Recent files. */
  onViewAllFiles?: (() => void) | undefined;
  /** Raised by 1 when the header's + button focuses the launcher search bar. */
  searchFocusRequest?: number | undefined;
  recentFiles?: readonly SidePanelRecentFileItem[] | undefined;
  subagents?: readonly SidePanelSubagentItem[] | undefined;
  threadsAndQuestions?: readonly SidePanelThreadOrQuestionItem[] | undefined;
  tasks?: readonly SidePanelTaskItem[] | undefined;
}

interface LauncherActionRow {
  id: string;
  label: string;
  icon: () => JSX.Element;
  onSelect: () => void;
}

function matchesQuery(needle: string, ...fields: Array<string | undefined>): boolean {
  if (!needle) return true;
  return fields.some((field) => field?.toLocaleLowerCase().includes(needle));
}

/**
 * Antigravity-style overview workbench shown when the side panel is on its Overview tab:
 * top pill search / URL bar + `⋮` light menu, left-aligned capability rows, and up to four live
 * dynamic groups (Recent files, Subagents, Side threads & questions, Queued & waiting tasks).
 */
export function SidePanelLauncher(props: SidePanelLauncherProps) {
  const { t } = useText();
  let searchInput: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal("");
  const [expandedGroups, setExpandedGroups] = createSignal<Record<string, boolean>>({});

  onSettled(() => {
    if (
      (props.searchFocusRequest ?? 0) > 0 ||
      document.activeElement === null ||
      document.activeElement === document.body
    ) {
      searchInput?.focus();
    }
  });

  createEffect(
    () => props.searchFocusRequest ?? 0,
    (request, previous) => {
      if (previous !== undefined && request > previous) {
        searchInput?.focus();
      }
    },
  );

  const normalizedQuery = () => query().trim().toLocaleLowerCase();

  const toggleGroupExpanded = (groupId: string) => {
    setExpandedGroups((current) => ({ ...current, [groupId]: !current[groupId] }));
  };

  const primaryActions = createMemo((): LauncherActionRow[] => {
    const rows: LauncherActionRow[] = [];
    if (props.available.includes("browser")) {
      rows.push({
        id: "browser",
        label: t("conversation.sidePanel.action.browser"),
        icon: () => <Monitor aria-hidden="true" />,
        onSelect: () => props.onOpen("browser"),
      });
    }
    if (props.available.includes("files")) {
      rows.push({
        id: "files",
        label: t("conversation.sidePanel.action.files"),
        icon: () => <Folder aria-hidden="true" />,
        onSelect: () => props.onOpen("files"),
      });
    }
    if (props.onOpenSideQuestion || props.available.includes("question")) {
      const openQuestion = props.onOpenSideQuestion ?? (() => props.onOpen("question"));
      rows.push({
        id: "question",
        label: t("conversation.sidePanel.action.question"),
        icon: () => <MessageCircleQuestionMark aria-hidden="true" />,
        onSelect: openQuestion,
      });
    }
    if (props.available.includes("voice")) {
      rows.push({
        id: "voice",
        label: t("conversation.sidePanel.action.voice"),
        icon: () => <AudioLines aria-hidden="true" />,
        onSelect: () => props.onOpen("voice"),
      });
    }
    if (props.available.includes("settings")) {
      rows.push({
        id: "settings",
        label: paneLabel(t, "settings", props.settingsLabel),
        icon: () => <Settings aria-hidden="true" />,
        onSelect: () => props.onOpen("settings"),
      });
    }
    return rows;
  });

  const filteredActions = createMemo(() => {
    const q = normalizedQuery();
    return primaryActions().filter((action) => matchesQuery(q, action.label));
  });

  const filteredFiles = createMemo(() => {
    const q = normalizedQuery();
    return (props.recentFiles ?? []).filter((item) => matchesQuery(q, item.name, item.meta));
  });

  const filteredSubagents = createMemo(() => {
    const q = normalizedQuery();
    return (props.subagents ?? []).filter((item) => matchesQuery(q, item.title, item.meta));
  });

  const filteredThreads = createMemo(() => {
    const q = normalizedQuery();
    return (props.threadsAndQuestions ?? []).filter((item) => matchesQuery(q, item.title, item.meta));
  });

  const filteredTasks = createMemo(() => {
    const q = normalizedQuery();
    return (props.tasks ?? []).filter((item) => matchesQuery(q, item.title, item.meta));
  });

  const totalRawDynamicCount = () =>
    (props.recentFiles?.length ?? 0) +
    (props.subagents?.length ?? 0) +
    (props.threadsAndQuestions?.length ?? 0) +
    (props.tasks?.length ?? 0);

  const visibleDynamicCount = () =>
    filteredFiles().length + filteredSubagents().length + filteredThreads().length + filteredTasks().length;

  const hasMoreMenu = () =>
    props.onCloseAllTabs !== undefined || props.onOpenAgentSettings !== undefined || props.onCollapse !== undefined;

  const handleSearchKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      const canOpenBrowser = props.available.includes("browser") && props.onOpenUrl !== undefined;
      const targetUrl = canOpenBrowser ? normalizeSidePanelAddress(query()) : null;
      if (targetUrl) {
        event.preventDefault();
        setQuery("");
        props.onOpenUrl?.(targetUrl);
      }
      return;
    }
    if (event.key === "Escape" && query().length > 0) {
      event.preventDefault();
      setQuery("");
    }
  };

  return (
    <div class="side-panel-card">
      <div class="side-panel-search-row">
        <div class="side-panel-search-box">
          <Search aria-hidden="true" class="side-panel-search-icon" />
          <Input
            ref={(element) => {
              searchInput = element;
            }}
            type="text"
            class="side-panel-search-input"
            value={query()}
            placeholder={t("conversation.sidePanel.searchPlaceholder")}
            aria-label={t("conversation.sidePanel.searchPlaceholder")}
            onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={handleSearchKeyDown}
          />
          <Show when={query().length > 0}>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              class="side-panel-search-clear"
              aria-label={t("conversation.sidePanel.clearSearch")}
              onClick={() => {
                setQuery("");
                searchInput?.focus();
              }}
            >
              <X aria-hidden="true" />
            </Button>
          </Show>
        </div>
        <Show when={hasMoreMenu()}>
          <DropdownMenu.Root placement="bottom-end" gutter={4}>
            <DropdownMenu.Trigger
              class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "side-panel-more-trigger" })}
              aria-label={t("conversation.sidePanel.moreActions")}
              title={t("conversation.sidePanel.moreActions")}
            >
              <EllipsisVertical aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content>
                <Show when={props.onCloseAllTabs}>
                  {(closeAll) => (
                    <DropdownMenu.Item class="side-panel-menu-item" onSelectAfterClose={() => closeAll()()}>
                      <X aria-hidden="true" />
                      {t("conversation.sidePanel.closeAllTabs")}
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.onOpenAgentSettings}>
                  {(openSettings) => (
                    <DropdownMenu.Item class="side-panel-menu-item" onSelectAfterClose={() => openSettings()()}>
                      <Settings aria-hidden="true" />
                      {t("conversation.sidePanel.pane.settings")}
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.onCollapse}>
                  {(collapse) => (
                    <DropdownMenu.Item class="side-panel-menu-item" onSelectAfterClose={() => collapse()()}>
                      <PanelRight aria-hidden="true" />
                      {t("conversation.sidePanel.close")}
                    </DropdownMenu.Item>
                  )}
                </Show>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </Show>
      </div>

      <Show when={filteredActions().length > 0}>
        <nav class="side-panel-launcher" aria-label={t("conversation.sidePanel.launcher")}>
          <For each={filteredActions()}>
            {(action) => (
              <Button
                variant="ghost"
                type="button"
                class="side-panel-nav-item"
                title={t("conversation.sidePanel.openPane", { name: action.label })}
                onClick={() => action.onSelect()}
              >
                <span class="side-panel-nav-icon">{action.icon()}</span>
                <span class="side-panel-nav-label">{action.label}</span>
              </Button>
            )}
          </For>
        </nav>
      </Show>

      <Show when={visibleDynamicCount() > 0}>
        <hr class="side-panel-divider" />
      </Show>

      <Show when={filteredFiles().length > 0}>
        <section class="side-panel-group" aria-label={t("conversation.sidePanel.group.files")}>
          <header class="side-panel-group-head">
            <span>{t("conversation.sidePanel.group.files")}</span>
            <Show
              when={filteredFiles().length > GROUP_ROW_LIMIT}
              fallback={<span class="side-panel-group-count">{filteredFiles().length}</span>}
            >
              <Button
                variant="ghost"
                type="button"
                class="side-panel-group-more"
                onClick={() => {
                  if (props.onViewAllFiles && !expandedGroups().files) {
                    props.onViewAllFiles();
                    return;
                  }
                  toggleGroupExpanded("files");
                }}
              >
                {expandedGroups().files
                  ? t("conversation.sidePanel.showLess")
                  : `${t("conversation.sidePanel.viewAll", { count: filteredFiles().length })} ›`}
              </Button>
            </Show>
          </header>
          <div class="side-panel-group-list">
            <For each={expandedGroups().files ? filteredFiles() : filteredFiles().slice(0, GROUP_ROW_LIMIT)}>
              {(item) => (
                <Button variant="ghost" type="button" class="side-panel-item-row" onClick={() => item.onSelect()}>
                  <span class="side-panel-item-icon">
                    <Show when={item.folder} fallback={<FileText aria-hidden="true" />}>
                      <Folder aria-hidden="true" />
                    </Show>
                  </span>
                  <span class="side-panel-item-title">{item.name}</span>
                  <Show when={item.meta}>{(meta) => <span class="side-panel-item-meta">{meta()}</span>}</Show>
                </Button>
              )}
            </For>
          </div>
        </section>
      </Show>

      <Show when={filteredSubagents().length > 0}>
        <section class="side-panel-group" aria-label={t("conversation.sidePanel.group.subagents")}>
          <header class="side-panel-group-head">
            <span>{t("conversation.sidePanel.group.subagents")}</span>
            <Show
              when={filteredSubagents().length > GROUP_ROW_LIMIT}
              fallback={<span class="side-panel-group-count">{filteredSubagents().length}</span>}
            >
              <Button
                variant="ghost"
                type="button"
                class="side-panel-group-more"
                onClick={() => toggleGroupExpanded("subagents")}
              >
                {expandedGroups().subagents
                  ? t("conversation.sidePanel.showLess")
                  : `${t("conversation.sidePanel.viewAll", { count: filteredSubagents().length })} ›`}
              </Button>
            </Show>
          </header>
          <div class="side-panel-group-list">
            <For
              each={expandedGroups().subagents ? filteredSubagents() : filteredSubagents().slice(0, GROUP_ROW_LIMIT)}
            >
              {(item) => (
                <Button variant="ghost" type="button" class="side-panel-item-row" onClick={() => item.onSelect()}>
                  <span class="side-panel-item-icon" data-status={item.status}>
                    <Show
                      when={item.status === "running"}
                      fallback={
                        <Show
                          when={item.status === "completed"}
                          fallback={<CircleAlert aria-hidden="true" class="side-panel-status-danger" />}
                        >
                          <CircleCheck aria-hidden="true" class="side-panel-status-ok" />
                        </Show>
                      }
                    >
                      <LoaderCircle aria-hidden="true" class="side-panel-status-spin" />
                    </Show>
                  </span>
                  <span class="side-panel-item-title">{item.title}</span>
                  <Show when={item.meta}>
                    {(meta) => (
                      <span class={["side-panel-item-meta", { "side-panel-item-badge": item.status === "running" }]}>
                        {meta()}
                      </span>
                    )}
                  </Show>
                </Button>
              )}
            </For>
          </div>
        </section>
      </Show>

      <Show when={filteredThreads().length > 0}>
        <section class="side-panel-group" aria-label={t("conversation.sidePanel.group.threads")}>
          <header class="side-panel-group-head">
            <span>{t("conversation.sidePanel.group.threads")}</span>
            <Show
              when={filteredThreads().length > GROUP_ROW_LIMIT}
              fallback={<span class="side-panel-group-count">{filteredThreads().length}</span>}
            >
              <Button
                variant="ghost"
                type="button"
                class="side-panel-group-more"
                onClick={() => toggleGroupExpanded("threads")}
              >
                {expandedGroups().threads
                  ? t("conversation.sidePanel.showLess")
                  : `${t("conversation.sidePanel.viewAll", { count: filteredThreads().length })} ›`}
              </Button>
            </Show>
          </header>
          <div class="side-panel-group-list">
            <For each={expandedGroups().threads ? filteredThreads() : filteredThreads().slice(0, GROUP_ROW_LIMIT)}>
              {(item) => (
                <Button variant="ghost" type="button" class="side-panel-item-row" onClick={() => item.onSelect()}>
                  <span class="side-panel-item-icon">
                    <Show when={item.kind === "question"} fallback={<MessageSquare aria-hidden="true" />}>
                      <MessageCircleQuestionMark aria-hidden="true" />
                    </Show>
                  </span>
                  <span class="side-panel-item-title">{item.title}</span>
                  <Show when={item.meta}>
                    {(meta) => (
                      <span class={["side-panel-item-meta", { "side-panel-item-badge": item.active === true }]}>
                        {meta()}
                      </span>
                    )}
                  </Show>
                </Button>
              )}
            </For>
          </div>
        </section>
      </Show>

      <Show when={filteredTasks().length > 0}>
        <section class="side-panel-group" aria-label={t("conversation.sidePanel.group.tasks")}>
          <header class="side-panel-group-head">
            <span>{t("conversation.sidePanel.group.tasks")}</span>
            <Show
              when={filteredTasks().length > GROUP_ROW_LIMIT}
              fallback={<span class="side-panel-group-count">{filteredTasks().length}</span>}
            >
              <Button
                variant="ghost"
                type="button"
                class="side-panel-group-more"
                onClick={() => toggleGroupExpanded("tasks")}
              >
                {expandedGroups().tasks
                  ? t("conversation.sidePanel.showLess")
                  : `${t("conversation.sidePanel.viewAll", { count: filteredTasks().length })} ›`}
              </Button>
            </Show>
          </header>
          <div class="side-panel-group-list">
            <For each={expandedGroups().tasks ? filteredTasks() : filteredTasks().slice(0, GROUP_ROW_LIMIT)}>
              {(item) => (
                <Button variant="ghost" type="button" class="side-panel-item-row" onClick={() => item.onSelect?.()}>
                  <span class="side-panel-item-icon">
                    <Show when={item.kind === "queued"} fallback={<Clock3 aria-hidden="true" />}>
                      <LoaderCircle aria-hidden="true" class="side-panel-status-spin" />
                    </Show>
                  </span>
                  <span class="side-panel-item-title">{item.title}</span>
                  <Show when={item.meta}>
                    {(meta) => (
                      <span class={["side-panel-item-meta", { "side-panel-item-badge": item.kind === "queued" }]}>
                        {meta()}
                      </span>
                    )}
                  </Show>
                </Button>
              )}
            </For>
          </div>
        </section>
      </Show>

      <Show when={totalRawDynamicCount() === 0 && normalizedQuery() === ""}>
        <p class="side-panel-empty-hint">{t("conversation.sidePanel.emptyHint")}</p>
      </Show>
      <Show when={normalizedQuery() !== "" && filteredActions().length === 0 && visibleDynamicCount() === 0}>
        <p class="side-panel-empty-hint">{t("conversation.sidePanel.noSearchResults")}</p>
      </Show>
    </div>
  );
}
