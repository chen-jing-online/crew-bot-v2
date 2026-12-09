import { Button, DropdownMenu, IconButton, Input, SlidingTabs } from "@crewbot/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import { ArrowDownWideNarrow, Check, EyeOff, Pin, Plus, Search, UsersRound, X } from "../../icons";
import { useText } from "../../text";
import { AgentAvatar } from "./AgentAvatarPrimitive";
import {
  type AgentsDirectoryItem,
  type AgentsDirectorySort,
  type AgentsDirectoryTab,
  filterAndSortDirectoryAgents,
} from "./agents-directory-model";

export interface AgentsDirectoryViewProps {
  items: readonly AgentsDirectoryItem[];
  initialTab?: AgentsDirectoryTab;
  initialSort?: AgentsDirectorySort;
  initialSearchOpen?: boolean;
  initialQuery?: string;
  onSelectAgent: (agentId: string) => void;
  onNewAgent: () => void;
  onTogglePin: (agentId: string) => void;
  onUnhide: (agentId: string) => void;
}

const SORT_OPTIONS: readonly {
  value: AgentsDirectorySort;
  labelKey: "agent.directory.sortRecent" | "agent.directory.sortName" | "agent.directory.sortPinned";
}[] = [
  { value: "recent", labelKey: "agent.directory.sortRecent" },
  { value: "name", labelKey: "agent.directory.sortName" },
  { value: "pinned", labelKey: "agent.directory.sortPinned" },
];

export function AgentsDirectoryView(props: AgentsDirectoryViewProps) {
  const { t } = useText();
  const [tab, setTab] = createSignal<AgentsDirectoryTab>(props.initialTab ?? "active");
  const [sort, setSort] = createSignal<AgentsDirectorySort>(props.initialSort ?? "recent");
  const [query, setQuery] = createSignal(props.initialQuery ?? "");
  const [searchOpen, setSearchOpen] = createSignal(Boolean(props.initialSearchOpen || props.initialQuery));

  const visibleItems = createMemo(() =>
    filterAndSortDirectoryAgents(props.items, {
      tab: tab(),
      query: query(),
      sort: sort(),
    }),
  );

  const hasQuery = () => query().trim().length > 0;

  function openSearch(): void {
    setSearchOpen(true);
  }

  function closeOrClearSearch(): void {
    setQuery("");
    setSearchOpen(false);
  }

  return (
    <section class="agents-directory-page" aria-labelledby="agents-directory-heading">
      <div class="agents-directory-container">
        <header class="agents-directory-header">
          <h1 id="agents-directory-heading" class="agents-directory-title">
            {t("agent.directory.title")}
          </h1>
          <div class="agents-directory-toolbar">
            <SlidingTabs.Root
              value={tab()}
              onChange={(next) => {
                if (next === "active" || next === "hidden") setTab(next);
              }}
            >
              <SlidingTabs.List aria-label={t("agent.directory.title")}>
                <SlidingTabs.Trigger value="active">{t("agent.directory.tabActive")}</SlidingTabs.Trigger>
                <SlidingTabs.Trigger value="hidden">{t("agent.directory.tabHidden")}</SlidingTabs.Trigger>
              </SlidingTabs.List>
            </SlidingTabs.Root>

            <div class="agents-directory-actions">
              <Show
                when={searchOpen()}
                fallback={
                  <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={t("agent.directory.searchLabel")}
                    onClick={openSearch}
                  >
                    <Search aria-hidden="true" />
                  </IconButton>
                }
              >
                <div class="agents-directory-search">
                  <Search class="agents-directory-search-icon" aria-hidden="true" />
                  <Input
                    class="agents-directory-search-input"
                    value={query()}
                    aria-label={t("agent.directory.searchLabel")}
                    placeholder={t("agent.directory.searchPlaceholder")}
                    onValueChange={setQuery}
                  />
                  <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    class="agents-directory-search-clear"
                    label={t("agent.directory.clearSearch")}
                    onClick={closeOrClearSearch}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                </div>
              </Show>

              <DropdownMenu.Root>
                <DropdownMenu.Trigger
                  as={Button}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  class="ui-icon-button"
                  aria-label={t("agent.directory.sortLabel")}
                >
                  <ArrowDownWideNarrow aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content class="agents-directory-sort-menu">
                    <For each={SORT_OPTIONS}>
                      {(option) => (
                        <DropdownMenu.Item class="agents-directory-sort-item" onSelect={() => setSort(option.value)}>
                          <span>{t(option.labelKey)}</span>
                          <Show when={sort() === option.value}>
                            <Check class="agents-directory-sort-check" aria-hidden="true" />
                          </Show>
                        </DropdownMenu.Item>
                      )}
                    </For>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>

              <Button
                type="button"
                variant="default"
                size="sm"
                class="agents-directory-new-button"
                onClick={() => props.onNewAgent()}
              >
                <Plus aria-hidden="true" />
                {t("agent.directory.newAgent")}
              </Button>
            </div>
          </div>
        </header>

        <Show
          when={visibleItems().length > 0}
          fallback={
            <div class="agents-directory-empty" role="status">
              <span class="agents-directory-empty-icon" aria-hidden="true">
                {hasQuery() ? <Search /> : tab() === "hidden" ? <EyeOff /> : <UsersRound />}
              </span>
              <h2>
                {hasQuery()
                  ? t("agent.directory.emptySearchTitle")
                  : tab() === "hidden"
                    ? t("agent.directory.emptyHiddenTitle")
                    : t("agent.directory.emptyActiveTitle")}
              </h2>
              <p>
                {hasQuery()
                  ? t("agent.directory.emptySearchDescription")
                  : tab() === "hidden"
                    ? t("agent.directory.emptyHiddenDescription")
                    : t("agent.directory.emptyActiveDescription")}
              </p>
            </div>
          }
        >
          <ul class="agents-directory-grid">
            <For each={visibleItems()}>
              {(item) => {
                const subtitle = () =>
                  item.working
                    ? `${t("agent.directory.statusWorking")} · ${item.updatedLabel}`
                    : item.title?.trim() || item.updatedLabel;
                return (
                  <li class="agents-directory-card" data-pinned={item.pinned ? "true" : undefined}>
                    <Button
                      type="button"
                      variant="ghost"
                      class="agents-directory-card-main"
                      onClick={() => props.onSelectAgent(item.id)}
                    >
                      <AgentAvatar
                        seed={item.avatarSeed || item.id}
                        url={item.avatarUrl ?? null}
                        mood={item.working ? "working" : "idle"}
                        motion="hover"
                        class="agents-directory-avatar"
                      />
                      <span class="agents-directory-card-copy">
                        <span class="agents-directory-card-name">{item.name}</span>
                        <span class="agents-directory-card-meta">{subtitle()}</span>
                      </span>
                    </Button>
                    <div class="agents-directory-card-action">
                      <Show
                        when={tab() === "hidden"}
                        fallback={
                          <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            class={["agents-directory-pin-button", { "is-pinned": Boolean(item.pinned) }]}
                            label={item.pinned ? t("agent.directory.unpin") : t("agent.directory.pin")}
                            aria-pressed={item.pinned ? "true" : "false"}
                            onClick={(event: MouseEvent) => {
                              event.stopPropagation();
                              props.onTogglePin(item.id);
                            }}
                          >
                            <Pin aria-hidden="true" />
                          </IconButton>
                        }
                      >
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          onClick={(event: MouseEvent) => {
                            event.stopPropagation();
                            props.onUnhide(item.id);
                          }}
                        >
                          {t("agent.directory.unhide")}
                        </Button>
                      </Show>
                    </div>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </div>
    </section>
  );
}
