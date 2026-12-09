import { agentProviderDescriptor, agentProviderName, foreignProvider } from "@crewbot/contracts/agent-providers";
import { INPUT_LIMITS } from "@crewbot/contracts/input-limits";
import {
  type AgentBackupModels,
  type AgentBrowserProfile,
  type AgentDefaults,
  type AgentModelChoice,
  type AgentModelId,
  type AgentPermissionLevel,
  type AgentProviderId,
  type AgentReasoningEffort,
  type AgentStatus,
  type AvatarColor,
  type AvatarHue,
  type AvatarImageInput,
  agentAutomationAllowed,
  agentBrowserProfile,
  agentComputerUseEnabled,
  agentNewChatAllowed,
  agentNextProviderAccountId,
  agentPermissionLevel,
  agentPermissionLevels,
  agentPermissionUpdate,
  agentQuickAcknowledgementEnabled,
  type BusyMessageMode,
  type ClientAgentModelOption,
  type CustomAgentSummary,
  type CustomProviderSummary,
  DEFAULT_AGENT_ACCESS,
  DEFAULT_AGENT_DEFAULTS,
  DEFAULT_BUSY_MESSAGE_MODE,
  type ProviderRuntimeStatus,
  type ServerNotificationLevel,
  type UpdateAgentAdminSettingsInput,
  type UpdateAgentInput,
  widensAgentPermission,
} from "@crewbot/contracts/ipc";
import type { KnowledgeBase } from "@crewbot/contracts/knowledge";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  ArrowLeftRight,
  Badge,
  BookOpen,
  Button,
  Checkbox,
  ConfirmDialog,
  Cpu,
  Dialog,
  ErrorReference,
  ExternalLink,
  Folder,
  IconButton,
  Info,
  Input,
  Popover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ShieldCheck,
  SlidersHorizontal,
  Spinner,
  Switch,
  UserRound,
  X,
} from "@crewbot/ui";
import { normalizeAvatarFile } from "@crewbot/ui/avatar-image";
import {
  avatarHueForColor,
  avatarSeedForFace,
  bloubAvatarProfile,
  type SupportedAvatarSilhouetteId,
} from "@crewbot/ui/bloub-avatar";
import { ProviderModelPicker } from "@crewbot/ui/components/ProviderModelPicker";
import { findModelOption } from "@crewbot/ui/components/provider-accounts";
import { ResizableTextarea } from "@crewbot/ui/components/ResizableTextarea";
import { SettingsLinkGroup } from "@crewbot/ui/components/SettingsPanel";
import type { AgentProfile } from "@crewbot/ui/data";
import { AgentAvatar, BloubAvatarPicker, randomFlatAvatarFace } from "@crewbot/ui/features/agents/AgentAvatar";
import { InstructionsLimit, instructionsTooLong } from "@crewbot/ui/features/agents/InstructionsLimit";
import {
  type BrowserProfileChoice,
  BrowserProfileSelect,
  type BrowserProfileSelectProfile,
} from "@crewbot/ui/features/browser/BrowserProfileSelect";
import { errorReference } from "@crewbot/user-errors";
import type { ExpressionId } from "@norbert_bodziony/bloub";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { useText } from "../../text";
import { BasePresetIcon } from "../knowledge/knowledge-icons";
import type { KnowledgePort } from "../knowledge/knowledge-port";
import { SERVER_NOTIFICATION_LEVEL_LABELS } from "../servers/ServerActionItems";
import { AgentDeleteHistoryDialog } from "./AgentDeleteHistoryDialog";
import { type AgentFolderCalls, AgentFoldersPage, createAgentFolders } from "./AgentFolders";
import { AgentNewChatDialog } from "./AgentNewChatDialog";
import { BackupModelsPage } from "./BackupModels";

export interface AgentRuntimeSettings {
  provider: AgentProviderId;
  model: AgentModelId;
  reasoningEffort: AgentReasoningEffort;
}

/** A model choice can also move the agent to another account of its provider. */
export type AgentRuntimeSettingsPatch =
  | (AgentRuntimeSettings & Pick<UpdateAgentInput, "providerAccountId">)
  | Pick<AgentRuntimeSettings, "reasoningEffort">;

export interface AgentSettingsPanelProps {
  agent: AgentProfile;
  runtimeSettings: AgentRuntimeSettings;
  agentStatus: AgentStatus;
  modelOptions: ClientAgentModelOption[];
  working: boolean;
  /** Unknown while a remote host has not sent it; the level then shows as if it were on. */
  autoApprove?: boolean | undefined;
  /** Writes the Permissions level. Without it, the level is read-only. */
  onUpdatePermissions?: ((input: UpdateAgentAdminSettingsInput) => Promise<void>) | undefined;
  /** Computer Use is local-only too, and no remote host administers it yet. */
  computerUseEditable?: boolean;
  /** Local scripts can be changed locally or through the host's administrator route. */
  automationEditable?: boolean;
  /** Whether the agent can start a new chat. Local-only: the Team API does not carry it. */
  newChatEditable?: boolean;
  /** Whether the agent shows its plan before a long task. Local-only: the Team API does not carry it. */
  quickAcknowledgementEditable?: boolean;
  /** Fast mode, as the model picker of the chat header shows it. */
  fastMode?: boolean | undefined;
  /** With `fastMode`, the Ultrafast tier in place of Fast. */
  ultrafast?: boolean | undefined;
  /** Without it, the model picker shows no Speed control. The picker shows it only for a model with a fast tier. */
  onFastModeChange?: ((fastMode: boolean, ultrafast: boolean) => void) | undefined;
  /** The browser profile of the agent's tabs. Left out when the host cannot change it. */
  browserProfiles?: AgentBrowserProfileOptions | undefined;
  /** The user's own notification level for the agent. Left out when the server cannot keep it. */
  notificationLevel?: AgentNotificationLevelOptions | undefined;
  /** The busy-message setting can be changed locally or through the host's administrator route. */
  busyMessageModeEditable?: boolean;
  /** Whether the busy-message default belongs to a joined server's host, not to this app. */
  busyMessageDefaultIsHost?: boolean;
  /** Backup models are local-only too: the Team API does not carry them. */
  backupModelsEditable?: boolean;
  /** The folders the agent can change besides its workspace. Local-only: the Team API does not carry them. */
  folders?: AgentFolderCalls | undefined;
  /** Default knowledge base bindings for this assistant. Absent hides the Knowledge section. */
  knowledge?: AgentKnowledgeOptions | undefined;
  /** Whether a usage limit holds this model and account now, for the backup models page. */
  usageLimited?: ((choice: AgentModelChoice) => boolean) | undefined;
  /** Whether a provider error holds this model and account now, for the backup models page. */
  providerFailed?: ((choice: AgentModelChoice) => boolean) | undefined;
  /** The app or host default an agent without its own busy-message setting follows. */
  defaultBusyMessageMode?: BusyMessageMode | undefined;
  /** The account defaults an agent without its own value follows. Absent for a remote agent. */
  agentDefaults?: AgentDefaults | undefined;
  providerRuntimeStatuses?: Partial<Record<AgentProviderId, ProviderRuntimeStatus>> | undefined;
  /** The caller supplies providers available on the selected host. */
  customProviders?: readonly CustomProviderSummary[] | undefined;
  /** The user's own ACP agents on this computer, for the model picker's Custom tab. */
  customAgents?: readonly CustomAgentSummary[] | undefined;
  onDownloadProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onCancelProviderDownload?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onConnectProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  canConnectProvider?: ((provider: AgentProviderId) => boolean) | undefined;
  /** Opens the provider settings from the model picker. */
  onManageProviders?: ((trigger: HTMLElement) => void) | undefined;
  maxWidth?: (() => number) | undefined;
  onClose: () => void;
  width?: number | undefined;
  onResize?: ((width: number) => void) | undefined;
  onResizeEnd?: ((width: number) => void) | undefined;
  initialSection?: AgentSettingsSection | undefined;
  /** Session-level provider knobs rendered inside the Model section. */
  sessionSettings?: JSX.Element | undefined;
  /** Application-owned navigation and detail surfaces, in the existing panel layout. */
  links?: JSX.Element;
  detailOpen?: boolean;
  children?: JSX.Element;
  onUpdateAgent: (agentId: string, updates: Omit<UpdateAgentInput, "agentId">) => Promise<void>;
  onUpdateRuntimeSettings: (
    agentId: string,
    settings: AgentRuntimeSettings,
    updates: AgentRuntimeSettingsPatch,
  ) => Promise<boolean>;
  onSetAgentAvatar: (agentId: string, image: AvatarImageInput | null) => Promise<void>;
  /**
   * Shows a failed save that the panel cannot show, because it closed or shows a different agent
   * before the save ended. Without it, that failure shows nowhere.
   */
  onUnshownSaveError?: ((message: string) => void) | undefined;
  /**
   * Starts a new chat with the agent after the user confirms. The agent forgets the messages before
   * it and keeps its setup. Left out when the host cannot do it.
   */
  onStartNewChat?: (() => Promise<void>) | undefined;
  /**
   * Deletes the messages of the agent's own chat after the user confirms, and the agent forgets them.
   * Left out when the host cannot do it.
   */
  onDeleteHistory?: (() => Promise<void>) | undefined;
}

export interface AgentBrowserProfileOptions {
  /** The named profiles of the computer that runs the agent. Undefined while they load. */
  profiles: readonly BrowserProfileSelectProfile[] | undefined;
  /**
   * The agent's choice, as its host gives it. The summary of an agent on a joined server does not
   * carry it; absent, the panel reads it from the agent.
   */
  current?: AgentBrowserProfile | undefined;
  /** Saves the choice. The host closes the agent's open tabs. */
  onChange: (agentId: string, profile: AgentBrowserProfile) => Promise<void>;
  /** Makes a named profile and returns its id. */
  onCreate: (name: string) => Promise<string>;
  /** Opens the profiles in the settings of the computer that runs the agent. */
  onManage: (trigger: HTMLElement) => void;
}

export interface AgentNotificationLevelOptions {
  /** The level that the user chose for the agent. Null follows the server level. */
  current: ServerNotificationLevel | null;
  /** The level of the server. It applies while `current` is null. */
  serverLevel: ServerNotificationLevel;
  /** Opens the notification settings, the one place where the user changes the level. */
  onOpen: (trigger: HTMLElement) => void;
}

export interface AgentKnowledgeOptions {
  port: KnowledgePort;
  onOpenWorkbench?: (() => void) | undefined;
  onChanged?: (() => void) | undefined;
}

function browserProfileChoice(profile: AgentBrowserProfile): BrowserProfileChoice {
  return profile.kind === "profile" ? profile.profileId : profile.kind;
}

function choiceBrowserProfile(choice: BrowserProfileChoice): AgentBrowserProfile {
  return choice === "shared" || choice === "agent" ? { kind: choice } : { kind: "profile", profileId: choice };
}

const INSTRUCTIONS_SAVE_DELAY_MS = 400;

export type AgentSettingsSection =
  | "general"
  | "model"
  | "knowledge"
  | "permissions"
  | "folders"
  | "backup-models"
  | "advanced";

export const RETAINED_AGENT_SETTINGS_KEYS: readonly AppTextKey[] = [
  "agentSettings.backToDetails",
  "agentSettings.closeDetails",
  "agentSettings.backToSettings",
  "agentSettings.groups.brain",
  "agentSettings.groups.rules",
  "agentSettings.label",
  "agentSettings.title",
];

/** The three free-text fields of the panel, each with a flag for edits made since the last save. */
interface AgentTextFields {
  description: string;
  name: string;
  title: string;
}

interface AvatarEditor {
  hue: AvatarHue | null;
  color: AvatarColor | null;
  pickerOpen: boolean;
  seed: string;
  uploadBusy: boolean;
}

/**
 * Everything the panel is editing for the agent it currently shows. `fields` and `dirty` stay
 * parallel records so the props sync can write every field the user has not touched; `runtime` is
 * one record because the three settings are sent, and rolled back, together.
 */
interface AgentSettingsDraft {
  avatar: AvatarEditor;
  dirty: Record<keyof AgentTextFields, boolean>;
  fields: AgentTextFields;
  permission: AgentPermissionLevel;
  computerUse: boolean;
  allowAutomation: boolean;
  allowNewChat: boolean;
  quickAcknowledgement: boolean;
  browserProfile: BrowserProfileChoice;
  /** `default` follows the app setting. */
  busyMessage: BusyMessageChoice;
  /** Null asks first, with no saved order. */
  backupModels: AgentBackupModels | null;
  /** A level that gives the agent more freedom waits here for the confirmation. */
  confirmingPermission: AgentPermissionLevel | null;
  runtime: AgentRuntimeSettings;
  saveError: string | null;
  /** The code of the failure behind `saveError`. */
  saveErrorReference: string | null;
}

interface TextSaveRequest {
  agentId: string;
  draftValue: string;
  field: keyof AgentTextFields;
  storedValue: string;
}

export default function AgentSettingsPanel(props: AgentSettingsPanelProps) {
  const { t, errorMessage } = useText();
  const agentDefaults = () => props.agentDefaults ?? DEFAULT_AGENT_DEFAULTS;
  const [newChatOpen, setNewChatOpen] = createSignal(false);
  const [deleteHistoryOpen, setDeleteHistoryOpen] = createSignal(false);
  const [draft, setDraft] = createStore<AgentSettingsDraft>({
    avatar: {
      hue: null,
      color: null,
      pickerOpen: false,
      seed: "agent",
      uploadBusy: false,
    },
    dirty: { description: false, name: false, title: false },
    fields: { description: "", name: "", title: "" },
    permission: untrack(() => currentPermission()),
    computerUse: true,
    allowAutomation: false,
    allowNewChat: false,
    quickAcknowledgement: false,
    browserProfile: "shared",
    busyMessage: "default",
    backupModels: null,
    confirmingPermission: null,
    runtime: untrack(() => ({ ...props.runtimeSettings })),
    saveError: null,
    saveErrorReference: null,
  });
  const avatarUrl = () => props.agent.avatarUrl ?? null;
  const [section, setSection] = createSignal<AgentSettingsSection>(untrack(() => props.initialSection ?? "general"));
  const navItems = createMemo(() => {
    const items: { id: AgentSettingsSection; label: string }[] = [
      { id: "general", label: t("agentSettings.dialog.navGeneral") },
      { id: "model", label: t("agentSettings.dialog.navModel") },
    ];
    if (props.knowledge) items.push({ id: "knowledge", label: t("knowledgeChat.agentSettings.nav") });
    items.push({ id: "permissions", label: t("agentSettings.permissions.title") });
    if (props.folders) items.push({ id: "folders", label: t("agentSettings.folders.title") });
    if (props.backupModelsEditable) items.push({ id: "backup-models", label: t("agentSettings.backupModels.title") });
    items.push({ id: "advanced", label: t("agentSettings.advanced.title") });
    return items;
  });

  function navIcon(id: AgentSettingsSection): JSX.Element {
    switch (id) {
      case "general":
        return <UserRound aria-hidden="true" />;
      case "model":
        return <Cpu aria-hidden="true" />;
      case "knowledge":
        return <BookOpen aria-hidden="true" />;
      case "permissions":
        return <ShieldCheck aria-hidden="true" />;
      case "folders":
        return <Folder aria-hidden="true" />;
      case "backup-models":
        return <ArrowLeftRight aria-hidden="true" />;
      case "advanced":
        return <SlidersHorizontal aria-hidden="true" />;
    }
  }

  const [knowledgeBases, setKnowledgeBases] = createSignal<KnowledgeBase[]>([]);
  const [boundKbIds, setBoundKbIds] = createSignal<string[]>([]);
  const [knowledgeLoading, setKnowledgeLoading] = createSignal(false);
  const [knowledgeSaving, setKnowledgeSaving] = createSignal(false);
  const knowledgeCheckboxPrefix = createUniqueId();
  let knowledgeLoadRequest = 0;

  createEffect(
    () => ({ port: props.knowledge?.port, agentId: props.agent.id, active: section() === "knowledge" }),
    ({ port, agentId, active }) => {
      if (!port || !active) return;
      const request = ++knowledgeLoadRequest;
      setKnowledgeLoading(true);
      const readBotKbs = port.getBotKbs ? port.getBotKbs(agentId) : Promise.resolve([]);
      void Promise.all([port.listBases(), readBotKbs])
        .then(([bases, bindings]) => {
          if (request !== knowledgeLoadRequest || disposed) return;
          setKnowledgeBases(bases);
          setBoundKbIds(bindings.map((entry) => entry.kbId));
        })
        .catch((error) => {
          if (request !== knowledgeLoadRequest || disposed) return;
          setSaveError(errorMessage(error, t("knowledgeChat.agentSettings.saveFailed")), error);
        })
        .finally(() => {
          if (request === knowledgeLoadRequest && !disposed) setKnowledgeLoading(false);
        });
      return () => {
        knowledgeLoadRequest += 1;
      };
    },
  );

  async function toggleAgentKnowledgeBase(kbId: string): Promise<void> {
    const knowledge = props.knowledge;
    const setBotKbs = knowledge?.port.setBotKbs;
    if (!knowledge || !setBotKbs || knowledge.port.canManage === false || knowledgeSaving()) return;
    const agentId = props.agent.id;
    const previous = boundKbIds();
    const next = previous.includes(kbId) ? previous.filter((id) => id !== kbId) : [...previous, kbId];
    setBoundKbIds(next);
    setKnowledgeSaving(true);
    setSaveError(null);
    try {
      const saved = await setBotKbs({ botId: agentId, kbIds: next });
      if (!disposed && props.agent.id === agentId) {
        setBoundKbIds(saved.map((entry) => entry.kbId));
        knowledge.onChanged?.();
      }
    } catch (error) {
      if (!disposed && props.agent.id === agentId) {
        setBoundKbIds(previous);
        setSaveError(errorMessage(error, t("knowledgeChat.agentSettings.saveFailed")), error);
      }
    } finally {
      if (!disposed) setKnowledgeSaving(false);
    }
  }

  function backupModelsSummary(): string {
    const saved = draft.backupModels;
    const mode = t(
      saved?.automatic ? "agentSettings.backupModels.valueAutomatic" : "agentSettings.backupModels.valueAsk",
    );
    const count = saved?.order.length ?? 0;
    return count > 0 ? t("agentSettings.backupModels.valueCount", { mode, count }) : mode;
  }

  function folderSource() {
    const calls = props.folders;
    return calls ? { agentId: props.agent.id, agentName: props.agent.name, calls } : undefined;
  }
  const agentFolders = createAgentFolders(folderSource);
  // Each activity of the agent gives a new agent object, so the list loads again only when the
  // agent, its saved or excluded folders or the page change. The page opening reads which folders
  // are gone.
  const folderLoadKey = createMemo(() =>
    props.folders
      ? [
          props.agent.id,
          section() === "folders",
          ...(props.agent.additionalFolders ?? []),
          "",
          ...(props.agent.excludedFolders ?? []),
        ].join("\n")
      : "",
  );
  createEffect(
    () => {
      folderLoadKey();
      return untrack(folderSource);
    },
    (source) => agentFolders.load(source),
  );

  /**
   * The access label when the agent can change all files: the folders then do not apply. They still
   * apply to a provider whose own file tools reach only its folders.
   */
  function wideAccess(): string | null {
    const provider = knownProvider();
    if (provider !== undefined && agentProviderDescriptor(provider).foldersInFullAccess) return null;
    return draft.permission === "workspace" ? null : t(ACCESS_LABEL[draft.permission]);
  }

  function workspaceEnforcementNote(provider: AgentProviderId): string {
    switch (agentProviderDescriptor(provider).workspaceEnforcement) {
      case "tool-sandbox":
        return t("agentSettings.runtime.workspaceEnforcedClaude");
      case "command-sandbox":
        return t("agentSettings.runtime.workspaceEnforcedCommand");
      case "confined-process":
        return t("agentSettings.runtime.workspaceEnforcedProcess", { provider: agentProviderName(provider) });
    }
  }

  function currentPermission(): AgentPermissionLevel {
    return agentPermissionLevel({
      access: props.agent.access ?? DEFAULT_AGENT_ACCESS,
      autoApprove: props.autoApprove ?? true,
    });
  }

  /** Leaving the workspace warns about reach; reaching Full access warns that the agent stops asking. */
  function widenDescription(): string {
    const reach = draft.permission === "workspace" ? `${t("agentSettings.fullAccess.description")} ` : "";
    return draft.confirmingPermission === "ask"
      ? `${reach}${t("agentSettings.runtime.askNote")}`
      : `${reach}${t("agentSettings.fullAccess.noApproval")}`;
  }

  /** The message under the form: every save path clears it first and reports its failure through it. */
  function setSaveError(message: string | null, cause?: unknown): void {
    setDraft((state) => {
      state.saveError = message;
      state.saveErrorReference = message === null || cause === undefined ? null : errorReference(cause);
    });
  }

  /** The agent's provider when this build does not know it: its runtime rows cannot change. */
  const agentForeignProvider = () => foreignProvider(props.agent.provider);
  /** The provider whose capabilities apply. A foreign agent leaves `draft.runtime.provider` stale. */
  const knownProvider = () => (agentForeignProvider() === undefined ? draft.runtime.provider : undefined);
  /** The flat BloubBot profile resolved from the saved seed, hue, and color. */
  const avatarFace = createMemo(() => bloubAvatarProfile(draft.avatar.seed, draft.avatar.hue, draft.avatar.color));
  /** The seed an agent starts with: its id. */
  const avatarResetSeed = () => props.agent.id;
  const automaticColorSelected = () => draft.avatar.hue === null && draft.avatar.color === null;
  let avatarPickerRoot: HTMLDivElement | undefined;
  let avatarEditorEl: HTMLElement | undefined;
  let editAvatarButton: HTMLButtonElement | undefined;
  let avatarFileInput: HTMLInputElement | undefined;
  let lastSignature: string | undefined;
  let lastAgentId: string | undefined;
  // Instructions save while the field remains focused. One queue also keeps blur, panel-close and
  // agent-change saves ordered, so an older completion cannot declare a newer draft clean.
  let instructionsSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let activeTextSave: TextSaveRequest | null = null;
  let disposed = false;
  const pendingTextSaves = new Map<string, TextSaveRequest>();

  createEffect(
    () => {
      const agent = props.agent;
      const runtimeSettings = props.runtimeSettings;
      const browserProfile = browserProfileChoice(props.browserProfiles?.current ?? agentBrowserProfile(agent));
      return {
        agent,
        runtimeSettings,
        browserProfile,
        signature: [
          agent.id,
          agent.name,
          agent.title,
          agent.description,
          currentPermission(),
          String(agentComputerUseEnabled(agent)),
          String(agentAutomationAllowed(agent, agentDefaults())),
          String(agentNewChatAllowed(agent, agentDefaults())),
          String(agentQuickAcknowledgementEnabled(agent, agentDefaults())),
          browserProfile,
          agent.busyMessageMode ?? "default",
          JSON.stringify(agent.backupModels ?? null),
          runtimeSettings.provider,
          runtimeSettings.model,
          runtimeSettings.reasoningEffort,
          agent.avatarSeed,
          String(agent.avatarHue),
          agent.avatarColor ?? "",
        ].join("\u0000"),
      };
    },
    ({ agent, runtimeSettings, browserProfile, signature }) =>
      untrack(() => {
        if (signature === lastSignature) return;
        const agentChanged = agent.id !== lastAgentId;
        if (agentChanged && lastAgentId) flushDirtyTextFields(lastAgentId);
        // A field the user has edited keeps its draft, unless this is a different agent, whose values
        // replace the panel wholesale. Read before the write, so a fresh agent clears the flags here.
        const keep = {
          description: !agentChanged && draft.dirty.description,
          name: !agentChanged && draft.dirty.name,
          title: !agentChanged && draft.dirty.title,
        };
        lastSignature = signature;
        lastAgentId = agent.id;
        if (agentChanged) {
          setSection(untrack(() => props.initialSection ?? "general"));
        }
        setDraft((state) => {
          if (agentChanged) {
            state.dirty.description = false;
            state.dirty.name = false;
            state.dirty.title = false;
          }
          if (!keep.name) state.fields.name = agent.name;
          if (!keep.title) state.fields.title = agent.title;
          if (!keep.description) state.fields.description = agent.description;
          state.permission = currentPermission();
          state.computerUse = agentComputerUseEnabled(agent);
          state.allowAutomation = agentAutomationAllowed(agent, agentDefaults());
          state.allowNewChat = agentNewChatAllowed(agent, agentDefaults());
          state.quickAcknowledgement = agentQuickAcknowledgementEnabled(agent, agentDefaults());
          state.browserProfile = browserProfile;
          state.busyMessage = agent.busyMessageMode ?? "default";
          state.backupModels = agent.backupModels ?? null;
          if (agentChanged) state.confirmingPermission = null;
          state.runtime.provider = runtimeSettings.provider;
          state.runtime.model = runtimeSettings.model;
          state.runtime.reasoningEffort = runtimeSettings.reasoningEffort;
          state.avatar.seed = agent.avatarSeed;
          state.avatar.hue = agent.avatarHue;
          state.avatar.color = agent.avatarColor ?? null;
          if (agentChanged) state.avatar.pickerOpen = false;
        });
      }),
  );

  onSettled(() => {
    const closeAvatarPicker = (event: PointerEvent) => {
      if (!draft.avatar.pickerOpen) return;
      if (
        event.target instanceof Node &&
        (avatarPickerRoot?.contains(event.target) || avatarEditorEl?.contains(event.target))
      ) {
        return;
      }
      setDraft((state) => {
        state.avatar.pickerOpen = false;
      });
    };
    window.addEventListener("pointerdown", closeAvatarPicker);
    return () => window.removeEventListener("pointerdown", closeAvatarPicker);
  });

  onCleanup(() => {
    // First, so the saves below do not read `props.agent`: the parent's <Show> that holds it is
    // already closed and throws on the read, which lost an edit closed with Escape (#6205).
    disposed = true;
    if (lastAgentId) flushDirtyTextFields(lastAgentId);
  });

  async function saveAgentPatch(
    updates: Omit<UpdateAgentInput, "agentId">,
    agentId = props.agent.id,
  ): Promise<boolean> {
    if (!disposed && props.agent.id === agentId) setSaveError(null);
    try {
      await props.onUpdateAgent(agentId, updates);
      return true;
    } catch (error) {
      reportSaveError(agentId, error);
      return false;
    }
  }

  /** Shows a failed save under the form, or outside the panel when the form shows something else now. */
  function reportSaveError(agentId: string, error: unknown, fallback = t("agentSettings.saveFailed")): void {
    const message = errorMessage(error, fallback);
    if (!disposed && props.agent.id === agentId) setSaveError(message, error);
    else props.onUnshownSaveError?.(message);
  }

  function textSaveRequest(
    field: keyof AgentTextFields,
    agentId: string,
    draftValue = draft.fields[field],
  ): TextSaveRequest {
    return {
      agentId,
      draftValue,
      field,
      storedValue:
        field === "name"
          ? draftValue.trim() || t("agent.setup.nameFallback")
          : field === "title"
            ? draftValue.trim()
            : draftValue,
    };
  }

  function textSaveKey(request: TextSaveRequest): string {
    return `${request.agentId}\u0000${request.field}`;
  }

  function textSavePatch(request: TextSaveRequest): Omit<UpdateAgentInput, "agentId"> {
    switch (request.field) {
      case "name":
        return { name: request.storedValue };
      case "title":
        return { title: request.storedValue };
      case "description":
        return { description: request.storedValue };
    }
  }

  function queueTextSave(request: TextSaveRequest): void {
    // Instructions over the limit stay in the field, unsaved, until the user shortens them.
    if (request.field === "description" && instructionsTooLong(request.storedValue)) return;
    if (
      activeTextSave?.agentId === request.agentId &&
      activeTextSave.field === request.field &&
      activeTextSave.draftValue === request.draftValue
    ) {
      return;
    }
    pendingTextSaves.set(textSaveKey(request), request);
    void drainTextSaves();
  }

  async function drainTextSaves(): Promise<void> {
    if (activeTextSave) return;
    const entry = pendingTextSaves.entries().next().value;
    if (!entry) return;
    const [key, request] = entry;
    pendingTextSaves.delete(key);
    activeTextSave = request;
    const saved = await saveAgentPatch(textSavePatch(request), request.agentId);
    if (
      !disposed &&
      saved &&
      props.agent.id === request.agentId &&
      draft.fields[request.field] === request.draftValue
    ) {
      setDraft((state) => {
        state.dirty[request.field] = false;
      });
    }
    activeTextSave = null;
    if (pendingTextSaves.size > 0) void drainTextSaves();
  }

  function cancelInstructionsSaveTimer(): void {
    if (instructionsSaveTimer === undefined) return;
    clearTimeout(instructionsSaveTimer);
    instructionsSaveTimer = undefined;
  }

  function scheduleInstructionsSave(value: string): void {
    cancelInstructionsSaveTimer();
    const request = textSaveRequest("description", props.agent.id, value);
    instructionsSaveTimer = setTimeout(() => {
      instructionsSaveTimer = undefined;
      queueTextSave(request);
    }, INSTRUCTIONS_SAVE_DELAY_MS);
  }

  function flushDirtyTextFields(agentId: string): void {
    cancelInstructionsSaveTimer();
    for (const field of ["name", "title", "description"] as const) {
      if (draft.dirty[field]) queueTextSave(textSaveRequest(field, agentId));
    }
  }

  async function saveRuntimeSettings(
    settings: AgentRuntimeSettings,
    updates: AgentRuntimeSettingsPatch,
    agentId = props.agent.id,
  ): Promise<boolean> {
    setSaveError(null);
    try {
      const saved = await props.onUpdateRuntimeSettings(agentId, settings, updates);
      if (!saved && props.agent.id === agentId) setSaveError(t("agentSettings.saveFailed"));
      return saved;
    } catch (error) {
      reportSaveError(agentId, error);
      return false;
    }
  }

  // The blur that a closing panel causes comes after its cleanup, which saved the field already.
  function saveName(): void {
    if (disposed) return;
    const value = draft.fields.name.trim() || t("agent.setup.nameFallback");
    setDraft((state) => {
      state.fields.name = value;
    });
    queueTextSave(textSaveRequest("name", props.agent.id));
  }

  function saveTitle(): void {
    if (disposed) return;
    const value = draft.fields.title.trim();
    setDraft((state) => {
      state.fields.title = value;
    });
    queueTextSave(textSaveRequest("title", props.agent.id));
  }

  function saveDescription(): void {
    if (disposed) return;
    cancelInstructionsSaveTimer();
    queueTextSave(textSaveRequest("description", props.agent.id));
  }

  async function setCustomAvatar(image: AvatarImageInput | null): Promise<boolean> {
    if (draft.avatar.uploadBusy) return false;
    setDraft((state) => {
      state.avatar.uploadBusy = true;
      state.saveError = null;
    });
    const agentId = props.agent.id;
    try {
      await props.onSetAgentAvatar(agentId, image);
      return true;
    } catch (error) {
      reportSaveError(agentId, error, t("agentSettings.avatar.saveFailed"));
      return false;
    } finally {
      setDraft((state) => {
        state.avatar.uploadBusy = false;
      });
    }
  }

  async function uploadAgentAvatar(file: File | undefined): Promise<void> {
    if (!file) return;
    setDraft((state) => {
      state.avatar.uploadBusy = true;
      state.saveError = null;
    });
    const agentId = props.agent.id;
    try {
      const image = await normalizeAvatarFile(file);
      await props.onSetAgentAvatar(agentId, image);
    } catch (error) {
      reportSaveError(agentId, error, t("agentSettings.avatar.processFailed"));
    } finally {
      setDraft((state) => {
        state.avatar.uploadBusy = false;
      });
      if (avatarFileInput) avatarFileInput.value = "";
    }
  }

  /** Saves a generated face and preserves the visible color if changing eyes shifts the auto hue. */
  async function selectGeneratedAvatar(seed: string, currentColor: string): Promise<void> {
    const seedColor = bloubAvatarProfile(seed, null).color;
    let hue: AvatarHue | null | undefined;
    if (automaticColorSelected() && seedColor !== currentColor) hue = avatarHueForColor(currentColor) ?? undefined;
    else if (
      seed === props.agent.id &&
      draft.avatar.color === null &&
      draft.avatar.hue === avatarHueForColor(seedColor)
    ) {
      hue = null;
    }
    if (avatarUrl() && !(await setCustomAvatar(null))) return;
    setDraft((state) => {
      state.avatar.seed = seed;
      if (hue !== undefined) state.avatar.hue = hue;
    });
    await saveAgentPatch(hue === undefined ? { avatarSeed: seed } : { avatarSeed: seed, avatarHue: hue });
  }

  /** Updates the flat BloubBot shape or expression while keeping the other dimension intact. */
  async function selectAvatarFace(change: {
    shape?: SupportedAvatarSilhouetteId;
    expression?: ExpressionId;
  }): Promise<void> {
    const current = avatarFace();
    const face = { shape: change.shape ?? current.shape, expression: change.expression ?? current.expression };
    const seed = avatarSeedForFace(props.agent.id, face, "flat");
    await selectGeneratedAvatar(seed, current.color);
  }

  async function selectAvatarColor(hue: AvatarHue | null, color: AvatarColor | null): Promise<void> {
    if (avatarUrl() && !(await setCustomAvatar(null))) return;
    setDraft((state) => {
      state.avatar.hue = hue;
      state.avatar.color = color;
    });
    await saveAgentPatch({ avatarHue: hue, avatarColor: color });
  }

  async function selectModel(
    nextModel: AgentModelId,
    nextProvider: AgentProviderId,
    accountId: string | null | undefined,
    preferredEffort?: AgentReasoningEffort,
  ): Promise<void> {
    const option = findModelOption(props.modelOptions, props.agentStatus.providers, nextProvider, nextModel);
    if (!option) return;
    // A plain copy, not `snapshot`: a snapshot of an unmodified subtree is the store's own object,
    // which the write below would mutate, leaving nothing to roll back to.
    const previous: AgentRuntimeSettings = {
      model: draft.runtime.model,
      provider: draft.runtime.provider,
      reasoningEffort: draft.runtime.reasoningEffort,
    };
    const agentId = props.agent.id;
    // An effort chosen on the model's tab before the model, else the agent's effort when the model has it.
    const preferred = preferredEffort ?? previous.reasoningEffort;
    const settings: AgentRuntimeSettings = {
      model: nextModel,
      provider: nextProvider,
      reasoningEffort: option.supportedReasoningEfforts.includes(preferred) ? preferred : option.defaultReasoningEffort,
    };
    setDraft((state) => {
      state.runtime.provider = settings.provider;
      state.runtime.model = settings.model;
      state.runtime.reasoningEffort = settings.reasoningEffort;
    });
    const updates = accountId === undefined ? settings : { ...settings, providerAccountId: accountId };
    if (await saveRuntimeSettings(settings, updates, agentId)) return;
    // Roll back only what this call wrote: another agent, or a later pick, owns the panel now.
    if (props.agent.id !== agentId || !sameRuntimeSettings(draft.runtime, settings)) return;
    setDraft((state) => {
      state.runtime.provider = previous.provider;
      state.runtime.model = previous.model;
      state.runtime.reasoningEffort = previous.reasoningEffort;
    });
  }

  async function selectReasoning(nextReasoning: AgentReasoningEffort): Promise<void> {
    const agentId = props.agent.id;
    const previousReasoning = draft.runtime.reasoningEffort;
    const settings: AgentRuntimeSettings = {
      model: draft.runtime.model,
      provider: draft.runtime.provider,
      reasoningEffort: nextReasoning,
    };
    setDraft((state) => {
      state.runtime.reasoningEffort = nextReasoning;
    });
    if (await saveRuntimeSettings(settings, { reasoningEffort: nextReasoning }, agentId)) return;
    if (props.agent.id === agentId && sameRuntimeSettings(draft.runtime, settings)) {
      setDraft((state) => {
        state.runtime.reasoningEffort = previousReasoning;
      });
    }
  }

  async function savePermission(next: AgentPermissionLevel): Promise<void> {
    const agentId = props.agent.id;
    const update = props.onUpdatePermissions;
    if (!update) return;
    const previous = draft.permission;
    setSaveError(null);
    setDraft((state) => {
      state.permission = next;
    });
    try {
      await update(agentPermissionUpdate(agentId, next));
    } catch (error) {
      if (disposed || props.agent.id !== agentId) return;
      setSaveError(errorMessage(error, t("agentSettings.saveFailed")), error);
      if (draft.permission === next) {
        setDraft((state) => {
          state.permission = previous;
        });
      }
    }
  }

  /** "Server default (All activity)" while the agent follows the server, else the level of the agent. */
  const notificationLevelLabel = (options: AgentNotificationLevelOptions) =>
    options.current === null
      ? t("agentSettings.notificationLevel.server", { level: t(SERVER_NOTIFICATION_LEVEL_LABELS[options.serverLevel]) })
      : t(SERVER_NOTIFICATION_LEVEL_LABELS[options.current]);

  async function saveBusyMessage(next: BusyMessageChoice): Promise<void> {
    const agentId = props.agent.id;
    const previous = draft.busyMessage;
    setDraft((state) => {
      state.busyMessage = next;
    });
    if (await saveAgentPatch({ busyMessageMode: next === "default" ? null : next }, agentId)) return;
    if (!disposed && props.agent.id === agentId && draft.busyMessage === next) {
      setDraft((state) => {
        state.busyMessage = previous;
      });
    }
  }

  /** The store wraps the saved value in a proxy, so a newer save is told apart by its number. */
  let backupModelsSave = 0;
  async function saveBackupModels(next: AgentBackupModels | null): Promise<void> {
    const agentId = props.agent.id;
    const previous = draft.backupModels;
    const save = ++backupModelsSave;
    setDraft((state) => {
      state.backupModels = next;
    });
    if (await saveAgentPatch({ backupModels: next }, agentId)) return;
    if (!disposed && props.agent.id === agentId && backupModelsSave === save) {
      setDraft((state) => {
        state.backupModels = previous;
      });
    }
  }

  /** The agent's own model: the one it went back to, while a usage limit holds it on a backup. */
  const ownModel = (): AgentModelChoice =>
    props.agent.usageLimitReturn ?? {
      provider: draft.runtime.provider,
      model: draft.runtime.model,
      ...(props.agent.providerAccountId ? { providerAccountId: props.agent.providerAccountId } : {}),
    };
  const ownModelName = () => {
    const own = ownModel();
    return findModelOption(props.modelOptions, props.agentStatus.providers, own.provider, own.model)?.name ?? own.model;
  };

  const defaultBusyMessageMode = () => props.defaultBusyMessageMode ?? DEFAULT_BUSY_MESSAGE_MODE;
  const defaultBusyMessageLabels = () =>
    props.busyMessageDefaultIsHost ? HOST_DEFAULT_BUSY_MESSAGE_LABEL : APP_DEFAULT_BUSY_MESSAGE_LABEL;
  const busyMessageLabel = (choice: BusyMessageChoice) =>
    t(choice === "default" ? defaultBusyMessageLabels()[defaultBusyMessageMode()] : BUSY_MESSAGE_LABEL[choice]);
  const steerUnsupported = () => {
    const provider = knownProvider();
    return (
      provider !== undefined &&
      (draft.busyMessage === "default" ? defaultBusyMessageMode() : draft.busyMessage) === "steer" &&
      agentProviderDescriptor(provider).steer !== "native"
    );
  };

  async function saveComputerUse(next: boolean): Promise<void> {
    const agentId = props.agent.id;
    setDraft((state) => {
      state.computerUse = next;
    });
    if (await saveAgentPatch({ computerUse: next }, agentId)) return;
    if (!disposed && props.agent.id === agentId && draft.computerUse === next) {
      setDraft((state) => {
        state.computerUse = !next;
      });
    }
  }

  async function saveAllowAutomation(next: boolean): Promise<void> {
    const agentId = props.agent.id;
    setDraft((state) => {
      state.allowAutomation = next;
    });
    if (await saveAgentPatch({ allowAutomation: next }, agentId)) return;
    if (!disposed && props.agent.id === agentId && draft.allowAutomation === next) {
      setDraft((state) => {
        state.allowAutomation = !next;
      });
    }
  }

  async function saveAllowNewChat(next: boolean): Promise<void> {
    const agentId = props.agent.id;
    setDraft((state) => {
      state.allowNewChat = next;
    });
    if (await saveAgentPatch({ allowNewChat: next }, agentId)) return;
    if (!disposed && props.agent.id === agentId && draft.allowNewChat === next) {
      setDraft((state) => {
        state.allowNewChat = !next;
      });
    }
  }

  async function saveQuickAcknowledgement(next: boolean): Promise<void> {
    const agentId = props.agent.id;
    setDraft((state) => {
      state.quickAcknowledgement = next;
    });
    if (await saveAgentPatch({ quickAcknowledgement: next }, agentId)) return;
    if (!disposed && props.agent.id === agentId && draft.quickAcknowledgement === next) {
      setDraft((state) => {
        state.quickAcknowledgement = !next;
      });
    }
  }

  async function saveBrowserProfile(options: AgentBrowserProfileOptions, next: BrowserProfileChoice): Promise<void> {
    const agentId = props.agent.id;
    const previous = draft.browserProfile;
    setDraft((state) => {
      state.browserProfile = next;
    });
    setSaveError(null);
    try {
      await options.onChange(agentId, choiceBrowserProfile(next));
    } catch (error) {
      if (disposed || props.agent.id !== agentId) return;
      setSaveError(errorMessage(error, t("agentSettings.saveFailed")), error);
      if (draft.browserProfile === next)
        setDraft((state) => {
          state.browserProfile = previous;
        });
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && draft.confirmingPermission === null && !newChatOpen() && !deleteHistoryOpen()) {
          props.onClose();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="agent-settings-dialog-overlay">
          <Dialog.Content
            as="section"
            class="agent-settings-dialog"
            aria-labelledby="agent-settings-dialog-title"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
            }}
            onInteractOutside={(event) => {
              const target = event.detail.originalEvent.target;
              if (target instanceof Node && avatarEditorEl?.contains(target)) event.preventDefault();
            }}
          >
            <header class="agent-settings-dialog-header">
              <Dialog.Title id="agent-settings-dialog-title" class="agent-settings-dialog-title">
                {t("agentSettings.dialog.title", { name: props.agent.name })}
              </Dialog.Title>
              <IconButton
                type="button"
                variant="ghost"
                size="icon-sm"
                class="agent-settings-dialog-close"
                label={t("common.close")}
                onClick={() => props.onClose()}
              >
                <X aria-hidden="true" />
              </IconButton>
            </header>

            <div class="agent-settings-dialog-body">
              <nav class="agent-settings-dialog-nav" aria-label={t("agentSettings.label")}>
                <For each={navItems()}>
                  {(item) => (
                    <Button
                      type="button"
                      variant="ghost"
                      class={["agent-settings-dialog-nav-item", { "is-active": section() === item.id }]}
                      aria-current={section() === item.id ? "page" : undefined}
                      onClick={() => setSection(item.id)}
                    >
                      {navIcon(item.id)}
                      <span>{item.label}</span>
                    </Button>
                  )}
                </For>
              </nav>

              <div class="agent-settings-dialog-content">
                <Show
                  when={!props.detailOpen}
                  fallback={<div class="agent-settings-detail-slot">{props.children}</div>}
                >
                  <div class="agent-settings-page">
                    <Show when={section() === "general"}>
                      <h2 class="agent-settings-section-heading">{t("agentSettings.dialog.navGeneral")}</h2>
                      <div class="agent-settings-d0-rows">
                        <div class="agent-settings-d0-row">
                          <div class="agent-settings-d0-copy">
                            <span class="agent-settings-d0-label">{t("agentSettings.dialog.avatarTitle")}</span>
                            <span class="agent-settings-d0-desc">{t("agentSettings.dialog.avatarDescription")}</span>
                          </div>
                          <div ref={(element) => (avatarPickerRoot = element)} class="agent-settings-avatar-control">
                            <Popover.Root
                              open={draft.avatar.pickerOpen}
                              placement="bottom-end"
                              gutter={8}
                              onOpenChange={(open) =>
                                setDraft((state) => {
                                  state.avatar.pickerOpen = open;
                                })
                              }
                            >
                              <Popover.Trigger
                                class="agent-settings-avatar"
                                aria-label={t("agentSettings.avatar.edit")}
                              >
                                <AgentAvatar
                                  seed={draft.avatar.seed}
                                  hue={draft.avatar.hue}
                                  color={draft.avatar.color}
                                  url={avatarUrl()}
                                  motion="always"
                                />
                              </Popover.Trigger>
                              <Popover.Portal>
                                <Popover.Content
                                  ref={(element) => (avatarEditorEl = element)}
                                  data-kb-top-layer=""
                                  class="avatar-editor"
                                  aria-hidden={draft.avatar.pickerOpen ? undefined : "true"}
                                  onFocusOutside={(event) => event.preventDefault()}
                                  onInteractOutside={(event) => {
                                    const target = event.detail.originalEvent.target;
                                    if (target instanceof Node && editAvatarButton?.contains(target)) {
                                      event.preventDefault();
                                    }
                                  }}
                                >
                                  <Popover.Title class="sr-only">{t("agentSettings.avatar.editor")}</Popover.Title>
                                  <Input
                                    ref={(element) => (avatarFileInput = element)}
                                    class="sr-only"
                                    type="file"
                                    aria-label={t("agentSettings.avatar.attachFiles")}
                                    accept="image/png,image/jpeg,image/gif,image/webp"
                                    onChange={(event) => void uploadAgentAvatar(event.currentTarget.files?.[0])}
                                  />
                                  <div class="avatar-editor-heading">
                                    <span>{t("agentSettings.avatar.image")}</span>
                                    <div class="avatar-editor-actions">
                                      <Show when={avatarUrl()}>
                                        <Button
                                          variant="outline"
                                          type="button"
                                          disabled={draft.avatar.uploadBusy}
                                          onClick={() => void setCustomAvatar(null)}
                                        >
                                          {t("common.remove")}
                                        </Button>
                                      </Show>
                                    </div>
                                  </div>
                                  <Button
                                    variant="ghost"
                                    type="button"
                                    class={[
                                      "avatar-image-upload",
                                      { "avatar-image-upload-active": Boolean(avatarUrl()) },
                                    ]}
                                    disabled={draft.avatar.uploadBusy}
                                    onClick={() => avatarFileInput?.click()}
                                  >
                                    <span class="avatar-image-upload-preview">
                                      <Show
                                        when={avatarUrl()}
                                        fallback={
                                          <svg aria-hidden="true" viewBox="0 0 24 24">
                                            <path d="M12 5v14M5 12h14" />
                                          </svg>
                                        }
                                      >
                                        <AgentAvatar
                                          seed={draft.avatar.seed}
                                          hue={draft.avatar.hue}
                                          color={draft.avatar.color}
                                          url={avatarUrl()}
                                        />
                                      </Show>
                                    </span>
                                    <span>
                                      <strong>
                                        {avatarUrl()
                                          ? t("agentSettings.avatar.replaceImage")
                                          : t("agentSettings.avatar.uploadImage")}
                                      </strong>
                                      <small>{t("agentSettings.avatar.imageHint")}</small>
                                    </span>
                                  </Button>
                                  <div class="avatar-editor-divider" />
                                  <BloubAvatarPicker
                                    seed={draft.avatar.seed}
                                    hue={draft.avatar.hue}
                                    color={draft.avatar.color}
                                    hasCustomImage={Boolean(avatarUrl())}
                                    canReset={draft.avatar.seed !== avatarResetSeed()}
                                    disabled={draft.avatar.uploadBusy}
                                    onSelectShape={(shape) => void selectAvatarFace({ shape })}
                                    onSelectExpression={(expression) => void selectAvatarFace({ expression })}
                                    onSelectColor={(hue, color) => void selectAvatarColor(hue, color)}
                                    onReset={() => void selectGeneratedAvatar(avatarResetSeed(), avatarFace().color)}
                                    onRandom={() => void selectAvatarFace(randomFlatAvatarFace(avatarFace()))}
                                  />
                                </Popover.Content>
                              </Popover.Portal>
                            </Popover.Root>
                            <Button
                              ref={(element) => (editAvatarButton = element)}
                              variant="outline"
                              type="button"
                              size="xs"
                              aria-expanded={draft.avatar.pickerOpen ? "true" : "false"}
                              onClick={() =>
                                setDraft((state) => {
                                  state.avatar.pickerOpen = !state.avatar.pickerOpen;
                                })
                              }
                            >
                              {t("agentSettings.avatar.edit")}
                            </Button>
                          </div>
                        </div>

                        <div class="agent-settings-d0-row">
                          <div class="agent-settings-d0-copy">
                            <span class="agent-settings-d0-label">{t("agentSettings.name")}</span>
                            <span class="agent-settings-d0-desc">{t("agentSettings.dialog.nameDescription")}</span>
                          </div>
                          <div class="agent-settings-d0-field">
                            <Input
                              class="agent-settings-field-input"
                              value={draft.fields.name}
                              aria-label={t("agentSettings.nameLabel")}
                              maxlength={INPUT_LIMITS.agentName}
                              onValueChange={(value) =>
                                setDraft((state) => {
                                  state.fields.name = value;
                                  state.dirty.name = true;
                                })
                              }
                              onBlur={saveName}
                            />
                          </div>
                        </div>

                        <div class="agent-settings-d0-row">
                          <div class="agent-settings-d0-copy">
                            <span class="agent-settings-d0-label">{t("agentSettings.agentTitle")}</span>
                            <span class="agent-settings-d0-desc">{t("agentSettings.dialog.titleDescription")}</span>
                          </div>
                          <div class="agent-settings-d0-field">
                            <Input
                              class="agent-settings-field-input"
                              value={draft.fields.title}
                              aria-label={t("agentSettings.agentTitleLabel")}
                              placeholder={t("agentSettings.agentTitlePlaceholder")}
                              maxlength={INPUT_LIMITS.agentTitle}
                              onValueChange={(value) =>
                                setDraft((state) => {
                                  state.fields.title = value;
                                  state.dirty.title = true;
                                })
                              }
                              onBlur={saveTitle}
                            />
                          </div>
                        </div>

                        <div class="agent-settings-d0-row is-stacked">
                          <div class="agent-settings-d0-copy">
                            <span class="agent-settings-d0-label">{t("agentSettings.description")}</span>
                            <span class="agent-settings-d0-desc">{t("agentSettings.dialog.descriptionHint")}</span>
                          </div>
                          <ResizableTextarea
                            class="settings-instructions-input settings-description-input agent-settings-field-input"
                            rows="3"
                            value={draft.fields.description}
                            aria-label={t("agentSettings.descriptionLabel")}
                            resizeLabel={t("agentSettings.descriptionResize")}
                            placeholder={t("agentSettings.descriptionPlaceholder")}
                            invalid={instructionsTooLong(draft.fields.description)}
                            onValueChange={(value) => {
                              setDraft((state) => {
                                state.fields.description = value;
                                state.dirty.description = true;
                              });
                              scheduleInstructionsSave(value);
                            }}
                            onBlur={saveDescription}
                          />
                          <InstructionsLimit text={draft.fields.description} tooLong="agent.description.tooLong" />
                        </div>

                        <Show when={props.notificationLevel}>
                          {(options) => (
                            <div class="agent-settings-d0-row">
                              <div class="agent-settings-d0-copy">
                                <span class="agent-settings-d0-label">
                                  {t("agentSettings.notificationLevel.title")}
                                </span>
                                <span class="agent-settings-d0-desc">{t("agentSettings.notificationLevel.note")}</span>
                              </div>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={(event) => options().onOpen(event.currentTarget)}
                              >
                                {notificationLevelLabel(options())}
                              </Button>
                            </div>
                          )}
                        </Show>
                      </div>
                    </Show>

                    <Show when={section() === "model"}>
                      <h2 class="agent-settings-section-heading">{t("agentSettings.dialog.navModel")}</h2>
                      <div class="agent-settings-d0-rows">
                        <div class="agent-settings-d0-row is-stacked">
                          <div class="agent-settings-d0-copy">
                            <span class="agent-settings-d0-label">{t("agentSettings.runtime.model")}</span>
                          </div>
                          <div class="agent-settings-runtime-rows">
                            <ProviderModelPicker
                              variant="field"
                              matchAnchorWidth
                              ariaLabel={t("agentSettings.runtime.model")}
                              provider={draft.runtime.provider}
                              foreignProvider={agentForeignProvider()}
                              value={draft.runtime.model}
                              agentStatus={props.agentStatus}
                              modelOptions={props.modelOptions}
                              runtimeStatuses={props.providerRuntimeStatuses}
                              customProviders={props.customProviders}
                              customAgents={props.customAgents}
                              onDownloadProvider={props.onDownloadProvider}
                              onCancelProviderDownload={props.onCancelProviderDownload}
                              onConnectProvider={props.onConnectProvider}
                              canConnectProvider={props.canConnectProvider}
                              onManageProviders={props.onManageProviders}
                              disabledReason={t("agentSettings.runtime.modelUnavailable")}
                              accountChoice
                              providerAccountId={agentNextProviderAccountId(props.agent)}
                              onChange={(nextModel, provider, accountId, effort) =>
                                void selectModel(nextModel, provider, accountId, effort)
                              }
                              reasoningEffort={draft.runtime.reasoningEffort}
                              onReasoningEffortChange={(effort) => {
                                if (effort !== draft.runtime.reasoningEffort) void selectReasoning(effort);
                              }}
                              fastMode={props.fastMode}
                              ultrafast={props.ultrafast}
                              onFastModeChange={props.onFastModeChange}
                            />
                          </div>
                        </div>
                        {props.sessionSettings}
                      </div>
                    </Show>

                    <Show when={section() === "permissions"}>
                      <h2 class="agent-settings-section-heading">{t("agentSettings.permissions.title")}</h2>
                      <div class="agent-settings-d0-rows">
                        <Show when={props.onUpdatePermissions}>
                          <div class="agent-settings-d0-row is-stacked">
                            <div class="agent-settings-d0-row-main">
                              <div class="agent-settings-d0-copy">
                                <span class="agent-settings-d0-label">{t("agentSettings.runtime.access")}</span>
                                <span class="agent-settings-d0-desc">
                                  <Show
                                    when={draft.permission === "workspace"}
                                    fallback={
                                      <>
                                        {t("agentSettings.runtime.fullAccessNote")}{" "}
                                        {draft.permission === "ask"
                                          ? t("agentSettings.runtime.askNote")
                                          : t("agentSettings.runtime.fullNote")}
                                      </>
                                    }
                                  >
                                    {t("agentSettings.runtime.workspaceNote")}{" "}
                                    {agentForeignProvider() === undefined
                                      ? workspaceEnforcementNote(draft.runtime.provider)
                                      : null}{" "}
                                    {t("agentSettings.runtime.workspaceUnlimited")}
                                  </Show>
                                </span>
                              </div>
                              <Select<AgentPermissionLevel>
                                class="agent-settings-runtime-select agent-settings-d0-select"
                                options={[...agentPermissionLevels(knownProvider(), currentPermission())]}
                                value={draft.permission}
                                onChange={(next) => {
                                  if (!next || next === draft.permission) return;
                                  if (widensAgentPermission(draft.permission, next)) {
                                    setDraft((state) => {
                                      state.confirmingPermission = next;
                                    });
                                  } else void savePermission(next);
                                }}
                                itemComponent={(item) => (
                                  <SelectItem item={item.item}>{t(ACCESS_LABEL[item.item.rawValue])}</SelectItem>
                                )}
                              >
                                <SelectTrigger
                                  class="agent-settings-runtime-row agent-settings-d0-select-trigger"
                                  aria-label={t("agentSettings.runtime.accessLabel")}
                                >
                                  <SelectValue<AgentPermissionLevel>>
                                    {(state) => t(ACCESS_LABEL[state.selectedOption() ?? draft.permission])}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectContent />
                              </Select>
                            </div>
                          </div>
                        </Show>
                        <Show when={props.computerUseEditable}>
                          <div class="agent-settings-d0-row">
                            <div class="agent-settings-d0-copy">
                              <span class="agent-settings-d0-label">{t("agentSettings.computerUse.title")}</span>
                              <span class="agent-settings-d0-desc">{t("agentSettings.computerUse.description")}</span>
                            </div>
                            <Switch
                              size="sm"
                              aria-label={t("agentSettings.computerUse.title")}
                              checked={draft.computerUse}
                              onChange={(next) => void saveComputerUse(next)}
                            />
                          </div>
                        </Show>
                        <Show when={props.automationEditable}>
                          <div class="agent-settings-d0-row">
                            <div class="agent-settings-d0-copy">
                              <span class="agent-settings-d0-label">{t("agentSettings.automation.title")}</span>
                              <span class="agent-settings-d0-desc">{t("agentSettings.automation.description")}</span>
                            </div>
                            <Switch
                              size="sm"
                              aria-label={t("agentSettings.automation.title")}
                              checked={draft.allowAutomation}
                              onChange={(next) => void saveAllowAutomation(next)}
                            />
                          </div>
                        </Show>
                      </div>
                    </Show>

                    <Show when={section() === "folders" && props.folders}>
                      <h2 class="agent-settings-section-heading">{t("agentSettings.folders.title")}</h2>
                      <AgentFoldersPage
                        folders={agentFolders}
                        agentName={props.agent.name}
                        wideAccess={wideAccess()}
                        workspaceAccess={t(ACCESS_LABEL.workspace)}
                        showExclusions={draft.permission === "workspace" || wideAccess() !== null}
                        onChangeAccess={() => setSection("permissions")}
                      />
                    </Show>

                    <Show when={section() === "backup-models" && props.backupModelsEditable}>
                      <div class="agent-settings-section-header">
                        <h2 class="agent-settings-section-heading">{t("agentSettings.backupModels.title")}</h2>
                        <span class="agent-settings-section-summary">{backupModelsSummary()}</span>
                      </div>
                      <BackupModelsPage
                        agentName={props.agent.name}
                        own={ownModel()}
                        ownModel={ownModelName()}
                        value={draft.backupModels}
                        source={{
                          modelOptions: props.modelOptions,
                          providers: props.agentStatus.providers,
                          limited: props.usageLimited,
                          failed: props.providerFailed,
                        }}
                        onChange={(next) => void saveBackupModels(next)}
                      />
                    </Show>

                    <Show when={section() === "advanced"}>
                      <h2 class="agent-settings-section-heading">{t("agentSettings.advanced.title")}</h2>
                      <div class="agent-settings-d0-rows">
                        <Show when={props.busyMessageModeEditable}>
                          <div class="agent-settings-d0-row is-stacked">
                            <div class="agent-settings-d0-row-main">
                              <div class="agent-settings-d0-copy">
                                <span class="agent-settings-d0-label">{t("agentSettings.runtime.busyMessage")}</span>
                                <Show when={steerUnsupported()}>
                                  <span class="agent-settings-d0-desc">
                                    {t("agentSettings.busyMessage.steerUnsupported", {
                                      provider: agentProviderName(draft.runtime.provider),
                                    })}
                                  </span>
                                </Show>
                              </div>
                              <Select<BusyMessageChoice>
                                class="agent-settings-runtime-select agent-settings-d0-select"
                                options={[...BUSY_MESSAGE_CHOICES]}
                                value={draft.busyMessage}
                                onChange={(next) => {
                                  if (!next || next === draft.busyMessage) return;
                                  void saveBusyMessage(next);
                                }}
                                itemComponent={(item) => (
                                  <SelectItem item={item.item}>{busyMessageLabel(item.item.rawValue)}</SelectItem>
                                )}
                              >
                                <SelectTrigger
                                  class="agent-settings-runtime-row agent-settings-d0-select-trigger"
                                  aria-label={t("agentSettings.runtime.busyMessageLabel")}
                                >
                                  <SelectValue<BusyMessageChoice>>
                                    {(state) => busyMessageLabel(state.selectedOption() ?? "default")}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectContent />
                              </Select>
                            </div>
                          </div>
                        </Show>

                        <Show when={props.browserProfiles}>
                          {(options) => (
                            <>
                              <SettingsLinkGroup inset class="agent-settings-runtime-rows">
                                <BrowserProfileSelect
                                  value={draft.browserProfile}
                                  profiles={options().profiles}
                                  onChange={(next) => void saveBrowserProfile(options(), next)}
                                  onCreate={options().onCreate}
                                />
                              </SettingsLinkGroup>
                              <div class="agent-settings-d0-row">
                                <div class="agent-settings-d0-copy">
                                  <span class="agent-settings-d0-label">
                                    {t("agentSettings.browserProfile.manageTitle")}
                                  </span>
                                  <span class="agent-settings-d0-desc">
                                    {t("agentSettings.browserProfile.manageDescription")}
                                  </span>
                                </div>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  type="button"
                                  onClick={(event) => options().onManage(event.currentTarget)}
                                >
                                  {t("agentSettings.browserProfile.manage")}
                                </Button>
                              </div>
                            </>
                          )}
                        </Show>

                        <div class="agent-settings-d0-row">
                          <div class="agent-settings-d0-copy">
                            <span class="agent-settings-d0-label">{t("agentSettings.runtime.workingDirectory")}</span>
                            <span class="agent-settings-d0-desc agent-settings-d0-path">
                              {props.agent.workspacePath
                                ? breakablePath(props.agent.workspacePath)
                                : t("agentSettings.runtime.notAvailable")}
                            </span>
                          </div>
                        </div>

                        <Show when={props.newChatEditable}>
                          <div class="agent-settings-d0-row">
                            <div class="agent-settings-d0-copy">
                              <span class="agent-settings-d0-label">{t("agentSettings.agentNewChat.title")}</span>
                              <span class="agent-settings-d0-desc">{t("agentSettings.agentNewChat.description")}</span>
                            </div>
                            <Switch
                              size="sm"
                              aria-label={t("agentSettings.agentNewChat.title")}
                              checked={draft.allowNewChat}
                              onChange={(next) => void saveAllowNewChat(next)}
                            />
                          </div>
                        </Show>

                        <Show when={props.quickAcknowledgementEditable}>
                          <div class="agent-settings-d0-row">
                            <div class="agent-settings-d0-copy">
                              <span class="agent-settings-d0-label">
                                {t("agentSettings.quickAcknowledgement.title")}
                              </span>
                              <span class="agent-settings-d0-desc">
                                {t("agentSettings.quickAcknowledgement.description")}
                              </span>
                            </div>
                            <Switch
                              size="sm"
                              aria-label={t("agentSettings.quickAcknowledgement.title")}
                              checked={draft.quickAcknowledgement}
                              onChange={(next) => void saveQuickAcknowledgement(next)}
                            />
                          </div>
                        </Show>
                      </div>

                      <Show when={props.links}>
                        <div class="agent-settings-d0-links">{props.links}</div>
                      </Show>

                      <Show when={props.onStartNewChat || props.onDeleteHistory}>
                        <h3 class="agent-settings-subsection-heading">{t("agentSettings.dialog.historySection")}</h3>
                        <div class="agent-settings-d0-rows">
                          <Show when={props.onStartNewChat}>
                            <div class="agent-settings-d0-row">
                              <div class="agent-settings-d0-copy">
                                <span class="agent-settings-d0-label">{t("agentSettings.newChat.title")}</span>
                                <span class="agent-settings-d0-desc">{t("agentSettings.newChat.description")}</span>
                              </div>
                              <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                aria-label={t("agentSettings.newChat.confirm")}
                                aria-haspopup="dialog"
                                disabled={props.working}
                                onClick={() => setNewChatOpen(true)}
                              >
                                {t("agentSettings.newChat.button")}
                              </Button>
                            </div>
                          </Show>
                          <Show when={props.onDeleteHistory}>
                            <div class="agent-settings-d0-row">
                              <div class="agent-settings-d0-copy">
                                <span class="agent-settings-d0-label">{t("agentSettings.deleteHistory.title")}</span>
                                <span class="agent-settings-d0-desc">
                                  {t("agentSettings.deleteHistory.description")}
                                </span>
                              </div>
                              <Button
                                variant="destructive"
                                size="sm"
                                type="button"
                                aria-label={t("agentSettings.deleteHistory.confirm")}
                                aria-haspopup="dialog"
                                disabled={props.working}
                                onClick={() => setDeleteHistoryOpen(true)}
                              >
                                {t("agentSettings.deleteHistory.button")}
                              </Button>
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </Show>

                    <Show when={section() === "knowledge" && props.knowledge}>
                      {(knowledge) => {
                        const readOnly = () => knowledge().port.canManage === false;
                        const boundSet = () => new Set(boundKbIds());
                        return (
                          <>
                            <h2 class="agent-settings-section-heading">{t("knowledgeChat.agentSettings.title")}</h2>
                            <div class="kb-agent-settings-header">
                              <p class="kb-agent-settings-desc">{t("knowledgeChat.agentSettings.description")}</p>
                              <Show when={knowledge().onOpenWorkbench}>
                                {(openWorkbench) => (
                                  <Button
                                    variant="outline"
                                    size="xs"
                                    type="button"
                                    class="kb-agent-settings-open-btn"
                                    onClick={() => {
                                      props.onClose();
                                      openWorkbench()();
                                    }}
                                  >
                                    <ExternalLink aria-hidden="true" />
                                    <span>{t("knowledgeChat.agentSettings.openWorkbench")}</span>
                                  </Button>
                                )}
                              </Show>
                            </div>
                            <Show when={readOnly()}>
                              <Alert tone="neutral" report={false} class="kb-agent-settings-notice">
                                <AlertIcon>
                                  <Info aria-hidden="true" />
                                </AlertIcon>
                                <AlertContent>
                                  <AlertDescription>{t("knowledgeChat.agentSettings.readOnlyNotice")}</AlertDescription>
                                </AlertContent>
                              </Alert>
                            </Show>
                            <Show
                              when={!knowledgeLoading()}
                              fallback={
                                <div class="kb-agent-settings-empty" role="status">
                                  <Spinner size="sm" label={t("knowledgeChat.agentSettings.loading")} />
                                  <span>{t("knowledgeChat.agentSettings.loading")}</span>
                                </div>
                              }
                            >
                              <Show
                                when={knowledgeBases().length > 0}
                                fallback={
                                  <div class="kb-agent-settings-empty">
                                    <span>{t("knowledgeChat.agentSettings.empty")}</span>
                                  </div>
                                }
                              >
                                <div class="kb-agent-settings-list" aria-busy={knowledgeSaving() ? "true" : undefined}>
                                  <For each={knowledgeBases()}>
                                    {(base) => {
                                      const checked = () => base.defaultOpen || boundSet().has(base.id);
                                      const disabled = () => readOnly() || base.defaultOpen || knowledgeSaving();
                                      const checkboxId = `${knowledgeCheckboxPrefix}-${base.id}`;
                                      return (
                                        <label
                                          for={checkboxId}
                                          class={[
                                            "kb-agent-settings-row",
                                            {
                                              "kb-agent-settings-row-active": checked(),
                                              "kb-agent-settings-row-readonly": disabled(),
                                            },
                                          ]}
                                        >
                                          <Checkbox
                                            id={checkboxId}
                                            checked={checked()}
                                            disabled={disabled()}
                                            aria-label={base.name}
                                            onChange={() => void toggleAgentKnowledgeBase(base.id)}
                                          />
                                          <BasePresetIcon
                                            name={base.iconName}
                                            iconUrl={base.iconUrl}
                                            size="sm"
                                            class="kb-agent-settings-row-icon"
                                          />
                                          <span class="kb-agent-settings-row-copy">
                                            <span class="kb-agent-settings-row-name" dir="auto">
                                              {base.name}
                                            </span>
                                            <span class="kb-agent-settings-row-meta">
                                              {t("knowledgeChat.picker.docCount", { count: base.docCount })}
                                            </span>
                                          </span>
                                          <Show when={base.defaultOpen}>
                                            <Badge variant="outline" class="kb-agent-settings-default-badge">
                                              {t("knowledgeChat.agentSettings.defaultOpenHint")}
                                            </Badge>
                                          </Show>
                                        </label>
                                      );
                                    }}
                                  </For>
                                </div>
                              </Show>
                            </Show>
                          </>
                        );
                      }}
                    </Show>

                    <Show when={draft.saveError}>
                      {(message) => (
                        <p class="agent-settings-save-error" role="alert">
                          {message()}
                          <ErrorReference reference={draft.saveErrorReference} />
                        </p>
                      )}
                    </Show>
                  </div>
                </Show>
              </div>
            </div>

            <Show when={!props.detailOpen}>{props.children}</Show>

            <Show when={props.onStartNewChat}>
              {(start) => (
                <AgentNewChatDialog
                  agent={props.agent}
                  open={newChatOpen()}
                  onClose={() => setNewChatOpen(false)}
                  start={() => start()()}
                />
              )}
            </Show>
            <Show when={props.onDeleteHistory}>
              {(remove) => (
                <AgentDeleteHistoryDialog
                  agent={props.agent}
                  open={deleteHistoryOpen()}
                  onClose={() => setDeleteHistoryOpen(false)}
                  remove={() => remove()()}
                />
              )}
            </Show>
            <ConfirmDialog
              open={draft.confirmingPermission !== null}
              tone="default"
              initialFocus="cancel"
              title={t(
                draft.confirmingPermission === "ask"
                  ? "agentSettings.fullAccess.askTitle"
                  : "agentSettings.fullAccess.title",
              )}
              description={widenDescription()}
              cancelLabel={t("common.cancel")}
              confirmLabel={t(
                draft.confirmingPermission === "ask"
                  ? "agentSettings.fullAccess.askConfirm"
                  : "agentSettings.fullAccess.confirm",
              )}
              onCancel={() =>
                setDraft((state) => {
                  state.confirmingPermission = null;
                })
              }
              onConfirm={() => {
                const next = draft.confirmingPermission;
                setDraft((state) => {
                  state.confirmingPermission = null;
                });
                if (next) void savePermission(next);
              }}
            />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Lets a long path wrap after a slash instead of inside a folder name. */
export function breakablePath(path: string) {
  return path.split("/").map((part, index) =>
    index === 0 ? (
      part
    ) : (
      <>
        /<wbr />
        {part}
      </>
    ),
  );
}

/** True when the panel still shows exactly the settings a save was issued for. */
function sameRuntimeSettings(current: AgentRuntimeSettings, settings: AgentRuntimeSettings): boolean {
  return (
    current.provider === settings.provider &&
    current.model === settings.model &&
    current.reasoningEffort === settings.reasoningEffort
  );
}

const BUSY_MESSAGE_CHOICES = ["default", "queue", "steer"] as const;
type BusyMessageChoice = (typeof BUSY_MESSAGE_CHOICES)[number];

const BUSY_MESSAGE_LABEL = {
  queue: "agentSettings.busyMessage.queue",
  steer: "agentSettings.busyMessage.steer",
} as const satisfies Record<BusyMessageMode, AppTextKey>;

const APP_DEFAULT_BUSY_MESSAGE_LABEL = {
  queue: "agentSettings.busyMessage.appDefaultQueue",
  steer: "agentSettings.busyMessage.appDefaultSteer",
} as const satisfies Record<BusyMessageMode, AppTextKey>;

const HOST_DEFAULT_BUSY_MESSAGE_LABEL = {
  queue: "agentSettings.busyMessage.hostDefaultQueue",
  steer: "agentSettings.busyMessage.hostDefaultSteer",
} as const satisfies Record<BusyMessageMode, AppTextKey>;

const ACCESS_LABEL = {
  workspace: "agentSettings.access.workspace",
  ask: "agentSettings.access.ask",
  full: "agentSettings.access.full",
} as const satisfies Record<AgentPermissionLevel, AppTextKey>;
