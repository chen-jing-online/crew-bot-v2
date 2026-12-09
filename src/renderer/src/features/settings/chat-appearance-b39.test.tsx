import { ChatMessageRow } from "@crewbot/ui/features/conversation/ChatMessageRow";
import { DEFAULT_GENERAL_SETTINGS } from "@crewbot/ui/features/settings/app-settings";
import type { NotificationMatrixServer } from "@crewbot/ui/features/settings/NotificationMatrix";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { applyChatBackground } from "../../chat-background";
import { StaticI18nProvider } from "../../i18n-context";
import { LayoutProvider } from "../../layout";
import { PlatformProvider } from "../../platform";
import { STORY_AGENT } from "../../preview/fixtures";
import { createMockCrewBot } from "../../preview/mock-crewbot";
import WebAccountSettings from "../web-client/WebAccountSettings";
import { SettingsGeneralTab } from "./SettingsGeneralTab";
import { navItem } from "./settings-tabs";

const testAppInfo = {
  name: "crew bot",
  version: "0.69.0",
  platform: "win32",
  variant: "production",
} as const;

describe("B39 / C-3b chat color, chat background, and logo color removal", () => {
  it("excludes chatColor, chatBackground, and logoColor from General settings search index", () => {
    const keys = navItem("general").rows.map((row) => row.titleKey);
    expect(keys).not.toContain("settings.chatColor.title");
    expect(keys).not.toContain("settings.chatBackground.title");
    expect(keys).not.toContain("settings.logoColor.title");
    expect(keys).not.toContain("settings.appearance.theme.title");
    expect(keys).not.toContain("settings.interfaceSize.title");
    expect(keys).not.toContain("settings.interfaceFont.title");
    expect(keys).not.toContain("settings.codeFont.title");
  });

  it("lists only real appearance settings in the Appearance tab index", () => {
    const keys = navItem("appearance").rows.map((row) => row.titleKey);
    expect(keys).toEqual([
      "settings.appearance.theme.title",
      "settings.appearance.transparentWindow.title",
      "settings.interfaceSize.title",
      "settings.interfaceFont.title",
      "settings.codeFont.title",
    ]);
  });

  it("renders SettingsGeneralTab without LogoColorPicker or Appearance rows", () => {
    const previousApi = window.crewbot;
    const mock = createMockCrewBot();
    window.crewbot = mock.api;
    try {
      render(() => (
        <StaticI18nProvider locale="en">
          <PlatformProvider appInfo={testAppInfo}>
            <LayoutProvider>
              <SettingsGeneralTab
                value={{ ...DEFAULT_GENERAL_SETTINGS }}
                variant="production"
                platform="win32"
                onUpdateSetting={vi.fn()}
                onUpdateSettings={vi.fn()}
                selectMount={undefined}
              />
            </LayoutProvider>
          </PlatformProvider>
        </StaticI18nProvider>
      ));

      expect(screen.getByRole("heading", { name: "Language" })).toBeInTheDocument();
      expect(screen.queryByText("Logo color")).toBeNull();
      expect(screen.queryByText("Color mode")).toBeNull();
      expect(screen.queryByText("Interface size")).toBeNull();
    } finally {
      mock.dispose();
      window.crewbot = previousApi;
    }
  });

  it("renders WebAccountSettings without OwnChatColorTrigger while accepting legacy chatColor on account", async () => {
    const previousApi = window.crewbot;
    const mock = createMockCrewBot();
    window.crewbot = mock.api;
    const [matrixServers] = createSignal<NotificationMatrixServer[]>([]);
    try {
      render(() => (
        <StaticI18nProvider locale="en">
          <PlatformProvider appInfo={testAppInfo}>
            <LayoutProvider>
              <WebAccountSettings
                open={true}
                onOpenChange={vi.fn()}
                page={undefined}
                account={{
                  id: "user-1",
                  email: "alex@example.com",
                  name: "Alex Chen",
                  avatarUrl: null,
                  chatColor: "#3b82f6",
                }}
                calls={{
                  updateName: vi.fn(async () => undefined),
                  updateAvatar: vi.fn(async () => undefined),
                  setChatColor: vi.fn(async () => undefined),
                  listSessions: vi.fn(async () => []),
                  revokeSession: vi.fn(async () => undefined),
                }}
                language="en"
                onChangeLanguage={vi.fn()}
                appearance="dark"
                onChangeAppearance={vi.fn()}
                onSignOut={vi.fn(async () => undefined)}
                notifications={{
                  matrixServers,
                  setServerLevel: vi.fn(async () => undefined),
                  setAgentLevel: vi.fn(async () => undefined),
                  mute: vi.fn(async () => undefined),
                  unmute: vi.fn(async () => undefined),
                  retry: vi.fn(),
                  applyLevels: vi.fn(),
                }}
              />
            </LayoutProvider>
          </PlatformProvider>
        </StaticI18nProvider>
      ));

      const prefsTab = screen.queryByRole("tab", { name: "Preferences" });
      if (prefsTab) await fireEvent.click(prefsTab);
      expect(screen.queryByText("Chat color")).toBeNull();
      expect(screen.queryByText("Your chat color")).toBeNull();
    } finally {
      mock.dispose();
      window.crewbot = previousApi;
    }
  });

  it("reads legacy chatBackgroundLight and chatBackgroundDark without throwing or setting root attributes", () => {
    document.documentElement.setAttribute("data-crewbot-chat-background-light", "");
    document.documentElement.style.setProperty("--crewbot-chat-background-dark", "#101828");

    expect(() =>
      applyChatBackground({
        chatBackgroundLight: "#dbeafe",
        chatBackgroundDark: "#1e293b",
      }),
    ).not.toThrow();

    expect(document.documentElement.hasAttribute("data-crewbot-chat-background-light")).toBe(false);
    expect(document.documentElement.hasAttribute("data-crewbot-chat-background-dark")).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--crewbot-chat-background-light")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--crewbot-chat-background-dark")).toBe("");
  });

  it("reads legacy agent and reader chatColor values without error and without tinting bubbles", () => {
    const noop = vi.fn();
    render(() => (
      <>
        <ChatMessageRow
          message={{ id: "u-1", author: "you", body: "User legacy color", time: "10:00", kind: "text" }}
          author={{ kind: "you", name: "You", chatColor: "#3b82f6" }}
          agents={[]}
          onSelectAgent={noop}
          onOpenLink={noop}
          onPreview={noop}
          onAttachmentAction={noop}
        />
        <ChatMessageRow
          message={{ id: "a-1", author: "agent", body: "Agent legacy color", time: "10:01", kind: "text" }}
          author={{
            kind: "agent",
            name: "Research",
            chatColor: "#f97316",
            agent: {
              ...STORY_AGENT,
              id: "research",
              name: "Research",
              description: "Research assistant",
              avatarSeed: "research",
              chatColor: "#22c55e",
            },
          }}
          agents={[]}
          onSelectAgent={noop}
          onOpenLink={noop}
          onPreview={noop}
          onAttachmentAction={noop}
        />
      </>
    ));

    const userRow = screen.getByText("User legacy color").closest("[data-slot='message']");
    const agentRow = screen.getByText("Agent legacy color").closest("[data-slot='message']");
    const userBubble = screen.getByText("User legacy color").closest("[data-slot='bubble']");
    const agentBubble = screen.getByText("Agent legacy color").closest("[data-slot='bubble']");

    expect(userRow).not.toBeNull();
    expect(agentRow).not.toBeNull();
    expect(userBubble).not.toBeNull();
    expect(agentBubble).not.toBeNull();
    expect(userRow?.getAttribute("style") ?? "").not.toContain("--message-chat-color");
    expect(agentRow?.getAttribute("style") ?? "").not.toContain("--message-chat-color");
    expect(screen.getByText("User legacy color")).toBeInTheDocument();
    expect(screen.getByText("Agent legacy color")).toBeInTheDocument();
  });
});
