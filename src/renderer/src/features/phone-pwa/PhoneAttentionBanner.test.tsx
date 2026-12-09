import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";
import {
  PhoneAttentionBanner,
  type PhoneBrowserTakeoverItem,
  type PhonePendingApprovalItem,
  type PhonePendingQuestionItem,
  type PhoneWorkingAgentItem,
} from "./PhoneAttentionBanner";

describe("PhoneAttentionBanner", () => {
  it("collapses to zero DOM nodes (0px height) when all four attention lists are empty", () => {
    const view = render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneAttentionBanner approvals={[]} questions={[]} browserTakeovers={[]} workingAgents={[]} />
      </StaticI18nProvider>
    ));

    expect(screen.queryByRole("region")).toBeNull();
    expect(view.container.childElementCount).toBe(0);
    expect(view.container.getBoundingClientRect().height).toBe(0);
  });

  it("renders pending approvals with one-tap Allow and Deny actions and collapses back to 0px once resolved", async () => {
    const [approvals, setApprovals] = createSignal<PhonePendingApprovalItem[]>([
      {
        id: "app_1",
        agentId: "agent_alpha",
        agentName: "Alpha Coder",
        title: "Run database migration",
      },
      {
        id: "app_2",
        agentId: "agent_beta",
        agentName: "Beta Reviewer",
        summary: "Install workspace package",
      },
    ]);
    const allowed: string[] = [];
    const denied: string[] = [];

    const view = render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneAttentionBanner
          approvals={approvals()}
          onAllowApproval={(item) => {
            allowed.push(item.id);
            setApprovals((prev) => prev.filter((candidate) => candidate.id !== item.id));
          }}
          onDenyApproval={(item) => {
            denied.push(item.id);
            setApprovals((prev) => prev.filter((candidate) => candidate.id !== item.id));
          }}
        />
      </StaticI18nProvider>
    ));

    expect(screen.getByText("2 waiting for approval")).toBeInTheDocument();
    expect(screen.getByText("Run database migration")).toBeInTheDocument();
    expect(screen.getByText("Install workspace package")).toBeInTheDocument();

    const allowButtons = screen.getAllByRole("button", { name: "Allow" });
    const firstAllow = allowButtons[0];
    expect(firstAllow).toBeDefined();
    if (firstAllow) {
      fireEvent.click(firstAllow);
    }
    expect(allowed).toEqual(["app_1"]);
    await screen.findByText("1 waiting for approval");

    const denyButton = await screen.findByRole("button", { name: "Deny" });
    fireEvent.click(denyButton);
    expect(denied).toEqual(["app_2"]);

    await waitFor(() => {
      expect(screen.queryByRole("region")).toBeNull();
      expect(view.container.childElementCount).toBe(0);
    });
  });

  it("wires one-tap Take over browser, Reply question, and tap-to-select working agent pills while stripping URL query secrets", () => {
    const onOpenBrowserTakeover = vi.fn();
    const onAnswerQuestion = vi.fn();
    const onSelectAgent = vi.fn();

    const takeovers: PhoneBrowserTakeoverItem[] = [
      {
        agentId: "agent_web",
        agentName: "Browser Agent",
        tabId: "tab_77",
        url: "https://portal.example.com/login/mfa?token=secret123#step2",
      },
    ];
    const questions: PhonePendingQuestionItem[] = [
      {
        id: "q_1",
        agentId: "agent_pm",
        agentName: "Planner",
        prompt: "Which target branch should we deploy?",
      },
    ];
    const workingAgents: PhoneWorkingAgentItem[] = [
      {
        agentId: "agent_build",
        agentName: "Builder",
        stepSummary: "Compiling TypeScript bundles",
      },
    ];

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneAttentionBanner
          browserTakeovers={takeovers}
          questions={questions}
          workingAgents={workingAgents}
          onOpenBrowserTakeover={onOpenBrowserTakeover}
          onAnswerQuestion={onAnswerQuestion}
          onSelectAgent={onSelectAgent}
        />
      </StaticI18nProvider>
    ));

    expect(screen.getByText("1 browser takeover needed")).toBeInTheDocument();
    expect(screen.getByText("1 waiting for answer")).toBeInTheDocument();
    expect(screen.getByText("1 working")).toBeInTheDocument();

    expect(screen.getByText("https://portal.example.com/login/mfa")).toBeInTheDocument();
    expect(screen.queryByText(/secret123/u)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Take over browser" }));
    expect(onOpenBrowserTakeover).toHaveBeenCalledTimes(1);
    expect(onOpenBrowserTakeover).toHaveBeenCalledWith(takeovers[0]);

    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(onAnswerQuestion).toHaveBeenCalledTimes(1);
    expect(onAnswerQuestion).toHaveBeenCalledWith(questions[0]);

    fireEvent.click(screen.getByRole("button", { name: /Builder/u }));
    expect(onSelectAgent).toHaveBeenCalledWith("agent_build");
  });

  it("surfaces optional push-notification opt-in bar states cleanly", () => {
    const onEnablePush = vi.fn();

    render(() => (
      <StaticI18nProvider locale="en" formatLocale="en-US">
        <PhoneAttentionBanner showPushPrompt pushState="prompt" onEnablePush={onEnablePush} />
      </StaticI18nProvider>
    ));

    expect(screen.getByText("Enable alerts for approvals and finished turns")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Enable alerts" }));
    expect(onEnablePush).toHaveBeenCalledTimes(1);
  });
});
