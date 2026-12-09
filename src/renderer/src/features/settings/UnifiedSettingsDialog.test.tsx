import type { ServerSummary, UpdateStatus } from "@crewbot/contracts/ipc";
import { DEFAULT_GENERAL_SETTINGS } from "@crewbot/ui/features/settings/app-settings";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, StaticI18nProvider } from "../../i18n-context";
import { LayoutProvider } from "../../layout";
import { PlatformProvider } from "../../platform";
import { STORY_HOST_STATUS, STORY_MCP_SERVERS, STORY_PRESENCE, STORY_SERVERS } from "../../preview/fixtures";
import { createMockCrewBot } from "../../preview/mock-crewbot";
import {
  mapPersonalTabToUnified,
  mapServerSectionToUnified,
  type UnifiedHostProps,
  UnifiedSettingsDialog,
  type UnifiedSettingsSectionId,
} from "./UnifiedSettingsDialog";

const baseLocalServer = STORY_SERVERS.find((server) => server.kind === "local") ?? STORY_SERVERS[0];
const localServer: ServerSummary = {
  ...baseLocalServer,
  kind: "local",
  state: "online",
  active: true,
  role: "owner",
};

const updateStatus: UpdateStatus = {
  phase: "idle",
  currentVersion: "0.69.0",
  availableVersion: null,
  progress: null,
  checkedAt: null,
  message: null,
  errorCode: null,
};

const testAppInfo = {
  name: "crew bot",
  version: "0.69.0",
  platform: "win32",
  variant: "production",
} as const;

function renderUnifiedDialog(options?: { initialSection?: UnifiedSettingsSectionId; onClose?: () => void }) {
  const mock = createMockCrewBot();
  const previousApi = window.crewbot;
  window.crewbot = mock.api;
  const setAppearanceSpy = vi.spyOn(window.crewbot, "setAppAppearancePreference");
  const [section] = createSignal<UnifiedSettingsSectionId>(options?.initialSection ?? "general");

  const view = render(() => (
    <StaticI18nProvider locale="en">
      <PlatformProvider appInfo={testAppInfo}>
        <LayoutProvider>
          <UnifiedSettingsDialog
            open={true}
            onClose={options?.onClose ?? vi.fn()}
            requestSection={section()}
            requestNonce={1}
            personal={{
              value: { ...DEFAULT_GENERAL_SETTINGS },
              onValueChange: vi.fn(),
              appInfo: testAppInfo,
              updateStatus,
              onUpdateAction: vi.fn(async () => undefined),
              account: { id: "user-1", email: "alex@example.com", name: "Alex Chen", avatarUrl: null },
              onUpdateAccountName: vi.fn(async () => undefined),
              onUpdateAccountAvatar: vi.fn(async () => undefined),
              onSetChatColor: vi.fn(async () => undefined),
            }}
            server={{
              platform: "win32",
              server: localServer,
              hostStatus: STORY_HOST_STATUS,
              members: STORY_PRESENCE.members,
              invites: [],
              onRetry: vi.fn(async () => undefined),
              onSaveIdentity: vi.fn(async () => undefined),
              onSetPublished: vi.fn(async () => undefined),
              onCreateInvite: vi.fn(async () => ({
                id: "inv-1",
                inviteUrl: "https://example.com/invite",
                expiresAt: "2026-12-01T00:00:00.000Z",
                role: "member" as const,
                usedAt: null,
                email: null,
                permanent: false,
                useCount: 0,
              })),
              onUpdateMember: vi.fn(async () => undefined),
              onRemoveMember: vi.fn(async () => undefined),
              onRevokeInvite: vi.fn(async () => undefined),
              mcpServers: STORY_MCP_SERVERS,
              storage: {
                hostName: "This computer",
                canManage: true,
                onOpenAgent: vi.fn(),
                onShowMessage: vi.fn(),
                backgroundProcesses: true,
              },
              hostTimezone: {},
              hostTurnLimits: {},
              hostMemoryLimit: {},
              memoryReview: {},
              skillLearning: {},
              browsingMemory: {},
              hostPersonality: {},
              agentDefaults: { listAgents: mock.api.agent.listAgents },
            }}
            renderUsage={() => <div>Usage panel content</div>}
          />
        </LayoutProvider>
      </PlatformProvider>
    </StaticI18nProvider>
  ));

  return {
    ...view,
    setAppearanceSpy,
    cleanupMock() {
      mock.dispose();
      window.crewbot = previousApi;
    },
  };
}

describe("UnifiedSettingsDialog D0 & cross-section navigation", () => {
  afterEach(() => {
    cleanup();
  });

  it("maps legacy personal tabs and server sections onto unified sections", () => {
    expect(mapPersonalTabToUnified("appearance")).toBe("appearance");
    expect(mapPersonalTabToUnified("updates")).toBe("updates");
    expect(mapPersonalTabToUnified("about")).toBe("about");
    expect(mapPersonalTabToUnified("general")).toBe("general");
    expect(mapServerSectionToUnified("general")).toBe("agents");
    expect(mapServerSectionToUnified("personality")).toBe("agents");
    expect(mapServerSectionToUnified("providers")).toBe("providers");
    expect(mapServerSectionToUnified("storage")).toBe("storage");
  });

  it("merges Personality into the Agents section and redirects legacy personality requests", async () => {
    const { cleanupMock } = renderUnifiedDialog({ initialSection: "personality" });
    try {
      const dialog = screen.getByRole("dialog");
      const nav = within(dialog).getByRole("navigation", { name: "Settings" });
      expect(within(nav).queryByRole("button", { name: "Personality" })).toBeNull();
      expect(within(nav).getByRole("button", { name: "Agents" })).toHaveAttribute("aria-current", "page");
      await waitFor(() => {
        expect(within(dialog).getByText("Personality")).toBeInTheDocument();
      });

      const searchInput = within(dialog).getByRole("searchbox", { name: "Search settings" });
      await fireEvent.input(searchInput, { target: { value: "Personality" } });
      const list = within(dialog).getByRole("list", { name: "Settings search results" });
      const personalityResult = within(list).getByRole("button", { name: /Agents\s*›\s*Personality/i });
      expect(personalityResult).toBeInTheDocument();
      await fireEvent.click(personalityResult);
      expect(within(nav).getByRole("button", { name: "Agents" })).toHaveAttribute("aria-current", "page");
    } finally {
      cleanupMock();
    }
  });

  it("renders the 5-group nav and hides mobile-connect, billing, dynamic-island, and multiplayer rows", () => {
    const { cleanupMock } = renderUnifiedDialog();
    try {
      const dialog = screen.getByRole("dialog");
      const nav = within(dialog).getByRole("navigation", { name: "Settings" });
      expect(within(nav).getAllByRole("separator")).toHaveLength(4);
      expect(within(nav).getByRole("button", { name: "Profile" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Appearance" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Phone remote" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Agents" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Usage" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Storage" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Updates" })).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "About" })).toBeInTheDocument();

      expect(within(nav).queryByRole("button", { name: "Mobile Connect" })).toBeNull();
      expect(within(nav).queryByRole("button", { name: "Billing" })).toBeNull();
      expect(within(nav).queryByRole("button", { name: "Dynamic Island" })).toBeNull();
      expect(within(nav).queryByRole("button", { name: "Members" })).toBeNull();
    } finally {
      cleanupMock();
    }
  });

  it("navigates to the Updates tab and renders SettingsUpdatesTab without legacy leaks", async () => {
    const { cleanupMock } = renderUnifiedDialog();
    try {
      const dialog = screen.getByRole("dialog");
      const nav = within(dialog).getByRole("navigation", { name: "Settings" });
      const updatesNav = within(nav).getByRole("button", { name: "Updates" });
      await fireEvent.click(updatesNav);

      expect(updatesNav).toHaveAttribute("aria-current", "page");
      expect(within(dialog).getByText("Version 0.69.0")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Check for updates" })).toBeInTheDocument();
      expect(within(dialog).getByRole("switch", { name: /Automatically download updates/ })).toBeInTheDocument();
      expect(within(dialog).getByRole("switch", { name: /Install updates automatically/ })).toBeInTheDocument();
      expect(dialog.textContent ?? "").not.toMatch(new RegExp(["open", "bot"].join(""), "i"));
    } finally {
      cleanupMock();
    }
  });

  it("switches Color mode cards on the Appearance tab and saves theme choice", async () => {
    const { cleanupMock, setAppearanceSpy } = renderUnifiedDialog({ initialSection: "appearance" });
    try {
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Color mode")).toBeInTheDocument();
      const lightCard = within(dialog).getByRole("radio", { name: "Light" });
      await fireEvent.click(lightCard);
      expect(setAppearanceSpy).toHaveBeenCalledWith({ appearance: "light", palette: null });
    } finally {
      cleanupMock();
    }
  });

  it("searches across personal + host settings with Section › Setting entries and clears query on Escape", async () => {
    const onClose = vi.fn();
    const { cleanupMock } = renderUnifiedDialog({ onClose });
    try {
      const dialog = screen.getByRole("dialog");
      const searchInput = within(dialog).getByRole("searchbox", { name: "Search settings" });
      await fireEvent.input(searchInput, { target: { value: "defaults" } });

      const list = within(dialog).getByRole("list", { name: "Settings search results" });
      const defaultsResult = within(list).getByRole("button", { name: /Agents\s*›\s*Defaults/i });
      expect(defaultsResult).toBeInTheDocument();

      await fireEvent.keyDown(dialog, { key: "Escape" });
      expect(onClose).not.toHaveBeenCalled();
      expect(searchInput).toHaveValue("");

      await fireEvent.input(searchInput, { target: { value: "defaults" } });
      await fireEvent.click(within(dialog).getByRole("button", { name: /Agents\s*›\s*Defaults/i }));
      expect(searchInput).toHaveValue("");
      expect(within(dialog).getByRole("button", { name: "Agents" })).toHaveAttribute("aria-current", "page");
    } finally {
      cleanupMock();
    }
  });

  it("tracks server transitioning from null to ready after initial mount and renders host Agents section", async () => {
    const mock = createMockCrewBot();
    const previousApi = window.crewbot;
    window.crewbot = mock.api;
    const [open, setOpen] = createSignal(false);
    const [server, setServer] = createSignal<UnifiedHostProps | null>(null);

    try {
      render(() => (
        <StaticI18nProvider locale="en">
          <PlatformProvider appInfo={testAppInfo}>
            <LayoutProvider>
              <UnifiedSettingsDialog
                open={open()}
                onClose={() => setOpen(false)}
                personal={{
                  value: { ...DEFAULT_GENERAL_SETTINGS },
                  onValueChange: vi.fn(),
                  appInfo: testAppInfo,
                  updateStatus,
                  onUpdateAction: vi.fn(async () => undefined),
                  account: { id: "user-1", email: "alex@example.com", name: "Alex Chen", avatarUrl: null },
                  onUpdateAccountName: vi.fn(async () => undefined),
                  onUpdateAccountAvatar: vi.fn(async () => undefined),
                  onSetChatColor: vi.fn(async () => undefined),
                }}
                server={server()}
              />
            </LayoutProvider>
          </PlatformProvider>
        </StaticI18nProvider>
      ));

      expect(screen.queryByRole("dialog")).toBeNull();

      await Promise.resolve();
      setServer({
        platform: "win32",
        server: localServer,
        hostStatus: STORY_HOST_STATUS,
        members: STORY_PRESENCE.members,
        invites: [],
        onRetry: vi.fn(async () => undefined),
        onSaveIdentity: vi.fn(async () => undefined),
        onSetPublished: vi.fn(async () => undefined),
        onCreateInvite: vi.fn(async () => ({
          id: "inv-1",
          inviteUrl: "https://example.com/invite",
          expiresAt: "2026-12-01T00:00:00.000Z",
          role: "member" as const,
          usedAt: null,
          email: null,
          permanent: false,
          useCount: 0,
        })),
        onUpdateMember: vi.fn(async () => undefined),
        onRemoveMember: vi.fn(async () => undefined),
        onRevokeInvite: vi.fn(async () => undefined),
        hostTimezone: {},
        agentDefaults: { listAgents: mock.api.agent.listAgents },
      });
      setOpen(true);

      const dialog = await screen.findByRole("dialog");
      const agentsNav = await within(dialog).findByRole("button", { name: "Agents" });
      await fireEvent.click(agentsNav);

      await waitFor(() => {
        expect(within(dialog).getByText("Defaults")).toBeInTheDocument();
      });
      expect(within(dialog).queryByRole("alert")).toBeNull();
    } finally {
      mock.dispose();
      window.crewbot = previousApi;
    }
  });

  it("shows copyright on the About section and hides official link buttons and empty card in local mode", () => {
    const mock = createMockCrewBot();
    const previousApi = window.crewbot;
    window.crewbot = mock.api;

    try {
      render(() => (
        <StaticI18nProvider locale="en">
          <PlatformProvider appInfo={testAppInfo}>
            <LayoutProvider>
              <UnifiedSettingsDialog
                open={true}
                onClose={vi.fn()}
                requestSection="about"
                requestNonce={1}
                personal={{
                  value: { ...DEFAULT_GENERAL_SETTINGS },
                  onValueChange: vi.fn(),
                  appInfo: testAppInfo,
                  updateStatus,
                  onUpdateAction: vi.fn(async () => undefined),
                  onOpenWhatsNew: vi.fn(),
                  onOpenExternal: vi.fn(),
                  account: { id: "user-1", email: "alex@example.com", name: "Alex Chen", avatarUrl: null },
                  onUpdateAccountName: vi.fn(async () => undefined),
                  onUpdateAccountAvatar: vi.fn(async () => undefined),
                  onSetChatColor: vi.fn(async () => undefined),
                }}
                server={null}
              />
            </LayoutProvider>
          </PlatformProvider>
        </StaticI18nProvider>
      ));

      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Copyright © 2026 zzyxiangnian")).toBeInTheDocument();
      expect(within(dialog).queryByRole("button", { name: "What's new" })).toBeNull();
      expect(within(dialog).queryByRole("button", { name: "Changelog" })).toBeNull();
      expect(within(dialog).queryByRole("button", { name: "Guides" })).toBeNull();
      expect(within(dialog).queryByRole("group", { name: "Get help" })).toBeNull();
    } finally {
      mock.dispose();
      window.crewbot = previousApi;
    }
  });

  it("renders the Language selector at the top of Settings -> General and persists language changes", async () => {
    const mock = createMockCrewBot();
    const previousApi = window.crewbot;
    window.crewbot = mock.api;
    const setLanguageSpy = vi.spyOn(window.crewbot, "setAppLanguagePreference");

    try {
      render(() => (
        <I18nProvider>
          <PlatformProvider appInfo={testAppInfo}>
            <LayoutProvider>
              <UnifiedSettingsDialog
                open={true}
                onClose={vi.fn()}
                requestSection="general"
                requestNonce={1}
                personal={{
                  value: { ...DEFAULT_GENERAL_SETTINGS },
                  onValueChange: vi.fn(),
                  appInfo: testAppInfo,
                  updateStatus,
                  onUpdateAction: vi.fn(async () => undefined),
                  account: { id: "user-1", email: "alex@example.com", name: "Alex Chen", avatarUrl: null },
                  onUpdateAccountName: vi.fn(async () => undefined),
                  onUpdateAccountAvatar: vi.fn(async () => undefined),
                  onSetChatColor: vi.fn(async () => undefined),
                }}
                server={null}
              />
            </LayoutProvider>
          </PlatformProvider>
        </I18nProvider>
      ));

      const dialog = await screen.findByRole("dialog");
      const languageRow = dialog.querySelector<HTMLElement>('[data-settings-row="settings.language.title"]');
      expect(languageRow).not.toBeNull();
      const trigger = await within(dialog).findByRole("button", { name: /Language|语言/ });
      await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
      await fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" });
      await fireEvent.click(trigger);

      const zhOption = await screen.findByRole("option", { name: "简体中文" });
      await fireEvent.pointerDown(zhOption, { button: 0, pointerType: "mouse" });
      await fireEvent.pointerUp(zhOption, { button: 0, pointerType: "mouse" });
      await fireEvent.click(zhOption);

      await waitFor(() => {
        expect(setLanguageSpy).toHaveBeenCalledWith({ language: "zh" });
        expect(within(dialog).getByRole("heading", { name: "设置" })).toBeInTheDocument();
      });
    } finally {
      mock.dispose();
      window.crewbot = previousApi;
    }
  });

  it("opens the Phone remote section from the left nav and settings search", async () => {
    const { cleanupMock } = renderUnifiedDialog();
    try {
      const dialog = screen.getByRole("dialog");
      const nav = within(dialog).getByRole("navigation", { name: "Settings" });
      const phoneRemoteNav = within(nav).getByRole("button", { name: "Phone remote" });
      await fireEvent.click(phoneRemoteNav);

      expect(phoneRemoteNav).toHaveAttribute("aria-current", "page");
      await waitFor(() => {
        expect(within(dialog).getByRole("heading", { name: "Phone remote access" })).toBeInTheDocument();
        expect(within(dialog).getByRole("switch", { name: /Enable phone remote access/ })).toBeInTheDocument();
      });

      await fireEvent.click(within(nav).getByRole("button", { name: "General" }));
      const searchInput = within(dialog).getByRole("searchbox", { name: "Search settings" });
      await fireEvent.input(searchInput, { target: { value: "Phone remote" } });
      const list = within(dialog).getByRole("list", { name: "Settings search results" });
      const phoneResult = within(list).getByRole("button", { name: /Phone remote\s*›\s*Phone remote access/i });
      expect(phoneResult).toBeInTheDocument();
      await fireEvent.click(phoneResult);

      expect(searchInput).toHaveValue("");
      expect(within(dialog).getByRole("button", { name: "Phone remote" })).toHaveAttribute("aria-current", "page");
      await waitFor(() => {
        expect(within(dialog).getByRole("heading", { name: "Phone remote access" })).toBeInTheDocument();
      });
    } finally {
      cleanupMock();
    }
  });
});
