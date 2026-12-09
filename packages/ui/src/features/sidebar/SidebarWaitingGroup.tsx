/**
 * "Needs you": every agent or channel that waits for an answer, an approval or a browser takeover,
 * above the sections. Collapsible group header, returning chats to their own sections when solved.
 *
 * "Unread" works the same way, under "Needs you", when the user sorts the chats with "Unread in a
 * group". Its count is neutral. A right click on its heading turns the group off or changes order.
 */

import { Button, CheckCheck, ChevronDown, ContextMenu, EyeOff } from "@crewbot/ui";
import type { JSX } from "@solidjs/web";
import { For, Match, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { SidebarAgentRow } from "./SidebarAgentRow";
import { SidebarChannelRow } from "./SidebarChannelRow";
import { SidebarChatOrderSubmenu } from "./SidebarChatOrderSubmenu";
import { useSidebarScope } from "./sidebar-scope";
import type { SidebarChatItem } from "./sidebar-types";

const SIDEBAR_WAITING_SECTION_ID = "__waiting__";
const SIDEBAR_UNREAD_SECTION_ID = "__unread__";

export function SidebarWaitingGroup() {
  const { waitingChats } = useSidebarScope();
  const { t } = useText();
  return (
    <SidebarChatGroup
      sectionId={SIDEBAR_WAITING_SECTION_ID}
      chats={waitingChats()}
      count={waitingChats().length}
      title={t("sidebar.waiting.title")}
      label={t("sidebar.waiting.label", { count: waitingChats().length })}
    />
  );
}

export function SidebarUnreadGroup() {
  const { chatIsUnread, props, unreadChats } = useSidebarScope();
  const { t } = useText();
  const count = () => unreadChats().filter((chat) => chatIsUnread(chat.id)).length;
  return (
    <SidebarChatGroup
      sectionId={SIDEBAR_UNREAD_SECTION_ID}
      chats={unreadChats()}
      count={count()}
      title={t("sidebar.unread.title")}
      label={t("sidebar.unread.label", { count: count() })}
      class="sidebar-unread-group"
      heading={(heading) => (
        <Show when={props.onChatOrderChange} fallback={<header>{heading()}</header>}>
          <ContextMenu.Root modal={false}>
            <ContextMenu.Trigger as="header">{heading()}</ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content class="agent-context-menu" aria-label={t("sidebar.unread.actions")}>
                <Show when={props.onMarkAllRead}>
                  <ContextMenu.Item disabled={!props.hasUnread} onSelect={() => props.onMarkAllRead?.()}>
                    <CheckCheck class="agent-context-icon size-4" aria-hidden="true" />
                    <span>{t("sidebar.markAllRead")}</span>
                  </ContextMenu.Item>
                </Show>
                <ContextMenu.Item onSelect={() => props.onChatOrderChange?.("manual")}>
                  <EyeOff class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.unread.turnOff")}</span>
                </ContextMenu.Item>
                <SidebarChatOrderSubmenu />
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        </Show>
      )}
    />
  );
}

function SidebarChatGroup(props: {
  sectionId: string;
  chats: SidebarChatItem[];
  count: number;
  title: string;
  label: string;
  class?: string;
  heading?: (heading: () => JSX.Element) => JSX.Element;
}) {
  const { props: sidebarProps, sectionIsCollapsed } = useSidebarScope();
  const collapsed = () => sectionIsCollapsed(props.sectionId);
  const heading = () => (
    <Button
      variant="ghost"
      type="button"
      class="sidebar-section-toggle sidebar-group-toggle"
      aria-expanded={collapsed() ? "false" : "true"}
      onClick={() => sidebarProps.onToggleSection(props.sectionId)}
    >
      <span class="sidebar-section-name">{props.title}</span>
      <ChevronDown
        class={`sidebar-section-chevron${collapsed() ? " sidebar-section-chevron-collapsed" : ""}`}
        size={14}
        aria-hidden="true"
      />
      <Show when={props.count > 0}>
        <span class="sidebar-waiting-group-count" aria-hidden="true">
          {props.count}
        </span>
      </Show>
    </Button>
  );
  return (
    <Show when={props.chats.length > 0}>
      <section class={["sidebar-chat-group sidebar-waiting-group", props.class]} aria-label={props.label}>
        {props.heading ? props.heading(heading) : <header>{heading()}</header>}
        <div
          class="sidebar-section-collapse"
          data-collapsed={collapsed() ? "" : undefined}
          aria-hidden={collapsed() ? "true" : undefined}
          inert={collapsed() ? true : undefined}
        >
          <div class="sidebar-section-body">
            <For each={props.chats}>
              {(chat) => (
                <Switch>
                  <Match when={chat.kind === "agent" ? chat.agent : undefined}>
                    {(agent) => <SidebarAgentRow agent={agent()} waiting />}
                  </Match>
                  <Match when={chat.kind === "channel" ? chat.channel : undefined}>
                    {(channel) => <SidebarChannelRow channel={channel()} waiting />}
                  </Match>
                </Switch>
              )}
            </For>
          </div>
        </div>
      </section>
    </Show>
  );
}
