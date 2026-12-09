import type { AppInfo } from "@crewbot/contracts/ipc";
import type { ServerView } from "@crewbot/ui/features/servers/ServerMenu";
import {
  SIDEBAR_CHAT_ORDERS,
  type SidebarChatOrder,
  type SidebarListKind,
  type SidebarView,
} from "@crewbot/ui/features/sidebar/sidebar-types";
import { PAGE_RAIL_PINNABLE_PAGES, type PageRailPinnablePage } from "@crewbot/ui/features/window/PageRail";
import { createEffect, createMemo, createSignal, flush, onSettled } from "solid-js";
import { z } from "zod";
import { readPanelWidth } from "./components/panel-width-storage";
import {
  CONVERSATION_MIN_WIDTH,
  LEFT_PANEL_CLOSED_STORAGE_KEY,
  LEFT_PANEL_COLLAPSED_STORAGE_KEY,
  LEFT_PANEL_DEFAULT,
  LEFT_PANEL_MAX,
  LEFT_PANEL_MIN,
  LEFT_PANEL_STORAGE_KEY,
  MAC_SERVER_RAIL_WIDTH,
  NARROW_SERVER_RAIL_WIDTH,
  RAIL_AUTO_COLLAPSE_WIDTH,
  RAIL_EXPANDED_STORAGE_KEY,
  RAIL_PINS_STORAGE_KEY,
  RAIL_WIDTH_DEFAULT,
  RAIL_WIDTH_MAX,
  RAIL_WIDTH_MIN,
  RAIL_WIDTH_STORAGE_KEY,
  SERVER_RAIL_WIDTH,
  SERVER_VIEW_STORAGE_KEY,
  SIDEBAR_CHAT_ORDER_STORAGE_KEY,
  SIDEBAR_LIST_KIND_STORAGE_KEY,
  SIDEBAR_VIEW_STORAGE_KEY,
} from "./layout-constants";
import { usePlatform } from "./platform";
import { createSimpleContext } from "./simple-context";

/**
 * Whether the conversation still has room beside a sidebar of this width. The
 * server rail is part of the arithmetic rather than a style detail, and its
 * width depends on the platform: macOS reserves space for the traffic lights,
 * while the two platforms that draw a standard OS frame narrow the rail on a
 * small window. A width of `0` means the rail is not drawn: main has not reported
 * the platform yet, or the user chose the server menu.
 */
function shouldAutoCompactSidebar(
  platform: AppInfo["platform"] | undefined,
  panelWidth: number,
  serverView: ServerView,
  serverRailShown = false,
): boolean {
  const serverRailWidth =
    !serverRailShown || platform === undefined || serverView === "menu"
      ? 0
      : platform === "darwin"
        ? MAC_SERVER_RAIL_WIDTH
        : window.innerWidth <= 800
          ? NARROW_SERVER_RAIL_WIDTH
          : SERVER_RAIL_WIDTH;
  return window.innerWidth - serverRailWidth - panelWidth < CONVERSATION_MIN_WIDTH;
}

/** The pages in the rail until the user chooses. The others start in the More menu. */
const RAIL_PINNED_BY_DEFAULT: ReadonlySet<PageRailPinnablePage> = new Set([
  "schedule",
  "usage",
  "library",
  "knowledge",
]);

// A record, not an object: a page that only another version knows keeps its choice when this version saves.
const railPinChoicesSchema = z.record(z.string(), z.boolean().optional().catch(undefined));

type RailPinChoices = z.infer<typeof railPinChoicesSchema>;

/**
 * The pin choices that the user made on this computer. Only a choice is saved, so a page that a later
 * version adds gets its default. Blocked storage or a damaged value reads as no choice.
 */
function readRailPinChoices(): RailPinChoices {
  try {
    const parsed = railPinChoicesSchema.safeParse(
      JSON.parse(window.localStorage.getItem(RAIL_PINS_STORAGE_KEY) ?? "{}"),
    );
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/** The saved drawer. Blocked storage reads as the icon rail. */
function readRailExpanded(): boolean {
  try {
    return window.localStorage.getItem(RAIL_EXPANDED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

/** The saved expanded width of the page rail. Blocked or invalid storage falls back to default. */
function readRailWidth(): number {
  try {
    return readPanelWidth(RAIL_WIDTH_STORAGE_KEY, RAIL_WIDTH_DEFAULT, RAIL_WIDTH_MIN, RAIL_WIDTH_MAX);
  } catch {
    return RAIL_WIDTH_DEFAULT;
  }
}

/**
 * The saved chat order of the sidebar. Without a choice, unread chats show in a group of their own.
 * Blocked storage or an unknown value reads as no choice.
 */
function readSidebarChatOrder(): SidebarChatOrder {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_CHAT_ORDER_STORAGE_KEY);
    return SIDEBAR_CHAT_ORDERS.find((order) => order === saved) ?? "unread-group";
  } catch {
    return "unread-group";
  }
}

/**
 * The width of the workspace sidebar, and the two independent reasons it can be
 * narrow: the user collapsed it, or the window is too small to keep it open.
 *
 * Only the first is persisted. The second is recomputed from the window on every
 * resize and on every platform change, so restoring a wide sidebar into a narrow
 * window compacts it again rather than restoring an unusable layout - and
 * `expandSidebar` clears both, because a user asking for the sidebar back means
 * both reasons at once.
 *
 * The user also chooses how servers are switched: a menu on the server name,
 * which is the default, or a server rail beside the page rail. That choice is
 * persisted on this computer. A compact sidebar hides the server name, so in the
 * menu view the user expands the sidebar to switch servers; the rail does not
 * come back.
 *
 * The user also pins pages to the page rail. Pages that are not pinned are in its More menu. The
 * choice is saved on this computer. The same computer remembers whether the rail is the labeled
 * drawer. A narrow window draws the icon rail either way and does not replace that saved choice.
 *
 * The geometry itself is in `layout-constants.ts`; the view imports it directly
 * rather than reading constants through a context.
 */
const Layout = createSimpleContext({
  name: "Layout",
  init: () => {
    const platform = usePlatform();
    const [leftPanelWidth, setLeftPanelWidth] = createSignal(
      readPanelWidth(LEFT_PANEL_STORAGE_KEY, LEFT_PANEL_DEFAULT, LEFT_PANEL_MIN, LEFT_PANEL_MAX),
    );
    const [leftPanelCollapsed, setLeftPanelCollapsed] = createSignal(
      window.localStorage.getItem(LEFT_PANEL_COLLAPSED_STORAGE_KEY) === "true",
    );
    // The page rail is the left column of the window, so the server menu is the default. The rail
    // shows only for a user who chose it; `setServerView` saves only an explicit choice.
    const [serverView, setServerViewSignal] = createSignal<ServerView>(
      window.localStorage.getItem(SERVER_VIEW_STORAGE_KEY) === "rail" ? "rail" : "menu",
    );
    const [sidebarView, setSidebarViewSignal] = createSignal<SidebarView>("agents");
    const [sidebarListKind, setSidebarListKindSignal] = createSignal<SidebarListKind>(readSidebarListKind());
    const [sidebarChatOrder, setSidebarChatOrderSignal] = createSignal<SidebarChatOrder>(readSidebarChatOrder());
    const [railPinChoices, setRailPinChoices] = createSignal<RailPinChoices>(readRailPinChoices());
    const railPinned = createMemo(() => {
      const choices = railPinChoices();
      return PAGE_RAIL_PINNABLE_PAGES.filter((page) => choices[page] ?? RAIL_PINNED_BY_DEFAULT.has(page));
    });
    const [railExpandedChoice, setRailExpandedChoice] = createSignal(readRailExpanded());
    const [railWidth, setRailWidth] = createSignal(readRailWidth());
    const [windowWidth, setWindowWidth] = createSignal(typeof window !== "undefined" ? window.innerWidth : 1280);
    const [leftPanelAutoCompact, setLeftPanelAutoCompact] = createSignal(false);
    // A closed sidebar shows no agent list. A window with no page rail has no room to close it, so
    // there the styles show it compact; that is why closed is also compact.
    const [sidebarClosed, setSidebarClosedSignal] = createSignal(
      window.localStorage.getItem(LEFT_PANEL_CLOSED_STORAGE_KEY) === "true",
    );
    /** The window has no room for the full sidebar. A closed sidebar does not make this true. */
    const leftPanelNarrow = createMemo(() => leftPanelCollapsed() || leftPanelAutoCompact());
    const leftPanelCompact = createMemo(() => sidebarClosed() || leftPanelNarrow());
    /**
     * The labeled drawer. A narrow window draws the icon rail without writing the saved choice,
     * so the drawer comes back when the window has room again.
     */
    const railExpanded = createMemo(
      () => railExpandedChoice() && !leftPanelNarrow() && windowWidth() >= RAIL_AUTO_COLLAPSE_WIDTH,
    );
    /**
     * Vertical server rail is hidden on the desktop frontend in C-5 without deleting underlying
     * `serverView` persistence or server switching logic.
     */
    const serverRailVisible = createMemo(() => false);

    function updateResponsiveSidebar(): void {
      setWindowWidth(window.innerWidth);
      setLeftPanelAutoCompact(shouldAutoCompactSidebar(platform.appInfo()?.platform, leftPanelWidth(), serverView()));
    }

    createEffect(
      () => ({ osPlatform: platform.appInfo()?.platform, panelWidth: leftPanelWidth(), view: serverView() }),
      ({ osPlatform, panelWidth, view }) => {
        setLeftPanelAutoCompact(shouldAutoCompactSidebar(osPlatform, panelWidth, view));
      },
    );

    onSettled(() => {
      window.addEventListener("resize", updateResponsiveSidebar);
      return () => window.removeEventListener("resize", updateResponsiveSidebar);
    });

    // Another window or browser tab can change the pins, the drawer, or the chat order.
    function readRailPinsFromStorage(event: StorageEvent): void {
      // A storage event is not a Solid event, so the signals flush here.
      flush(() => {
        if (event.key === null || event.key === RAIL_PINS_STORAGE_KEY) setRailPinChoices(readRailPinChoices());
        if (event.key === null || event.key === RAIL_EXPANDED_STORAGE_KEY) setRailExpandedChoice(readRailExpanded());
        if (event.key === null || event.key === RAIL_WIDTH_STORAGE_KEY) setRailWidth(readRailWidth());
        if (event.key === null || event.key === SIDEBAR_CHAT_ORDER_STORAGE_KEY)
          setSidebarChatOrderSignal(readSidebarChatOrder());
      });
    }

    onSettled(() => {
      window.addEventListener("storage", readRailPinsFromStorage);
      return () => window.removeEventListener("storage", readRailPinsFromStorage);
    });

    function setSidebarCollapsed(collapsed: boolean): void {
      setLeftPanelCollapsed(collapsed);
      window.localStorage.setItem(LEFT_PANEL_COLLAPSED_STORAGE_KEY, String(collapsed));
    }

    function setSidebarClosed(closed: boolean): void {
      setSidebarClosedSignal(closed);
      window.localStorage.setItem(LEFT_PANEL_CLOSED_STORAGE_KEY, String(closed));
    }

    function setServerView(view: ServerView): void {
      setServerViewSignal(view);
      window.localStorage.setItem(SERVER_VIEW_STORAGE_KEY, view);
    }

    function setSidebarView(view: SidebarView): void {
      setSidebarViewSignal(view);
      window.localStorage.setItem(SIDEBAR_VIEW_STORAGE_KEY, view);
    }

    function setSidebarListKind(kind: SidebarListKind): void {
      setSidebarListKindSignal(kind);
      try {
        window.localStorage.setItem(SIDEBAR_LIST_KIND_STORAGE_KEY, kind);
      } catch {
        // Blocked or full storage keeps the choice for this window only.
      }
    }

    function setSidebarChatOrder(order: SidebarChatOrder): void {
      setSidebarChatOrderSignal(order);
      try {
        window.localStorage.setItem(SIDEBAR_CHAT_ORDER_STORAGE_KEY, order);
      } catch {
        // Blocked or full storage keeps the choice for this window only.
      }
    }

    function setRailPinned(page: PageRailPinnablePage, pinned: boolean): void {
      // Start from the saved value, so the choices of another window stay. Blocked storage reads as no choice.
      const choices = { ...railPinChoices(), ...readRailPinChoices(), [page]: pinned };
      setRailPinChoices(choices);
      try {
        window.localStorage.setItem(RAIL_PINS_STORAGE_KEY, JSON.stringify(choices));
      } catch {
        // Blocked or full storage keeps the choice for this window only.
      }
    }

    function setRailExpanded(expanded: boolean): void {
      setRailExpandedChoice(expanded);
      try {
        window.localStorage.setItem(RAIL_EXPANDED_STORAGE_KEY, String(expanded));
      } catch {
        // Blocked or full storage keeps the choice for this window only.
      }
    }

    function expandSidebar(): void {
      setSidebarClosed(false);
      setSidebarCollapsed(false);
      setLeftPanelAutoCompact(false);
    }

    return {
      leftPanelWidth,
      setLeftPanelWidth,
      leftPanelCompact,
      leftPanelNarrow,
      setSidebarCollapsed,
      sidebarClosed,
      setSidebarClosed,
      expandSidebar,
      serverView,
      setServerView,
      serverRailVisible,
      sidebarView,
      setSidebarView,
      sidebarListKind,
      setSidebarListKind,
      sidebarChatOrder,
      setSidebarChatOrder,
      railPinned,
      setRailPinned,
      railExpanded,
      setRailExpanded,
      railWidth,
      setRailWidth,
    };
  },
});

export const LayoutProvider = Layout.provider;
export const useLayout = Layout.use;

function readSidebarListKind(): SidebarListKind {
  try {
    return window.localStorage.getItem(SIDEBAR_LIST_KIND_STORAGE_KEY) === "channels" ? "channels" : "agents";
  } catch {
    return "agents";
  }
}
