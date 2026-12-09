/**
 * One channel in a section or pinned list: 52px row with a 32px `#` Hash icon box,
 * name + single-line preview, relative time or working spinner, unread dot, and hover "..." menu.
 */

import type { ChannelSummary } from "@crewbot/contracts/ipc";
import { buttonVariants, ContextMenu, DropdownMenu, Ellipsis, Hash, LoaderCircle } from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { useText } from "../../text";
import { SidebarWaitChip, SidebarWaitTooltip } from "./SidebarAgentIndicator";
import {
  SidebarChannelContextMenu,
  SidebarChannelDropdownMenu,
  SidebarDeletedChannelContextMenu,
  SidebarDeletedChannelDropdownMenu,
} from "./SidebarChannelContextMenu";
import { sidebarAgentStateLabel, sidebarMessageTime } from "./sidebar-filtering";
import { useSidebarScope } from "./sidebar-scope";

/** `waiting` is set by the "Needs you" and "Unread" groups, as on `SidebarAgentRow`. */
export function SidebarChannelRow(rowProps: {
  channel: ChannelSummary;
  waiting?: boolean;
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
  } = useSidebarScope();
  const { t, format } = useText();
  const active = () => props.activeChannelId === rowProps.channel.id;
  const channelWait = () => props.channelWaits?.[rowProps.channel.id];
  const wait = () => (rowProps.waiting ? channelWait() : undefined);
  const unread = () => rowProps.channel.unreadCount > 0;
  const working = () => rowProps.channel.activeTasks > 0;
  const waitLabel = () => {
    const current = channelWait();
    return current ? `. ${sidebarAgentStateLabel(current, t, format)}` : "";
  };
  const draggable = () =>
    !rowProps.pinned && !rowProps.channel.archived && chatsDraggable() && !props.compact && !rowProps.waiting;
  const [menuOpen, setMenuOpen] = createSignal(false);
  const [moreOpen, setMoreOpen] = createSignal(false);
  const title = () => rowProps.channel.title.trim();
  const previewPending = () => props.channelPreviewsPending === true && !rowProps.channel.lastMessage;
  const time = () =>
    previewPending() ? "" : sidebarMessageTime(rowProps.channel.lastMessage?.at ?? rowProps.channel.createdAt, format);
  const preview = () => {
    const text =
      wait()?.detail ||
      (rowProps.channel.lastMessage?.text ?? (previewPending() ? "" : t("sidebar.channel.noMessages")));
    return working() ? t("sidebar.channel.workingPreview", { preview: text }) : text;
  };
  const labelPreview = () => (wait()?.detail && !working() ? "" : `. ${preview()}`);
  const defaultAriaLabel = () =>
    `${rowProps.channel.name}${title() ? `, ${title()}` : ""}${labelPreview()}${waitLabel()}`;

  const row = (): JSX.Element => (
    <div class="sidebar-row-wrap" data-menu-open={moreOpen() ? "" : undefined}>
      <ContextMenu.Root modal={false} onOpenChange={setMenuOpen}>
        <ContextMenu.Trigger
          as="button"
          type="button"
          class={[
            buttonVariants({ variant: "ghost" }),
            "agent-row channel-row",
            {
              "agent-row-active": active(),
              "sidebar-agent-row-dragging": draggedChatId() === rowProps.channel.id,
            },
          ]}
          aria-label={rowProps.ariaLabelOverride ?? defaultAriaLabel()}
          aria-pressed={active() ? "true" : "false"}
          data-unread={unread() ? "true" : undefined}
          data-cuelume-navigate=""
          onClick={(event: MouseEvent) => {
            if (!sidebarClickIsSuppressed(event)) props.onSelectChannel?.(rowProps.channel.id);
          }}
        >
          <span class="agent-row-avatar channel-row-icon-box" aria-hidden="true">
            <Hash />
          </span>
          <span class="agent-row-copy">
            <span class="agent-row-heading">
              <span class="agent-row-title">
                <strong dir="auto">{rowProps.channel.name}</strong>
              </span>
            </span>
            <span class="agent-row-preview" dir="auto">
              {preview()}
            </span>
          </span>
          <span class="agent-row-aside">
            <Show
              when={wait()}
              fallback={
                <Show when={working()} fallback={<span class="agent-row-time">{time()}</span>}>
                  <LoaderCircle class="agent-row-working-spinner icon-spinning" aria-hidden="true" />
                </Show>
              }
            >
              {(current) => <SidebarWaitChip reason={current().reason} />}
            </Show>
            <Show when={unread()}>
              <span class="agent-row-unread-dot" aria-hidden="true" />
            </Show>
          </span>
          <Show when={rowProps.channel.unreadCount > 0}>
            <span class="sr-only">{t("sidebar.channel.unread", { count: rowProps.channel.unreadCount })}</span>
          </Show>
        </ContextMenu.Trigger>
        <Show
          when={!rowProps.channel.archived}
          fallback={
            <Show when={props.onRestoreChannel}>
              <SidebarDeletedChannelContextMenu channel={rowProps.channel} />
            </Show>
          }
        >
          <SidebarChannelContextMenu channel={rowProps.channel} pinned={rowProps.pinned === true} />
        </Show>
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
          <Show
            when={!rowProps.channel.archived}
            fallback={
              <Show when={props.onRestoreChannel}>
                <SidebarDeletedChannelDropdownMenu channel={rowProps.channel} />
              </Show>
            }
          >
            <SidebarChannelDropdownMenu channel={rowProps.channel} pinned={rowProps.pinned === true} />
          </Show>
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
          "sidebar-agent-item-dragging": draggedChatId() === rowProps.channel.id,
          "sidebar-drag-shifting": dragOffset(rowProps.channel.id).y !== 0,
        },
      ]}
      style={`--sidebar-drag-y: ${dragOffset(rowProps.channel.id).y}px;`}
      data-chat-id={rowProps.pinned || rowProps.waiting ? undefined : rowProps.channel.id}
      draggable={draggable() ? "true" : "false"}
      onDragStart={(event: DragEvent & { currentTarget: HTMLElement }) => startChatDragging(event, rowProps.channel.id)}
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
