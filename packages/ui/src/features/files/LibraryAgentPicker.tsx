import { Archive, Button, ChevronDown, Input, Popover, Search, UsersRound } from "@crewbot/ui";
import type { AgentProfile } from "@crewbot/ui/data";
import { useText } from "@crewbot/ui/text";
import { createMemo, createSignal, For, Show } from "solid-js";
import { AgentAvatar } from "../agents/AgentAvatar";
import { ALL_FILES, type LibraryLocation, REMOVED_AGENTS } from "./library-folders-view";

const AGENT_SEARCH_THRESHOLD = 8;
const STACK_LIMIT = 3;

export interface LibraryAgentStat {
  agent: AgentProfile;
  count: number;
}

export interface LibraryAgentPickerProps {
  /** Agents sorted by file count descending, then name. */
  agents: readonly LibraryAgentStat[];
  /** Total files on the server (including removed agents). */
  totalCount: number;
  /** Files belonging to agents that are no longer on the server. */
  removedCount: number;
  /** Show the "Deleted assistants" row once the agent list has loaded. */
  showRemoved: boolean;
  place: LibraryLocation;
  onSelect: (place: LibraryLocation) => void;
}

/**
 * Toolbar pill picker for filtering the Library by assistant. Shows up to 3 stacked avatars of the
 * assistants with the most files when "All assistants" is active, or the selected assistant's avatar
 * and name. Opens a Kobalte Popover with share bars, deleted-assistants scope, and an inline search
 * box when more than 8 assistants exist.
 */
export function LibraryAgentPicker(props: LibraryAgentPickerProps) {
  const { t, format } = useText();
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  let listRef: HTMLDivElement | undefined;

  const activeAgent = createMemo(() => {
    const at = props.place;
    if (at.kind !== "agent" && at.kind !== "folder") return undefined;
    return props.agents.find((entry) => entry.agent.id === at.agentId)?.agent;
  });

  const stackedAgents = createMemo(() => props.agents.slice(0, STACK_LIMIT));
  const showSearch = () => props.agents.length > AGENT_SEARCH_THRESHOLD;

  const filteredAgents = createMemo(() => {
    const q = query().trim().toLocaleLowerCase();
    if (!showSearch() || !q) return props.agents;
    return props.agents.filter((entry) => entry.agent.name.toLocaleLowerCase().includes(q));
  });

  const isAll = () => props.place.kind === "all";
  const isRemoved = () => props.place.kind === "removed";
  const isAgentSelected = (agentId: string) => {
    const at = props.place;
    return (at.kind === "agent" || at.kind === "folder") && at.agentId === agentId;
  };

  function choose(next: LibraryLocation): void {
    props.onSelect(next);
    setOpen(false);
    setQuery("");
  }

  function handleOpenChange(next: boolean): void {
    setOpen(next);
    if (!next) setQuery("");
  }

  function handlePopoverKeyDown(event: KeyboardEvent): void {
    if (!listRef) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    const isInInput = document.activeElement instanceof HTMLInputElement;
    if (isInInput && (event.key === "Home" || event.key === "End")) return;
    const options = [...listRef.querySelectorAll<HTMLButtonElement>("button[data-agent-option]:not(:disabled)")];
    if (options.length === 0) return;
    const focused = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    const currentIndex = focused ? options.indexOf(focused) : -1;
    let nextIndex = 0;
    if (event.key === "ArrowDown") nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % options.length;
    else if (event.key === "ArrowUp")
      nextIndex = currentIndex <= 0 ? options.length - 1 : (currentIndex - 1) % options.length;
    else if (event.key === "Home") nextIndex = 0;
    else nextIndex = options.length - 1;
    event.preventDefault();
    options[nextIndex]?.focus();
  }

  const sharePercent = (count: number) => (props.totalCount > 0 ? Math.round((count / props.totalCount) * 100) : 0);

  return (
    <Popover.Root open={open()} onOpenChange={handleOpenChange} placement="bottom-start" gutter={6}>
      <Popover.Trigger
        as={Button}
        type="button"
        variant="ghost"
        class="library-agent-trigger"
        aria-label={t("files.library.filterByAgent")}
      >
        <Show
          when={activeAgent()}
          keyed
          fallback={
            <Show
              when={!isRemoved()}
              fallback={
                <>
                  <Archive class="library-agent-trigger-icon" aria-hidden="true" />
                  <span class="library-agent-trigger-label library-truncate">{t("files.library.removedAgents")}</span>
                </>
              }
            >
              <Show
                when={stackedAgents().length > 0}
                fallback={<UsersRound class="library-agent-trigger-icon" aria-hidden="true" />}
              >
                <span class="library-agent-stack" aria-hidden="true">
                  <For each={stackedAgents()}>
                    {(entry) => (
                      <span class="library-agent-stack-ring">
                        <AgentAvatar agent={entry.agent} motion="idle" class="library-agent-stack-avatar" />
                      </span>
                    )}
                  </For>
                </span>
              </Show>
              <span class="library-agent-trigger-label library-truncate">{t("files.library.allAgents")}</span>
            </Show>
          }
        >
          {(agent) => (
            <>
              <AgentAvatar agent={agent} motion="idle" class="library-agent-single-avatar" />
              <span class="library-agent-trigger-label library-truncate" dir="auto">
                {agent.name}
              </span>
            </>
          )}
        </Show>
        <ChevronDown class="library-agent-chevron" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content class="ui-popover-menu-surface library-agent-popover" onKeyDown={handlePopoverKeyDown}>
          <Popover.Title class="sr-only">{t("files.library.filterByAgent")}</Popover.Title>
          <Show when={showSearch()}>
            <div class="library-agent-search-wrap">
              <Search class="library-agent-search-icon" aria-hidden="true" />
              <Input
                type="search"
                size="sm"
                class="library-agent-search-input"
                placeholder={t("files.library.searchAgents")}
                aria-label={t("files.library.searchAgents")}
                value={query()}
                onValueChange={setQuery}
              />
            </div>
          </Show>
          <div ref={listRef} class="library-agent-popover-list">
            <Button
              type="button"
              variant="ghost"
              aria-pressed={isAll() ? "true" : "false"}
              data-agent-option=""
              data-selected={isAll() ? "true" : undefined}
              class="library-agent-option"
              onClick={() => choose(ALL_FILES)}
            >
              <span class="library-agent-all-badge" aria-hidden="true">
                <UsersRound class="library-agent-all-icon" />
              </span>
              <span class="library-agent-option-name library-truncate">{t("files.library.allAgents")}</span>
              <span class="library-agent-option-count">{format.number(props.totalCount)}</span>
            </Button>

            <Show when={props.agents.length > 0}>
              <hr class="library-agent-sep" />
              <div class="library-agent-scroll">
                <Show
                  when={filteredAgents().length > 0}
                  fallback={<p class="library-agent-empty">{t("files.library.noMatchingAgents")}</p>}
                >
                  <For each={filteredAgents()}>
                    {(entry) => {
                      const selected = () => isAgentSelected(entry.agent.id);
                      const percent = () => sharePercent(entry.count);
                      return (
                        <Button
                          type="button"
                          variant="ghost"
                          aria-pressed={selected() ? "true" : "false"}
                          data-agent-option=""
                          data-selected={selected() ? "true" : undefined}
                          class="library-agent-option"
                          onClick={() => choose({ kind: "agent", agentId: entry.agent.id })}
                        >
                          <AgentAvatar agent={entry.agent} motion="idle" class="library-agent-option-avatar" />
                          <span class="library-agent-option-name library-truncate" dir="auto">
                            {entry.agent.name}
                          </span>
                          <span class="library-agent-share" aria-hidden="true">
                            <span
                              class="library-agent-share-fill"
                              data-nonzero={entry.count > 0 ? "true" : undefined}
                              style={{ width: `${percent()}%` }}
                            />
                          </span>
                          <span class="library-agent-option-count">{format.number(entry.count)}</span>
                        </Button>
                      );
                    }}
                  </For>
                </Show>
              </div>
            </Show>

            <Show when={props.showRemoved}>
              <hr class="library-agent-sep" />
              <Button
                type="button"
                variant="ghost"
                aria-pressed={isRemoved() ? "true" : "false"}
                data-agent-option=""
                data-selected={isRemoved() ? "true" : undefined}
                disabled={props.removedCount === 0 && !isRemoved()}
                class="library-agent-option library-agent-option-removed"
                onClick={() => choose(REMOVED_AGENTS)}
              >
                <span class="library-agent-removed-badge" aria-hidden="true">
                  <Archive class="library-agent-removed-icon" />
                </span>
                <span class="library-agent-option-name library-truncate">{t("files.library.removedAgents")}</span>
                <span class="library-agent-option-count">{format.number(props.removedCount)}</span>
              </Button>
            </Show>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
