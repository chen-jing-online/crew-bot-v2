import { AppLoadingScreen } from "@crewbot/ui/features/account/AppLoadingScreen";
import { ServerConnectionNotice } from "@crewbot/ui/features/servers/ServerConnectionNotice";
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { createMockCrewBot } from "../../../stories/mock-crewbot";
import { FirstRunChoice } from "../onboarding/FirstRunChoice";
import { FirstRunLaunch } from "../onboarding/FirstRunLaunch";
import { SetupProvider } from "../onboarding/onboarding-context";
import * as onboardingPortModule from "../onboarding/onboarding-port";
import { SetupReadError } from "../onboarding/SetupReadError";

describe("C-6 G-group loading, error states and onboarding cards", () => {
  it("renders G1 AppLoadingScreen with status region, message, and ready fade callbacks", async () => {
    const onMountViews = vi.fn();
    const onExited = vi.fn();
    const [ready, setReady] = createSignal(false);
    render(() => (
      <AppLoadingScreen
        ready={ready()}
        label="Loading"
        title="Starting local host..."
        variant="production"
        onMountViews={onMountViews}
        onExited={onExited}
      />
    ));
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Starting local host...")).toBeInTheDocument();
    setReady(true);
    await waitFor(() => expect(onMountViews).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onExited).toHaveBeenCalledTimes(1));
  });

  it("renders G2 SetupReadError cleanly without legacy wordmark", async () => {
    const mock = createMockCrewBot();
    const getSetupState = vi.fn(async () => {
      throw new Error("read failed");
    });
    mock.api.getSetupState = getSetupState;
    const spy = vi.spyOn(onboardingPortModule, "onboardingPort").mockReturnValue(mock.api);
    try {
      const { container } = render(() => (
        <SetupProvider>
          <SetupReadError />
        </SetupProvider>
      ));
      await waitFor(() => expect(getSetupState).toHaveBeenCalledTimes(1));
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Set up again/i })).toBeInTheDocument();
      expect(container.textContent).not.toContain(["Open", "Bot"].join(""));
    } finally {
      spy.mockRestore();
      mock.dispose();
    }
  });

  it("renders G1 FirstRunLaunch with progressbar and status text", () => {
    render(() => <FirstRunLaunch team={[]} variant="production" downloading={true} progress={45} />);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("renders G3 ServerConnectionNotice as a compact top bar with retry", () => {
    const onRetry = vi.fn();
    render(() => <ServerConnectionNotice name="Workspace server" phase="waiting" initial={false} onRetry={onRetry} />);
    const retryBtn = screen.getByRole("button", { name: "Retry" });
    expect(retryBtn).toBeInTheDocument();
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders F11/F12 FirstRunChoice cleanly", () => {
    const onStartFree = vi.fn();
    render(() => (
      <FirstRunChoice
        team={[]}
        disabled={false}
        loading={false}
        reason=""
        onStartFree={onStartFree}
        onUsePlan={vi.fn()}
      />
    ));
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Use free models/i }));
    expect(onStartFree).toHaveBeenCalledTimes(1);
  });
});
