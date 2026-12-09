/**
 * The "Move to" submenu, shared by the agent and channel menus (context and dropdown).
 */

import { Check, ChevronRight, ContextMenu, Folder, FolderInput, FolderPlus } from "@crewbot/ui";
import { For, Show } from "solid-js";
import { useText } from "../../text";
import { useSidebarScope } from "./sidebar-scope";

export type SidebarMenuPrimitives = Pick<
  typeof ContextMenu,
  "Content" | "Item" | "Portal" | "Separator" | "Sub" | "SubContent" | "SubTrigger"
>;

export function SidebarMoveToSubmenu(menuProps: { chatId: string; menu?: SidebarMenuPrimitives | undefined }) {
  const {
    assignChatSection,
    customSectionById,
    layoutMutable,
    props,
    sectionLabel,
    startCreateSection,
    visibleSectionIds,
  } = useSidebarScope();
  const Menu = menuProps.menu ?? ContextMenu;
  /** The folders in list order, so a folder in a folder follows its parent. */
  const folderIds = () => visibleSectionIds().filter((sectionId) => customSectionById().has(sectionId));
  const { t } = useText();
  const currentSectionId = () =>
    customSectionById().has(props.layout.agentAssignments[menuProps.chatId] ?? "")
      ? props.layout.agentAssignments[menuProps.chatId]
      : null;
  return (
    <Show when={layoutMutable()}>
      <Menu.Sub>
        <Menu.SubTrigger>
          <FolderInput class="agent-context-icon size-4" aria-hidden="true" />
          <span>{t("sidebar.moveTo")}</span>
          <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
        </Menu.SubTrigger>
        <Menu.Portal>
          <Menu.SubContent
            class="ui-action-menu agent-context-menu agent-context-submenu"
            aria-label={t("sidebar.moveTo")}
          >
            <For each={folderIds()}>
              {(sectionId) => (
                <Menu.Item onSelect={() => assignChatSection(menuProps.chatId, sectionId)}>
                  <Show
                    when={currentSectionId() === sectionId}
                    fallback={<Folder class="agent-context-icon size-4" aria-hidden="true" />}
                  >
                    <Check class="agent-context-icon size-4" aria-hidden="true" />
                  </Show>
                  <span>{sectionLabel(sectionId)}</span>
                </Menu.Item>
              )}
            </For>
            <Menu.Item onSelect={() => assignChatSection(menuProps.chatId, null)}>
              <Show
                when={currentSectionId() === null}
                fallback={<Folder class="agent-context-icon size-4" aria-hidden="true" />}
              >
                <Check class="agent-context-icon size-4" aria-hidden="true" />
              </Show>
              <span>{t("sidebar.section.unassigned")}</span>
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item onSelectAfterClose={() => startCreateSection(menuProps.chatId)}>
              <FolderPlus class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.new.section")}</span>
            </Menu.Item>
          </Menu.SubContent>
        </Menu.Portal>
      </Menu.Sub>
    </Show>
  );
}
