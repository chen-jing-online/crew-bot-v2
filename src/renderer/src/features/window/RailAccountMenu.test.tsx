import { LOCAL_ACCOUNT_EMAIL } from "@crewbot/contracts/personal-local-mode";
import { PageRail } from "@crewbot/ui/features/window/PageRail";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import { PlatformProvider } from "../../platform";
import { createMockCrewBot } from "../../preview/mock-crewbot";
import { AuthProvider } from "../account/account-context";
import { SetupProvider } from "../onboarding/onboarding-context";
import { SettingsProvider, useSettings } from "../settings/settings-context";
import { UpdatesProvider } from "../updates/updates-context";
import { WhatsNewProvider } from "../updates/whats-new-context";
import { RailAccountMenu, RailAccountMenuView } from "./RailAccountMenu";

describe("PageRail bottom closure and POLISH-5 RailAccountMenuView", () => {
  afterEach(() => {
    cleanup();
  });

  it("hides More while rendering all available pages when showMoreMenu={false}, and places a standalone Settings gear beside the avatar row", async () => {
    const onOpenSettings = vi.fn();
    const onUsage = vi.fn();
    const onSignOut = vi.fn();

    render(() => (
      <StaticI18nProvider locale="en">
        <PageRail
          hidden={false}
          current="agents"
          expanded={true}
          showMoreMenu={false}
          // Even when legacy localStorage unpinned everything, hiding More keeps all available pages visible.
          pinned={[]}
          onPinChange={() => undefined}
          usageRows={[]}
          onAgents={() => undefined}
          onSchedule={() => undefined}
          onUsage={onUsage}
          onLibrary={() => undefined}
          onMarketplace={() => undefined}
          logo={{ variant: "production" }}
          account={
            <RailAccountMenuView
              account={{ name: "Alex Chen", email: "alex@example.com", avatarUrl: null }}
              expanded={true}
              platform="win32"
              updateNotice="Update ready"
              canRestartToUpdate={true}
              onRestartToUpdate={() => undefined}
              onOpenSettings={onOpenSettings}
              onSignOut={onSignOut}
            />
          }
        />
      </StaticI18nProvider>
    ));

    const nav = screen.getByRole("navigation", { name: "Pages" });
    expect(within(nav).getByRole("button", { name: "Chats" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Schedule" })).toBeInTheDocument();
    const usageButton = within(nav).getByRole("button", { name: "Usage" });
    expect(usageButton).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Library" })).toBeInTheDocument();
    const marketplaceButton = within(nav).getByRole("button", { name: "Marketplace" });
    expect(marketplaceButton).toBeInTheDocument();
    const marketplaceIcon = marketplaceButton.querySelector("svg.lucide-marketplace");
    expect(marketplaceIcon).not.toBeNull();
    expect(marketplaceIcon?.querySelectorAll("rect")).toHaveLength(4);
    expect(within(nav).queryByRole("button", { name: "More" })).toBeNull();
    expect(within(nav).queryByRole("button", { name: "Routines" })).toBeNull();
    expect(within(nav).queryByRole("button", { name: "Workflows" })).toBeNull();
    expect(within(nav).queryByRole("button", { name: "Help" })).toBeNull();
    expect(within(nav).queryByText("Local")).toBeNull();

    await fireEvent.click(usageButton);
    expect(onUsage).toHaveBeenCalledOnce();

    // Left: [Avatar] Username without redundant chevron child; Right: standalone Settings gear icon with update dot.
    const trigger = within(nav).getByRole("button", { name: "Account menu" });
    expect(within(trigger).getByText("Alex Chen")).toBeInTheDocument();
    expect(trigger.childElementCount).toBe(2);

    const settingsButton = within(nav).getByRole("button", { name: "Settings" });
    expect(within(settingsButton).getByRole("status", { name: "Update ready" })).toBeInTheDocument();
    await fireEvent.click(settingsButton);
    expect(onOpenSettings).toHaveBeenCalledOnce();

    // Signed-in account menu keeps only account info + Sign out (no duplicate Settings, no Language submenu).
    await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
    const menu = await screen.findByRole("menu", { name: "Account menu" });
    expect(within(menu).getByText("alex@example.com")).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: /Settings/ })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: /Usage/ })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "Language" })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "Get help" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
    expect(within(menu).queryByText(/Upgrade/i)).toBeNull();
    expect(within(menu).queryByText(/Extensions/i)).toBeNull();
  });

  it("omits empty popup and Language in local mode, opens profile from avatar row, and opens settings directly from gear", async () => {
    const onOpenSettings = vi.fn();
    const onOpenProfile = vi.fn();

    render(() => (
      <StaticI18nProvider locale="en">
        <RailAccountMenuView
          account={{ name: null, email: LOCAL_ACCOUNT_EMAIL, avatarUrl: null }}
          expanded={true}
          platform="win32"
          onOpenSettings={onOpenSettings}
          onOpenProfile={onOpenProfile}
        />
      </StaticI18nProvider>
    ));

    // Local mode renders a clean direct profile button with no popup menu or .invalid email.
    const profileButton = screen.getByRole("button", { name: "Local mode" });
    expect(profileButton.getAttribute("aria-haspopup")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByText(/local\.invalid/)).toBeNull();
    expect(screen.queryByText("Language")).toBeNull();

    await fireEvent.click(profileButton);
    expect(onOpenProfile).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();

    const settingsButton = screen.getByRole("button", { name: "Settings" });
    await fireEvent.click(settingsButton);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("stacks avatar and settings gear cleanly when collapsed and shows update dot on the gear", () => {
    const onOpenSettings = vi.fn();

    render(() => (
      <StaticI18nProvider locale="en">
        <PageRail
          hidden={false}
          current="agents"
          expanded={false}
          showMoreMenu={false}
          pinned={["schedule", "usage", "library"]}
          onPinChange={() => undefined}
          usageRows={[]}
          onAgents={() => undefined}
          onSchedule={() => undefined}
          onUsage={() => undefined}
          onLibrary={() => undefined}
          onMarketplace={() => undefined}
          logo={{ variant: "production" }}
          account={
            <RailAccountMenuView
              account={{ name: null, email: LOCAL_ACCOUNT_EMAIL, avatarUrl: null }}
              expanded={false}
              platform="darwin"
              updateNotice="Update ready"
              onOpenSettings={onOpenSettings}
            />
          }
        />
      </StaticI18nProvider>
    ));

    const nav = screen.getByRole("navigation", { name: "Pages" });
    expect(within(nav).queryByRole("button", { name: "More" })).toBeNull();
    expect(within(nav).getByRole("button", { name: "Local mode" })).toBeInTheDocument();
    const settingsButton = within(nav).getByRole("button", { name: "Settings" });
    expect(within(settingsButton).getByRole("status", { name: "Update ready" })).toBeInTheDocument();
    expect(screen.queryByText(/local\.invalid/)).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows gear update dot and opens the Updates settings tab directly when updateNotice is present", async () => {
    const previousApi = window.crewbot;
    const mock = createMockCrewBot({
      updateStatus: {
        phase: "ready",
        currentVersion: "0.69.0",
        availableVersion: "0.70.0",
        progress: 100,
        checkedAt: "2026-12-03T00:00:00.000Z",
        message: null,
        errorCode: null,
      },
    });
    window.crewbot = mock.api;

    let settingsState: ReturnType<typeof useSettings> | null = null;
    function SettingsProbe() {
      settingsState = useSettings();
      return null;
    }

    try {
      render(() => (
        <StaticI18nProvider locale="en">
          <PlatformProvider appInfo={{ name: "crew bot", version: "0.69.0", platform: "win32", variant: "production" }}>
            <AuthProvider>
              <SetupProvider>
                <SettingsProvider>
                  <UpdatesProvider>
                    <WhatsNewProvider>
                      <RailAccountMenu expanded={true} updateNotice="Update ready" />
                      <SettingsProbe />
                    </WhatsNewProvider>
                  </UpdatesProvider>
                </SettingsProvider>
              </SetupProvider>
            </AuthProvider>
          </PlatformProvider>
        </StaticI18nProvider>
      ));

      const settingsButton = screen.getByRole("button", { name: "Settings" });
      expect(within(settingsButton).getByRole("status", { name: "Update ready" })).toBeInTheDocument();

      await fireEvent.click(settingsButton);
      await waitFor(() => {
        expect(settingsState?.appSettingsOpen()).toBe(true);
        expect(settingsState?.appSettingsTab()).toBe("updates");
      });
    } finally {
      mock.dispose();
      window.crewbot = previousApi;
    }
  });
});
