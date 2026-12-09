import type { BrowserTab } from "@crewbot/contracts/ipc";
import { createSignal, flush } from "solid-js";

/** A page that the user went to in this session, and how many times. */
export interface BrowserHistoryEntry {
  url: string;
  title: string;
  visits: number;
}

export type BrowserSuggestionKind = "tab" | "history" | "search" | "url";

/** A row under the address field. */
export interface BrowserSuggestion {
  id: string;
  kind: BrowserSuggestionKind;
  /** The text that the field shows when the arrow keys move to this row. */
  text: string;
  title: string;
  /** The address under the title. A search has none: the row names the search provider. */
  detail: string | undefined;
  url: string;
  /** The open tab that the row switches to. */
  tabId?: string;
}

export type BrowserSearchEngineId = "baidu" | "bing" | "google";

export const BROWSER_SEARCH_ENGINE_STORAGE_KEY = "crewbot.browser.searchEngine";

export interface BrowserSearchEngineSpec {
  readonly id: BrowserSearchEngineId;
  readonly homeUrl: string;
  readonly searchPrefix: string;
  readonly homeHosts: readonly string[];
  readonly searchHosts: readonly string[];
  readonly searchPath: string;
  readonly queryParams: readonly string[];
  readonly labelKey: "browser.searchEngine.baidu" | "browser.searchEngine.bing" | "browser.searchEngine.google";
}

export const BROWSER_SEARCH_ENGINES = {
  baidu: {
    id: "baidu",
    homeUrl: "https://www.baidu.com",
    searchPrefix: "https://www.baidu.com/s?wd=",
    homeHosts: ["www.baidu.com", "baidu.com"],
    searchHosts: ["www.baidu.com", "baidu.com", "m.baidu.com"],
    searchPath: "/s",
    queryParams: ["wd", "word"],
    labelKey: "browser.searchEngine.baidu",
  },
  bing: {
    id: "bing",
    homeUrl: "https://cn.bing.com",
    searchPrefix: "https://cn.bing.com/search?q=",
    homeHosts: ["cn.bing.com", "www.bing.com", "bing.com"],
    searchHosts: ["cn.bing.com", "www.bing.com", "bing.com"],
    searchPath: "/search",
    queryParams: ["q"],
    labelKey: "browser.searchEngine.bing",
  },
  google: {
    id: "google",
    homeUrl: "https://www.google.com",
    searchPrefix: "https://www.google.com/search?q=",
    homeHosts: ["www.google.com", "google.com"],
    searchHosts: ["www.google.com", "google.com"],
    searchPath: "/search",
    queryParams: ["q"],
    labelKey: "browser.searchEngine.google",
  },
} as const satisfies Record<BrowserSearchEngineId, BrowserSearchEngineSpec>;

export const BROWSER_SEARCH_ENGINE_IDS: readonly BrowserSearchEngineId[] = ["bing", "baidu", "google"];

export function isBrowserSearchEngineId(value: string): value is BrowserSearchEngineId {
  return value === "baidu" || value === "bing" || value === "google";
}

function readStoredSearchEngine(): BrowserSearchEngineId {
  try {
    if (typeof localStorage === "undefined") return "bing";
    const stored = localStorage.getItem(BROWSER_SEARCH_ENGINE_STORAGE_KEY);
    return stored !== null && isBrowserSearchEngineId(stored) ? stored : "bing";
  } catch {
    return "bing";
  }
}

const [selectedSearchEngine, setSelectedSearchEngine] = createSignal<BrowserSearchEngineId>(readStoredSearchEngine());

/** Returns the active built-in browser search engine (reactive Solid signal, defaults to `"bing"` / Edge). */
export function browserSearchEngine(): BrowserSearchEngineId {
  return selectedSearchEngine();
}

/** Updates the active built-in browser search engine and persists it to `localStorage`. */
export function setBrowserSearchEngine(id: BrowserSearchEngineId): void {
  const next: BrowserSearchEngineId = isBrowserSearchEngineId(id) ? id : "bing";
  setSelectedSearchEngine(next);
  flush();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(BROWSER_SEARCH_ENGINE_STORAGE_KEY, next);
    }
  } catch {
    // Ignore storage unavailability or quota errors; the in-memory signal remains updated.
  }
}

/** Re-reads the persisted search engine from `localStorage` (useful for tests or external storage changes). */
export function syncBrowserSearchEngineFromStorage(): BrowserSearchEngineId {
  const stored = readStoredSearchEngine();
  setSelectedSearchEngine(stored);
  flush();
  return stored;
}

/** Compatibility default URL for a new tab (Edge / cn.bing.com). Prefer `browserNewTabUrl()` for active engine support. */
export const BROWSER_NEW_TAB_URL = BROWSER_SEARCH_ENGINES.bing.homeUrl;

/** Returns the home URL for the specified (or currently selected) search engine. */
export function browserNewTabUrl(engine: BrowserSearchEngineId = browserSearchEngine()): string {
  return BROWSER_SEARCH_ENGINES[engine].homeUrl;
}

/** Builds a search results URL for the specified (or currently selected) search engine. */
export function browserSearchUrl(query: string, engine: BrowserSearchEngineId = browserSearchEngine()): string {
  return `${BROWSER_SEARCH_ENGINES[engine].searchPrefix}${encodeURIComponent(query)}`;
}

/**
 * Returns true when `url` is the root homepage of the specified search engine (or of any built-in
 * search engine when `engine` is omitted). Search results pages and other paths return false so
 * switching engines never interrupts an active search or third-party site.
 */
export function isSearchEngineHomeUrl(url: string, engine?: BrowserSearchEngineId): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (parsed.pathname !== "/") return false;
    if (parsed.searchParams.has("wd") || parsed.searchParams.has("word") || parsed.searchParams.has("q")) return false;
    const host = parsed.hostname.toLowerCase();
    const specs = engine
      ? [BROWSER_SEARCH_ENGINES[engine]]
      : BROWSER_SEARCH_ENGINE_IDS.map((id) => BROWSER_SEARCH_ENGINES[id]);
    return specs.some((spec) => spec.homeHosts.some((candidate) => candidate === host));
  } catch {
    return false;
  }
}

/** Extracts the search query from a Baidu (`wd=`), Bing (`q=`), or Google (`q=`) search results URL. */
export function browserSearchQuery(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    const host = parsed.hostname.toLowerCase();
    for (const id of BROWSER_SEARCH_ENGINE_IDS) {
      const spec = BROWSER_SEARCH_ENGINES[id];
      if (!spec.searchHosts.some((candidate) => candidate === host)) continue;
      if (parsed.pathname !== spec.searchPath) continue;
      for (const key of spec.queryParams) {
        const value = parsed.searchParams.get(key);
        if (value !== null) return value;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** The address without the scheme, `www.` and a last slash, as the address bar shows it. */
export function browserDisplayUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

/** The text in the address field opens this page: a web address, or a search using the active engine. */
export function browserAddressUrl(value: string, engine: BrowserSearchEngineId = browserSearchEngine()): string {
  const hasProtocol = /^https?:\/\//i.test(value);
  const candidate = hasProtocol ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (
      !/\s/.test(value) &&
      (hasProtocol || url.hostname.includes(".") || url.hostname === "localhost" || url.hostname.startsWith("["))
    ) {
      return candidate;
    }
  } catch {
    // Text that is not a web address is a search query.
  }
  return browserSearchUrl(value.replace(/^https?:\/\//i, ""), engine);
}

/** The most visited page whose address starts with the typed text. Its rest is completed in the field. */
export function browserCompletion(
  typed: string,
  history: readonly BrowserHistoryEntry[],
): BrowserHistoryEntry | undefined {
  const text = typed.toLowerCase();
  if (!text || /\s/.test(text)) return undefined;
  let best: BrowserHistoryEntry | undefined;
  for (const entry of history) {
    const shown = browserDisplayUrl(entry.url).toLowerCase();
    if (browserSearchQuery(entry.url) !== undefined || shown.length <= text.length || !shown.startsWith(text)) continue;
    if (!best || entry.visits > best.visits) best = entry;
  }
  return best;
}

function searchRow(query: string, engine: BrowserSearchEngineId): BrowserSuggestion {
  return {
    id: `search:${query.toLowerCase()}`,
    kind: "search",
    text: query,
    title: query,
    detail: undefined,
    url: browserSearchUrl(query, engine),
  };
}

function historyRow(entry: BrowserHistoryEntry): BrowserSuggestion {
  const query = browserSearchQuery(entry.url);
  return {
    id: `history:${entry.url}`,
    kind: "history",
    text: query ?? browserDisplayUrl(entry.url),
    title: query ?? (entry.title || browserDisplayUrl(entry.url)),
    detail: query === undefined ? browserDisplayUrl(entry.url) : undefined,
    url: entry.url,
  };
}

function tabRow(tab: BrowserTab): BrowserSuggestion {
  return {
    id: `tab:${tab.id}`,
    kind: "tab",
    text: browserDisplayUrl(tab.url),
    title: tab.title || browserDisplayUrl(tab.url),
    detail: browserDisplayUrl(tab.url),
    url: tab.url,
    tabId: tab.id,
  };
}

const MAX_ROWS = 8;

/**
 * The rows under the address field. With no text: the recent history that is not open. With text: the
 * completed or typed address first, then the search, then the open tabs and the history that match.
 */
export function browserSuggestions(input: {
  typed: string;
  completion: BrowserHistoryEntry | undefined;
  tabs: readonly BrowserTab[];
  activeTabId: string | undefined;
  history: readonly BrowserHistoryEntry[];
  engine?: BrowserSearchEngineId | undefined;
}): BrowserSuggestion[] {
  const engine = input.engine ?? browserSearchEngine();
  const query = input.typed.trim();
  const text = query.toLowerCase();
  const openUrls = new Set(input.tabs.map((tab) => tab.url));
  if (!text) {
    return input.history
      .filter((entry) => !openUrls.has(entry.url))
      .slice(0, 6)
      .map(historyRow);
  }

  const matches = (page: { url: string; title: string }) =>
    page.title.toLowerCase().includes(text) || browserDisplayUrl(page.url).toLowerCase().includes(text);
  const rows: BrowserSuggestion[] = [];
  const add = (row: BrowserSuggestion) => {
    if (!rows.some((existing) => existing.id === row.id)) rows.push(row);
  };

  const { completion } = input;
  const completedTab = completion
    ? input.tabs.find((tab) => tab.url === completion.url && tab.id !== input.activeTabId)
    : undefined;
  const address = browserAddressUrl(query, engine);
  if (completedTab) add(tabRow(completedTab));
  else if (completion) add(historyRow(completion));
  else if (address !== browserSearchUrl(query, engine)) {
    add({
      id: `url:${address}`,
      kind: "url",
      text: query,
      title: browserDisplayUrl(address),
      detail: undefined,
      url: address,
    });
  }
  add(searchRow(query, engine));

  for (const tab of input.tabs.filter((tab) => tab.id !== input.activeTabId && tab.url && matches(tab)).slice(0, 3)) {
    add(tabRow(tab));
  }
  for (const entry of input.history.filter((entry) => matches(entry) && !openUrls.has(entry.url)).slice(0, 4)) {
    add(historyRow(entry));
  }
  return rows.slice(0, MAX_ROWS);
}
