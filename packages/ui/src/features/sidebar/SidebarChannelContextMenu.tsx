/** The channel row menu shared between right-click (`ContextMenu`) and hover "..." (`DropdownMenu`). */

import type { ChannelSummary } from "@crewbot/contracts/ipc";
import { ContextMenu, DropdownMenu, Hash, Pin, PinOff, RotateCcw } from "@crewbot/ui";
import { Show } from "solid-js";
import { useText } from "../../text";
import { DeleteIcon, EditIcon } from "./SidebarIcons";
import { type SidebarMenuPrimitives, SidebarMoveToSubmenu } from "./SidebarMoveToSubmenu";
import type { SidebarPinnedItem } from "./sidebar-pins";
import { useSidebarScope } from "./sidebar-scope";

interface ChannelMenuProps {
  channel: ChannelSummary;
  pinned: boolean;
}

function SidebarChannelMenuContent(menuProps: ChannelMenuProps & { menu: SidebarMenuPrimitives }) {
  const { openDelete, props } = useSidebarScope();
  const { t } = useText();
  const Menu = menuProps.menu;
  const ref = (): SidebarPinnedItem => ({ kind: "channel", id: menuProps.channel.id });
  return (
    <Menu.Portal>
      <Menu.Content class="ui-action-menu agent-context-menu" aria-label={t("sidebar.channelMenu.label")}>
        <Show when={props.onCreateChannel}>
          <Menu.Item onSelect={() => props.onCreateChannel?.()}>
            <Hash class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("sidebar.new.channel")}</span>
          </Menu.Item>
        </Show>
        <Menu.Item
          data-cuelume-tap="toggle"
          onSelect={() => (menuProps.pinned ? props.onUnpin(ref()) : props.onPin(ref()))}
        >
          <Show when={menuProps.pinned} fallback={<Pin class="agent-context-icon size-4" aria-hidden="true" />}>
            <PinOff class="agent-context-icon size-4" aria-hidden="true" />
          </Show>
          <span>{menuProps.pinned ? t("sidebar.unpin") : t("sidebar.pin")}</span>
        </Menu.Item>
        <SidebarMoveToSubmenu chatId={menuProps.channel.id} menu={Menu} />
        <Menu.Item onSelect={() => props.onEditChannel?.(menuProps.channel.id)}>
          <EditIcon />
          <span>{t("sidebar.channelMenu.edit")}</span>
        </Menu.Item>
        <Show when={props.onDeleteChannel}>
          <Menu.Separator />
          <Menu.Item
            class="ui-action-menu-danger agent-context-danger"
            onSelect={() => openDelete("channel", menuProps.channel.id)}
          >
            <DeleteIcon />
            <span>{t("sidebar.channelMenu.delete")}</span>
          </Menu.Item>
        </Show>
      </Menu.Content>
    </Menu.Portal>
  );
}

export function SidebarChannelContextMenu(menuProps: ChannelMenuProps) {
  return <SidebarChannelMenuContent {...menuProps} menu={ContextMenu} />;
}

export function SidebarChannelDropdownMenu(menuProps: ChannelMenuProps) {
  return <SidebarChannelMenuContent {...menuProps} menu={DropdownMenu} />;
}

function DeletedChannelMenuContent(menuProps: { channel: ChannelSummary; menu: SidebarMenuPrimitives }) {
  const { props } = useSidebarScope();
  const { t } = useText();
  const Menu = menuProps.menu;
  return (
    <Menu.Portal>
      <Menu.Content class="ui-action-menu agent-context-menu" aria-label={t("sidebar.channelMenu.label")}>
        <Menu.Item onSelectAfterClose={() => props.onRestoreChannel?.(menuProps.channel.id)}>
          <RotateCcw class="agent-context-icon size-4" aria-hidden="true" />
          <span>{t("sidebar.channelMenu.restore")}</span>
        </Menu.Item>
      </Menu.Content>
    </Menu.Portal>
  );
}

/** The right-click menu on a row in Deleted channels. */
export function SidebarDeletedChannelContextMenu(menuProps: { channel: ChannelSummary }) {
  return <DeletedChannelMenuContent {...menuProps} menu={ContextMenu} />;
}

export function SidebarDeletedChannelDropdownMenu(menuProps: { channel: ChannelSummary }) {
  return <DeletedChannelMenuContent {...menuProps} menu={DropdownMenu} />;
}
