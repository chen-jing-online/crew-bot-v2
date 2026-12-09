import { agentProviderDescriptor, foreignProvider, isKnownAgentProvider } from "@crewbot/contracts/agent-providers";
import {
  agentFolderName,
  agentNextProviderAccountId,
  DEFAULT_AGENT_ACCESS,
  type DraftAttachment,
} from "@crewbot/contracts/ipc";
import {
  AudioLines,
  Bot,
  Button,
  Check,
  ChevronDown,
  ConfirmDialog,
  DropdownMenu,
  File,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe2,
  Image,
  Input,
  Monitor,
  Settings,
  ShieldCheck,
  Table2,
  toast,
  X,
} from "@crewbot/ui";
import { ProviderModelPicker } from "@crewbot/ui/components/ProviderModelPicker";
import { AgentAvatar } from "@crewbot/ui/features/agents/AgentAvatar";
import { KnowledgeMountedPills } from "@crewbot/ui/features/conversation/KnowledgeMountedPills";
import { KnowledgePickerPopover } from "@crewbot/ui/features/conversation/KnowledgePickerPopover";
import { useText } from "@crewbot/ui/text";
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { useDeveloperMode } from "../../developer-mode-preference";
import { compactComposerModelName } from "./composer-model-label";
import { useConversationViewScope } from "./conversation-scope";

interface FolderContextChip {
  label: string;
  fullPath: string;
  hasWorkspace: boolean;
}

interface ProjectContextChip {
  name: string;
  fullPath: string;
}

function AttachmentChipIcon(props: { attachment: DraftAttachment }) {
  const lowerName = () => props.attachment.name.toLowerCase();
  const isImage = () =>
    props.attachment.kind === "image" || /\.(?:png|jpe?g|gif|webp|bmp|svg|avif|ico)$/u.test(lowerName());
  const isSheet = () => /\.(?:xlsx?|csv|tsv|ods|numbers)$/u.test(lowerName());
  const isVideo = () => /\.(?:mp4|mov|webm|mkv|avi)$/u.test(lowerName());
  const isAudio = () => /\.(?:mp3|wav|m4a|ogg|flac|aac)$/u.test(lowerName());
  const isText = () =>
    props.attachment.previewKind === "text" ||
    props.attachment.previewKind === "pdf" ||
    /\.(?:pdf|txt|md|markdown|docx?|rtf|json|ya?ml|xml|html?|css|tsx?|jsx?|py|rs|go|sh)$/u.test(lowerName());

  return (
    <Switch fallback={<File aria-hidden="true" />}>
      <Match when={isImage()}>
        <Image aria-hidden="true" />
      </Match>
      <Match when={isSheet()}>
        <Table2 aria-hidden="true" />
      </Match>
      <Match when={isVideo()}>
        <Film aria-hidden="true" />
      </Match>
      <Match when={isAudio()}>
        <AudioLines aria-hidden="true" />
      </Match>
      <Match when={isText()}>
        <FileText aria-hidden="true" />
      </Match>
    </Switch>
  );
}

export function useComposerContextState(options?: { forceAgentChip?: boolean | undefined }) {
  const {
    props,
    channel,
    homeMode,
    browserTabs,
    rowDraftAttachments,
    openWebPageTab,
    openWebPageTitle,
    attachCurrentPage,
    projectFolderPath,
    knowledgePort,
    effectiveKnowledgeSelection,
  } = useConversationViewScope();
  const developerMode = useDeveloperMode();

  const showAgentChip = createMemo(() =>
    Boolean(
      (options?.forceAgentChip || (homeMode() && !props.agent)) && !channel && (props.agent || props.agents.length > 0),
    ),
  );

  const attachments = createMemo(() => rowDraftAttachments());

  const folderChip = createMemo<FolderContextChip | null>(() => {
    if (!developerMode() || channel || !props.agent) return null;
    const workspace = props.agent.workspacePath?.trim() ?? "";
    const additional = props.agent.additionalFolders ?? [];
    const primary = workspace || additional[0] || "";
    if (!primary) return null;
    const extraCount = workspace ? additional.length : Math.max(0, additional.length - 1);
    const baseName = agentFolderName(primary);
    return {
      label: extraCount > 0 ? `${baseName} +${extraCount}` : baseName,
      fullPath: primary,
      hasWorkspace: Boolean(workspace),
    };
  });

  const projectChip = createMemo<ProjectContextChip | null>(() => {
    if (developerMode() || channel) return null;
    const path = projectFolderPath();
    if (!path) return null;
    return { name: agentFolderName(path), fullPath: path };
  });

  const browserTabCount = createMemo(() => (developerMode() && !channel ? browserTabs().length : 0));

  const showAttachPageChip = createMemo(() => {
    if (channel || !openWebPageTab()) return false;
    return developerMode() ? attachCurrentPage() : true;
  });

  const remoteServerName = createMemo(() => (!channel && props.server?.kind === "remote" ? props.server.name : null));

  const hasKnowledgePills = createMemo(() => {
    if (channel || !knowledgePort()) return false;
    const selection = effectiveKnowledgeSelection();
    return selection.mode === "disabled" || selection.activeKbIds.length > 0;
  });

  const hasContext = createMemo(
    () =>
      showAgentChip() ||
      hasKnowledgePills() ||
      attachments().length > 0 ||
      folderChip() !== null ||
      projectChip() !== null ||
      browserTabCount() > 0 ||
      showAttachPageChip() ||
      Boolean(remoteServerName()?.trim()),
  );

  return {
    developerMode,
    showAgentChip,
    attachments,
    folderChip,
    projectChip,
    browserTabCount,
    showAttachPageChip,
    openWebPageTitle,
    attachCurrentPage,
    remoteServerName,
    hasContext,
  };
}

/** Dynamic context bar rendered inside the outer `.composer-tray` above the inner input card. */
export function ComposerContextBar(barProps: { forceAgentChip?: boolean | undefined }) {
  const { t } = useText();
  const {
    props,
    openSidePanelPane,
    openWorkspaceFolder,
    setActiveRightPanel,
    removeAttachment,
    voicePhase,
    editingDeliveryId,
    editingPendingSave,
    toggleAttachCurrentPage,
    chooseProjectFolder,
    clearProjectFolder,
    channel,
    knowledgePort,
    knowledgeBases,
    defaultKnowledgeBaseIds,
    effectiveKnowledgeSelection,
    removeDraftKb,
    resetDraftKnowledgeToDefault,
  } = useConversationViewScope();
  const {
    showAgentChip,
    attachments,
    folderChip,
    projectChip,
    browserTabCount,
    showAttachPageChip,
    openWebPageTitle,
    attachCurrentPage,
    remoteServerName,
    hasContext,
  } = useComposerContextState(barProps);

  const [agentMenuOpen, setAgentMenuOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");

  const removeAttachmentDisabled = () =>
    voicePhase() === "transcribing" || Boolean(editingDeliveryId() && editingPendingSave());

  const shownAgents = createMemo(() => {
    const needle = query().trim().toLocaleLowerCase();
    return needle ? props.agents.filter((agent) => agent.name.toLocaleLowerCase().includes(needle)) : props.agents;
  });

  function selectTargetAgent(agentId: string) {
    setAgentMenuOpen(false);
    setQuery("");
    if (agentId === props.agent?.id) return;
    if (props.onSelectHomeAgent) {
      props.onSelectHomeAgent(agentId);
      return;
    }
    props.onSelectAgent(agentId);
  }

  return (
    <Show when={hasContext()}>
      <div class="composer-context-bar" role="toolbar" aria-label={t("composer.tray.label")}>
        <Show when={showAgentChip()}>
          <DropdownMenu.Root
            open={agentMenuOpen()}
            onOpenChange={(open: boolean) => {
              setAgentMenuOpen(open);
              if (!open) setQuery("");
            }}
            placement="top-start"
            gutter={6}
          >
            <DropdownMenu.Trigger
              class="composer-context-item composer-context-item-agent"
              aria-label={t("chat.home.agentPicker")}
            >
              <Show when={props.agent} fallback={<Bot aria-hidden="true" />}>
                {(agent) => <AgentAvatar agent={agent()} mood="idle" motion="hover" class="composer-context-avatar" />}
              </Show>
              <span class="composer-context-label">{props.agent?.name ?? t("chat.home.agentPicker")}</span>
              <ChevronDown class="composer-context-chevron" aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="ui-action-menu agent-context-menu home-agent-menu">
                <div class="home-agent-search">
                  <Input
                    type="search"
                    value={query()}
                    placeholder={t("chat.home.agentSearch")}
                    aria-label={t("chat.home.agentSearch")}
                    onInput={(event) => setQuery(event.currentTarget.value)}
                    onKeyDown={(event) => event.stopPropagation()}
                  />
                </div>
                <For
                  each={shownAgents()}
                  keyed={(agent) => agent.id}
                  fallback={<p class="home-agent-empty">{t("chat.home.noAgentMatch")}</p>}
                >
                  {(agent) => (
                    <DropdownMenu.Item class="home-agent-item" onSelect={() => selectTargetAgent(agent().id)}>
                      <AgentAvatar agent={agent()} mood="idle" motion="hover" class="composer-context-avatar" />
                      <span class="home-agent-name">{agent().name}</span>
                      <Show when={agent().id === props.agent?.id}>
                        <Check class="ui-menu-trailing" aria-hidden="true" />
                      </Show>
                    </DropdownMenu.Item>
                  )}
                </For>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </Show>

        <Show when={!channel && knowledgePort()}>
          <KnowledgeMountedPills
            bases={knowledgeBases()}
            mode={effectiveKnowledgeSelection().mode}
            activeIds={effectiveKnowledgeSelection().activeKbIds}
            hasDefaults={defaultKnowledgeBaseIds().length > 0}
            disabled={removeAttachmentDisabled()}
            onRemove={removeDraftKb}
            onResetToDefault={resetDraftKnowledgeToDefault}
          />
        </Show>

        <For each={attachments()}>
          {(attachment) => (
            <span class="composer-context-chip composer-context-chip-file" title={attachment.name}>
              <AttachmentChipIcon attachment={attachment} />
              <span class="composer-context-label">{attachment.name}</span>
              <Button
                variant="ghost"
                type="button"
                class="composer-context-chip-remove"
                aria-label={t("composer.attachment.remove", { name: attachment.name })}
                disabled={removeAttachmentDisabled()}
                onClick={() => removeAttachment(attachment.id)}
              >
                <X aria-hidden="true" />
              </Button>
            </span>
          )}
        </For>

        <Show when={projectChip()}>
          {(project) => (
            <DropdownMenu.Root placement="top-start" gutter={6}>
              <DropdownMenu.Trigger
                class="composer-context-item"
                aria-label={t("composer.tray.project", { name: project().name })}
                title={project().fullPath}
              >
                <Folder aria-hidden="true" />
                <span class="composer-context-label">{t("composer.tray.project", { name: project().name })}</span>
                <ChevronDown class="composer-context-chevron" aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="ui-action-menu">
                  <DropdownMenu.Item onSelectAfterClose={() => void openWorkspaceFolder(project().fullPath)}>
                    <FolderOpen aria-hidden="true" />
                    <span>{t("composer.tray.openFolder")}</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelectAfterClose={() => void chooseProjectFolder(project().fullPath)}>
                    <FolderPlus aria-hidden="true" />
                    <span>{t("composer.tray.changeProject")}</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelectAfterClose={() => void clearProjectFolder()}>
                    <X aria-hidden="true" />
                    <span>{t("composer.tray.clearProject")}</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </Show>

        <Show when={folderChip()}>
          {(folder) => (
            <DropdownMenu.Root placement="top-start" gutter={6}>
              <DropdownMenu.Trigger
                class="composer-context-item"
                aria-label={t("composer.tray.folder", { name: folder().label })}
                title={folder().fullPath}
              >
                <Folder aria-hidden="true" />
                <span class="composer-context-label">{folder().label}</span>
                <Show when={folder().hasWorkspace}>
                  <span class="composer-context-tag">{t("composer.tray.workspaceTag")}</span>
                </Show>
                <ChevronDown class="composer-context-chevron" aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="ui-action-menu">
                  <Show when={folder().hasWorkspace}>
                    <DropdownMenu.Item onSelectAfterClose={() => void openWorkspaceFolder(".")}>
                      <FolderOpen aria-hidden="true" />
                      <span>{t("composer.tray.openFolder")}</span>
                    </DropdownMenu.Item>
                  </Show>
                  <DropdownMenu.Item onSelectAfterClose={() => setActiveRightPanel("settings")}>
                    <Settings aria-hidden="true" />
                    <span>{t("composer.tray.manageFolders")}</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </Show>

        <Show when={browserTabCount() > 0}>
          <Button
            variant="ghost"
            type="button"
            class="composer-context-item"
            onClick={() => openSidePanelPane("browser")}
            title={
              browserTabCount() === 1
                ? t("composer.tray.browserTab")
                : t("composer.tray.browserTabs", { count: browserTabCount() })
            }
          >
            <Globe2 aria-hidden="true" />
            <span class="composer-context-label">
              {browserTabCount() === 1
                ? t("composer.tray.browserTab")
                : t("composer.tray.browserTabs", { count: browserTabCount() })}
            </span>
          </Button>
        </Show>

        <Show when={remoteServerName()}>
          {(host) => (
            <span
              class="composer-context-item composer-context-item-static"
              title={t("composer.tray.remoteHost", { name: host() })}
            >
              <Monitor aria-hidden="true" />
              <span class="composer-context-label">{host()}</span>
            </span>
          )}
        </Show>

        <Show when={showAttachPageChip() && openWebPageTitle()}>
          {(pageTitle) => (
            <>
              <span class="composer-context-spacer" aria-hidden="true" />
              <Button
                variant="ghost"
                type="button"
                class={[
                  "composer-context-chip",
                  "composer-context-chip-web",
                  { "composer-context-chip-web-on": attachCurrentPage() },
                ]}
                aria-pressed={attachCurrentPage() ? "true" : "false"}
                aria-label={t("composer.tray.attachPageToggle", { title: pageTitle() })}
                title={t("composer.tray.attachPage", { title: pageTitle() })}
                onClick={toggleAttachCurrentPage}
              >
                <Globe2 aria-hidden="true" />
                <span class="composer-context-label">{t("composer.tray.attachPage", { title: pageTitle() })}</span>
                <span class="composer-context-toggle" aria-hidden="true" />
              </Button>
            </>
          )}
        </Show>
      </div>
    </Show>
  );
}

/** Lightweight composer trigger for the full-featured ProviderModelPicker popover. */
export function ConversationModelPicker() {
  const { t } = useText();
  const developerMode = useDeveloperMode();
  const {
    channel,
    fastMode,
    ultrafast,
    fastModeChange,
    props,
    selectAndConfirmModel,
    selectAndConfirmReasoning,
    settingsModel,
    settingsProvider,
    settingsReasoning,
  } = useConversationViewScope();

  const formatTriggerName = createMemo(() => (developerMode() ? undefined : compactComposerModelName));
  const currentForeignProvider = createMemo(() => (props.agent ? foreignProvider(props.agent.provider) : undefined));
  const currentProviderAccountId = createMemo(() =>
    props.agent ? agentNextProviderAccountId(props.agent) : undefined,
  );

  return (
    <Show when={!channel && props.agent}>
      <ProviderModelPicker
        variant="composer"
        formatTriggerName={formatTriggerName()}
        provider={settingsProvider()}
        foreignProvider={currentForeignProvider()}
        value={settingsModel()}
        reasoningEffort={settingsReasoning()}
        modelOptions={props.modelOptions}
        agentStatus={props.agentStatus}
        runtimeStatuses={props.providerRuntimeStatuses}
        customProviders={props.customProviders}
        customAgents={props.customAgents}
        onDownloadProvider={props.onDownloadProvider}
        onCancelProviderDownload={props.onCancelProviderDownload}
        onConnectProvider={props.onConnectProvider}
        canConnectProvider={props.canConnectProvider}
        onManageProviders={props.onManageProviders}
        disabledReason={t("conversation.header.modelsUnavailable")}
        accountChoice
        providerAccountId={currentProviderAccountId()}
        accountUsage={props.accountUsage}
        onChange={(model, provider, accountId, effort) =>
          void selectAndConfirmModel(model, provider, accountId, effort)
        }
        onReasoningEffortChange={(effort) => void selectAndConfirmReasoning(effort)}
        fastMode={fastMode()}
        ultrafast={ultrafast()}
        onFastModeChange={fastModeChange()}
      />
    </Show>
  );
}

/** Dynamic Auto / Ask-first permission trigger shown in the composer toolbar when supported. */
export function ComposerPermissionPicker() {
  const { t } = useText();
  const { props, channel } = useConversationViewScope();
  const [confirmAutoApprove, setConfirmAutoApprove] = createSignal(false);
  const [savingPermission, setSavingPermission] = createSignal(false);

  const showPermissionPicker = createMemo(() => {
    if (channel) return false;
    const agent = props.agent;
    if (!agent || !props.onUpdateAgentPermissions || props.agentAutoApproves === undefined) return false;
    if ((agent.access ?? DEFAULT_AGENT_ACCESS) !== "full") return false;
    if (!isKnownAgentProvider(agent.provider)) return true;
    return agentProviderDescriptor(agent.provider).approvalsInFullAccess || !props.agentAutoApproves;
  });

  async function saveAutoApprove(autoApprove: boolean): Promise<void> {
    const agent = props.agent;
    const update = props.onUpdateAgentPermissions;
    if (!agent || !update || savingPermission()) return;
    setSavingPermission(true);
    try {
      await update({ agentId: agent.id, autoApprove });
    } catch {
      toast.error(t("agentSettings.saveFailed"));
    } finally {
      setSavingPermission(false);
    }
  }

  const modeLabel = () => (props.agentAutoApproves ? t("chat.home.permissionAuto") : t("chat.home.permissionAsk"));

  return (
    <Show when={showPermissionPicker()}>
      <DropdownMenu.Root placement="top-end" gutter={6}>
        <DropdownMenu.Trigger
          class="composer-toolbar-chip composer-permission-trigger"
          aria-label={t("chat.home.permissionLabel")}
          title={t("chat.home.permissionTrigger", { mode: modeLabel() })}
          disabled={savingPermission()}
        >
          <ShieldCheck aria-hidden="true" />
          <span class="composer-toolbar-chip-label">{modeLabel()}</span>
          <ChevronDown class="composer-toolbar-chip-chevron" aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content class="ui-action-menu agent-context-menu home-permission-menu">
            <DropdownMenu.Item
              onSelectAfterClose={() => {
                if (!props.agentAutoApproves) setConfirmAutoApprove(true);
              }}
            >
              <span class="ui-menu-check" data-checked={props.agentAutoApproves ? "" : undefined} aria-hidden="true">
                <Show when={props.agentAutoApproves}>
                  <Check />
                </Show>
              </span>
              <span>{t("chat.home.permissionAuto")}</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => {
                if (props.agentAutoApproves) void saveAutoApprove(false);
              }}
            >
              <span class="ui-menu-check" data-checked={!props.agentAutoApproves ? "" : undefined} aria-hidden="true">
                <Show when={!props.agentAutoApproves}>
                  <Check />
                </Show>
              </span>
              <span>{t("chat.home.permissionAsk")}</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ConfirmDialog
        open={confirmAutoApprove()}
        tone="default"
        initialFocus="cancel"
        title={t("agentSettings.fullAccess.title")}
        description={t("agentSettings.fullAccess.noApproval")}
        cancelLabel={t("common.cancel")}
        confirmLabel={t("agentSettings.fullAccess.confirm")}
        onCancel={() => setConfirmAutoApprove(false)}
        onConfirm={() => {
          setConfirmAutoApprove(false);
          void saveAutoApprove(true);
        }}
      />
    </Show>
  );
}

/** Searchable knowledge base picker chip shown in the composer toolbar when knowledge is available. */
export function ComposerKnowledgePicker() {
  const {
    props,
    channel,
    agentReady,
    submitting,
    voicePhase,
    editingDeliveryId,
    editingPendingSave,
    knowledgePort,
    knowledgeBases,
    knowledgeLoading,
    defaultKnowledgeBaseIds,
    effectiveKnowledgeSelection,
    toggleDraftKb,
    disableDraftKnowledge,
    resetDraftKnowledgeToDefault,
  } = useConversationViewScope();

  const disabled = () =>
    !agentReady() ||
    submitting() ||
    voicePhase() === "transcribing" ||
    Boolean(editingDeliveryId() && editingPendingSave());

  return (
    <Show when={!channel && knowledgePort()}>
      <KnowledgePickerPopover
        bases={knowledgeBases()}
        loading={knowledgeLoading()}
        mode={effectiveKnowledgeSelection().mode}
        activeIds={effectiveKnowledgeSelection().activeKbIds}
        defaultIds={defaultKnowledgeBaseIds()}
        disabled={disabled()}
        onToggle={toggleDraftKb}
        onDisableForTurn={disableDraftKnowledge}
        onResetToDefault={resetDraftKnowledgeToDefault}
        onOpenWorkbench={props.onOpenKnowledgeTarget ? () => props.onOpenKnowledgeTarget?.({}) : undefined}
      />
    </Show>
  );
}
