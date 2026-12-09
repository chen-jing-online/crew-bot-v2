import type { BrowserTab, ClientAgentModelOption, DraftAttachment, ServerSummary } from "@crewbot/contracts/ipc";
import type { AgentProfile } from "@crewbot/ui/data";
import { ComposerSendControl } from "@crewbot/ui/features/conversation/ComposerSendControl";
import { ComposerVoiceControls, VoiceRecordingMorph } from "@crewbot/ui/features/conversation/VoiceRecordingMorph";
import { DEFAULT_GENERAL_SETTINGS, type GeneralSettingsValue } from "@crewbot/ui/features/settings/app-settings";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { onSettled } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STORY_AGENT,
  STORY_AGENT_STATUS,
  STORY_AGENTS,
  STORY_MODELS,
  STORY_PRESENCE,
  STORY_SERVERS,
} from "../../../stories/fixtures";
import { setDeveloperMode, useDeveloperMode } from "../../developer-mode-preference";
import { I18nProvider } from "../../i18n-context";
import { LayoutProvider } from "../../layout";
import { PlatformProvider } from "../../platform";
import { createMockCrewBot } from "../../preview/mock-crewbot";
import { AuthProvider } from "../account/account-context";
import { SetupProvider } from "../onboarding/onboarding-context";
import { ServersProvider } from "../servers/servers-context";
import { SettingsGeneralTab } from "../settings/SettingsGeneralTab";
import { SettingsProvider } from "../settings/settings-context";
import { UsageProvider } from "../usage/usage-context";
import { createConversationController } from "./Conversation";
import { ConversationComposer } from "./ConversationComposer";
import { ConversationHeader } from "./ConversationHeader";
import { compactComposerModelName } from "./composer-model-label";
import { ConversationControllerProvider } from "./conversation-controller-context";
import { ConversationViewScopeContext, createConversationViewScope, redactPageUrlForLog } from "./conversation-scope";
import type { ConversationProps } from "./conversation-types";
import { HomeGreeting } from "./HomeGreeting";

const CLAUDE_FABLE_MODEL: ClientAgentModelOption = {
  provider: "claude",
  id: "claude-fable-5-2",
  name: "Claude Fable 5.2 (1M context)",
  description: "Fast Claude model with 1M context window.",
  defaultReasoningEffort: "high",
  supportedReasoningEfforts: ["low", "medium", "high"],
};

const DEMO_MODELS: ClientAgentModelOption[] = [CLAUDE_FABLE_MODEL, ...STORY_MODELS];

const DEMO_AGENT: AgentProfile = {
  ...STORY_AGENT,
  id: "agent-u6",
  provider: "claude",
  model: "claude-fable-5-2",
  reasoningEffort: "high",
  name: "新助手",
  title: "整理周报、排查日志、跟踪项目进度",
  description: "日常工作流协作者",
  access: "full",
  workspacePath: "/workspace/agent-d830a6c7-a280-47cb",
};

const LOCAL_SERVER: ServerSummary = {
  ...(STORY_SERVERS[0] ?? {
    id: "local",
    name: "This computer",
    kind: "local",
    state: "online",
    active: true,
    role: "owner",
  }),
  id: "local",
  name: "This computer",
  kind: "local",
  state: "online",
  active: true,
  role: "owner",
};

const REMOTE_SERVER: ServerSummary = {
  ...LOCAL_SERVER,
  id: "remote-1",
  name: "work-mac-studio",
  kind: "remote",
};

const DEMO_TABS: BrowserTab[] = [
  {
    id: "tab-1",
    title: "Release notes",
    url: "https://docs.example.test/release?token=secret#section",
    loading: false,
    ownerThreadId: DEMO_AGENT.threadId,
    ownerAgentId: DEMO_AGENT.id,
  },
  {
    id: "tab-2",
    title: "Design spec",
    url: "https://docs.example.test/design",
    loading: false,
    ownerThreadId: DEMO_AGENT.threadId,
    ownerAgentId: DEMO_AGENT.id,
  },
];

const DEMO_ATTACHMENTS: DraftAttachment[] = [
  {
    id: "att-sheet",
    name: "Q3-sales.xlsx",
    size: 24_576,
    kind: "file",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    previewKind: "none",
    previewUrl: null,
  },
  {
    id: "att-image",
    name: "screenshot-2026-12-07.png",
    size: 18_432,
    kind: "image",
    mimeType: "image/png",
    previewKind: "image",
    previewUrl: "data:image/png;base64,iVBORw0KGgo=",
  },
];

function makeConversationProps(overrides: Partial<ConversationProps> = {}): ConversationProps {
  return {
    agentStatus: STORY_AGENT_STATUS,
    agent: DEMO_AGENT,
    agents: [DEMO_AGENT, ...STORY_AGENTS.slice(1)],
    modelOptions: DEMO_MODELS,
    messages: [
      {
        id: "msg-1",
        author: "you",
        body: "帮我检查今天的配置改动",
        time: "09:10",
        kind: "text",
      },
    ],
    unreadCount: 0,
    firstUnreadMessageId: null,
    loaded: true,
    activeTurnId: null,
    globalOverlayOpen: false,
    settingsRequest: null,
    messageFocusRequest: null,
    queue: undefined,
    browserTabs: [],
    activeBrowserTabId: null,
    browserVisibilitySuspended: false,
    browserControlState: { sessions: [] },
    server: LOCAL_SERVER,
    presence: STORY_PRESENCE,
    currentUserEmail: "member@example.test",
    isOwnSender: () => true,
    prompt: undefined,
    approval: undefined,
    browserTakeover: undefined,
    onSelectAgent: vi.fn(),
    onUpdateAgent: vi.fn().mockResolvedValue(undefined),
    onSetAgentAvatar: vi.fn().mockResolvedValue(undefined),
    onSendMessage: vi.fn().mockResolvedValue({ messageId: "msg-sent-1" }),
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
    ...overrides,
  };
}

function ScopedConversationHarness(props: {
  conversationProps: ConversationProps;
  showHeader?: boolean | undefined;
  initialDraftText?: string | undefined;
  initialAttachments?: DraftAttachment[] | undefined;
}) {
  const scope = createConversationViewScope(props.conversationProps);
  onSettled(() => {
    if (props.initialDraftText || props.initialAttachments?.length) {
      scope.updateCurrentDraft({
        text: props.initialDraftText ?? "",
        attachments: props.initialAttachments ?? [],
      });
    }
  });
  return (
    <ConversationViewScopeContext value={scope}>
      {props.showHeader ? <ConversationHeader /> : null}
      <ConversationComposer />
    </ConversationViewScopeContext>
  );
}

function renderScoped(
  conversationProps: ConversationProps,
  options?: {
    showHeader?: boolean;
    initialDraftText?: string;
    initialAttachments?: DraftAttachment[];
  },
) {
  const previousApi = window.crewbot;
  const mock = createMockCrewBot();
  window.crewbot = mock.api;
  const controller = createConversationController({ onTypingChange: vi.fn() });
  const result = render(() => (
    <PlatformProvider>
      <AuthProvider>
        <SetupProvider>
          <SettingsProvider>
            <ServersProvider>
              <UsageProvider>
                <ConversationControllerProvider controller={controller}>
                  <ScopedConversationHarness
                    conversationProps={conversationProps}
                    showHeader={options?.showHeader}
                    initialDraftText={options?.initialDraftText}
                    initialAttachments={options?.initialAttachments}
                  />
                </ConversationControllerProvider>
              </UsageProvider>
            </ServersProvider>
          </SettingsProvider>
        </SetupProvider>
      </AuthProvider>
    </PlatformProvider>
  ));
  return {
    ...result,
    mock,
    dispose: () => {
      result.unmount();
      mock.dispose();
      window.crewbot = previousApi;
    },
  };
}

describe("U-6 Crew Stage home page and redesigned composer context bar", () => {
  afterEach(() => {
    setDeveloperMode(false);
    window.localStorage.clear();
    cleanup();
  });

  it("renders Plan C Crew Stage identity card without brand logo or serif prompt, and falls back cleanly", () => {
    const { unmount } = render(() => <HomeGreeting agent={DEMO_AGENT} modelName="GPT-5.6 Luna" />);

    expect(screen.queryByRole("img", { name: /crewbot/i })).toBeNull();
    expect(screen.queryByText(/What shall we do|来做点什么/i)).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "新助手" })).toBeInTheDocument();
    expect(screen.getByText("GPT-5.6 Luna")).toBeInTheDocument();
    expect(screen.getByText("整理周报、排查日志、跟踪项目进度")).toBeInTheDocument();
    unmount();

    const { unmount: unmountReady } = render(() => (
      <HomeGreeting agent={{ ...DEMO_AGENT, title: "", description: "" }} modelName={null} />
    ));
    expect(screen.getByText("Ready · Type a message to start")).toBeInTheDocument();
    expect(screen.queryByText("GPT-5.6 Luna")).toBeNull();
    unmountReady();

    render(() => <HomeGreeting agent={null} modelName="GPT-5.6 Luna" />);
    expect(screen.getByRole("heading", { level: 1, name: "Start a new conversation" })).toBeInTheDocument();
    expect(screen.queryByText("GPT-5.6 Luna")).toBeNull();
    expect(screen.getByText("Ready · Type a message to start")).toBeInTheDocument();
  });

  it("does not render .composer-context-bar and sets data-empty-context when there is no context", () => {
    const { workspacePath: _workspacePath, additionalFolders: _additionalFolders, ...minimalAgentBase } = DEMO_AGENT;
    const minimalAgent: AgentProfile = minimalAgentBase;
    const harness = renderScoped(
      makeConversationProps({
        agent: minimalAgent,
        agents: [minimalAgent],
        browserTabs: [],
        server: LOCAL_SERVER,
      }),
    );

    try {
      expect(screen.queryByRole("toolbar", { name: "Conversation context" })).toBeNull();
      const tray = harness.container.querySelector(".composer-tray");
      expect(tray).not.toBeNull();
      expect(tray).toHaveAttribute("data-empty-context", "");
      expect(screen.getByRole("textbox", { name: "Message 新助手" })).toBeInTheDocument();
    } finally {
      harness.dispose();
    }
  });

  it("hides the default workspacePath directory chip in normal mode and shows compact model label", () => {
    const harness = renderScoped(
      makeConversationProps({
        agent: DEMO_AGENT,
        browserTabs: [],
        server: LOCAL_SERVER,
      }),
      { showHeader: true },
    );

    try {
      const header = screen.getByRole("banner");
      expect(within(header).queryByRole("button", { name: /Agent model/i })).toBeNull();

      expect(screen.queryByRole("toolbar", { name: "Conversation context" })).toBeNull();
      expect(screen.queryByRole("button", { name: /Workspace folder/i })).toBeNull();
      expect(screen.queryByText(/agent-d830a6c7/i)).toBeNull();
      const tray = harness.container.querySelector(".composer-tray");
      expect(tray).toHaveAttribute("data-empty-context", "");

      const modelTrigger = screen.getByRole("button", { name: /Agent model/i });
      expect(modelTrigger).toHaveTextContent("Fable 5.2");
      expect(modelTrigger).not.toHaveTextContent("Claude Fable 5.2 (1M context)");
    } finally {
      harness.dispose();
    }
  });

  it("shows Attach current page (default OFF) when browser has an open page, sends tab tag, and auto-resets OFF after send", async () => {
    const onSendMessage = vi.fn().mockResolvedValue({ messageId: "msg-sent-page" });
    const harness = renderScoped(
      makeConversationProps({
        browserTabs: DEMO_TABS,
        server: LOCAL_SERVER,
        onSendMessage,
      }),
      { initialDraftText: "Summarize this page" },
    );

    try {
      const contextToolbar = screen.getByRole("toolbar", { name: "Conversation context" });
      expect(within(contextToolbar).queryByRole("button", { name: /Browser · 2 tabs/i })).toBeNull();
      expect(within(contextToolbar).queryByRole("button", { name: /Workspace folder/i })).toBeNull();

      const toggleButton = within(contextToolbar).getByRole("button", {
        name: "Toggle attaching current page: Release notes",
      });
      expect(toggleButton).toHaveAttribute("aria-pressed", "false");
      expect(toggleButton).toHaveTextContent("Attach current page: Release notes");

      fireEvent.click(toggleButton);
      await waitFor(() => {
        expect(toggleButton).toHaveAttribute("aria-pressed", "true");
      });

      const sendButton = await screen.findByRole("button", { name: "Send message" });
      await waitFor(() => {
        expect(sendButton).toBeEnabled();
      });
      fireEvent.click(sendButton);

      await waitFor(() => {
        expect(onSendMessage).toHaveBeenCalledTimes(1);
      });
      const sentBody = onSendMessage.mock.calls[0]?.[0];
      expect(sentBody).toBe("@[Release notes](tab:tab-1)\n\nSummarize this page");

      await waitFor(() => {
        expect(toggleButton).toHaveAttribute("aria-pressed", "false");
      });
    } finally {
      harness.dispose();
    }
  });

  it("renders draft attachments as unified pills in the context bar without duplicate rows and removes them on ×", async () => {
    const harness = renderScoped(
      makeConversationProps({
        browserTabs: DEMO_TABS,
        server: LOCAL_SERVER,
      }),
      { initialAttachments: DEMO_ATTACHMENTS },
    );

    try {
      const contextToolbar = screen.getByRole("toolbar", { name: "Conversation context" });
      expect(await within(contextToolbar).findByText("Q3-sales.xlsx")).toBeInTheDocument();
      expect(within(contextToolbar).getByText("screenshot-2026-12-07.png")).toBeInTheDocument();
      expect(screen.getAllByText("Q3-sales.xlsx")).toHaveLength(1);
      expect(screen.getAllByRole("button", { name: "Remove Q3-sales.xlsx" })).toHaveLength(1);

      const removeSheetButton = within(contextToolbar).getByRole("button", { name: "Remove Q3-sales.xlsx" });
      fireEvent.click(removeSheetButton);
      await waitFor(() => {
        expect(within(contextToolbar).queryByText("Q3-sales.xlsx")).toBeNull();
      });
      expect(within(contextToolbar).getByText("screenshot-2026-12-07.png")).toBeInTheDocument();
    } finally {
      harness.dispose();
    }
  });

  it("renders the + menu in the fixed 6-item order and shows Project chip after picking a folder", async () => {
    const harness = renderScoped(
      makeConversationProps({
        browserTabs: DEMO_TABS,
        server: LOCAL_SERVER,
      }),
    );

    try {
      harness.mock.api.agent.chooseAgentFolder = vi.fn().mockResolvedValue({
        outcome: "added",
        path: "/mock/Projects/Leads",
        replaced: [],
        list: {
          workspace: DEMO_AGENT.workspacePath ?? "",
          shared: "/mock/shared",
          folders: [{ path: "/mock/Projects/Leads", found: true }],
          excluded: [],
        },
      });
      const plusButton = screen.getByRole("button", { name: "Add to prompt" });
      fireEvent.pointerDown(plusButton, { button: 0, ctrlKey: false });
      fireEvent.click(plusButton);

      const items = await screen.findAllByRole("menuitem");
      expect(items.map((item) => item.textContent?.trim())).toEqual([
        "Upload files or imagesor drag & drop",
        "Choose from Library",
        "Attach current pageRelease notes",
        "Work in project folder…",
        "Skills/",
      ]);
      expect(screen.getByText("More")).toBeInTheDocument();

      const projectItem = items[3];
      expect(projectItem).toBeDefined();
      if (projectItem) {
        fireEvent.pointerDown(projectItem, { button: 0, ctrlKey: false });
        fireEvent.pointerUp(projectItem, { button: 0, ctrlKey: false });
        fireEvent.click(projectItem);
      }

      const projectChip = await screen.findByRole("button", { name: "Project: Leads" });
      expect(projectChip).toBeInTheDocument();
    } finally {
      harness.dispose();
    }
  });

  it("restores workspace directory chip (with Workspace tag), Browser tabs chip, and full model name when Developer Mode is ON", () => {
    setDeveloperMode(true);
    const harness = renderScoped(
      makeConversationProps({
        browserTabs: DEMO_TABS,
        server: REMOTE_SERVER,
      }),
    );

    try {
      const contextToolbar = screen.getByRole("toolbar", { name: "Conversation context" });
      const folderTrigger = within(contextToolbar).getByRole("button", {
        name: "Workspace folder: agent-d830a6c7-a280-47cb",
      });
      expect(folderTrigger).toBeInTheDocument();
      expect(within(folderTrigger).getByText("Workspace")).toBeInTheDocument();
      expect(within(contextToolbar).getByRole("button", { name: "Browser · 2 tabs" })).toBeInTheDocument();
      expect(within(contextToolbar).getByText("work-mac-studio")).toBeInTheDocument();

      const modelTrigger = screen.getByRole("button", { name: /Agent model/i });
      expect(modelTrigger).toHaveTextContent("Claude Fable 5.2 (1M context)");
    } finally {
      harness.dispose();
    }
  });

  it("renders a muted disabled mic button with progress tooltip and zero inline text while voice model is downloading", () => {
    render(() => (
      <ComposerVoiceControls
        phase="preparing"
        levels={[]}
        elapsedSeconds={0}
        modelProgress={38}
        blocked={false}
        onStart={vi.fn()}
        onCancel={vi.fn()}
        onFinish={vi.fn()}
        send={<button type="button">Send</button>}
      />
    ));

    const micButton = screen.getByRole("button", {
      name: "Downloading voice model 38%, voice input available once done",
    });
    expect(micButton).toBeDisabled();
    expect(micButton).toHaveAttribute("data-preparing", "");
    expect(micButton.title).toBe("Downloading voice model 38%, voice input available once done");
    expect(screen.queryByText(/Downloading voice model|正在下载语音模型/)).toBeNull();
  });

  it("redacts page URLs to origin + pathname and compacts composer model labels cleanly", () => {
    expect(redactPageUrlForLog("https://user:secret@shop.example.com/orders/123?token=abc#frag")).toBe(
      "https://shop.example.com/orders/123",
    );
    expect(redactPageUrlForLog("about:blank")).toBe("");

    expect(compactComposerModelName("Claude Fable 5.2 (1M context)")).toBe("Fable 5.2");
    expect(compactComposerModelName("OpenAI GPT-5.6 Luna (200K)")).toBe("GPT-5.6 Luna");
    expect(compactComposerModelName("Google Gemini 3.1 Pro")).toBe("Gemini 3.1 Pro");
  });

  it("exposes the Developer Mode switch in SettingsGeneralTab and updates preference reactively", async () => {
    const previousApi = window.crewbot;
    const mock = createMockCrewBot();
    window.crewbot = mock.api;
    const value: GeneralSettingsValue = {
      ...DEFAULT_GENERAL_SETTINGS,
      sendShortcut: "enter",
      showAgentSteps: false,
      compactMessageActions: false,
      externalLinkTarget: { kind: "default" },
      launchAtLogin: false,
      keepRemoteSessions: true,
      keepRunningInBackground: false,
      keepAwake: false,
      keepAwakeOnBattery: false,
      restoreLastWorkspace: true,
      quitGuard: "working",
    };

    try {
      render(() => (
        <PlatformProvider>
          <I18nProvider>
            <LayoutProvider>
              <SettingsGeneralTab
                value={value}
                platform="win32"
                selectMount={undefined}
                onUpdateSetting={vi.fn()}
                onUpdateSettings={vi.fn()}
              />
            </LayoutProvider>
          </I18nProvider>
        </PlatformProvider>
      ));

      const devSwitch = screen.getByRole("switch", { name: "Developer mode" });
      expect(devSwitch).not.toBeChecked();
      expect(useDeveloperMode()()).toBe(false);

      fireEvent.click(devSwitch);
      await waitFor(() => {
        expect(devSwitch).toBeChecked();
        expect(useDeveloperMode()()).toBe(true);
      });
    } finally {
      mock.dispose();
      window.crewbot = previousApi;
    }
  });

  it("shows dynamic permission picker only when supported and requires confirmation before switching to Auto", async () => {
    const onUpdatePermissions = vi.fn().mockResolvedValue(undefined);
    const workspaceOnly = renderScoped(
      makeConversationProps({
        agent: { ...DEMO_AGENT, access: "workspace" },
        agentAutoApproves: false,
        onUpdateAgentPermissions: onUpdatePermissions,
      }),
    );
    expect(screen.queryByRole("button", { name: "Permissions" })).toBeNull();
    workspaceOnly.dispose();

    const fullAccess = renderScoped(
      makeConversationProps({
        agent: { ...DEMO_AGENT, access: "full" },
        agentAutoApproves: false,
        onUpdateAgentPermissions: onUpdatePermissions,
      }),
    );

    try {
      const trigger = screen.getByRole("button", { name: "Permissions" });
      expect(trigger).toHaveTextContent("Ask first");
      fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
      fireEvent.click(trigger);

      const autoOption = await screen.findByRole("menuitem", { name: "Auto" });
      fireEvent.pointerDown(autoOption, { button: 0, ctrlKey: false });
      fireEvent.pointerUp(autoOption, { button: 0, ctrlKey: false });
      fireEvent.click(autoOption);

      const confirmButton = await screen.findByRole("button", { name: "Allow full access" });
      expect(onUpdatePermissions).not.toHaveBeenCalled();
      fireEvent.click(confirmButton);
      await waitFor(() => {
        expect(onUpdatePermissions).toHaveBeenCalledWith({ agentId: DEMO_AGENT.id, autoApprove: true });
      });
    } finally {
      fullAccess.dispose();
    }
  });

  it("supports all 4 primary send button states and cancels in-place voice recording on Escape", () => {
    const onStop = vi.fn();
    const onVoice = vi.fn();
    const onSend = vi.fn();

    const { unmount: unmountVoice } = render(() => (
      <ComposerSendControl
        stop={false}
        onStop={onStop}
        voice="start"
        onVoice={onVoice}
        label="Send message"
        disabled={true}
        busy={false}
        onSend={onSend}
      />
    ));
    const voiceBtn = screen.getByRole("button", { name: "Start voice conversation" });
    expect(voiceBtn).toBeEnabled();
    fireEvent.click(voiceBtn);
    expect(onVoice).toHaveBeenCalledOnce();
    unmountVoice();

    const { unmount: unmountSend } = render(() => (
      <ComposerSendControl
        stop={false}
        onStop={onStop}
        label="Send message"
        disabled={false}
        busy={false}
        onSend={onSend}
      />
    ));
    const sendBtn = screen.getByRole("button", { name: "Send message" });
    expect(sendBtn).toBeEnabled();
    fireEvent.click(sendBtn);
    expect(onSend).toHaveBeenCalledOnce();
    unmountSend();

    const { unmount: unmountStop } = render(() => (
      <ComposerSendControl
        stop={true}
        onStop={onStop}
        label="Send message"
        disabled={false}
        busy={false}
        onSend={onSend}
      />
    ));
    const stopBtn = screen.getByRole("button", { name: "Stop agent" });
    fireEvent.click(stopBtn);
    expect(onStop).toHaveBeenCalledOnce();
    unmountStop();

    const { unmount: unmountDisabled } = render(() => (
      <ComposerSendControl
        stop={false}
        onStop={onStop}
        label="Send message"
        disabled={true}
        busy={false}
        onSend={onSend}
      />
    ));
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    unmountDisabled();

    const onCancelRecording = vi.fn();
    const onFinishRecording = vi.fn();
    render(() => (
      <VoiceRecordingMorph
        recording={true}
        levels={[0.2, 0.5, 0.8]}
        elapsedSeconds={12}
        onCancel={onCancelRecording}
        onFinish={onFinishRecording}
        send={<button type="button">Send</button>}
      >
        <button type="button">Mic</button>
      </VoiceRecordingMorph>
    ));

    expect(screen.getByText("0:12")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancelRecording).toHaveBeenCalledOnce();
  });

  it("portals the composer model picker outside .composer-toolbar-start, handles inside interactions, and closes on outside pointerdown or Escape", async () => {
    const onUpdateAgent = vi.fn().mockResolvedValue(undefined);
    const harness = renderScoped(
      makeConversationProps({
        onUpdateAgent,
      }),
    );

    try {
      const modelTrigger = screen.getByRole("button", { name: /Agent model/i });
      const toolbarStart = modelTrigger.closest(".composer-toolbar-start");
      const tray = modelTrigger.closest(".composer-tray");
      expect(toolbarStart).toBeTruthy();
      expect(tray).toBeTruthy();

      fireEvent.click(modelTrigger);

      const popover = await screen.findByRole("dialog", { name: "Choose agent model" });

      // Popover must be portaled outside .composer-toolbar-start and .composer-tray so overflow never clips it.
      expect(toolbarStart?.contains(popover)).toBe(false);
      expect(tray?.contains(popover)).toBe(false);
      expect(popover.closest("[data-popper-positioner]")).toBeTruthy();
      expect(popover).toHaveAttribute("data-kb-top-layer", "");

      // Switching rail tabs inside the portaled popover must not prematurely close it.
      const codexTab = within(popover).getByRole("tab", { name: /Codex/i });
      fireEvent.pointerDown(codexTab, { button: 0, pointerType: "mouse" });
      fireEvent.click(codexTab);

      await waitFor(() => {
        expect(codexTab).toHaveAttribute("aria-selected", "true");
      });
      expect(screen.getByRole("dialog", { name: "Choose agent model" })).toBeInTheDocument();

      // Pointerdown on the search input inside the portaled popover must not be preventDefault'd by .composer.
      const codexPanel = within(popover).getByRole("tabpanel", { name: /ChatGPT/i });
      const activeSearch = within(codexPanel).getByRole("textbox", { name: /Search models/i });
      const searchPointerEvent = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 });
      activeSearch.dispatchEvent(searchPointerEvent);
      expect(searchPointerEvent.defaultPrevented).toBe(false);
      expect(screen.getByRole("dialog", { name: "Choose agent model" })).toBeInTheDocument();

      // Selecting a model inside the portaled popover triggers onUpdateAgent without closeOnOutsidePointer cancelling click.
      const codexOption = within(codexPanel).getByRole("option", { name: /GPT-5\.6 Luna/i });
      fireEvent.pointerDown(codexOption, { button: 0, pointerType: "mouse" });
      fireEvent.click(codexOption);

      await waitFor(() => {
        expect(onUpdateAgent).toHaveBeenCalledWith(
          DEMO_AGENT.id,
          expect.objectContaining({ provider: "codex", model: "gpt-5.6-luna" }),
        );
      });
      // Reasoning effort is configurable in composer, so the picker remains open after selecting a model.
      expect(screen.getByRole("dialog", { name: "Choose agent model" })).toBeInTheDocument();

      // Opening and interacting with the Effort select keeps the parent popover open.
      const effortTrigger = within(codexPanel).getByRole("button", { name: /Reasoning effort/i });
      fireEvent.pointerDown(effortTrigger, { button: 0, pointerType: "mouse" });
      fireEvent.click(effortTrigger);

      const lowEffort = await screen.findByRole("option", { name: /^Low$/i });
      fireEvent.pointerDown(lowEffort, { button: 0, pointerType: "mouse" });
      fireEvent.click(lowEffort);
      expect(screen.getByRole("dialog", { name: "Choose agent model" })).toBeInTheDocument();

      // Clicking outside the popover closes it.
      fireEvent.pointerDown(document.body, { button: 0, pointerType: "mouse" });
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Choose agent model" })).toBeNull();
      });

      // Re-opening and pressing Escape closes the popover cleanly.
      fireEvent.click(modelTrigger);
      const reopened = await screen.findByRole("dialog", { name: "Choose agent model" });
      fireEvent.keyDown(reopened, { key: "Escape" });
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Choose agent model" })).toBeNull();
      });
    } finally {
      harness.dispose();
    }
  });
});
