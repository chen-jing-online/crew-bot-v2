/**
 * One agent in a section or pinned list: 52px row with 32px avatar, name + 1-line preview,
 * relative time or working spinner on top-right, unread dot on bottom-right, and hover "..." menu.
 */

import {
  AppWindow,
  buttonVariants,
  Clock3,
  ContextMenu,
  DropdownMenu,
  Ellipsis,
  LoaderCircle,
  Lock,
} from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { agentAccessLockLabel } from "../agents/agent-access";
import { SidebarAgentContextMenu, SidebarAgentDropdownMenu } from "./SidebarAgentContextMenu";
import { SidebarWaitChip, SidebarWaitTooltip } from "./SidebarAgentIndicator";
import { sidebarAgentStateLabel, sidebarMessageTime, sidebarUsageResetTime } from "./sidebar-filtering";
import { useSidebarScope } from "./sidebar-scope";

/**
 * `waiting` is set by the "Needs you" and "Unread" groups. `userHidden` is set by "Hidden".
 * `pinned` is set by `SidebarPinnedGroup` so the menu offers "Unpin" and suppresses nested drag.
 */
export function SidebarAgentRow(rowProps: {
  agent: AgentProfile;
  waiting?: boolean;
  userHidden?: boolean;
  pinned?: boolean;
  ariaLabelOverride?: string;
}) {
  const {
    dragOffset,
    draggedChatId,
    endChatDragging,
    chatsDraggable,
    props,
    sidebarClickIsSuppressed,
    startChatDragging,
    userHiddenSince,
  } = useSidebarScope();
  const { t, format } = useText();
  const title = () => rowProps.agent.title.trim();
  const lockLabel = () => agentAccessLockLabel(rowProps.agent, t);
  const accessLabel = () => (lockLabel() ? `. ${lockLabel()}` : "");
  const inWindow = () => props.windowAgentIds?.has(rowProps.agent.id) ?? false;
  const windowLabel = () => (inWindow() ? `. ${t("sidebar.agentMenu.inWindow")}` : "");
  /** A host without `agent-hidden-work` stops a hidden agent, so its row shows the date and no state. */
  const paused = () => rowProps.userHidden === true && props.userHiddenAgentsWork !== true;
  /** A row of "Needs you" can be a hidden agent. Its menu then has the restore item. */
  const hiddenByUser = () => userHiddenSince(rowProps.agent.id) !== undefined;
  const state = () => (paused() ? undefined : props.agentStates[rowProps.agent.id]);
  const unread = () => Boolean(props.unreadAgentIds?.has(rowProps.agent.id)) || state()?.kind === "responded";
  const working = () => state()?.kind === "working";
  const hiddenDetail = () => {
    const since = paused() ? userHiddenSince(rowProps.agent.id) : undefined;
    return since
      ? t("sidebar.hidden.since", { date: format.date(new Date(since), { month: "short", day: "numeric" }) })
      : "";
  };
  const mood = () => (paused() ? "asleep" : (props.agentMoods[rowProps.agent.id] ?? "idle"));
  const hiddenLabel = () => (hiddenByUser() ? `${t("sidebar.hidden.title")}. ` : "");
  const draggable = () =>
    !rowProps.pinned && chatsDraggable() && !props.compact && !rowProps.waiting && !rowProps.userHidden;
  const wait = () => {
    const current = state();
    return rowProps.waiting && current?.kind === "waiting" ? current : undefined;
  };
  const detail = () => hiddenDetail() || wait()?.detail || rowProps.agent.preview;
  const labelDetail = () => (wait()?.detail ? "" : `. ${hiddenLabel()}${detail()}`);
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [moreOpen, setMoreOpen] = createSignal(false);
  const limit = () => {
    const current = state();
    return current?.kind === "limited" ? current : undefined;
  };
  const stateLabel = () => {
    const current = state();
    return current?.kind === "routine" || current?.kind === "waiting" || current?.kind === "limited"
      ? sidebarAgentStateLabel(current, t, format)
      : "";
  };
  const routineLabel = () => (state()?.kind === "routine" || limit() ? stateLabel() : "");
  const defaultAriaLabel = () =>
    `${rowProps.agent.name}${title() ? `, ${title()}` : ""}${accessLabel()}${windowLabel()}${labelDetail()}${stateLabel() ? `. ${stateLabel()}` : ""}`;

  const row = (): JSX.Element => (
    <div class="sidebar-row-wrap" data-menu-open={moreOpen() ? "" : undefined}>
      <ContextMenu.Root modal={false} onOpenChange={setMenuOpen}>
        <ContextMenu.Trigger
          as="button"
          type="button"
          class={[
            buttonVariants({ variant: "ghost" }),
            "agent-row",
            {
              "agent-row-active": props.activeAgentId === rowProps.agent.id,
              "sidebar-agent-row-dragging": draggedChatId() === rowProps.agent.id,
            },
          ]}
          aria-label={rowProps.ariaLabelOverride ?? defaultAriaLabel()}
          title={routineLabel() || undefined}
          aria-pressed={props.activeAgentId === rowProps.agent.id ? "true" : "false"}
          data-unread={unread() ? "true" : undefined}
          data-cuelume-navigate=""
          onClick={(event: MouseEvent) => {
            if (!sidebarClickIsSuppressed(event)) props.onSelectAgent(rowProps.agent.id);
          }}
        >
          <span class="agent-row-avatar">
            <AgentAvatar agent={rowProps.agent} motion="idle" mood={mood()} workingFaces />
          </span>
          <span class="agent-row-copy">
            <span class="agent-row-heading">
              <span class="agent-row-title">
                <span class="agent-row-name">
                  <strong dir="auto">{rowProps.agent.name}</strong>
                  <Show when={lockLabel()}>
                    <span class="agent-row-access" title={lockLabel()}>
                      <Lock aria-hidden="true" />
                    </span>
                  </Show>
                  <Show when={inWindow()}>
                    <span class="agent-row-access" title={t("sidebar.agentMenu.inWindow")}>
                      <AppWindow aria-hidden="true" />
                    </span>
                  </Show>
                </span>
              </span>
            </span>
            <span class="agent-row-preview" dir="auto">
              {detail()}
            </span>
          </span>
          <span class="agent-row-aside">
            <Show
              when={wait()}
              fallback={
                <Show
                  when={limit()}
                  fallback={
                    <Show when={!paused()}>
                      <Show
                        when={working()}
                        fallback={
                          <span class="agent-row-time">
                            {rowProps.agent.updatedAt
                              ? sidebarMessageTime(rowProps.agent.updatedAt, format)
                              : rowProps.agent.time}
                          </span>
                        }
                      >
                        <LoaderCircle class="agent-row-working-spinner icon-spinning" aria-hidden="true" />
                      </Show>
                    </Show>
                  }
                >
                  {(current) => (
                    <span class="agent-row-wait-chip">
                      <Clock3 aria-hidden="true" />
                      {sidebarUsageResetTime(current().resetsAt, format) ?? t("sidebar.state.usageLimitChip")}
                    </span>
                  )}
                </Show>
              }
            >
              {(current) => <SidebarWaitChip reason={current().reason} />}
            </Show>
            <Show when={unread()}>
              <span class="agent-row-unread-dot" aria-hidden="true" />
            </Show>
          </span>
          <Show when={state()}>
            {(currentState) => <span class="sr-only">{sidebarAgentStateLabel(currentState(), t, format)}</span>}
          </Show>
        </ContextMenu.Trigger>
        <SidebarAgentContextMenu agent={rowProps.agent} pinned={rowProps.pinned === true} userHidden={hiddenByUser()} />
      </ContextMenu.Root>
      <Show when={!props.compact}>
        <DropdownMenu.Root modal={false} placement="bottom-end" gutter={4} onOpenChange={setMoreOpen}>
          <DropdownMenu.Trigger
            class="agent-row-more-button"
            aria-label={t("sidebar.row.moreActions")}
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <Ellipsis aria-hidden="true" />
          </DropdownMenu.Trigger>
          <SidebarAgentDropdownMenu
            agent={rowProps.agent}
            pinned={rowProps.pinned === true}
            userHidden={hiddenByUser()}
          />
        </DropdownMenu.Root>
      </Show>
    </div>
  );

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: Native drag belongs to the wrapper around the accessible button. */
    <div
      class={[
        "sidebar-agent-item",
        {
          "sidebar-agent-item-user-hidden": rowProps.userHidden === true,
          "sidebar-agent-item-dragging": draggedChatId() === rowProps.agent.id,
          "sidebar-drag-shifting": dragOffset(rowProps.agent.id).y !== 0,
        },
      ]}
      style={`--sidebar-drag-y: ${dragOffset(rowProps.agent.id).y}px;`}
      data-chat-id={rowProps.pinned || rowProps.waiting || rowProps.userHidden ? undefined : rowProps.agent.id}
      draggable={draggable() ? "true" : "false"}
      onDragStart={(event: DragEvent & { currentTarget: HTMLElement }) => startChatDragging(event, rowProps.agent.id)}
      onDragEnd={endChatDragging}
    >
      <Show when={wait()} fallback={row()}>
        {(current) => (
          <SidebarWaitTooltip wait={current()} menuOpen={menuOpen()}>
            {row()}
          </SidebarWaitTooltip>
        )}
      </Show>
    </div>
  );
}
