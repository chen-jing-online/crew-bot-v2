/**
 * Geometry for the workspace shell. These are module constants, not state: the
 * controller only used to hand them through its context because the view could
 * not import `App.tsx` without closing an import cycle.
 */

export const LEFT_PANEL_STORAGE_KEY = "crewbot:left-panel-width";
export const LEFT_PANEL_COLLAPSED_STORAGE_KEY = "crewbot:left-panel-collapsed";
/** The user closed the agent list with the sidebar button of the top row. */
export const LEFT_PANEL_CLOSED_STORAGE_KEY = "crewbot:left-panel-closed";
export const SERVER_VIEW_STORAGE_KEY = "crewbot:server-view";
/** Whether the middle shows the open agent's chat or its routines. */
export const SIDEBAR_VIEW_STORAGE_KEY = "crewbot:sidebar-view";
export const SIDEBAR_LIST_KIND_STORAGE_KEY = "crewbot:sidebar-list-kind";
/** How the sidebar orders its chats: a `SidebarChatOrder`. */
export const SIDEBAR_CHAT_ORDER_STORAGE_KEY = "crewbot:sidebar-chat-order";
/** The pages that the user pinned to the page rail or took off it: a JSON record of booleans. */
export const RAIL_PINS_STORAGE_KEY = "crewbot:rail-pins";
/** Whether the page rail is the labeled drawer. `"true"` is open; anything else is the icon rail. */
export const RAIL_EXPANDED_STORAGE_KEY = "crewbot:rail-expanded";
export const RAIL_WIDTH_STORAGE_KEY = "crewbot:rail-expanded-width";
export const RAIL_WIDTH_DEFAULT = 150;
export const RAIL_WIDTH_MIN = 124;
export const RAIL_WIDTH_MAX = 260;
export const RAIL_COLLAPSE_THRESHOLD = 96;
export const RAIL_AUTO_COLLAPSE_WIDTH = 1100;
export const LEFT_PANEL_DEFAULT = 280;
export const LEFT_PANEL_MIN = 128;
export const LEFT_PANEL_MAX = 400;
export const LEFT_PANEL_COMPACT = 88;
export const LEFT_PANEL_COLLAPSE_THRESHOLD = 110;
export const LEFT_PANEL_EXPAND_THRESHOLD = 118;
export const CONVERSATION_MIN_WIDTH = 424;
export const MAC_SERVER_RAIL_WIDTH = 72;
export const SERVER_RAIL_WIDTH = 64;
export const NARROW_SERVER_RAIL_WIDTH = 56;
