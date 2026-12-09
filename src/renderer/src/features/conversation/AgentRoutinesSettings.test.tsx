import type { Routine, ServerSummary } from "@crewbot/contracts/ipc";
import type { EventRoutine } from "@crewbot/contracts/ipc-events";
import type { AgentProfile } from "@crewbot/ui/data";
import { TextProvider } from "@crewbot/ui/text";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STORY_AGENT,
  STORY_AGENT_STATUS,
  STORY_AGENTS,
  STORY_MODELS,
  STORY_PRESENCE,
  STORY_SERVERS,
} from "../../../stories/fixtures";
import { PlatformProvider } from "../../platform";
import { createMockCrewBot } from "../../preview/mock-crewbot";
import { AuthProvider } from "../account/account-context";
import { SetupProvider } from "../onboarding/onboarding-context";
import { ServersProvider } from "../servers/servers-context";
import { SettingsProvider } from "../settings/settings-context";
import { UsageProvider } from "../usage/usage-context";
import { AgentRoutinesSettings } from "./AgentRoutinesSettings";
import { createConversationController } from "./Conversation";
import { ConversationControllerProvider } from "./conversation-controller-context";
import { createConversationViewScope } from "./conversation-scope";
import type { ConversationProps } from "./conversation-types";
import { agentRoutinesPort, type RoutinesPort } from "./routines-port";

const DEMO_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "agent-u7",
  name: "新助手",
  avatarHue: 150,
};

const EXISTING_ROUTINE: Routine = {
  id: "routine-1",
  agentId: DEMO_AGENT.id,
  name: "晨间简报",
  instruction: "汇总昨天的行业新闻并按重要程度排序。",
  active: true,
  timezone: "Asia/Taipei",
  trigger: {
    id: "trigger-1",
    routineId: "routine-1",
    schedule: { kind: "weekly", weekday: 1, time: "09:00" },
    nextRunAt: "2027-12-06T01:00:00.000Z",
    createdAt: "2026-11-30T09:00:00.000Z",
    updatedAt: "2026-11-30T09:00:00.000Z",
  },
  createdAt: "2026-11-30T09:00:00.000Z",
  updatedAt: "2026-11-30T09:00:00.000Z",
};

const LEGACY_WEBHOOK_ROUTINE: EventRoutine = {
  id: "routine-webhook-legacy",
  owner: { kind: "agent", id: DEMO_AGENT.id },
  name: "历史部署回调",
  instruction: "检查回调事件。",
  active: true,
  timezone: "Asia/Taipei",
  trigger: {
    kind: "webhook",
    url: "https://events.example.test/hooks/demo",
    eventType: "deployment.created",
    filters: [],
  },
  createdAt: "2026-11-20T09:00:00.000Z",
  updatedAt: "2026-11-20T09:00:00.000Z",
};

function makePort(routines: Routine[] = [], overrides: Partial<RoutinesPort> = {}) {
  const previousApi = window.crewbot;
  const mock = createMockCrewBot({ routines: { [DEMO_AGENT.id]: routines } });
  window.crewbot = mock.api;
  const basePort = agentRoutinesPort(DEMO_AGENT.id, undefined, true, mock.api.agent);
  const port: RoutinesPort = {
    ...basePort,
    ...overrides,
  };
  return {
    port,
    mock,
    restore: () => {
      mock.dispose();
      window.crewbot = previousApi;
    },
  };
}

describe("U-7 floating AgentRoutinesSettings modal, simplified navigation, and webhook removal", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders as a centered dialog with persistent close button, 3-way schedule, collapsible More settings, and no Webhook UI", async () => {
    const { port, restore } = makePort([]);
    const onClose = vi.fn();

    render(() => (
      <TextProvider locale="zh">
        <AgentRoutinesSettings
          entryMode="direct"
          agent={DEMO_AGENT}
          port={{
            ...port,
            // Even when the host port carries an events capability, no Webhook toggle or form may render.
            events: {
              owner: { kind: "agent", id: DEMO_AGENT.id },
              api: {
                getStatus: vi.fn().mockResolvedValue({ supported: true, connected: true }),
                listActivity: vi.fn().mockResolvedValue([]),
                rotateSecret: vi.fn().mockResolvedValue({ secret: "demo" }),
              },
            },
          }}
          selectionRequest={{ routineId: null, routineName: "", nonce: 1 }}
          onCountChange={vi.fn()}
          onClose={onClose}
        />
      </TextProvider>
    ));

    const dialog = await screen.findByRole("dialog", { name: "新建自动化任务" });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "关闭" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "返回自动化任务" })).toBeNull();

    // No Webhook toggle or form anywhere in the dialog.
    expect(within(dialog).queryByRole("button", { name: /webhook/i })).toBeNull();
    expect(within(dialog).queryByText(/Webhook/)).toBeNull();

    // 3-way frequency selector: 每天 / 每周 / 仅一次; creating hides "删除".
    expect(within(dialog).getByRole("button", { name: "每天" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: "每周" })).toHaveAttribute("aria-pressed", "false");
    expect(within(dialog).getByRole("button", { name: "仅一次" })).toHaveAttribute("aria-pressed", "false");
    expect(within(dialog).queryByRole("button", { name: "删除" })).toBeNull();

    // Switching to 每周 reveals the 7 weekday buttons; low-frequency options stay tucked inside 更多设置.
    fireEvent.click(within(dialog).getByRole("button", { name: "每周" }));
    expect(await within(dialog).findByRole("group", { name: "星期" })).toBeInTheDocument();

    expect(within(dialog).queryByText("账号额度用尽时")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "更多设置" }));
    expect(await within(dialog).findByText("账号额度用尽时")).toBeInTheDocument();
    expect(within(dialog).queryByText("在单独的话题中运行")).toBeNull();

    restore();
  });

  it("closes in one step on × in direct mode, and prompts discard confirmation when there are unsaved edits", async () => {
    const { port, restore } = makePort([EXISTING_ROUTINE]);
    const onClose = vi.fn();
    const onBack = vi.fn();

    const { unmount } = render(() => (
      <TextProvider locale="zh">
        <AgentRoutinesSettings
          entryMode="direct"
          agent={DEMO_AGENT}
          port={port}
          selectionRequest={{ routineId: EXISTING_ROUTINE.id, routineName: EXISTING_ROUTINE.name, nonce: 1 }}
          onCountChange={vi.fn()}
          onBack={onBack}
          onClose={onClose}
        />
      </TextProvider>
    ));

    const dialog = await screen.findByRole("dialog", { name: "编辑自动化任务" });
    await waitFor(() => {
      expect(within(dialog).getByDisplayValue("晨间简报")).toBeInTheDocument();
    });
    expect(within(dialog).queryByRole("button", { name: "返回自动化任务" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "删除" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "试运行" })).toBeInTheDocument();

    // Clean close: clicking × closes immediately in one step without bouncing to list.
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
    unmount();

    // Dirty close: modifying the name and clicking × opens ConfirmDialog first.
    const onDirtyClose = vi.fn();
    render(() => (
      <TextProvider locale="zh">
        <AgentRoutinesSettings
          entryMode="direct"
          agent={DEMO_AGENT}
          port={port}
          selectionRequest={{ routineId: EXISTING_ROUTINE.id, routineName: EXISTING_ROUTINE.name, nonce: 2 }}
          onCountChange={vi.fn()}
          onClose={onDirtyClose}
        />
      </TextProvider>
    ));

    const editDialog = await screen.findByRole("dialog", { name: "编辑自动化任务" });
    const nameInput = await within(editDialog).findByDisplayValue("晨间简报");
    fireEvent.input(nameInput, { target: { value: "晨间简报 v2" } });

    fireEvent.click(within(editDialog).getByRole("button", { name: "关闭" }));
    expect(onDirtyClose).not.toHaveBeenCalled();

    const confirmAlert = await screen.findByRole("alertdialog", { name: "放弃更改？" });
    fireEvent.click(within(confirmAlert).getByRole("button", { name: "放弃更改" }));
    expect(onDirtyClose).toHaveBeenCalledTimes(1);

    restore();
  });

  it("renders centered empty state in from-settings mode, navigates ← back to list, or closes in one step via ×", async () => {
    const { port, restore } = makePort([]);
    const onClose = vi.fn();

    render(() => (
      <TextProvider locale="zh">
        <AgentRoutinesSettings
          entryMode="from-settings"
          agent={DEMO_AGENT}
          port={port}
          onCountChange={vi.fn()}
          onClose={onClose}
        />
      </TextProvider>
    ));

    const dialog = await screen.findByRole("dialog", { name: "自动化任务" });
    expect(await within(dialog).findByText("还没有自动化任务")).toBeInTheDocument();
    const createCta = within(dialog).getByRole("button", { name: "新建自动化任务" });
    expect(createCta).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "关闭" })).toBeInTheDocument();

    // Entering create view from list shows ← back button AND keeps × close button.
    fireEvent.click(createCta);
    expect(await within(dialog).findByRole("heading", { name: "新建自动化任务" })).toBeInTheDocument();
    const backBtn = within(dialog).getByRole("button", { name: "返回自动化任务" });
    expect(backBtn).toBeInTheDocument();

    // ← returns to the list view without closing the modal.
    fireEvent.click(backBtn);
    expect(await within(dialog).findByText("还没有自动化任务")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Re-entering create view and clicking × closes the modal in one step.
    fireEvent.click(within(dialog).getByRole("button", { name: "新建自动化任务" }));
    await within(dialog).findByRole("heading", { name: "新建自动化任务" });
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    restore();
  });

  it("displays legacy webhook routines as read-only rows in the list without crashing", async () => {
    const { port, restore } = makePort([]);
    const mixedPort: RoutinesPort = {
      ...port,
      list: async () => [EXISTING_ROUTINE, LEGACY_WEBHOOK_ROUTINE],
    };

    render(() => (
      <TextProvider locale="zh">
        <AgentRoutinesSettings
          entryMode="from-settings"
          agent={DEMO_AGENT}
          port={mixedPort}
          onCountChange={vi.fn()}
          onClose={vi.fn()}
        />
      </TextProvider>
    ));

    const dialog = await screen.findByRole("dialog", { name: "自动化任务" });
    expect(await within(dialog).findByText("历史部署回调")).toBeInTheDocument();
    expect(within(dialog).getByText(/只读/)).toBeInTheDocument();
    expect(within(dialog).getByRole("switch", { name: "历史部署回调" })).toBeDisabled();

    restore();
  });

  it("opens direct routine modal from settingsRequest.routine without mounting AgentSettingsPanel underneath", async () => {
    const previousApi = window.crewbot;
    const mock = createMockCrewBot({ routines: { [DEMO_AGENT.id]: [] } });
    window.crewbot = mock.api;

    const localServer: ServerSummary = {
      ...(STORY_SERVERS[0] ?? {
        id: "local",
        name: "This computer",
        kind: "local",
        state: "online",
        active: true,
        role: "owner",
      }),
      id: "local",
      kind: "local",
      state: "online",
      active: true,
      role: "owner",
    };

    const conversationProps: ConversationProps = {
      agentStatus: STORY_AGENT_STATUS,
      agent: DEMO_AGENT,
      agents: [DEMO_AGENT, ...STORY_AGENTS.slice(1)],
      modelOptions: STORY_MODELS,
      messages: [],
      unreadCount: 0,
      firstUnreadMessageId: null,
      loaded: true,
      activeTurnId: null,
      globalOverlayOpen: false,
      settingsRequest: { agentId: DEMO_AGENT.id, nonce: 1, routine: "new" },
      messageFocusRequest: null,
      queue: undefined,
      browserTabs: [],
      activeBrowserTabId: null,
      browserVisibilitySuspended: false,
      browserControlState: { sessions: [] },
      server: localServer,
      presence: STORY_PRESENCE,
      currentUserEmail: "member@example.test",
      isOwnSender: () => true,
      prompt: undefined,
      approval: undefined,
      browserTakeover: undefined,
      onSelectAgent: vi.fn(),
      onUpdateAgent: vi.fn().mockResolvedValue(undefined),
      onSetAgentAvatar: vi.fn().mockResolvedValue(undefined),
      onSendMessage: vi.fn().mockResolvedValue({ ok: true }),
      onMarkRead: vi.fn().mockResolvedValue(undefined),
      onTypingChange: vi.fn(),
      onAnswerPrompt: vi.fn().mockResolvedValue(true),
      onRespondToApproval: vi.fn().mockResolvedValue(true),
      onRespondToBrowserTakeover: vi.fn().mockResolvedValue(true),
      onCancelQueuedMessage: vi.fn(),
      onSteerQueuedMessage: vi.fn(),
      onUpdateQueuedMessage: vi.fn().mockResolvedValue(true),
      onReorderQueue: vi.fn(),
      onActivateBrowserTab: vi.fn(),
      onCloseBrowserTab: vi.fn(),
      onStop: vi.fn(),
    };

    let settingsOpenedDuringRoutineRequest = false;
    function ScopedDirectRoutineHarness() {
      const scope = createConversationViewScope(conversationProps);
      settingsOpenedDuringRoutineRequest = scope.settingsOpen();
      const port = agentRoutinesPort(DEMO_AGENT.id, undefined, true, mock.api.agent);
      return (
        <Show when={scope.directRoutineAgentId() === DEMO_AGENT.id}>
          <AgentRoutinesSettings
            entryMode="direct"
            agent={DEMO_AGENT}
            port={port}
            selectionRequest={scope.routineSettingsRequest()}
            onSelectionRequestHandled={scope.handleRoutineSettingsRequest}
            onCountChange={vi.fn()}
            onClose={scope.closeDirectRoutineSettings}
          />
        </Show>
      );
    }

    const controller = createConversationController({ onTypingChange: vi.fn() });
    const { unmount } = render(() => (
      <PlatformProvider>
        <AuthProvider>
          <SetupProvider>
            <SettingsProvider>
              <ServersProvider>
                <UsageProvider>
                  <ConversationControllerProvider controller={controller}>
                    <ScopedDirectRoutineHarness />
                  </ConversationControllerProvider>
                </UsageProvider>
              </ServersProvider>
            </SettingsProvider>
          </SetupProvider>
        </AuthProvider>
      </PlatformProvider>
    ));

    const dialogs = await screen.findAllByRole("dialog");
    expect(dialogs).toHaveLength(1);
    const directDialog = screen.getByRole("dialog", { name: "New routine" });
    expect(settingsOpenedDuringRoutineRequest).toBe(false);

    fireEvent.click(within(directDialog).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    unmount();
    mock.dispose();
    window.crewbot = previousApi;
  });

  it("renders direct create and edit forms with an inline ternary selectionRequest without getting stuck loading", async () => {
    const previousApi = window.crewbot;
    const mock = createMockCrewBot({ routines: { [DEMO_AGENT.id]: [EXISTING_ROUTINE] } });
    const listRoutinesSpy = vi.spyOn(mock.api.agent, "listRoutines");
    window.crewbot = mock.api;

    const localServer: ServerSummary = {
      ...(STORY_SERVERS[0] ?? {
        id: "local",
        name: "This computer",
        kind: "local",
        state: "online",
        active: true,
        role: "owner",
      }),
      id: "local",
      kind: "local",
      state: "online",
      active: true,
      role: "owner",
    };

    const [settingsRequest, setSettingsRequest] = createSignal<ConversationProps["settingsRequest"]>({
      agentId: DEMO_AGENT.id,
      nonce: 1,
      routine: "new",
    });

    const baseConversationProps: Omit<ConversationProps, "settingsRequest"> = {
      agentStatus: STORY_AGENT_STATUS,
      agent: DEMO_AGENT,
      agents: [DEMO_AGENT, ...STORY_AGENTS.slice(1)],
      modelOptions: STORY_MODELS,
      messages: [],
      unreadCount: 0,
      firstUnreadMessageId: null,
      loaded: true,
      activeTurnId: null,
      globalOverlayOpen: false,
      messageFocusRequest: null,
      queue: undefined,
      browserTabs: [],
      activeBrowserTabId: null,
      browserVisibilitySuspended: false,
      browserControlState: { sessions: [] },
      server: localServer,
      presence: STORY_PRESENCE,
      currentUserEmail: "member@example.test",
      isOwnSender: () => true,
      prompt: undefined,
      approval: undefined,
      browserTakeover: undefined,
      onSelectAgent: vi.fn(),
      onUpdateAgent: vi.fn().mockResolvedValue(undefined),
      onSetAgentAvatar: vi.fn().mockResolvedValue(undefined),
      onSendMessage: vi.fn().mockResolvedValue({ ok: true }),
      onMarkRead: vi.fn().mockResolvedValue(undefined),
      onTypingChange: vi.fn(),
      onAnswerPrompt: vi.fn().mockResolvedValue(true),
      onRespondToApproval: vi.fn().mockResolvedValue(true),
      onRespondToBrowserTakeover: vi.fn().mockResolvedValue(true),
      onCancelQueuedMessage: vi.fn(),
      onSteerQueuedMessage: vi.fn(),
      onUpdateQueuedMessage: vi.fn().mockResolvedValue(true),
      onReorderQueue: vi.fn(),
      onActivateBrowserTab: vi.fn(),
      onCloseBrowserTab: vi.fn(),
      onStop: vi.fn(),
    };

    const reactiveConversationProps: ConversationProps = {
      ...baseConversationProps,
      get settingsRequest() {
        return settingsRequest();
      },
    };

    function TernarySelectionRequestHarness() {
      const scope = createConversationViewScope(reactiveConversationProps);
      const port = agentRoutinesPort(DEMO_AGENT.id, undefined, true, mock.api.agent);
      return (
        <Show when={scope.directRoutineAgentId() === DEMO_AGENT.id}>
          <AgentRoutinesSettings
            entryMode="direct"
            agent={DEMO_AGENT}
            port={port}
            selectionRequest={
              scope.routineSettingsRequest()?.agentId === DEMO_AGENT.id ? scope.routineSettingsRequest() : null
            }
            onSelectionRequestHandled={scope.handleRoutineSettingsRequest}
            onCountChange={vi.fn()}
            onClose={scope.closeDirectRoutineSettings}
          />
        </Show>
      );
    }

    const controller = createConversationController({ onTypingChange: vi.fn() });
    const { unmount } = render(() => (
      <TextProvider locale="zh">
        <PlatformProvider>
          <AuthProvider>
            <SetupProvider>
              <SettingsProvider>
                <ServersProvider>
                  <UsageProvider>
                    <ConversationControllerProvider controller={controller}>
                      <TernarySelectionRequestHarness />
                    </ConversationControllerProvider>
                  </UsageProvider>
                </ServersProvider>
              </SettingsProvider>
            </SetupProvider>
          </AuthProvider>
        </PlatformProvider>
      </TextProvider>
    ));

    const createDialog = await screen.findByRole("dialog", { name: "新建自动化任务" });
    expect(await within(createDialog).findByLabelText("名称")).toBeInTheDocument();
    expect(within(createDialog).getByLabelText("要做什么")).toBeInTheDocument();
    expect(within(createDialog).queryByText(/正在加载自动化任务/)).toBeNull();
    await waitFor(() => {
      expect(listRoutinesSpy).toHaveBeenCalled();
    });

    fireEvent.click(within(createDialog).getByRole("button", { name: "关闭" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    setSettingsRequest({
      agentId: DEMO_AGENT.id,
      nonce: 2,
      routine: { routineId: EXISTING_ROUTINE.id, name: EXISTING_ROUTINE.name },
    });

    const editDialog = await screen.findByRole("dialog", { name: "编辑自动化任务" });
    expect(await within(editDialog).findByDisplayValue("晨间简报")).toBeInTheDocument();
    expect(within(editDialog).queryByText(/正在加载自动化任务/)).toBeNull();

    unmount();
    mock.dispose();
    window.crewbot = previousApi;
  });

  it("shows a visible error alert instead of a blank body when direct edit loading fails", async () => {
    const { port, restore } = makePort([], {
      list: vi.fn().mockRejectedValue(new Error("服务暂时不可用")),
    });

    render(() => (
      <TextProvider locale="zh">
        <AgentRoutinesSettings
          entryMode="direct"
          agent={DEMO_AGENT}
          port={port}
          selectionRequest={{ routineId: EXISTING_ROUTINE.id, routineName: EXISTING_ROUTINE.name, nonce: 1 }}
          onCountChange={vi.fn()}
          onClose={vi.fn()}
        />
      </TextProvider>
    ));

    const dialog = await screen.findByRole("dialog", { name: "编辑自动化任务" });
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("服务暂时不可用");
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    expect(within(dialog).queryByText(/正在加载自动化任务/)).toBeNull();

    restore();
  });
});
