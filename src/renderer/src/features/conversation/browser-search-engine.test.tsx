import type { BrowserTab } from "@crewbot/contracts/ipc";
import { translateFor } from "@crewbot/i18n";
import BrowserFullView, { type BrowserFullViewProps } from "@crewbot/ui/features/browser/BrowserFullView";
import {
  BROWSER_NEW_TAB_URL,
  BROWSER_SEARCH_ENGINE_IDS,
  BROWSER_SEARCH_ENGINE_STORAGE_KEY,
  browserAddressUrl,
  browserNewTabUrl,
  browserSearchEngine,
  browserSearchQuery,
  browserSearchUrl,
  isSearchEngineHomeUrl,
  setBrowserSearchEngine,
  syncBrowserSearchEngineFromStorage,
} from "@crewbot/ui/features/browser/browser-suggestions";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function makeBrowserView(overrides: Partial<BrowserFullViewProps> = {}): BrowserFullViewProps {
  const activeTab: BrowserTab = overrides.activeTab ?? {
    id: "tab-1",
    title: "Edge",
    url: "https://cn.bing.com/",
    loading: false,
    ownerThreadId: null,
    ownerAgentId: null,
    canGoBack: false,
    canGoForward: false,
  };
  return {
    open: true,
    tabs: [activeTab],
    activeTab,
    history: [],
    canReopen: false,
    controlForTab: () => undefined,
    controllerForTab: () => undefined,
    ownerForTab: () => undefined,
    onActivateTab: vi.fn(),
    onCloseTabs: vi.fn(),
    onNewTab: vi.fn(async () => undefined),
    onDuplicateTab: vi.fn(),
    onMoveTab: vi.fn(),
    onReopenTab: vi.fn(),
    onReload: vi.fn(),
    onStop: vi.fn(),
    onNavigate: vi.fn(),
    onOpenAddress: vi.fn(),
    onSurface: vi.fn(),
    liveViewTabId: null,
    liveViewRuntime: {
      startLiveView: vi.fn(async () => undefined),
      stopLiveView: vi.fn(async () => undefined),
      sendLiveViewInput: vi.fn(async () => undefined),
      onLiveViewEvent: vi.fn(() => () => undefined),
    },
    liveViewClipboard: false,
    shortcuts: "pc",
    onBack: vi.fn(),
    onEnterPip: vi.fn(),
    ...overrides,
  };
}

function pressMouse(element: Element) {
  fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" });
  fireEvent.pointerUp(element, { button: 0, pointerType: "mouse" });
  fireEvent.click(element);
}

describe("BR-1 browser search engine registry and persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    syncBrowserSearchEngineFromStorage();
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    syncBrowserSearchEngineFromStorage();
    vi.unstubAllGlobals();
  });

  it("defaults to Edge (cn.bing.com) for new tabs and keyword search, orders Edge first, and falls back on invalid storage values", () => {
    expect(BROWSER_SEARCH_ENGINE_IDS).toEqual(["bing", "baidu", "google"]);
    expect(BROWSER_NEW_TAB_URL).toBe("https://cn.bing.com");
    expect(browserSearchEngine()).toBe("bing");
    expect(browserNewTabUrl()).toBe("https://cn.bing.com");
    expect(browserSearchUrl("crewbot tips")).toBe("https://cn.bing.com/search?q=crewbot%20tips");
    expect(browserAddressUrl("crewbot tips")).toBe("https://cn.bing.com/search?q=crewbot%20tips");

    const zh = translateFor("zh");
    const en = translateFor("en");
    expect(zh("browser.searchEngine.bing")).toBe("Edge");
    expect(en("browser.searchEngine.bing")).toBe("Edge");
    expect(zh("browser.address.placeholder", { engine: zh("browser.searchEngine.bing") })).toBe("搜索Edge或输入网址");
    expect(en("browser.address.placeholder", { engine: en("browser.searchEngine.bing") })).toBe(
      "Search Edge or enter a URL",
    );

    localStorage.setItem(BROWSER_SEARCH_ENGINE_STORAGE_KEY, "invalid-engine");
    expect(syncBrowserSearchEngineFromStorage()).toBe("bing");
  });

  it("switches to Baidu and Google, persists to localStorage, and updates URLs immediately", () => {
    setBrowserSearchEngine("baidu");
    expect(browserSearchEngine()).toBe("baidu");
    expect(localStorage.getItem(BROWSER_SEARCH_ENGINE_STORAGE_KEY)).toBe("baidu");
    expect(browserNewTabUrl()).toBe("https://www.baidu.com");
    expect(browserAddressUrl("solidjs guide")).toBe("https://www.baidu.com/s?wd=solidjs%20guide");

    setBrowserSearchEngine("google");
    expect(browserSearchEngine()).toBe("google");
    expect(localStorage.getItem(BROWSER_SEARCH_ENGINE_STORAGE_KEY)).toBe("google");
    expect(browserNewTabUrl()).toBe("https://www.google.com");
    expect(browserAddressUrl("solidjs guide")).toBe("https://www.google.com/search?q=solidjs%20guide");
    expect(syncBrowserSearchEngineFromStorage()).toBe("google");
  });

  it("keeps direct web addresses (localhost, domains, protocols, IPv6) out of search queries", () => {
    for (const engine of ["baidu", "bing", "google"] as const) {
      setBrowserSearchEngine(engine);
      expect(browserAddressUrl("localhost:6066")).toBe("https://localhost:6066");
      expect(browserAddressUrl("http://localhost:3000/test")).toBe("http://localhost:3000/test");
      expect(browserAddressUrl("crewbot.invalid/docs")).toBe("https://crewbot.invalid/docs");
      expect(browserAddressUrl("https://accounts.google.com/o/oauth2/v2/auth")).toBe(
        "https://accounts.google.com/o/oauth2/v2/auth",
      );
      expect(browserAddressUrl("[::1]:8080")).toBe("https://[::1]:8080");
    }
  });

  it("parses Baidu, Bing, and Google search URLs in browserSearchQuery and distinguishes home pages", () => {
    expect(browserSearchQuery("https://www.baidu.com/s?wd=c%2B%2B+tips&ie=utf-8")).toBe("c++ tips");
    expect(browserSearchQuery("https://m.baidu.com/s?word=%E7%99%BE%E5%BA%A6")).toBe("百度");
    expect(browserSearchQuery("https://cn.bing.com/search?q=browser+automation&form=QBLH")).toBe("browser automation");
    expect(browserSearchQuery("https://www.bing.com/search?q=c%2B%2B")).toBe("c++");
    expect(browserSearchQuery("https://www.google.com/search?q=hello+world&hl=en")).toBe("hello world");
    expect(browserSearchQuery("https://crewbot.invalid/docs")).toBeUndefined();
    expect(browserSearchQuery("https://accounts.google.com/signin")).toBeUndefined();

    expect(isSearchEngineHomeUrl("https://www.baidu.com/", "baidu")).toBe(true);
    expect(isSearchEngineHomeUrl("https://cn.bing.com/", "bing")).toBe(true);
    expect(isSearchEngineHomeUrl("https://www.google.com/", "google")).toBe(true);
    expect(isSearchEngineHomeUrl("https://www.baidu.com/s?wd=test", "baidu")).toBe(false);
    expect(isSearchEngineHomeUrl("https://accounts.google.com/", "google")).toBe(false);
    expect(isSearchEngineHomeUrl("https://crewbot.invalid/docs")).toBe(false);
  });

  it("updates BrowserAddressRow placeholder, suggestions, and menu radio state, and only navigates away from old engine home", async () => {
    const onOpenAddress = vi.fn();
    const view = makeBrowserView({
      activeTab: {
        id: "tab-home",
        title: "Edge",
        url: "https://cn.bing.com/",
        loading: false,
        ownerThreadId: null,
        ownerAgentId: null,
        canGoBack: false,
        canGoForward: false,
      },
      onOpenAddress,
    });

    const { unmount } = render(() => <BrowserFullView {...view} />);

    const input = screen.getByRole("combobox", { name: "Browser address" });
    expect(input).toHaveAttribute("placeholder", "Search Edge or enter a URL");

    // Typing opens suggestion row labeled "Edge Search" pointing to cn.bing.com.
    fireEvent.focus(input);
    fireEvent.input(input, { target: { value: "weather today" }, inputType: "insertText" });
    expect(await screen.findByText("Edge Search")).toBeInTheDocument();

    // Open "..." page menu -> "Search engine" submenu -> verify Edge / Baidu / Google order -> select Baidu.
    pressMouse(screen.getByRole("button", { name: "Page actions" }));
    const subTrigger = await screen.findByRole("menuitem", { name: /Search engine/i });
    fireEvent.pointerMove(subTrigger, { pointerType: "mouse" });
    pressMouse(subTrigger);

    const radioOptions = await screen.findAllByRole("menuitemradio");
    expect(radioOptions.map((option) => option.textContent?.trim())).toEqual(["Edge", "Baidu", "Google"]);

    const edgeOption = screen.getByRole("menuitemradio", { name: "Edge" });
    expect(edgeOption).toHaveAttribute("aria-checked", "true");

    const baiduOption = screen.getByRole("menuitemradio", { name: "Baidu" });
    pressMouse(baiduOption);

    await waitFor(() => {
      expect(browserSearchEngine()).toBe("baidu");
      expect(localStorage.getItem(BROWSER_SEARCH_ENGINE_STORAGE_KEY)).toBe("baidu");
      expect(input).toHaveAttribute("placeholder", "Search Baidu or enter a URL");
      expect(onOpenAddress).toHaveBeenCalledWith("https://www.baidu.com", "tab-home");
    });

    // Submitting a search in the address bar now uses Baidu.
    fireEvent.focus(input);
    fireEvent.input(input, { target: { value: "crewbot browser" }, inputType: "insertText" });
    expect(await screen.findByText("Baidu Search")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => {
      expect(onOpenAddress).toHaveBeenCalledWith("https://www.baidu.com/s?wd=crewbot%20browser", "tab-home");
    });
    unmount();

    // Switching engines while viewing a non-search site must NOT interrupt the page.
    const onOpenDocs = vi.fn();
    const docsView = makeBrowserView({
      activeTab: {
        id: "tab-docs",
        title: "crew bot Docs",
        url: "https://crewbot.invalid/docs",
        loading: false,
        ownerThreadId: null,
        ownerAgentId: null,
        canGoBack: true,
        canGoForward: false,
      },
      onOpenAddress: onOpenDocs,
    });
    render(() => <BrowserFullView {...docsView} />);

    pressMouse(screen.getByRole("button", { name: "Page actions" }));
    const docsSubTrigger = await screen.findByRole("menuitem", { name: /Search engine/i });
    fireEvent.pointerMove(docsSubTrigger, { pointerType: "mouse" });
    pressMouse(docsSubTrigger);
    pressMouse(await screen.findByRole("menuitemradio", { name: "Google" }));

    await waitFor(() => {
      expect(browserSearchEngine()).toBe("google");
      expect(screen.getByRole("combobox", { name: "Browser address" })).toHaveAttribute(
        "placeholder",
        "Search Google or enter a URL",
      );
    });
    expect(onOpenDocs).not.toHaveBeenCalled();
  });
});
