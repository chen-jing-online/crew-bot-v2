import { createFormat } from "@crewbot/i18n";
import { accountUsageProviderRows } from "@crewbot/ui/features/account/account-usage-view";
import { PageRail, RailHelpDetails } from "@crewbot/ui/features/window/PageRail";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { railLogoHref } from "./rail-website";

const nowSeconds = Math.floor(Date.now() / 1_000);
const format = createFormat("en", null);

const usageRows = accountUsageProviderRows({
  limits: [
    {
      id: "codex",
      primary: { usedPercent: 28, windowDurationMins: 300, resetsAt: nowSeconds + 2 * 3_600 },
      secondary: { usedPercent: 15, windowDurationMins: 10_080, resetsAt: nowSeconds + 4 * 86_400 },
    },
  ],
});

const codex = usageRows.find((row) => row.provider === "codex");
if (!codex || codex.remainingPercent === null) throw new Error("codex usage row");
const codexLeft = `ChatGPT ${format.percent(codex.remainingPercent / 100)} left`;

function RailHarness(props: { onUsage?: (button: HTMLElement) => void }) {
  const [expanded, setExpanded] = createSignal(false);
  return (
    <PageRail
      hidden={false}
      current={null}
      expanded={expanded()}
      onExpandedChange={setExpanded}
      pinned={[]}
      onPinChange={() => undefined}
      usageRows={usageRows}
      customAgentUsage={[{ id: "devin", name: "Devin", text: "ACUs used this cycle: 42 of 250" }]}
      mediaCredits={[{ provider: "sunra", name: "Sunra", available: 120, quota: 500 }]}
      onAgents={() => undefined}
      onRoutines={() => undefined}
      onWorkflows={() => undefined}
      onSchedule={() => undefined}
      onUsage={props.onUsage ?? (() => undefined)}
      onLibrary={() => undefined}
      onMarketplace={() => undefined}
      onSettings={() => undefined}
      help={<span />}
      logo={{ variant: "production", href: railLogoHref("/") }}
    />
  );
}

describe("page rail usage drawer", () => {
  it("keeps the usage rings in both states and opens usage from a ring", async () => {
    const onUsage = vi.fn();
    render(() => <RailHarness onUsage={onUsage} />);

    const ring = screen.getByRole("button", { name: /ChatGPT/ });
    expect(screen.queryByText(codexLeft, { selector: ":not([hidden])" })).toBeNull();
    expect(screen.queryByRole("button", { name: "View all usage" })).toBeNull();
    expect(screen.queryByRole("link", { name: "crew bot website" })).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("button", { name: /ChatGPT/ })).toBe(ring);
    expect(screen.getByText(codexLeft)).toBeInTheDocument();
    expect(screen.getByText("Devin usage")).toBeInTheDocument();
    expect(screen.getByText(`Sunra ${format.percent(0.24)} left`)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View all usage" })).toBeNull();

    await fireEvent.click(ring);
    expect(onUsage).toHaveBeenCalledOnce();
  });

  it("still links the logo when a caller passes the site address", () => {
    render(() => (
      <PageRail
        hidden={false}
        current={null}
        expanded
        pinned={[]}
        onPinChange={() => undefined}
        usageRows={[]}
        onAgents={() => undefined}
        onRoutines={() => undefined}
        onWorkflows={() => undefined}
        onSchedule={() => undefined}
        onUsage={() => undefined}
        onLibrary={() => undefined}
        onSettings={() => undefined}
        help={<span />}
        logo={{ variant: "production", href: "/" }}
      />
    ));
    expect(screen.getByRole("link", { name: "crew bot website" })).toHaveAttribute("href", "/");
  });

  it("shows What's new without the version or the help menu", async () => {
    const onOpenWhatsNew = vi.fn();
    render(() => <RailHelpDetails onOpenWhatsNew={onOpenWhatsNew} />);
    expect(screen.queryByText("1.2.3")).toBeNull();
    expect(screen.queryByRole("button", { name: "Help" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Discord" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: /What.s new/ }));
    expect(onOpenWhatsNew).toHaveBeenCalledOnce();
  });
});
