import type { CentralAuthUser, RoutineSchedule } from "@crewbot/contracts/ipc";
import { AccountLogin, type AccountLoginBeta } from "@crewbot/ui/features/account/AccountLogin";
import { AppLoadingScreen } from "@crewbot/ui/features/account/AppLoadingScreen";
import {
  RoutineCalendar,
  type RoutineCalendarAgent,
  type RoutineCalendarRoutine,
  type RoutineCalendarRun,
} from "@crewbot/ui/features/conversation/RoutineCalendar";
import { LibraryPage } from "@crewbot/ui/features/files/LibraryPage";
import { ServerConnectionNotice } from "@crewbot/ui/features/servers/ServerConnectionNotice";
import { PageRail } from "@crewbot/ui/features/window/PageRail";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import { onCleanup } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { FirstRunChoice } from "../src/features/onboarding/FirstRunChoice";
import { SetupProvider } from "../src/features/onboarding/onboarding-context";
import { SetupReadError } from "../src/features/onboarding/SetupReadError";
import { RailAccountMenuView } from "../src/features/window/RailAccountMenu";
import { useI18n } from "../src/i18n-context";
import { STORY_MARKETPLACE_SKILLS } from "../src/preview/fixtures";
import { FILES_AGENTS, FILES_NOW, FILES_ROWS } from "./files-fixtures";
import { STORY_AGENTS } from "./fixtures";
import { MarketplaceStory } from "./marketplace-story-support";
import { createMockCrewBot } from "./mock-crewbot";

const DEMO_ACCOUNT: CentralAuthUser = {
  id: "user-alex",
  email: "alex@example.com",
  name: "Alex Chen",
  avatarUrl: null,
};

const DEMO_BETA: AccountLoginBeta = {
  onRequestCode: fn(async () => undefined),
  onSignInWithPassword: fn(async () => undefined),
  onResetPassword: fn(async () => undefined),
};

function C6WorkspaceShell(props: { current: "marketplace" | "schedule" | "library"; children: JSX.Element }) {
  const i18n = useI18n();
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
        current={props.current}
        expanded={true}
        onExpandedChange={() => undefined}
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
            account={DEMO_ACCOUNT}
            expanded={true}
            platform="win32"
            canRestartToUpdate={false}
            onRestartToUpdate={() => undefined}
            onOpenSettings={() => undefined}
            onOpenUsage={() => undefined}
            language={i18n.locale()}
            onChangeLanguage={(lang) => i18n.changeLanguage(lang)}
            onOpenWhatsNew={() => undefined}
            onOpenLink={() => undefined}
            onSignOut={() => undefined}
          />
        }
      />
      <main
        style={{
          display: "grid",
          "min-width": "0",
          "min-height": "0",
          overflow: "hidden",
          background: "var(--crewbot-bg-canvas)",
        }}
      >
        {props.children}
      </main>
    </div>
  );
}

const DEMO_AGENTS: RoutineCalendarAgent[] = STORY_AGENTS;
const DEMO_NOW = new Date("2026-11-18T10:30:00.000Z");

const DEMO_ROUTINES: RoutineCalendarRoutine[] = [
  {
    id: "r-morning",
    name: "Morning briefing",
    agentIds: [DEMO_AGENTS[0]?.id ?? "agent-1"],
    schedule: { kind: "weekdays", time: "08:30" } satisfies RoutineSchedule,
  },
  {
    id: "r-research",
    name: "Research radar",
    agentIds: [DEMO_AGENTS[1]?.id ?? "agent-2"],
    schedule: { kind: "daily", time: "11:00" } satisfies RoutineSchedule,
  },
  {
    id: "r-weekly",
    name: "Weekly digest",
    agentIds: [DEMO_AGENTS[2]?.id ?? DEMO_AGENTS[0]?.id ?? "agent-1"],
    schedule: { kind: "weekly", weekday: 5, time: "16:00" } satisfies RoutineSchedule,
  },
];

const DEMO_RUNS: RoutineCalendarRun[] = [
  { id: "run-1", routineId: "r-morning", at: "2026-11-04T08:30:00.000Z", status: "completed" },
  { id: "run-2", routineId: "r-research", at: "2026-11-06T11:00:00.000Z", status: "completed" },
  { id: "run-3", routineId: "r-research", at: "2026-11-11T11:00:00.000Z", status: "failed" },
  { id: "run-4", routineId: "r-morning", at: "2026-11-18T08:30:00.000Z", status: "completed" },
  { id: "run-5", routineId: "r-research", at: "2026-11-18T11:00:00.000Z", status: "active" },
  { id: "run-6", routineId: "r-weekly", at: "2026-11-20T16:00:00.000Z", status: "active" },
  { id: "run-7", routineId: "r-morning", at: "2026-11-25T08:30:00.000Z", status: "paused" },
];

const meta = {
  title: "C6/Showcase",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const C6_01_LoginEmail: Story = {
  render: () => {
    const i18n = useI18n();
    return (
      <AccountLogin
        variant="production"
        productName="crewbot"
        language={i18n.locale()}
        beta={DEMO_BETA}
        state={{ status: "signed_out" }}
        onRetry={fn(async () => undefined)}
        onRequestEmailCode={fn(async () => undefined)}
        onVerifyEmailCode={fn(async () => undefined)}
        onReset={fn(async () => undefined)}
        onSelectLanguage={(lang) => i18n.changeLanguage(lang)}
      />
    );
  },
};

function PasswordTabCard() {
  const i18n = useI18n();
  return (
    <div
      class="c6-login-cell c6-password-cell"
      style={{
        position: "relative",
        "min-height": "0",
        height: "100%",
        border: "1px solid var(--crewbot-border)",
        "border-radius": "var(--crewbot-radius-card)",
        overflow: "hidden",
      }}
    >
      <AccountLogin
        variant="production"
        productName="crewbot"
        language={i18n.locale()}
        beta={DEMO_BETA}
        state={{ status: "signed_out" }}
        onRetry={fn(async () => undefined)}
        onRequestEmailCode={fn(async () => undefined)}
        onVerifyEmailCode={fn(async () => undefined)}
        onReset={fn(async () => undefined)}
        onSelectLanguage={(lang) => i18n.changeLanguage(lang)}
      />
    </div>
  );
}

export const C6_02_LoginStates: Story = {
  render: () => {
    const i18n = useI18n();
    const { t } = useText();
    return (
      <div
        style={{
          display: "grid",
          "grid-template-columns": "repeat(2, minmax(0, 1fr))",
          "grid-template-rows": "repeat(2, minmax(0, 1fr))",
          gap: "var(--crewbot-space-3)",
          padding: "var(--crewbot-space-3)",
          background: "var(--crewbot-bg-canvas)",
          height: "100dvh",
          "box-sizing": "border-box",
          overflow: "hidden",
        }}
      >
        <style>{`
          .c6-login-cell .account-login-screen {
            min-height: 0;
            height: 100%;
            padding: var(--crewbot-space-2) var(--crewbot-space-3);
          }
          .c6-login-cell .account-login-shell {
            justify-content: center;
          }
          .c6-login-cell .account-login-spacer {
            display: none;
          }
          .c6-login-cell .account-login-mark {
            width: 32px;
            height: 32px;
            margin-bottom: var(--crewbot-space-2);
          }
          .c6-login-cell .account-login-header {
            margin-bottom: var(--crewbot-space-2);
          }
          .c6-login-cell .account-login-serif-title {
            font-size: var(--crewbot-text-3xl);
            line-height: var(--crewbot-leading-3xl);
          }
          .c6-login-cell .account-login-form {
            gap: var(--crewbot-space-2);
          }
          .c6-login-cell .account-login-footer {
            margin-top: var(--crewbot-space-2);
            padding-top: var(--crewbot-space-1);
          }
        `}</style>
        <PasswordTabCard />
        <div
          class="c6-login-cell"
          style={{
            position: "relative",
            "min-height": "0",
            height: "100%",
            border: "1px solid var(--crewbot-border)",
            "border-radius": "var(--crewbot-radius-card)",
            overflow: "hidden",
          }}
        >
          <AccountLogin
            variant="production"
            productName="crewbot"
            language={i18n.locale()}
            beta={DEMO_BETA}
            state={{
              status: "error",
              issue: { code: "invite_code_required", message: "An invite code is required to register a new account." },
            }}
            onRetry={fn(async () => undefined)}
            onRequestEmailCode={fn(async () => undefined)}
            onVerifyEmailCode={fn(async () => undefined)}
            onReset={fn(async () => undefined)}
            onSelectLanguage={(lang) => i18n.changeLanguage(lang)}
          />
        </div>
        <div
          class="c6-login-cell"
          style={{
            position: "relative",
            "min-height": "0",
            height: "100%",
            border: "1px solid var(--crewbot-border)",
            "border-radius": "var(--crewbot-radius-card)",
            overflow: "hidden",
          }}
        >
          <AccountLogin
            variant="production"
            productName="crewbot"
            language={i18n.locale()}
            beta={DEMO_BETA}
            state={{
              status: "code_sent",
              challengeId: "ch-1",
              email: "name@example.com",
              expiresAt: Date.now() + 600_000,
              resendAvailableAt: Date.now(),
              issue: { code: "invalid_sign_in_code", message: t("account.otp.incorrect") },
            }}
            onRetry={fn(async () => undefined)}
            onRequestEmailCode={fn(async () => undefined)}
            onVerifyEmailCode={fn(async () => undefined)}
            onReset={fn(async () => undefined)}
            onSelectLanguage={(lang) => i18n.changeLanguage(lang)}
          />
        </div>
        <div
          class="c6-login-cell c6-lang-open-cell"
          style={{
            position: "relative",
            "min-height": "0",
            height: "100%",
            border: "1px solid var(--crewbot-border)",
            "border-radius": "var(--crewbot-radius-card)",
            overflow: "hidden",
          }}
        >
          <AccountLogin
            variant="production"
            productName="crewbot"
            language={i18n.locale()}
            beta={DEMO_BETA}
            state={{ status: "signed_out" }}
            onRetry={fn(async () => undefined)}
            onRequestEmailCode={fn(async () => undefined)}
            onVerifyEmailCode={fn(async () => undefined)}
            onReset={fn(async () => undefined)}
            onSelectLanguage={(lang) => i18n.changeLanguage(lang)}
          />
        </div>
      </div>
    );
  },
};

function StorySetupReadError() {
  const previousApi = window.crewbot;
  const mock = createMockCrewBot();
  mock.api.getSetupState = async () => {
    throw new Error("Setup configuration unreadable");
  };
  window.crewbot = mock.api;
  onCleanup(() => {
    mock.dispose();
    if (window.crewbot === mock.api) window.crewbot = previousApi;
  });
  return (
    <SetupProvider>
      <SetupReadError />
    </SetupProvider>
  );
}

export const C6_03_LoginUnavailable: Story = {
  render: () => {
    const i18n = useI18n();
    const { t } = useText();
    return (
      <div
        style={{
          display: "grid",
          "grid-template-columns": "repeat(2, minmax(0, 1fr))",
          gap: "var(--crewbot-space-4)",
          padding: "var(--crewbot-space-4)",
          background: "var(--crewbot-bg-canvas)",
          height: "100dvh",
          "box-sizing": "border-box",
        }}
      >
        <style>{`
          .c6-g2-cell .account-login-screen {
            min-height: 0;
            height: 100%;
          }
        `}</style>
        <div
          class="c6-g2-cell"
          style={{
            position: "relative",
            border: "1px solid var(--crewbot-border)",
            "border-radius": "var(--crewbot-radius-card)",
            overflow: "hidden",
          }}
        >
          <AccountLogin
            variant="production"
            productName="crewbot"
            language={i18n.locale()}
            beta={DEMO_BETA}
            state={{
              status: "error",
              issue: { code: "auth_api_unavailable", message: t("account.login.stillUnreachable") },
            }}
            onRetry={fn(async () => undefined)}
            onRequestEmailCode={fn(async () => undefined)}
            onVerifyEmailCode={fn(async () => undefined)}
            onReset={fn(async () => undefined)}
            onSelectLanguage={(lang) => i18n.changeLanguage(lang)}
          />
        </div>
        <div
          class="c6-g2-cell"
          style={{
            position: "relative",
            border: "1px solid var(--crewbot-border)",
            "border-radius": "var(--crewbot-radius-card)",
            overflow: "hidden",
          }}
        >
          <StorySetupReadError />
        </div>
      </div>
    );
  },
};

export const C6_04_LoadingScreen: Story = {
  render: () => {
    const { t } = useText();
    return (
      <div style={{ position: "relative", width: "100%", height: "100dvh" }}>
        <AppLoadingScreen
          ready={false}
          label={t("webClient.loading")}
          title={t("webClient.loading")}
          variant="production"
        />
      </div>
    );
  },
};

export const C6_05_MarketplaceBrowse: Story = {
  render: () => (
    <C6WorkspaceShell current="marketplace">
      <MarketplaceStory outcome="connects" />
    </C6WorkspaceShell>
  ),
};

export const C6_06_MarketplaceDetailEmpty: Story = {
  render: () => (
    <C6WorkspaceShell current="marketplace">
      <MarketplaceStory
        outcome="connects"
        start={(nav) =>
          nav.set((draft) => {
            const firstSkill = STORY_MARKETPLACE_SKILLS[0];
            draft.scope = "discover";
            draft.tab = "skills";
            if (firstSkill) {
              draft.stack = [{ kind: "browse" }, { kind: "skill", listing: firstSkill }];
            }
          })
        }
      />
    </C6WorkspaceShell>
  ),
};

export const C6_MarketplaceEmptyCheck: Story = {
  render: () => (
    <C6WorkspaceShell current="marketplace">
      <MarketplaceStory
        outcome="connects"
        start={(nav) =>
          nav.set((draft) => {
            draft.scope = "discover";
            draft.tab = "apps";
            draft.query = "zzznomatch";
          })
        }
      />
    </C6WorkspaceShell>
  ),
};

export const C6_07_ScheduleCalendar: Story = {
  render: () => (
    <C6WorkspaceShell current="schedule">
      <div class="schedule-pane">
        <RoutineCalendar
          routines={DEMO_ROUTINES}
          runs={DEMO_RUNS}
          agents={DEMO_AGENTS}
          initialView="month"
          now={DEMO_NOW}
          timeZone="UTC"
          onOpenRoutine={fn()}
          onOpenAgent={fn()}
          onCreateRoutine={fn()}
        />
      </div>
    </C6WorkspaceShell>
  ),
};

export const C6_08_LibraryGridSelect: Story = {
  render: () => (
    <C6WorkspaceShell current="library">
      <LibraryPage
        files={FILES_ROWS}
        agents={FILES_AGENTS}
        now={FILES_NOW}
        canDelete={true}
        initialView="grid"
        initialSelectedIds={[FILES_ROWS[0]?.id ?? "f1", FILES_ROWS[1]?.id ?? "f2"]}
        onOpen={fn()}
        onAction={fn(async () => undefined)}
        onSaveFiles={fn(async (_files, _onProgress) => 0)}
        onDeleteFiles={fn(async (_files, _onProgress) => 0)}
      />
    </C6WorkspaceShell>
  ),
};

export const C6_09_ErrorsEmptyBanner: Story = {
  render: () => (
    <div
      style={{
        display: "grid",
        "grid-template-rows": "auto minmax(0, 1fr)",
        gap: "var(--crewbot-space-4)",
        padding: "var(--crewbot-space-4)",
        background: "var(--crewbot-bg-canvas)",
        height: "100dvh",
        "box-sizing": "border-box",
      }}
    >
      <ServerConnectionNotice name="Workspace server" phase="waiting" initial={false} onRetry={fn()} />
      <div
        style={{
          display: "grid",
          "grid-template-columns": "repeat(2, minmax(0, 1fr))",
          gap: "var(--crewbot-space-4)",
          "min-height": "0",
        }}
      >
        <div
          style={{
            border: "1px solid var(--crewbot-border)",
            "border-radius": "var(--crewbot-radius-card)",
            overflow: "hidden",
            display: "grid",
          }}
        >
          <LibraryPage
            files={[]}
            agents={FILES_AGENTS}
            now={FILES_NOW}
            canDelete={true}
            initialView="grid"
            onOpen={fn()}
            onAction={fn(async () => undefined)}
          />
        </div>
        <div
          style={{
            border: "1px solid var(--crewbot-border)",
            "border-radius": "var(--crewbot-radius-card)",
            overflow: "auto",
            display: "flex",
            "align-items": "center",
            "justify-content": "center",
            padding: "var(--crewbot-space-6)",
          }}
        >
          <FirstRunChoice team={[]} disabled={false} loading={false} reason="" onStartFree={fn()} onUsePlan={fn()} />
        </div>
      </div>
    </div>
  ),
};
