import {
  ArrowDownWideNarrow,
  Button,
  ChevronDown,
  DropdownMenu,
  Filter,
  IconButton,
  Input,
  Plus,
  RefreshCw,
  Search,
  SlidingTabs,
} from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { For, Show } from "solid-js";
import { MenuCheck } from "./MarketplaceParts";
import { githubLinkOf } from "./marketplace-github";
import type { MarketplaceModel } from "./marketplace-model";
import {
  MARKETPLACE_TABS,
  type MarketplaceNavigation,
  type MarketplaceTab,
  type SkillSource,
} from "./marketplace-view";

type TopBarTab = MarketplaceTab | "installed";

/** Top unified navigation and control bar matching C-6 layout. */
export function MarketplaceTopBar(props: {
  nav: MarketplaceNavigation;
  model: MarketplaceModel;
  titleRef: (element: HTMLElement) => void;
}) {
  const { t } = useText();
  let searchInput: HTMLInputElement | undefined;

  const tab = () => props.nav.state.tab;
  const isInstalled = () => props.nav.state.scope === "mine";
  const topTab = (): TopBarTab => (isInstalled() ? "installed" : tab());

  const setTopTab = (value: string) => {
    if (value === "installed") {
      props.nav.set((draft) => {
        draft.scope = "mine";
      });
      return;
    }
    const next = MARKETPLACE_TABS.find((item) => item === value);
    if (!next) return;
    props.nav.set((draft) => {
      draft.scope = "discover";
      draft.tab = next;
    });
  };

  const searchPlaceholder = () =>
    !isInstalled() && tab() === "skills" && props.model.readGithubSkills
      ? t("marketplace.skills.github.search")
      : t("marketplace.c6.searchPlaceholder");

  const activeSource = (): SkillSource | null =>
    tab() === "agents" ? props.nav.state.agentSource : props.nav.state.skillSource;

  const setSource = (source: SkillSource | null) => {
    props.nav.set((draft) => {
      if (draft.tab === "agents") draft.agentSource = source;
      else draft.skillSource = source;
    });
  };

  const canCreateSkill = () => {
    const create = props.model.createSkill;
    const agentId = props.model.activeAgentId() || props.model.agents()[0]?.id;
    return create && agentId ? () => create(agentId) : undefined;
  };

  const hasAddMenuAction = () => Boolean(canCreateSkill() || props.model.readGithubSkills || props.model.addServer);

  const focusGithubSearch = () => {
    props.nav.set((draft) => {
      draft.tab = "skills";
      draft.scope = "discover";
    });
    window.requestAnimationFrame(() => {
      searchInput?.focus();
    });
  };

  const sortOptions = () =>
    [
      { value: "installs" as const, label: t("marketplace.skills.sort.installs") },
      { value: "updated" as const, label: t("marketplace.skills.sort.updated") },
      { value: "name" as const, label: t("marketplace.skills.sort.name") },
    ] as const;

  const sourceOptions = () =>
    [
      { value: null, label: t("marketplace.skills.source.all") },
      { value: "verified" as const, label: t("marketplace.skills.source.verified") },
      { value: "public" as const, label: t("marketplace.skills.source.public") },
    ] as const;

  return (
    <header class="marketplace-topbar">
      <h1 ref={props.titleRef} tabindex={-1} class="marketplace-nav-title marketplace-topbar-title">
        {t("marketplace.c6.title")}
      </h1>
      <div class="marketplace-topbar-row">
        <div class="marketplace-topbar-left">
          <SlidingTabs.Root value={topTab()} onChange={setTopTab}>
            <SlidingTabs.List class="marketplace-scope-tabs" aria-label={t("marketplace.kinds")}>
              <SlidingTabs.Trigger value="apps" data-cuelume-tap="navigate">
                {t("marketplace.c6.tabConnectors")}
              </SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="skills" data-cuelume-tap="navigate">
                {t("marketplace.tab.skills")}
              </SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="agents" data-cuelume-tap="navigate">
                {t("marketplace.tab.agents")}
              </SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="installed" data-cuelume-tap="navigate">
                {t("marketplace.c6.tabInstalled")}
              </SlidingTabs.Trigger>
            </SlidingTabs.List>
          </SlidingTabs.Root>
        </div>

        <div class="marketplace-topbar-right">
          <label class="marketplace-top-search">
            <Search aria-hidden="true" />
            <Input
              ref={(element) => {
                searchInput = element;
              }}
              type="search"
              size="sm"
              aria-label={t("marketplace.search.label")}
              placeholder={searchPlaceholder()}
              value={props.nav.state.query}
              onInput={(event) => {
                const value = event.currentTarget.value;
                const isGithub = githubLinkOf(props.model, value) !== null;
                props.nav.set((draft) => {
                  draft.query = value;
                  if (isGithub) {
                    draft.scope = "discover";
                    draft.tab = "skills";
                  }
                });
              }}
            />
          </label>

          <Show when={!isInstalled() && (tab() === "skills" || tab() === "agents")}>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger
                as={IconButton}
                size="icon-sm"
                variant="ghost"
                label={t("marketplace.skills.sourceLabel")}
                class="marketplace-topbar-icon-btn"
                data-filtered={activeSource() !== null ? "" : undefined}
              >
                <Filter aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="marketplace-menu">
                  <For each={sourceOptions()}>
                    {(option) => (
                      <DropdownMenu.Item onSelect={() => setSource(option.value)}>
                        <MenuCheck on={activeSource() === option.value} />
                        <span>{option.label}</span>
                      </DropdownMenu.Item>
                    )}
                  </For>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </Show>

          <Show when={!isInstalled() && tab() === "skills"}>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger
                as={IconButton}
                size="icon-sm"
                variant="ghost"
                label={t("marketplace.skills.sortLabel")}
                class="marketplace-topbar-icon-btn"
              >
                <ArrowDownWideNarrow aria-hidden="true" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="marketplace-menu">
                  <For each={sortOptions()}>
                    {(option) => (
                      <DropdownMenu.Item
                        onSelect={() =>
                          props.nav.set((draft) => {
                            draft.skillSort = option.value;
                          })
                        }
                      >
                        <MenuCheck on={props.nav.state.skillSort === option.value} />
                        <span>{option.label}</span>
                      </DropdownMenu.Item>
                    )}
                  </For>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </Show>

          <Show when={props.model.refreshCatalog}>
            {(refreshCatalog) => (
              <IconButton
                size="icon-sm"
                variant="ghost"
                class="marketplace-topbar-icon-btn"
                label={t("marketplace.syncCatalog")}
                disabled={props.model.refreshingCatalog?.()}
                onClick={() => void refreshCatalog()()}
              >
                <RefreshCw class={props.model.refreshingCatalog?.() ? "icon-spinning" : ""} aria-hidden="true" />
              </IconButton>
            )}
          </Show>

          <DropdownMenu.Root>
            <DropdownMenu.Trigger
              as={Button}
              type="button"
              size="sm"
              variant="default"
              class="marketplace-top-add"
              disabled={!hasAddMenuAction()}
            >
              <Plus aria-hidden="true" />
              <span>{t("marketplace.skills.add")}</span>
              <ChevronDown aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="marketplace-menu">
                <Show when={canCreateSkill()}>
                  {(create) => (
                    <DropdownMenu.Item onSelect={() => create()()}>
                      <span>{t("skill.toolbar.create")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.model.readGithubSkills}>
                  <DropdownMenu.Item onSelect={focusGithubSearch}>
                    <span>{t("marketplace.skills.github.search")}</span>
                  </DropdownMenu.Item>
                </Show>
                <Show when={props.model.addServer}>
                  {(addServer) => (
                    <DropdownMenu.Item onSelect={() => addServer()()}>
                      <span>{t("marketplace.app.addCustom")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
    </header>
  );
}
