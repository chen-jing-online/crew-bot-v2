/**
 * The switch over the list. On the Chats page it picks what the list shows: Agents or Channels
 * as text-only capsule segments. A caller without that page keeps the older switch between
 * a chat's conversation and its routines.
 */

import { Bot, SlidingTabs, Workflow } from "@crewbot/ui";
import { For, Show } from "solid-js";
import { useText } from "../../text";
import { useSidebarScope } from "./sidebar-scope";
import { SIDEBAR_LIST_KINDS, type SidebarListKind, type SidebarView } from "./sidebar-types";

const VIEWS = ["agents", "routines"] as const satisfies readonly SidebarView[];

function isSidebarView(value: string): value is SidebarView {
  return VIEWS.some((view) => view === value);
}

function isSidebarListKind(value: string): value is SidebarListKind {
  return SIDEBAR_LIST_KINDS.some((kind) => kind === value);
}

const LIST_KIND_LABEL = {
  agents: "sidebar.view.agents",
  channels: "sidebar.view.channels",
} as const;

export function SidebarViewSwitch() {
  const { props } = useSidebarScope();
  const { t } = useText();
  return (
    <Show
      when={props.onListKindChange}
      fallback={
        <div class="sidebar-view-switch">
          <SlidingTabs.Root
            value={props.view ?? "agents"}
            onChange={(value: string) => {
              if (isSidebarView(value)) props.onViewChange?.(value);
            }}
          >
            <SlidingTabs.List class="sidebar-view-tabs" aria-label={t("sidebar.view.label")}>
              <SlidingTabs.Trigger value="agents" class="sidebar-view-tab">
                <Bot aria-hidden="true" />
                {t("sidebar.view.agents")}
              </SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="routines" class="sidebar-view-tab">
                <Workflow aria-hidden="true" />
                {t("sidebar.view.routines")}
              </SlidingTabs.Trigger>
            </SlidingTabs.List>
          </SlidingTabs.Root>
        </div>
      }
    >
      {(onListKindChange) => (
        <div class="sidebar-view-switch sidebar-kind-switch">
          <SlidingTabs.Root
            value={props.listKind ?? "agents"}
            onChange={(value: string) => {
              if (isSidebarListKind(value)) onListKindChange()(value);
            }}
          >
            <SlidingTabs.List class="sidebar-view-tabs" aria-label={t("sidebar.view.label")}>
              <For each={props.listKinds ?? SIDEBAR_LIST_KINDS}>
                {(kind) => (
                  <SlidingTabs.Trigger value={kind} class="sidebar-view-tab">
                    <span>{t(LIST_KIND_LABEL[kind])}</span>
                    <Show when={kind !== props.listKind && props.listKindsWithNews?.includes(kind)}>
                      <span class="sidebar-view-tab-dot" role="img" aria-label={t("sidebar.view.news")} />
                    </Show>
                  </SlidingTabs.Trigger>
                )}
              </For>
            </SlidingTabs.List>
          </SlidingTabs.Root>
        </div>
      )}
    </Show>
  );
}
