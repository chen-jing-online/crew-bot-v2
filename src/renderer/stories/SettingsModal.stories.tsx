import type { AvatarImageInput, CentralAuthUser, ServerSummary, UpdateStatus } from "@crewbot/contracts/ipc";
import { Button, Toaster, toast } from "@crewbot/ui";
import { DEFAULT_GENERAL_SETTINGS, type GeneralSettingsValue } from "@crewbot/ui/features/settings/app-settings";
import { createSignal, onCleanup } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { SettingsModal } from "../src/features/settings/SettingsModal";
import type { SettingsTab } from "../src/features/settings/settings-tabs";
import type { CodexLiveAccess } from "../src/features/speech/codex-live-access";
import { LayoutProvider } from "../src/layout";
import { PlatformProvider } from "../src/platform";
import { STORY_SERVERS } from "../src/preview/fixtures";
import type { MockVoiceOptions } from "../src/preview/mock-voice";
import { createMockCrewBot } from "./mock-crewbot";
import { SettingsPageStory } from "./settings-page-story";
import { previewStorySoundSettings } from "./sound-feedback-fixture";

/** A packaged Windows run, which offers every switch that the defaults hide. */
const storyGeneralSettings: GeneralSettingsValue = {
  ...DEFAULT_GENERAL_SETTINGS,
  launchAtLogin: true,
  keepRunningInBackground: false,
  keepAwake: false,
  keepAwakeOnBattery: false,
  quitGuard: "working",
};

const storyAppInfo = { name: "crew bot", version: "0.2.1", platform: "darwin", variant: "dev" } as const;
const storyAccount: CentralAuthUser = {
  id: "user-1",
  email: "person@example.com",
  name: "Norbert",
  avatarUrl: null,
};
const storyUpdateStatus: UpdateStatus = {
  phase: "idle",
  currentVersion: "0.2.1",
  availableVersion: null,
  progress: null,
  checkedAt: null,
  message: null,
  errorCode: null,
};

function storyInitialUpdateStatus(props: {
  scheduledRestart?: UpdateStatus["scheduledRestart"];
  stagedVersion?: string;
}): UpdateStatus {
  if (props.scheduledRestart)
    return {
      ...storyUpdateStatus,
      phase: "ready",
      availableVersion: "0.3.0",
      scheduledRestart: props.scheduledRestart,
    };
  if (props.stagedVersion)
    return {
      ...storyUpdateStatus,
      phase: "up-to-date",
      checkedAt: new Date().toISOString(),
      stagedVersion: props.stagedVersion,
    };
  return storyUpdateStatus;
}

function SettingsModalStory(props: {
  initialOpen: boolean;
  initialTab?: SettingsTab;
  openTab?: SettingsTab;
  /** A restart that a server admin asked for. */
  scheduledRestart?: UpdateStatus["scheduledRestart"];
  /** A release in its staged rollout that the automatic check did not offer. Check for updates gets it. */
  stagedVersion?: string;
  /** The downloaded dictation models and the saved voice setting. */
  voice?: MockVoiceOptions;
  /** Whether Codex can open live voice. */
  codexLiveAccess?: CodexLiveAccess;
}) {
  const previousApi = window.crewbot;
  const mock = createMockCrewBot(props.voice);
  window.crewbot = mock.api;
  onCleanup(() => {
    mock.dispose();
    toast.dismiss();
    // Storybook can render the story again before it cleans up the first render. That render's API stays.
    if (window.crewbot === mock.api) window.crewbot = previousApi;
  });
  const [open, setOpen] = createSignal(props.initialOpen);
  const [value, setValue] = createSignal({ ...storyGeneralSettings });
  const [updateStatus, setUpdateStatus] = createSignal<UpdateStatus>(storyInitialUpdateStatus(props));
  const [account, setAccount] = createSignal<CentralAuthUser>({ ...storyAccount });
  // The notification level and the mute of each server, as the server list of the app keeps them.
  const [servers, setServers] = createSignal<readonly ServerSummary[]>(STORY_SERVERS);
  const updateServer = (serverId: string, change: Partial<ServerSummary>): void => {
    setServers((list) => list.map((server) => (server.id === serverId ? { ...server, ...change } : server)));
  };

  async function updateAccountAvatar(image: AvatarImageInput | null): Promise<void> {
    const avatarUrl = image
      ? `data:${image.mimeType};base64,${btoa(Array.from(image.bytes, (byte) => String.fromCharCode(byte)).join(""))}`
      : null;
    setAccount((current) => ({ ...current, avatarUrl }));
  }

  async function updateAccountName(name: string): Promise<void> {
    setAccount((current) => ({ ...current, name }));
  }

  async function runUpdateAction(): Promise<void> {
    const checkedAt = new Date().toISOString();
    // Check for updates gets a release that is in its staged rollout.
    setUpdateStatus(
      props.stagedVersion
        ? { ...storyUpdateStatus, phase: "available", availableVersion: props.stagedVersion, checkedAt }
        : { ...storyUpdateStatus, phase: "up-to-date", checkedAt },
    );
  }

  return (
    <PlatformProvider>
      <LayoutProvider>
        <SettingsPageStory
          title="Settings"
          controls={
            <Button variant="outline" type="button" onClick={() => setOpen(true)}>
              Open settings
            </Button>
          }
          onEscape={() => setOpen(false)}
        >
          {(page) => (
            <SettingsModal
              page={page()}
              initialTab={props.initialTab}
              openTab={props.openTab}
              codexLiveAccess={props.codexLiveAccess}
              onConnectCodex={() => setOpen(false)}
              open={open()}
              value={value()}
              onValueChange={(next) => {
                previewStorySoundSettings(value(), next);
                setValue(next);
              }}
              appInfo={storyAppInfo}
              servers={servers()}
              onSetServerNotificationLevel={async (serverId, level) =>
                updateServer(serverId, { notificationLevel: level })
              }
              onSetServerMuted={async (serverId, muted, durationMs) =>
                updateServer(serverId, {
                  notificationsMuted: muted,
                  notificationsMutedUntil: muted && durationMs !== undefined ? Date.now() + durationMs : null,
                })
              }
              updateStatus={updateStatus()}
              onCancelScheduledRestart={async () => {
                const { scheduledRestart: _cancelled, ...rest } = updateStatus();
                setUpdateStatus(rest);
              }}
              account={account()}
              onUpdateAccountName={updateAccountName}
              onUpdateAccountAvatar={updateAccountAvatar}
              onSetChatColor={async (chatColor) => {
                setAccount((current) => ({ ...current, chatColor }));
              }}
              onUpdateAction={runUpdateAction}
            />
          )}
        </SettingsPageStory>
      </LayoutProvider>
      <Toaster />
    </PlatformProvider>
  );
}

const meta = {
  title: "Settings/SettingsModal",
  component: SettingsModal,
  args: {
    open: false,
    value: storyGeneralSettings,
    onValueChange: fn(),
    appInfo: storyAppInfo,
    updateStatus: storyUpdateStatus,
    onUpdateAction: fn(async () => undefined),
    account: storyAccount,
    onUpdateAccountName: fn(async () => undefined),
    onUpdateAccountAvatar: fn(async () => undefined),
    onSetChatColor: fn(async () => undefined),
  },
  parameters: {
    layout: "fullscreen",
    a11y: { test: "error" },
    viewport: {
      options: {
        settingsDesktop: {
          name: "Settings — 1200 × 820",
          styles: { width: "1200px", height: "820px" },
        },
        settingsNarrow: {
          name: "Settings — 640 × 720",
          styles: { width: "640px", height: "720px" },
        },
        settingsPhone: {
          name: "Settings — 420 × 760",
          styles: { width: "420px", height: "760px" },
        },
      },
    },
  },
} satisfies Meta<typeof SettingsModal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {
  render: () => <SettingsModalStory initialOpen />,
};

export const Narrow: Story = {
  render: () => <SettingsModalStory initialOpen />,
  parameters: { viewport: { defaultViewport: "settingsNarrow" } },
};

export const Profile: Story = {
  render: () => <SettingsModalStory initialOpen initialTab="profile" />,
};

export const Notifications: Story = {
  render: () => <SettingsModalStory initialOpen initialTab="notifications" />,
};

export const Voice: Story = {
  render: () => <SettingsModalStory initialOpen initialTab="voice" />,
};

export const VoiceWhisperHungarian: Story = {
  render: () => (
    <SettingsModalStory
      initialOpen
      initialTab="voice"
      voice={{
        voiceModelsReady: ["parakeet-tdt-0.6b-v3", "whisper-turbo"],
        voiceSettings: { modelId: "whisper-turbo", language: "hu" },
      }}
    />
  ),
};

/** Cohere Transcribe offers only its own languages, so the saved Hungarian shows as English. */
export const VoiceCohereLanguages: Story = {
  render: () => (
    <SettingsModalStory
      initialOpen
      initialTab="voice"
      voice={{
        voiceModelsReady: ["parakeet-tdt-0.6b-v3", "cohere-transcribe-03-2026"],
        voiceSettings: { modelId: "cohere-transcribe-03-2026", language: "hu" },
      }}
    />
  ),
};

/** Bark is retired, but it stays in the list while it is downloaded and in use. */
export const VoiceRetiredBarkInUse: Story = {
  render: () => (
    <SettingsModalStory
      initialOpen
      initialTab="voice"
      voice={{
        voiceModelsReady: ["parakeet-tdt-0.6b-v3", "bark-3.0-plus"],
        voiceSettings: { modelId: "bark-3.0-plus", language: "automatic" },
      }}
    />
  ),
};

/** Downloaded models, and the speech model, each with Remove. */
export const VoiceModelsDownloaded: Story = {
  render: () => (
    <SettingsModalStory
      initialOpen
      initialTab="voice"
      voice={{ voiceModelsReady: ["parakeet-tdt-0.6b-v3", "parakeet-unified-en-0.6b"], speechModelReady: true }}
    />
  ),
};

/** Codex signs in with an API key or not at all: live voice says why it is off, and Connect opens Providers. */
export const VoiceCodexSignIn: Story = {
  render: () => <SettingsModalStory initialOpen initialTab="voice" codexLiveAccess="signIn" />,
};

export const ScheduledRemoteUpdate: Story = {
  render: () => (
    <SettingsModalStory
      initialOpen
      initialTab="updates"
      scheduledRestart={{ requestedBy: "Ada Lovelace", mode: "when-idle", waitingFor: ["agent-turn"] }}
    />
  ),
};

export const StagedRollout: Story = {
  render: () => <SettingsModalStory initialOpen initialTab="updates" stagedVersion="0.3.0" />,
};

export const Interactive: Story = {
  render: () => <SettingsModalStory initialOpen={false} />,
};
