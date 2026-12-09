/**
 * The pinned strip above the sections: collapsible list rows matching regular agent/channel rows.
 * It stays mounted while `emptyPinnedDropVisible()` is on so a first chat can be dragged to pin.
 */

import { Button, ChevronDown } from "@crewbot/ui";
import { For, Match, Show, Switch } from "solid-js";
import { useText } from "../../text";
import { SidebarAgentRow } from "./SidebarAgentRow";
import { SidebarChannelRow } from "./SidebarChannelRow";
import { sidebarAgentStateLabel } from "./sidebar-filtering";
import { sidebarPinnedItemKey } from "./sidebar-pins";
import { useSidebarScope } from "./sidebar-scope";
import type { SidebarChatItem } from "./sidebar-types";

const SIDEBAR_PINNED_SECTION_ID = "__pinned__";

export function SidebarPinnedGroup() {
  const {
    emptyPinnedDropVisible,
    dragOffset,
    dragOverPinnedKey,
    draggedPinnedKey,
    movePinnedItem,
    pinnedDropActive,
    props,
    resolvedPinnedItems,
    sectionIsCollapsed,
    startNativeItemDragging,
    stopSidebarDragging,
  } = useSidebarScope();
  const { t, format } = useText();
  const collapsed = () => sectionIsCollapsed(SIDEBAR_PINNED_SECTION_ID);
  const chatName = (chat: SidebarChatItem) => (chat.kind === "agent" ? chat.agent.name : chat.channel.name);
  return (
    <Show when={resolvedPinnedItems().length > 0 || emptyPinnedDropVisible()}>
      <section
        class={[
          "sidebar-chat-group sidebar-pinned-group",
          {
            "sidebar-pinned-group-agent-drop-target": pinnedDropActive(),
            "sidebar-pinned-group-empty-target": emptyPinnedDropVisible(),
          },
        ]}
        aria-label={t("sidebar.pinned.label")}
      >
        <header>
          <Button
            variant="ghost"
            type="button"
            class="sidebar-section-toggle sidebar-group-toggle"
            aria-expanded={collapsed() ? "false" : "true"}
            onClick={() => props.onToggleSection(SIDEBAR_PINNED_SECTION_ID)}
          >
            <span class="sidebar-section-name">{t("sidebar.pinned.title")}</span>
            <ChevronDown
              class={`sidebar-section-chevron${collapsed() ? " sidebar-section-chevron-collapsed" : ""}`}
              size={14}
              aria-hidden="true"
            />
          </Button>
        </header>
        <div
          class="sidebar-section-collapse"
          data-collapsed={collapsed() ? "" : undefined}
          aria-hidden={collapsed() ? "true" : undefined}
          inert={collapsed() ? true : undefined}
        >
          <ul class="sidebar-pinned-list sidebar-section-body" data-dragging={draggedPinnedKey() ? "" : undefined}>
            <Show when={emptyPinnedDropVisible()}>
              <li class="sidebar-pinned-empty-drop">{t("sidebar.pinned.dropHint")}</li>
            </Show>
            <For each={resolvedPinnedItems()}>
              {(item) => {
                const key = () => sidebarPinnedItemKey(item.ref);
                const name = () => chatName(item.chat);
                const channelWait = () =>
                  item.chat.kind === "channel" ? props.channelWaits?.[item.chat.id] : undefined;
                const stateLabel = () => {
                  const state = item.chat.kind === "agent" ? props.agentStates[item.chat.id] : channelWait();
                  return state?.kind === "routine" || state?.kind === "waiting" || state?.kind === "limited"
                    ? sidebarAgentStateLabel(state, t, format)
                    : "";
                };
                const rowLabel = () => {
                  if (item.chat.kind === "channel") {
                    return stateLabel()
                      ? t("sidebar.pinned.channelWithState", { name: name(), state: stateLabel() })
                      : t("sidebar.pinned.channel", { name: name() });
                  }
                  return stateLabel()
                    ? t("sidebar.pinned.agentWithState", { name: name(), state: stateLabel() })
                    : t("sidebar.pinned.agent", { name: name() });
                };
                return (
                  <li
                    class={[
                      "sidebar-pinned-item",
                      {
                        "sidebar-pinned-item-dragging": draggedPinnedKey() === key(),
                        "sidebar-pinned-item-drag-over": dragOverPinnedKey() === key(),
                      },
                    ]}
                    style={`--sidebar-drag-x: ${dragOffset(key()).x}px; --sidebar-drag-y: ${dragOffset(key()).y}px;`}
                    data-pinned-key={key()}
                    draggable="true"
                    onDragStart={(event) => {
                      startNativeItemDragging(event, {
                        className: "sidebar-pinned-drag-preview",
                        data: key(),
                        source: { kind: "pinned", id: item.chat.id, key: key(), origin: "pinned" },
                      });
                    }}
                    onDragEnd={stopSidebarDragging}
                    onKeyDown={(event) => {
                      if (!event.altKey) return;
                      if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
                        event.preventDefault();
                        movePinnedItem(key(), -1);
                      } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
                        event.preventDefault();
                        movePinnedItem(key(), 1);
                      }
                    }}
                  >
                    <Switch>
                      <Match when={item.chat.kind === "agent" ? item.chat.agent : undefined}>
                        {(agent) => <SidebarAgentRow agent={agent()} pinned ariaLabelOverride={rowLabel()} />}
                      </Match>
                      <Match when={item.chat.kind === "channel" ? item.chat.channel : undefined}>
                        {(channel) => <SidebarChannelRow channel={channel()} pinned ariaLabelOverride={rowLabel()} />}
                      </Match>
                    </Switch>
                  </li>
                );
              }}
            </For>
          </ul>
        </div>
      </section>
    </Show>
  );
}
