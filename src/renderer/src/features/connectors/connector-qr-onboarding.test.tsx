import type { ConnectorQrPlatform, ConnectorQrState, MessagingConnection } from "@crewbot/contracts/ipc";
import {
  type ChannelQrOnboarding,
  DingTalkConnectDialog,
  FeishuConnectDialog,
  QQConnectDialog,
  WeComConnectDialog,
} from "@crewbot/ui/features/connectors/ConnectorDetailPanel";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaticI18nProvider } from "../../i18n-context";

function makeWaitingState(platform: ConnectorQrPlatform, userCode: string | null): ConnectorQrState {
  return {
    sessionId: `session-${platform}`,
    platform,
    status: "waiting",
    qrUrl: `https://example.com/${platform}/qr-demo`,
    userCode,
    expiresAt: Date.now() + 300_000,
    workspaceId: null,
    error: null,
  };
}

function makeConnection(
  platform: ConnectorQrPlatform,
  workspaceId: string,
  orchestratorAgentId: string | null = null,
): MessagingConnection {
  return {
    workspaceId,
    platform,
    enabled: true,
    state: "connected",
    workspaceName: `${platform}-bot`,
    botUserId: `bot-${workspaceId}`,
    missingScopes: [],
    retryAt: null,
    credentials: "saved",
    orchestratorAgentId,
  };
}

afterEach(() => {
  cleanup();
});

describe("Local IM connector QR onboarding dialogs", () => {
  it("opens all four dialogs on the QR tab by default with QrCode and DingTalk/Feishu user codes", async () => {
    const cases: {
      platform: ConnectorQrPlatform;
      userCode: string | null;
      renderDialog: (qr: ChannelQrOnboarding) => ReturnType<typeof DingTalkConnectDialog>;
    }[] = [
      {
        platform: "dingtalk",
        userCode: "DING-1122-3344",
        renderDialog: (qr) => (
          <DingTalkConnectDialog
            open
            start="app"
            connections={[]}
            agents={[]}
            busy={false}
            qrOnboarding={qr}
            onConnectApp={vi.fn(async () => true)}
            onAddOrchestrator={vi.fn()}
            onClose={vi.fn()}
          />
        ),
      },
      {
        platform: "feishu",
        userCode: "FS-5566-7788",
        renderDialog: (qr) => (
          <FeishuConnectDialog
            open
            start="app"
            connections={[]}
            agents={[]}
            busy={false}
            qrOnboarding={qr}
            onConnectApp={vi.fn(async () => true)}
            onAddOrchestrator={vi.fn()}
            onClose={vi.fn()}
          />
        ),
      },
      {
        platform: "wecom",
        userCode: null,
        renderDialog: (qr) => (
          <WeComConnectDialog
            open
            start="app"
            connections={[]}
            agents={[]}
            busy={false}
            qrOnboarding={qr}
            onConnectApp={vi.fn(async () => true)}
            onAddOrchestrator={vi.fn()}
            onClose={vi.fn()}
          />
        ),
      },
      {
        platform: "qq",
        userCode: null,
        renderDialog: (qr) => (
          <QQConnectDialog
            open
            start="app"
            connections={[]}
            agents={[]}
            busy={false}
            qrOnboarding={qr}
            onConnectApp={vi.fn(async () => true)}
            onAddOrchestrator={vi.fn()}
            onClose={vi.fn()}
          />
        ),
      },
    ];

    for (const item of cases) {
      const qr: ChannelQrOnboarding = {
        state: makeWaitingState(item.platform, item.userCode),
        onStart: vi.fn(),
        onCancel: vi.fn(),
      };
      render(() => <StaticI18nProvider locale="en">{item.renderDialog(qr)}</StaticI18nProvider>);

      const quickTab = screen.getByRole("tab", { name: "Quick setup (QR)" });
      expect(quickTab.getAttribute("aria-selected")).toBe("true");
      expect(screen.getByRole("img", { name: /bot setup QR code/u })).toBeTruthy();
      if (item.userCode) {
        expect(screen.getByText(item.userCode)).toBeTruthy();
      }
      cleanup();
    }
  });

  it("switches to manual form, cancels QR polling, and lets Feishu switch to Lark domain", async () => {
    const onStart = vi.fn();
    const onCancel = vi.fn();
    const qr: ChannelQrOnboarding = {
      state: makeWaitingState("feishu", "FS-9988"),
      onStart,
      onCancel,
    };

    render(() => (
      <StaticI18nProvider locale="en">
        <FeishuConnectDialog
          open
          start="app"
          connections={[]}
          agents={[]}
          busy={false}
          qrOnboarding={qr}
          onConnectApp={vi.fn(async () => true)}
          onAddOrchestrator={vi.fn()}
          onClose={vi.fn()}
        />
      </StaticI18nProvider>
    ));

    // Switch Feishu -> Global (Lark)
    fireEvent.click(screen.getByRole("tab", { name: "Global (Lark)" }));
    expect(onStart).toHaveBeenCalledWith({ feishuDomain: "lark" });

    // Switch QR -> Manual setup
    fireEvent.click(screen.getByRole("tab", { name: "Manual setup" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByLabelText(/App ID/u)).toBeTruthy();
      expect(screen.getByLabelText(/App Secret/u)).toBeTruthy();
    });
  });

  it("advances seamlessly to orchestrator step or done step once QR status becomes connected", async () => {
    const [qrState, setQrState] = createSignal<ConnectorQrState>(makeWaitingState("dingtalk", "DING-4242"));
    const [connections, setConnections] = createSignal<MessagingConnection[]>([]);
    const [agents, setAgents] = createSignal<{ id: string }[]>([]);

    render(() => (
      <StaticI18nProvider locale="en">
        <DingTalkConnectDialog
          open
          start="app"
          connections={connections()}
          agents={agents()}
          busy={false}
          qrOnboarding={{
            get state() {
              return qrState();
            },
            onStart: vi.fn(),
            onCancel: vi.fn(),
          }}
          onConnectApp={vi.fn(async () => true)}
          onAddOrchestrator={vi.fn()}
          onClose={vi.fn()}
        />
      </StaticI18nProvider>
    ));

    expect(screen.getByRole("img", { name: /DingTalk bot setup QR code/u })).toBeTruthy();

    // Main process finishes QR connection and reloads connections without an orchestrator yet
    setConnections([makeConnection("dingtalk", "dingClient777", null)]);
    setQrState({
      sessionId: "session-dingtalk",
      platform: "dingtalk",
      status: "connected",
      qrUrl: null,
      userCode: null,
      expiresAt: null,
      workspaceId: "dingClient777",
      error: null,
    });

    await waitFor(() => {
      expect(screen.getByText("Add the DingTalk Orchestrator")).toBeTruthy();
    });

    // Once orchestrator exists, dialog moves directly to Done
    setAgents([{ id: "agent-dt-1" }]);
    setConnections([makeConnection("dingtalk", "dingClient777", "agent-dt-1")]);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    });
  });

  it("renders only the manual form when qrOnboarding is absent (Web/remote)", () => {
    render(() => (
      <StaticI18nProvider locale="en">
        <WeComConnectDialog
          open
          start="app"
          connections={[]}
          agents={[]}
          busy={false}
          onConnectApp={vi.fn(async () => true)}
          onAddOrchestrator={vi.fn()}
          onClose={vi.fn()}
        />
      </StaticI18nProvider>
    ));

    expect(screen.queryByRole("tab", { name: "Quick setup (QR)" })).toBeNull();
    expect(screen.getByLabelText(/Bot ID/u)).toBeTruthy();
    expect(screen.getByLabelText(/Secret/u)).toBeTruthy();
  });
});
