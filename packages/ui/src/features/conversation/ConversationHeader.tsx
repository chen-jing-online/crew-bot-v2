import {
  AppWindow,
  ArrowLeft,
  Button,
  buttonVariants,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  ConfirmDialog,
  DropdownMenu,
  Ellipsis,
  Folder,
  FolderInput,
  Lock,
  MessageCirclePlus,
  Pencil,
  Pin,
  PinOff,
  Settings,
  Trash2,
  UsersRound,
} from "@crewbot/ui";
import { ProviderModelPicker } from "@crewbot/ui/components/ProviderModelPicker";
import type { AgentProfile } from "@crewbot/ui/data";
import { AgentAvatar } from "@crewbot/ui/features/agents/AgentAvatar";
import { agentAccessLockLabel } from "@crewbot/ui/features/agents/agent-access";
import { PinnedMessages, type PinnedMessagesProps } from "@crewbot/ui/features/conversation/PinnedMessages";
import { SidePanelToggle, type SidePanelToggleProps } from "@crewbot/ui/features/conversation/SidePanel";
import { useText } from "@crewbot/ui/text";
import type { ComponentProps, JSX } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";

export interface ConversationHeaderSectionOption {
  id: string;
  name: string;
}

export interface ConversationHeaderMenu {
  pinned?: boolean | undefined;
  onTogglePin?: (() => void) | undefined;
  sections?: readonly ConversationHeaderSectionOption[] | undefined;
  currentSectionId?: string | null | undefined;
  onMoveToSection?: ((sectionId: string | null) => void) | undefined;
  onDelete?: (() => void | Promise<void>) | undefined;
  onNewThread?: (() => void) | undefined;
  canStartNewThread?: boolean | undefined;
  onOpenWindow?: (() => void) | undefined;
}

export interface ConversationHeaderProps {
  agent: AgentProfile | null | undefined;
  /** The title of a chat that has no one agent, such as a channel. It shows when `agent` is missing. */
  title?: JSX.Element | undefined;
  modelPicker?: ComponentProps<typeof ProviderModelPicker> | undefined;
  /** A model, effort, provider or account chosen during the running turn. It applies from the next turn. */
  pendingModel?: ConversationHeaderPendingModel | undefined;
  onSettingsIntent: () => void;
  onOpenSettings: () => void;
  /** Set while a side thread is open: the agent's name then opens the agent's own chat, not its settings. */
  onOpenChat?: (() => void) | undefined;
  /** The pinned messages of the chat in view. Without it, the header has no pin button. */
  pinnedMessages?: PinnedMessagesProps | undefined;
  sidePanel?: SidePanelToggleProps | undefined;
  /** The thread tabs of the agent, after its name. */
  threads?: JSX.Element | undefined;
  /**
   * Set when the agent has thread tabs: the agent's name is then the first tab, for the agent's own
   * chat, and is selected while that chat is open.
   */
  titleSelected?: boolean | undefined;
  /** True on the empty home view: hides the left title/thread tab strip while keeping right controls. */
  home?: boolean | undefined;
  /** Exits the empty/new-conversation home stage back to the prior conversation or tab. */
  onReturnToConversation?: (() => void) | undefined;
  /** Optional accessible label and tooltip override for the home back button. */
  returnToConversationLabel?: string | undefined;
  /** Existing sidebar & thread actions surfaced in the header title and "..." F1 dropdown menus. */
  headerMenu?: ConversationHeaderMenu | undefined;
}

export interface ConversationHeaderPendingModel {
  /** The model, and the effort when it changes too, of the running turn. */
  running: string;
  /** The same for the next turn. */
  next: string;
}

/** The narrowest title, in em: less than this would show little more than the ellipsis. */
const AGENT_TITLE_MIN_EM = 4;

/**
 * The agent's title after its name. It gives way before every other part of the header: it gets
 * shorter, and when it is cut to less than its minimum it hides, so no empty space stays after the name.
 * The room is always measured with the title shown, so hiding it cannot change the measurement.
 */
function AgentTitle(props: { title: string }) {
  let room: HTMLSpanElement | undefined;
  let title: HTMLSpanElement | undefined;
  let schedule: (() => void) | undefined;
  // A hidden title resizes no observed part when its text changes, so a new text is measured too.
  createEffect(
    () => props.title,
    () => schedule?.(),
  );
  onSettled(() => {
    const header = room?.closest(".conversation-header");
    if (!room || !header) return;
    // The next frame measures, not the observer, because hiding the title resizes observed parts.
    let frame = 0;
    schedule = () => {
      if (frame === 0)
        frame = requestAnimationFrame(() => {
          frame = 0;
          measure();
        });
    };
    const observer = new ResizeObserver(schedule);
    const measure = () => {
      if (!room) return;
      // The thread row can mount after the title. Observing a part again has no effect.
      for (const part of header.querySelectorAll(
        ".conversation-title, .conversation-heading-group, .conversation-header-actions, .agent-threads-header",
      )) {
        observer.observe(part);
      }
      room.removeAttribute("data-hidden");
      const style = getComputedStyle(room);
      // When a style rule hides the title (folded thread tabs), the size is not known. The title then
      // stays without the mark, and the observer measures it again when the rule shows it.
      if (style.display === "none") return;
      const minimum = AGENT_TITLE_MIN_EM * (Number.parseFloat(style.fontSize) || 12);
      // A short title, such as "CEO", is narrower than the minimum. It hides only when it is also cut.
      const cut = title ? title.scrollWidth > title.clientWidth : false;
      room.toggleAttribute("data-hidden", cut && room.getBoundingClientRect().width < minimum);
    };
    observer.observe(room);
    observer.observe(header);
    measure();
    return () => {
      schedule = undefined;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  });
  return (
    <span ref={room} class="conversation-agent-title-room">
      <span ref={title} class="conversation-agent-title" dir="auto">
        {props.title}
      </span>
    </span>
  );
}

export function ConversationHeader(props: ConversationHeaderProps) {
  const { t, errorMessage } = useText();
  const titleTab = () => (props.titleSelected === undefined ? undefined : "");
  const titleSelected = () => (props.titleSelected ? "" : undefined);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);
  const hasTitleMenuActions = () => {
    const menu = props.headerMenu;
    return Boolean(menu && (menu.onTogglePin || menu.onMoveToSection || menu.onDelete) && !props.onOpenChat);
  };
  const openDeleteConfirm = () => {
    setDeleteError(null);
    setConfirmDeleteOpen(true);
  };
  const handleConfirmDelete = async () => {
    const remove = props.headerMenu?.onDelete;
    if (!remove || deleting()) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await remove();
      setConfirmDeleteOpen(false);
    } catch (error) {
      setDeleteError(errorMessage(error, t("sidebar.delete.failed")));
    } finally {
      setDeleting(false);
    }
  };
  return (
    <>
      <header class="window-drag conversation-header" data-home={props.home ? "" : undefined}>
        <Show
          when={!props.home}
          fallback={
            <Show when={props.onReturnToConversation}>
              {(onReturn) => (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  class="conversation-home-back no-drag"
                  aria-label={props.returnToConversationLabel ?? t("conversation.header.backToChat")}
                  title={props.returnToConversationLabel ?? t("conversation.header.backToChat")}
                  onClick={() => onReturn()()}
                >
                  <ArrowLeft class="conversation-home-back-icon" aria-hidden="true" />
                  <span>{t("conversation.header.backToChat")}</span>
                </Button>
              )}
            </Show>
          }
        >
          <div class="conversation-heading-group">
            <Show when={props.agent} fallback={props.title}>
              {(agent) => (
                <Show
                  when={hasTitleMenuActions()}
                  fallback={
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      class="conversation-title no-drag"
                      data-tab={titleTab()}
                      data-selected={titleSelected()}
                      aria-label={
                        props.onOpenChat ? t("conversation.header.mainChat") : t("conversation.header.settings")
                      }
                      onPointerEnter={() => props.onOpenChat || props.onSettingsIntent()}
                      onFocus={() => props.onOpenChat || props.onSettingsIntent()}
                      onClick={() => (props.onOpenChat ?? props.onOpenSettings)()}
                    >
                      <AgentAvatar agent={agent()} />
                      <h1 class="conversation-agent-heading" dir="auto">
                        <span class="conversation-agent-name">{agent().name}</span>
                        <Show when={agent().title.trim()}>{(title) => <AgentTitle title={title()} />}</Show>
                      </h1>
                    </Button>
                  }
                >
                  <DropdownMenu.Root placement="bottom-start" gutter={4}>
                    <DropdownMenu.Trigger
                      class={buttonVariants({
                        variant: "ghost",
                        size: "sm",
                        class: "conversation-title no-drag",
                      })}
                      data-tab={titleTab()}
                      data-selected={titleSelected()}
                      aria-label={t("sidebar.agentMenu.label")}
                      onPointerEnter={() => props.onSettingsIntent()}
                      onFocus={() => props.onSettingsIntent()}
                    >
                      <AgentAvatar agent={agent()} />
                      <h1 class="conversation-agent-heading" dir="auto">
                        <span class="conversation-agent-name">{agent().name}</span>
                        <Show when={agent().title.trim()}>{(title) => <AgentTitle title={title()} />}</Show>
                      </h1>
                      <ChevronDown class="conversation-title-chevron" aria-hidden="true" />
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content
                        class="ui-action-menu conversation-header-menu"
                        aria-label={t("sidebar.agentMenu.label")}
                      >
                        <Show when={props.headerMenu?.onTogglePin}>
                          {(togglePin) => (
                            <DropdownMenu.Item data-cuelume-tap="toggle" onSelect={() => togglePin()()}>
                              <Show when={props.headerMenu?.pinned} fallback={<Pin aria-hidden="true" />}>
                                <PinOff aria-hidden="true" />
                              </Show>
                              <span>{props.headerMenu?.pinned ? t("sidebar.unpin") : t("sidebar.pin")}</span>
                            </DropdownMenu.Item>
                          )}
                        </Show>
                        <Show when={props.headerMenu?.onMoveToSection}>
                          {(moveToSection) => (
                            <DropdownMenu.Sub>
                              <DropdownMenu.SubTrigger>
                                <FolderInput aria-hidden="true" />
                                <span>{t("sidebar.moveTo")}</span>
                                <ChevronRight class="ui-menu-trailing" aria-hidden="true" />
                              </DropdownMenu.SubTrigger>
                              <DropdownMenu.Portal>
                                <DropdownMenu.SubContent
                                  class="ui-action-menu conversation-header-menu"
                                  aria-label={t("sidebar.moveTo")}
                                >
                                  <For each={props.headerMenu?.sections ?? []}>
                                    {(section) => (
                                      <DropdownMenu.Item onSelect={() => moveToSection()(section.id)}>
                                        <Show
                                          when={props.headerMenu?.currentSectionId === section.id}
                                          fallback={<Folder aria-hidden="true" />}
                                        >
                                          <Check aria-hidden="true" />
                                        </Show>
                                        <span>{section.name}</span>
                                      </DropdownMenu.Item>
                                    )}
                                  </For>
                                  <DropdownMenu.Item onSelect={() => moveToSection()(null)}>
                                    <Show
                                      when={(props.headerMenu?.currentSectionId ?? null) === null}
                                      fallback={<Folder aria-hidden="true" />}
                                    >
                                      <Check aria-hidden="true" />
                                    </Show>
                                    <span>{t("sidebar.section.unassigned")}</span>
                                  </DropdownMenu.Item>
                                </DropdownMenu.SubContent>
                              </DropdownMenu.Portal>
                            </DropdownMenu.Sub>
                          )}
                        </Show>
                        <DropdownMenu.Item onSelectAfterClose={() => props.onOpenSettings()}>
                          <Pencil aria-hidden="true" />
                          <span>{t("sidebar.agentMenu.edit")}</span>
                        </DropdownMenu.Item>
                        <Show when={props.headerMenu?.onDelete}>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item class="ui-action-menu-danger" onSelectAfterClose={openDeleteConfirm}>
                            <Trash2 aria-hidden="true" />
                            <span>{t("sidebar.agentMenu.delete")}</span>
                          </DropdownMenu.Item>
                        </Show>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </Show>
              )}
            </Show>
            <Show when={props.agent && agentAccessLockLabel(props.agent, t)}>
              {(label) => (
                <span class="conversation-access-lock" role="img" aria-label={label()} title={label()}>
                  <Lock aria-hidden="true" />
                </span>
              )}
            </Show>
            <Show when={props.agent && props.pendingModel}>
              {(change) => {
                const detail = () => t("conversation.header.modelNextTurnDetail", change());
                return (
                  <span class="conversation-model-pending" role="status" title={detail()}>
                    <Clock3 aria-hidden="true" />
                    {t("conversation.header.modelNextTurn")}
                    <span class="sr-only">{detail()}</span>
                  </span>
                );
              }}
            </Show>
            {props.threads}
          </div>
        </Show>
        <div class="conversation-header-actions no-drag">
          <Show when={props.agent && props.modelPicker}>{(picker) => <ProviderModelPicker {...picker()} />}</Show>
          <Show when={!props.home && !props.agent}>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              class="header-panel-toggle no-drag"
              aria-label={t("channel.settings.title")}
              title={t("channel.settings.title")}
              onClick={() => props.onOpenSettings()}
            >
              <UsersRound aria-hidden="true" />
            </Button>
          </Show>
          <Show when={props.pinnedMessages}>{(pins) => <PinnedMessages {...pins()} />}</Show>
          <Show when={props.sidePanel && !props.sidePanel.open ? props.sidePanel : undefined}>
            {(sidePanel) => <SidePanelToggle {...sidePanel()} />}
          </Show>
          <Show when={!props.home && props.agent}>
            <DropdownMenu.Root placement="bottom-end" gutter={4}>
              <DropdownMenu.Trigger
                class={buttonVariants({
                  variant: "ghost",
                  size: "icon-sm",
                  class: "header-panel-toggle conversation-more-button no-drag",
                })}
                aria-label={t("sidebar.row.moreActions")}
                title={t("sidebar.row.moreActions")}
                onPointerEnter={() => props.onSettingsIntent()}
                onFocus={() => props.onSettingsIntent()}
              >
                <Ellipsis aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  class="ui-action-menu conversation-header-menu"
                  aria-label={t("sidebar.row.moreActions")}
                >
                  <DropdownMenu.Item onSelectAfterClose={() => props.onOpenSettings()}>
                    <Settings aria-hidden="true" />
                    <span>{t("conversation.header.settings")}</span>
                  </DropdownMenu.Item>
                  <Show when={props.headerMenu?.onNewThread}>
                    {(newThread) => (
                      <DropdownMenu.Item
                        disabled={props.headerMenu?.canStartNewThread === false}
                        onSelectAfterClose={() => newThread()()}
                      >
                        <MessageCirclePlus aria-hidden="true" />
                        <span>{t("sidebar.agentMenu.newThread")}</span>
                      </DropdownMenu.Item>
                    )}
                  </Show>
                  <Show when={props.headerMenu?.onOpenWindow}>
                    {(openWindow) => (
                      <DropdownMenu.Item onSelect={() => openWindow()()}>
                        <AppWindow aria-hidden="true" />
                        <span>{t("sidebar.agentMenu.openWindow")}</span>
                      </DropdownMenu.Item>
                    )}
                  </Show>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </Show>
        </div>
      </header>
      <Show when={confirmDeleteOpen() && props.agent}>
        {(agent) => (
          <ConfirmDialog
            open
            pending={deleting()}
            error={deleteError()}
            media={<AgentAvatar agent={agent()} style={{ width: "44px", height: "44px" }} />}
            title={t("sidebar.delete.title", { name: agent().name })}
            description={t("sidebar.delete.agentDescription")}
            confirmLabel={t("common.delete")}
            pendingLabel={t("sidebar.delete.pending")}
            onCancel={() => setConfirmDeleteOpen(false)}
            onConfirm={handleConfirmDelete}
          />
        )}
      </Show>
    </>
  );
}
