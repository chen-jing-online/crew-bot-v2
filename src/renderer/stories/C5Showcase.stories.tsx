import type {
  AgentStatus,
  CentralAuthUser,
  HostStatus,
  ProviderRuntimeSnapshot,
  ServerSummary,
  UpdateStatus,
} from "@crewbot/contracts/ipc";
import { LOCAL_ACCOUNT_EMAIL } from "@crewbot/contracts/personal-local-mode";
import { Button } from "@crewbot/ui";
import { DEFAULT_GENERAL_SETTINGS, type GeneralSettingsValue } from "@crewbot/ui/features/settings/app-settings";
import type { AccountSession } from "@crewbot/ui/features/settings/stores/profile-store";
import { PageRail } from "@crewbot/ui/features/window/PageRail";
import { useText } from "@crewbot/ui/text";
import { createEffect, createSignal, onCleanup } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { UnifiedSettingsDialog, type UnifiedSettingsSectionId } from "../src/features/settings/UnifiedSettingsDialog";
import { AgentUsagePanel } from "../src/features/usage/AgentUsagePanel";
import { RailAccountMenuView } from "../src/features/window/RailAccountMenu";
import { useI18n } from "../src/i18n-context";
import { LayoutProvider } from "../src/layout";
import { PlatformProvider } from "../src/platform";
import { STORY_HOST_STATUS, STORY_INVITES, STORY_MCP_SERVERS, STORY_PRESENCE } from "../src/preview/fixtures";
import { createMockCrewBot, type MockCrewBotOptions } from "./mock-crewbot";
import { STORY_LOCAL_SERVER } from "./server-settings-story";

const C5_APP_INFO = {
  name: "crewbot",
  version: "0.69.0",
  platform: "win32",
  variant: "production",
} as const;

const C5_DEMO_ACCOUNT: CentralAuthUser = {
  id: "user-alex",
  email: "alex@example.com",
  name: "Alex Chen",
  avatarUrl: null,
  hasPassword: true,
};

const C5_ZH_DEMO_ACCOUNT: CentralAuthUser = {
  id: "user-lin",
  email: "lin@example.com",
  name: "林晓",
  avatarUrl: null,
  hasPassword: true,
};

const C5_LOCAL_DEMO_ACCOUNT: CentralAuthUser = {
  id: "local-demo-user",
  email: LOCAL_ACCOUNT_EMAIL,
  name: "知夏",
  avatarUrl: null,
};

const C5_UPDATE_STATUS: UpdateStatus = {
  phase: "idle",
  currentVersion: "0.69.0",
  availableVersion: null,
  progress: null,
  checkedAt: null,
  message: null,
  errorCode: null,
};

const C5_LOCAL_SERVER: ServerSummary = {
  ...STORY_LOCAL_SERVER,
  kind: "local",
  state: "online",
  active: true,
  role: "owner",
};

const C5_AGENT_STATUS: AgentStatus = {
  phase: "ready",
  cliVersion: "0.144.1",
  auth: { kind: "chatgpt", email: "alex@example.com" },
  providers: [
    {
      id: "codex",
      state: "available",
      version: "0.144.1",
      message: null,
      email: "alex@example.com",
      accounts: [{ id: "default", label: "Work", email: "alex@example.com", state: "connected", message: null }],
    },
    { id: "antigravity", state: "available", version: "1.8.2", message: null, email: "alex@example.com" },
    { id: "grok", state: "sign-in-required", version: "0.9.1", message: null },
    { id: "opencode", state: "available", version: "1.18.27", message: null },
  ],
  capabilities: { chat: "ready", browser: "ready", computerUse: "ready" },
  message: null,
  fullAccess: true,
};

const C5_PROVIDER_RUNTIMES: ProviderRuntimeSnapshot["providers"] = {
  codex: { phase: "ready", progress: 100, message: null, version: "0.144.1" },
  claude: { phase: "not-downloaded", progress: null, message: null, version: null },
  grok: { phase: "not-downloaded", progress: null, message: null, version: null },
  opencode: { phase: "ready", progress: 100, message: null, version: "1.18.27" },
  antigravity: { phase: "ready", progress: 100, message: null, version: "1.8.2" },
  cursor: { phase: "not-downloaded", progress: null, message: null, version: null },
  cline: { phase: "not-downloaded", progress: null, message: null, version: null },
  kimi: { phase: "not-downloaded", progress: null, message: null, version: null },
  pi: { phase: "not-downloaded", progress: null, message: null, version: null },
  muse: { phase: "not-downloaded", progress: null, message: null, version: null },
  devin: { phase: "not-downloaded", progress: null, message: null, version: null },
  copilot: { phase: "not-downloaded", progress: null, message: null, version: null },
  mistral: { phase: "not-downloaded", progress: null, message: null, version: null },
};

const C5_HOST_STATUS: HostStatus = {
  ...STORY_HOST_STATUS,
  configured: true,
  phase: "online",
};

const C5_DEMO_AGENTS = [
  { id: "chief", name: "Total Planner", provider: "codex" as const },
  { id: "research", name: "Research Partner", provider: "antigravity" as const },
];

/** Clean demo desktop shell backdrop rendered underneath the C-5 rail & D0 settings modal. */
function C5WorkspaceBackdrop(props: {
  railExpanded: boolean;
  account?: CentralAuthUser;
  accountMenuOpen?: boolean;
  updateNotice?: string | undefined;
}) {
  const { t } = useText();
  const i18n = useI18n();
  const [expanded, setExpanded] = createSignal(props.railExpanded);

  createEffect(
    () => props.railExpanded,
    (next) => {
      setExpanded(next);
    },
  );

  return (
    <div
      class="app-window"
      style={{
        width: "100%",
        height: "100dvh",
        "grid-template-rows": "minmax(0, 1fr)",
        overflow: "hidden",
        background: "var(--crewbot-bg-canvas)",
      }}
    >
      <PageRail
        hidden={false}
        current="agents"
        expanded={expanded()}
        onExpandedChange={setExpanded}
        showExpandButton={false}
        pinned={["routines", "schedule", "library"]}
        onPinChange={() => undefined}
        usageRows={[]}
        onOpenSearch={() => undefined}
        onAgents={() => undefined}
        onRoutines={() => undefined}
        onSchedule={() => undefined}
        onLibrary={() => undefined}
        onMarketplace={() => undefined}
        logo={{ variant: "production" }}
        account={
          <RailAccountMenuView
            account={props.account ?? C5_DEMO_ACCOUNT}
            expanded={expanded()}
            platform="win32"
            updateNotice={props.updateNotice}
            canRestartToUpdate={Boolean(props.updateNotice)}
            onRestartToUpdate={() => undefined}
            onOpenSettings={() => undefined}
            onOpenUsage={() => undefined}
            language={i18n.language()}
            onChangeLanguage={(lang) => i18n.changeLanguage(lang)}
            onOpenWhatsNew={() => undefined}
            onOpenLink={() => undefined}
            onSignOut={() => undefined}
            defaultOpen={props.accountMenuOpen}
          />
        }
      />

      <main
        style={{
          display: "flex",
          "flex-direction": "column",
          "justify-content": "center",
          "align-items": "center",
          gap: "var(--crewbot-space-3)",
          padding: "var(--crewbot-space-8)",
          background: "var(--crewbot-bg-canvas)",
          color: "var(--crewbot-text-primary)",
        }}
      >
        <div
          style={{
            display: "flex",
            "flex-direction": "column",
            "align-items": "center",
            gap: "var(--crewbot-space-2)",
            "max-width": "480px",
            "text-align": "center",
          }}
        >
          <span style={{ color: "var(--crewbot-text-secondary)" }}>{t("app.rail.agents")}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => undefined}>
            {t("app.rail.marketplace")}
          </Button>
        </div>
      </main>
    </div>
  );
}

interface C5DialogHarnessProps {
  section: UnifiedSettingsSectionId;
  useLocalizedSearch?: boolean;
  voiceDownloading?: boolean;
  accountMode?: "signed-in" | "local";
  passwordExpanded?: boolean;
}

function C5SettingsHarness(props: C5DialogHarnessProps) {
  const i18n = useI18n();
  const previousApi = window.crewbot;

  const initialAccount = (): CentralAuthUser => {
    if (props.accountMode === "local") return { ...C5_LOCAL_DEMO_ACCOUNT };
    return i18n.locale().startsWith("zh") ? { ...C5_ZH_DEMO_ACCOUNT } : { ...C5_DEMO_ACCOUNT };
  };
  const [accountOverride, setAccountOverride] = createSignal<Partial<CentralAuthUser>>({});
  const currentAccount = (): CentralAuthUser => ({
    ...initialAccount(),
    ...accountOverride(),
  });

  const demoSessions: AccountSession[] = [
    {
      sessionId: "sess-win",
      name: "Windows · crew bot",
      kind: "desktop",
      current: true,
      connectedAt: Date.now() - 2 * 3_600_000,
      lastActiveAt: Date.now() - 30_000,
    },
    {
      sessionId: "sess-mac",
      name: "macOS · crew bot",
      kind: "desktop",
      current: false,
      connectedAt: Date.now() - 9 * 86_400_000,
      lastActiveAt: Date.now() - 3 * 86_400_000,
    },
  ];
  const [sessions, setSessions] = createSignal<AccountSession[]>(demoSessions);

  const mockOptions: MockCrewBotOptions = {
    authState: { status: "signed_in", user: { ...C5_DEMO_ACCOUNT } },
    providerRuntimeSnapshot: {
      revision: 0,
      providers: C5_PROVIDER_RUNTIMES,
      toolRuntimes: { bun: { phase: "ready", progress: 100, message: null, version: "1.4.2" } },
    },
    hostStatus: C5_HOST_STATUS,
    voiceModelsReady: [],
    speechModelReady: true,
  };
  const mock = createMockCrewBot(mockOptions);
  const patchedApi: typeof mock.api = {
    ...mock.api,
    agent: {
      ...mock.api.agent,
      listAgents: async () =>
        C5_DEMO_AGENTS.map((a) => ({
          id: a.id,
          name: a.name,
          provider: a.provider,
          title: a.name,
          description: "Workspace assistant",
          notifications: true,
          model: "gpt-5.6-luna",
          reasoningEffort: "medium",
          access: "full",
          threadId: `thread-${a.id}`,
          workspacePath: `/workspace/${a.id}`,
          preview: "Ready to assist.",
          updatedAt: "2026-11-25T10:00:00.000Z",
          avatarSeed: a.id,
          avatarHue: 215,
          avatarUrl: null,
        })),
    },
    ...(props.voiceDownloading
      ? {
          voice: {
            ...mock.api.voice,
            getModelStatus: async () => ({
              modelId: "parakeet-tdt-0.6b-v3",
              phase: "downloading",
              progress: 64,
              message: null,
            }),
            getModelStatuses: async () =>
              (await mock.api.voice.getModelStatuses()).map((entry) =>
                entry.modelId === "parakeet-tdt-0.6b-v3"
                  ? { ...entry, phase: "downloading" as const, progress: 64 }
                  : entry,
              ),
          },
        }
      : {}),
  };

  window.crewbot = patchedApi;
  onCleanup(() => {
    mock.dispose();
    if (window.crewbot === patchedApi) window.crewbot = previousApi;
  });

  const [value, setValue] = createSignal<GeneralSettingsValue>({ ...DEFAULT_GENERAL_SETTINGS });
  const searchQuery = () => {
    if (!props.useLocalizedSearch) return undefined;
    return i18n.locale().startsWith("zh") ? "助手" : "agent";
  };

  return (
    <PlatformProvider appInfo={C5_APP_INFO} landingPreview={true}>
      <LayoutProvider>
        <C5WorkspaceBackdrop railExpanded={true} account={currentAccount()} />
        <UnifiedSettingsDialog
          open={true}
          onClose={fn()}
          requestSection={props.section}
          requestNonce={1}
          defaultQuery={searchQuery()}
          personal={{
            value: value(),
            onValueChange: setValue,
            appInfo: C5_APP_INFO,
            updateStatus: C5_UPDATE_STATUS,
            onUpdateAction: fn(async () => undefined),
            onOpenWhatsNew: fn(),
            onOpenExternal: fn(),
            account: currentAccount(),
            onUpdateAccountName: async (name) => {
              setAccountOverride((prev) => ({ ...prev, name }));
            },
            onUpdateAccountAvatar: async (image) => {
              if (!image) {
                setAccountOverride((prev) => ({ ...prev, avatarUrl: null }));
                return;
              }
              const bytes = new Uint8Array(image.bytes.byteLength);
              bytes.set(image.bytes);
              const url = URL.createObjectURL(new Blob([bytes], { type: image.mimeType }));
              setAccountOverride((prev) => ({ ...prev, avatarUrl: url }));
            },
            onSetChatColor: fn(async () => undefined),
            onSignOut: props.accountMode === "local" ? undefined : fn(async () => undefined),
            onRequestPasswordCode:
              props.accountMode === "local"
                ? undefined
                : async () => ({
                    challengeId: "demo-challenge",
                    expiresAt: Date.now() + 600_000,
                    resendAt: Date.now() + 60_000,
                  }),
            onSetPassword:
              props.accountMode === "local"
                ? undefined
                : async () => {
                    setAccountOverride((prev) => ({ ...prev, hasPassword: true }));
                  },
            defaultPasswordExpanded: props.passwordExpanded,
            onListAccountSessions: props.accountMode === "local" ? undefined : async () => sessions(),
            onRevokeAccountSession:
              props.accountMode === "local"
                ? undefined
                : async (sessionId) => {
                    setSessions((prev) => prev.filter((item) => item.sessionId !== sessionId));
                  },
            onTestNotification: fn(),
          }}
          server={{
            platform: "win32",
            server: C5_LOCAL_SERVER,
            hostStatus: C5_HOST_STATUS,
            members: STORY_PRESENCE.members,
            invites: STORY_INVITES,
            onRetry: fn(async () => undefined),
            onSaveIdentity: fn(async () => undefined),
            onSetPublished: fn(async () => undefined),
            onCreateInvite: fn(async () => ({
              id: "inv-1",
              inviteUrl: "https://example.com/invite",
              expiresAt: "2026-12-01T00:00:00.000Z",
              role: "member" as const,
              usedAt: null,
              email: null,
              permanent: false,
              useCount: 0,
            })),
            onUpdateMember: fn(async () => undefined),
            onRemoveMember: fn(async () => undefined),
            onRevokeInvite: fn(async () => undefined),
            mcpServers: STORY_MCP_SERVERS,
            onSaveMcpServer: fn(async () => undefined),
            onRemoveMcpServer: fn(async () => undefined),
            onSetMcpServerEnabled: fn(async () => undefined),
            onTestMcpServer: fn(async () => ({ toolCount: 4, error: null })),
            providers: {
              defaultProvider: {
                preferredProvider: "codex",
                preferredModel: "gpt-5.6-luna",
                save: fn(async () => undefined),
              },
              agentStatus: C5_AGENT_STATUS,
              providerRuntimeStatuses: C5_PROVIDER_RUNTIMES,
              customProviders: [
                {
                  id: "openai-compat",
                  name: "OpenAI Compatible",
                  baseUrl: "https://api.example.com/v1",
                  harness: "opencode",
                  models: [{ id: "gpt-5-mini", name: "GPT-5 Mini" }],
                  hasApiKey: true,
                },
              ],
              providerUsers: { codex: ["Total Planner"], antigravity: ["Research Partner"] },
            },
            storage: {
              hostName: "This computer",
              canManage: true,
              onOpenAgent: fn(),
              onShowMessage: fn(),
              backgroundProcesses: true,
            },
            hostTimezone: {},
            hostTurnLimits: {},
            hostMemoryLimit: {},
            memoryReview: {},
            skillLearning: {},
            browsingMemory: {},
            agentDefaults: { listAgents: patchedApi.agent.listAgents },
          }}
          renderUsage={(info) => (
            <AgentUsagePanel serverId={info.serverId} hostName={info.hostName} onBack={info.onBack} />
          )}
        />
      </LayoutProvider>
    </PlatformProvider>
  );
}

const meta = {
  title: "C5/Showcase",
  parameters: {
    layout: "fullscreen",
    a11y: { test: "off" },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const RailAvatarMenu: Story = {
  render: () => (
    <PlatformProvider appInfo={C5_APP_INFO} landingPreview={true}>
      <LayoutProvider>
        <C5WorkspaceBackdrop railExpanded={true} accountMenuOpen={true} updateNotice="Update ready" />
      </LayoutProvider>
    </PlatformProvider>
  ),
};

export const RailCollapsed: Story = {
  render: () => (
    <PlatformProvider appInfo={C5_APP_INFO} landingPreview={true}>
      <LayoutProvider>
        <C5WorkspaceBackdrop railExpanded={false} accountMenuOpen={false} updateNotice="Update ready" />
      </LayoutProvider>
    </PlatformProvider>
  ),
};

export const SettingsAppearance: Story = {
  render: () => <C5SettingsHarness section="appearance" />,
};

export const SettingsGeneral: Story = {
  render: () => <C5SettingsHarness section="general" />,
};

export const SettingsAccount: Story = {
  render: () => <C5SettingsHarness section="profile" />,
};

export const SettingsAccountPasswordVerify: Story = {
  render: () => <C5SettingsHarness section="profile" passwordExpanded={true} />,
};

export const SettingsAccountLocal: Story = {
  render: () => <C5SettingsHarness section="profile" accountMode="local" />,
};

export const SettingsSearch: Story = {
  render: () => <C5SettingsHarness section="general" useLocalizedSearch={true} />,
};

export const SettingsProviders: Story = {
  render: () => <C5SettingsHarness section="providers" />,
};

export const SettingsStorage: Story = {
  render: () => <C5SettingsHarness section="storage" />,
};

export const SettingsNotificationsVoice: Story = {
  render: () => <C5SettingsHarness section="voice" voiceDownloading={true} />,
};
