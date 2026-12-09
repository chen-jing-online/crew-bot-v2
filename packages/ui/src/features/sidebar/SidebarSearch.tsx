/**
 * The New menu. Global search opens from the page rail, so this row keeps only the menu.
 */

import { Bot, DropdownMenu, FolderPlus, Hash, IconButton } from "@crewbot/ui";
import { Show } from "solid-js";
import { useText } from "../../text";
import { PlusIcon } from "./SidebarIcons";
import { useSidebarScope } from "./sidebar-scope";

export function SidebarSearch() {
  const { layoutMutable, props, startCreateSection } = useSidebarScope();
  const { t } = useText();
  /** On the Chats page the button makes what the current tab lists. */
  const createForKind = () => {
    if (!props.onListKindChange) return undefined;
    if (props.listKind === "channels") return props.onCreateChannel;
    return props.createSupported === false ? undefined : props.onCreateAgent;
  };
  const createLabel = () => (props.listKind === "channels" ? t("sidebar.new.channel") : t("sidebar.new.agent"));
  return (
    <Show
      when={!props.onListKindChange}
      fallback={
        <Show when={createForKind()}>
          {(create) => (
            <IconButton
              size="icon-sm"
              variant="ghost"
              class="sidebar-icon-button sidebar-new-button no-drag"
              label={createLabel()}
              onClick={() => create()()}
            >
              <PlusIcon />
            </IconButton>
          )}
        </Show>
      }
    >
      {renderMenu()}
    </Show>
  );

  function renderMenu() {
    return (
      <div class="sidebar-search-wrap">
        <Show when={props.createSupported !== false || props.onCreateChannel || layoutMutable()}>
          <DropdownMenu.Root placement="bottom-end" gutter={4}>
            <DropdownMenu.Trigger
              class="sidebar-icon-button sidebar-new-button no-drag"
              aria-label={props.onCreateChannel ? t("sidebar.new.menuWithChannel") : t("sidebar.new.menu")}
              aria-hidden={props.compact ? "true" : undefined}
              tabindex={props.compact ? -1 : 0}
            >
              <PlusIcon />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content>
                <Show when={props.createSupported !== false}>
                  <DropdownMenu.Item onSelectAfterClose={props.onCreateAgent}>
                    <Bot aria-hidden="true" />
                    {t("sidebar.new.agent")}
                  </DropdownMenu.Item>
                </Show>
                <Show when={props.onCreateChannel}>
                  <DropdownMenu.Item onSelectAfterClose={() => props.onCreateChannel?.()}>
                    <Hash aria-hidden="true" />
                    {t("sidebar.new.channel")}
                  </DropdownMenu.Item>
                </Show>
                <Show when={layoutMutable()}>
                  <DropdownMenu.Item onSelectAfterClose={() => startCreateSection()}>
                    <FolderPlus aria-hidden="true" />
                    {t("sidebar.new.section")}
                  </DropdownMenu.Item>
                </Show>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </Show>
      </div>
    );
  }
}
