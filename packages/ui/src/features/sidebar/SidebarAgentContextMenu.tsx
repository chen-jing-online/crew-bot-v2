/**
 * The agent row menu shared between right-click (`ContextMenu`) and the hover "..." button (`DropdownMenu`).
 */

import {
  AppWindow,
  Bell,
  BellOff,
  CheckCheck,
  CircleDot,
  ContextMenu,
  Copy,
  DropdownMenu,
  Moon,
  Pin,
  PinOff,
  RotateCcw,
} from "@crewbot/ui";
import { Show } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { DeleteIcon, EditIcon } from "./SidebarIcons";
import { type SidebarMenuPrimitives, SidebarMoveToSubmenu } from "./SidebarMoveToSubmenu";
import type { SidebarPinnedItem } from "./sidebar-pins";
import { useSidebarScope } from "./sidebar-scope";

interface AgentMenuProps {
  agent: AgentProfile;
  pinned: boolean;
  userHidden?: boolean;
}

function SidebarAgentMenuContent(menuProps: AgentMenuProps & { menu: SidebarMenuPrimitives }) {
  const { customSectionById, openDelete, props } = useSidebarScope();
  const { t } = useText();
  const Menu = menuProps.menu;
  const ref = (): SidebarPinnedItem => ({ kind: "agent", id: menuProps.agent.id });
  const unread = () => props.unreadAgentIds?.has(menuProps.agent.id) ?? false;
  const muted = () => props.mutedAgentIds?.has(menuProps.agent.id) ?? false;
  const restoreLabel = () => {
    const assigned = props.layout.agentAssignments[menuProps.agent.id];
    const section = assigned ? customSectionById().get(assigned) : undefined;
    return section ? t("sidebar.agentMenu.restoreTo", { section: section.name }) : t("sidebar.agentMenu.restore");
  };
  return (
    <Menu.Portal>
      <Menu.Content class="ui-action-menu agent-context-menu" aria-label={t("sidebar.agentMenu.label")}>
        <Menu.Item
          data-cuelume-tap="toggle"
          onSelect={() => (menuProps.pinned ? props.onUnpin(ref()) : props.onPin(ref()))}
        >
          <Show when={menuProps.pinned} fallback={<Pin class="agent-context-icon size-4" aria-hidden="true" />}>
            <PinOff class="agent-context-icon size-4" aria-hidden="true" />
          </Show>
          <span>{menuProps.pinned ? t("sidebar.unpin") : t("sidebar.pin")}</span>
        </Menu.Item>
        <Show when={unread() && props.onMarkAgentRead}>
          {(markRead) => (
            <Menu.Item onSelect={() => markRead()(menuProps.agent.id)}>
              <CheckCheck class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.agentMenu.markRead")}</span>
            </Menu.Item>
          )}
        </Show>
        <Show when={!unread() && props.onMarkAgentUnread}>
          {(markUnread) => (
            <Menu.Item onSelect={() => markUnread()(menuProps.agent.id)}>
              <CircleDot class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.agentMenu.markUnread")}</span>
            </Menu.Item>
          )}
        </Show>
        <Show when={props.onSetAgentMuted}>
          {(setMuted) => (
            <Menu.Item data-cuelume-tap="toggle" onSelect={() => setMuted()(menuProps.agent.id, !muted())}>
              <Show when={muted()} fallback={<BellOff class="agent-context-icon size-4" aria-hidden="true" />}>
                <Bell class="agent-context-icon size-4" aria-hidden="true" />
              </Show>
              <span>{muted() ? t("sidebar.agentMenu.unmute") : t("sidebar.agentMenu.mute")}</span>
            </Menu.Item>
          )}
        </Show>
        <Show when={!menuProps.userHidden && props.onOpenAgentWindow}>
          {(open) => (
            <Menu.Item onSelect={() => open()(menuProps.agent.id)}>
              <AppWindow class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.agentMenu.openWindow")}</span>
            </Menu.Item>
          )}
        </Show>
        <SidebarMoveToSubmenu chatId={menuProps.agent.id} menu={Menu} />
        <Menu.Item onSelect={() => props.onEditAgent(menuProps.agent.id)}>
          <EditIcon />
          <span>{t("sidebar.agentMenu.edit")}</span>
        </Menu.Item>
        <Show when={props.duplicateSupported !== false && props.onDuplicateAgent}>
          <Menu.Item
            disabled={props.duplicatingAgentIds?.has(menuProps.agent.id) ?? false}
            onSelect={() => void props.onDuplicateAgent?.(menuProps.agent.id).catch(() => undefined)}
          >
            <Copy class="agent-context-icon size-4" aria-hidden="true" />
            <span>
              {props.duplicatingAgentIds?.has(menuProps.agent.id)
                ? t("sidebar.agentMenu.duplicating")
                : t("sidebar.agentMenu.duplicate")}
            </span>
          </Menu.Item>
        </Show>
        <Show when={!menuProps.userHidden && props.onHideAgent}>
          <Menu.Item onSelectAfterClose={() => props.onHideAgent?.(menuProps.agent.id)}>
            <Moon class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("sidebar.agentMenu.hide")}</span>
          </Menu.Item>
        </Show>
        <Show when={menuProps.userHidden && props.onRestoreAgent}>
          <Menu.Item onSelectAfterClose={() => props.onRestoreAgent?.(menuProps.agent.id)}>
            <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
            <span>{restoreLabel()}</span>
          </Menu.Item>
        </Show>
        <Show when={props.deleteSupported !== false}>
          <Menu.Separator />
          <Menu.Item
            class="ui-action-menu-danger agent-context-danger"
            onSelect={() => openDelete("agent", menuProps.agent.id)}
          >
            <DeleteIcon />
            <span>{t("sidebar.agentMenu.delete")}</span>
          </Menu.Item>
        </Show>
      </Menu.Content>
    </Menu.Portal>
  );
}

/** `userHidden` swaps the hide item for a restore item that names the section the agent goes back to. */
export function SidebarAgentContextMenu(menuProps: AgentMenuProps) {
  return <SidebarAgentMenuContent {...menuProps} menu={ContextMenu} />;
}

export function SidebarAgentDropdownMenu(menuProps: AgentMenuProps) {
  return <SidebarAgentMenuContent {...menuProps} menu={DropdownMenu} />;
}
