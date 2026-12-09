import { BRAND_NAME } from "@crewbot/contracts/brand";
import type { SkillCategory } from "@crewbot/contracts/ipc";
import { Button, Heading, Text } from "@crewbot/ui";
import { useText } from "@crewbot/ui/text";
import { createEffect, createSignal, For, Match, Show, Switch, untrack } from "solid-js";
import { AgentLibrary, agentFromSource } from "./MarketplaceAgents";
import { AppAction, AppRow } from "./MarketplaceCards";
import {
  CompactMarketplaceCard,
  DiscoverSectionHead,
  formatStarCount,
  MarketplaceTipBanner,
} from "./MarketplaceDiscover";
import { MarketplaceNoMatchPlush } from "./MarketplaceNoMatchPlush";
import { AppLogo, MissingNotice } from "./MarketplaceParts";
import { GroupHead, MarketplaceSearch, SkillLibrary } from "./MarketplaceSkills";
import { CATEGORY_LABELS } from "./marketplace-listing";
import type { MarketplaceApp } from "./marketplace-model";
import { userSkills } from "./marketplace-skill-state";
import {
  appCategories,
  MARKETPLACE_TABS,
  type MarketplaceScope,
  type MarketplaceTab,
  matchesApp,
  ownedApps,
} from "./marketplace-view";

/** A category on the Apps tab shows this many apps, as on the Skills and Agents tabs. "See all" opens the rest. */
const APP_GROUP_LIMIT = 6;

const NO_MATCH = {
  agents: "marketplace.noMatch.agents",
  apps: "marketplace.noMatch.apps",
  skills: "marketplace.noMatch.skills",
} as const;

const EMPTY = {
  agents: "marketplace.empty.agents",
  apps: "marketplace.empty.apps",
  skills: "marketplace.empty.skills",
} as const;

const SHOW_TAB = {
  agents: "marketplace.noMatch.showAgents",
  apps: "marketplace.noMatch.showApps",
  skills: "marketplace.noMatch.showSkills",
} as const;

/** A tab with nothing to show: the filters hide it, the search finds nothing, or the catalog is empty. */
function NoMatch(props: {
  scope: MarketplaceScope;
  tab: MarketplaceTab;
  counts: () => Record<MarketplaceTab, number>;
  filtered: boolean;
  onClearFilters: () => void;
}) {
  const { t } = useText();
  const nav = () => props.scope.nav;
  const searching = () => nav().state.query.trim() !== "";
  const others = () => MARKETPLACE_TABS.filter((tab) => tab !== props.tab && props.counts()[tab] > 0);
  return (
    <div class="marketplace-empty">
      <MarketplaceNoMatchPlush />
      <Text as="p" variant="body-sm" tone="muted">
        {props.filtered ? t("marketplace.noMatch.filters") : searching() ? t(NO_MATCH[props.tab]) : t(EMPTY[props.tab])}
      </Text>
      <Show when={props.filtered || (searching() && others().length > 0)}>
        <div class="marketplace-empty-actions">
          <Show
            when={props.filtered}
            fallback={
              <For each={others()}>
                {(tab) => (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-cuelume-tap="select"
                    onClick={() =>
                      nav().set((draft) => {
                        draft.tab = tab;
                      })
                    }
                  >
                    {t(SHOW_TAB[tab], { count: props.counts()[tab] })}
                  </Button>
                )}
              </For>
            }
          >
            <Button type="button" variant="outline" size="sm" onClick={props.onClearFilters}>
              {t("marketplace.filter.clear")}
            </Button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** The rows of each kind after the search and the filters, and their counts. The side panel shows the counts too. */
export function createBrowseLists(scope: MarketplaceScope) {
  const { format } = useText();
  const model = () => scope.model;
  const state = () => scope.nav.state;
  // A Worker before the `verified` filter sends every agent, so the list filters by source too.
  const agents = () => scope.agents.items().filter((listing) => agentFromSource(listing, state().agentSource));
  const skills = () => scope.skills.items();
  const apps = () =>
    model()
      .apps()
      .filter((app) => matchesApp(app, state().query));
  const counts = (): Record<MarketplaceTab, number> => ({
    agents: agents().length,
    apps: apps().length,
    skills: skills().length,
  });
  return {
    agents,
    skills,
    apps,
    counts,
    searching: () => state().query.trim() !== "",
    /** A listing that pages shows "50+" while the server holds more rows than the loaded ones. */
    countLabel: (tab: MarketplaceTab) => {
      const more = (tab === "agents" && scope.agents.hasMore()) || (tab === "skills" && scope.skills.hasMore());
      return `${format.number(counts()[tab])}${more ? "+" : ""}`;
    },
  };
}

export type BrowseLists = ReturnType<typeof createBrowseLists>;

/** Apps in two columns of rows. */
function AppRows(props: { scope: MarketplaceScope; apps: readonly MarketplaceApp[] }) {
  return (
    /* Each read of the host makes new app objects, so the rows are kept by id: the element under the
       pointer or the focus stays. */
    <ul class="marketplace-app-list">
      <For each={props.apps} keyed={(app) => app.id}>
        {(app) => <AppRow scope={props.scope} app={app()} />}
      </For>
    </ul>
  );
}

/** The apps by category. Each category shows its first apps, also during a search; "See all" opens the category. */
function AppList(props: { scope: MarketplaceScope; lists: BrowseLists }) {
  const { t } = useText();
  return (
    <Show
      when={props.lists.apps().length > 0}
      fallback={
        <NoMatch
          scope={props.scope}
          tab="apps"
          counts={props.lists.counts}
          filtered={false}
          onClearFilters={() => undefined}
        />
      }
    >
      <For each={appCategories(props.lists.apps())} keyed={(group) => group.category}>
        {(group) => (
          <section
            class="marketplace-app-group"
            aria-labelledby={`marketplace-apps-${group().category}`}
            data-marketplace-shared={props.scope.nav.state.appGroup === group().category ? "" : undefined}
          >
            <GroupHead
              id={`marketplace-apps-${group().category}`}
              label={t(CATEGORY_LABELS[group().category])}
              count={group().apps.length}
              more={group().apps.length > APP_GROUP_LIMIT}
              onSeeAll={() => props.scope.nav.go({ kind: "appGroup", category: group().category })}
            />
            <AppRows scope={props.scope} apps={group().apps.slice(0, APP_GROUP_LIMIT)} />
          </section>
        )}
      </For>
    </Show>
  );
}

/** All apps of one category, on their own page. The search stays. */
export function AppGroupPage(props: { scope: MarketplaceScope; category: SkillCategory }) {
  const { t } = useText();
  const category = untrack(() => props.category);
  const nav = () => props.scope.nav;
  const label = () => t(CATEGORY_LABELS[category]);
  const apps = () =>
    appCategories(props.scope.model.apps().filter((app) => matchesApp(app, nav().state.query))).find(
      (group) => group.category === category,
    )?.apps ?? [];
  return (
    <div class="marketplace-view marketplace-browse marketplace-skill-group-page" data-marketplace-shared="">
      <header class="marketplace-browse-copy">
        <Heading as="h3" size="lg" class="marketplace-browse-title">
          {label()}
        </Heading>
      </header>
      <div class="marketplace-toolbar marketplace-skill-group-bar">
        <MarketplaceSearch nav={nav()} label={t("marketplace.skills.searchIn", { name: label() })} />
      </div>
      <Show
        when={apps().length > 0}
        fallback={
          <Text as="p" variant="body" tone="muted">
            {t("marketplace.noMatch.apps")}
          </Text>
        }
      >
        <section class="marketplace-skill-group-list" aria-label={label()}>
          <AppRows scope={props.scope} apps={apps()} />
        </section>
      </Show>
    </div>
  );
}

/** Compact discover card for an app / MCP connector. */
function AppDiscoverCard(props: { scope: MarketplaceScope; app: MarketplaceApp }) {
  const { t } = useText();
  const open = () => props.scope.nav.go({ kind: "app", id: props.app.id });
  const creator = () => (props.app.kind === "plugin" ? props.app.plugin.creatorName : BRAND_NAME);
  const stars = () => {
    if (props.app.kind !== "plugin") return undefined;
    const maybeStars = props.app.plugin.stars;
    return typeof maybeStars === "number" && maybeStars > 0 ? maybeStars : undefined;
  };
  const meta = () => {
    const parts = [creator()];
    const count = stars();
    if (count !== undefined) parts.push(`★ ${formatStarCount(count)}`);
    return parts.join(" · ");
  };
  return (
    <CompactMarketplaceCard
      class="marketplace-tile-card"
      icon={<AppLogo app={props.app} />}
      title={props.app.name}
      description={props.app.tagline}
      meta={meta()}
      metaTitle={t("marketplace.card.by", { name: creator() })}
      openLabel={t("marketplace.open", { name: props.app.name })}
      onOpen={open}
      actions={<AppAction scope={props.scope} app={props.app} size="sm" />}
    />
  );
}

/** Curated Discover and Mine layout for the Connectors tab. */
function AppsSectionView(props: { scope: MarketplaceScope; lists: BrowseLists }) {
  const { t } = useText();
  const model = () => props.scope.model;
  const nav = () => props.scope.nav;
  const state = () => props.scope.nav.state;
  const [tipDismissed, setTipDismissed] = createSignal(false);

  const filteredApps = () => props.lists.apps();
  const mineApps = () => ownedApps(model().apps()).filter((app) => matchesApp(app, state().query));

  const forYouApps = () => filteredApps().slice(0, 6);
  const newApps = () => {
    const picked = new Set(forYouApps().map((app) => app.id));
    return filteredApps()
      .filter((app) => !picked.has(app.id))
      .slice(0, 6);
  };

  return (
    <Show
      when={state().scope === "discover"}
      fallback={
        <div class="marketplace-stack">
          <DiscoverSectionHead title={t("marketplace.apps.yours")} count={mineApps().length} />
          <Show
            when={mineApps().length > 0}
            fallback={
              <div class="marketplace-empty">
                <MarketplaceNoMatchPlush />
                <Text as="p" variant="body" tone="muted">
                  {t("marketplace.apps.none")}
                </Text>
                <Show when={model().addServer}>
                  {(add) => (
                    <Button type="button" size="sm" onClick={() => add()()}>
                      {t("marketplace.app.addCustom")}
                    </Button>
                  )}
                </Show>
              </div>
            }
          >
            <div class="marketplace-compact-grid">
              <For each={mineApps()} keyed={(app) => app.id}>
                {(app) => <AppDiscoverCard scope={props.scope} app={app()} />}
              </For>
            </div>
          </Show>
        </div>
      }
    >
      <Show
        when={!props.lists.searching()}
        fallback={
          <div class="marketplace-stack">
            <AppList scope={props.scope} lists={props.lists} />
          </div>
        }
      >
        <Show
          when={filteredApps().length > 0}
          fallback={
            <NoMatch
              scope={props.scope}
              tab="apps"
              counts={props.lists.counts}
              filtered={false}
              onClearFilters={() => undefined}
            />
          }
        >
          <section class="marketplace-stack" aria-label={t("marketplace.description.apps")}>
            <Show when={!tipDismissed()}>
              <MarketplaceTipBanner
                title={t("marketplace.c6.tipTitle")}
                description={t("marketplace.c6.tipDescription")}
                actionLabel={t("marketplace.c6.tipAction")}
                onAction={() =>
                  nav().set((draft) => {
                    draft.tab = "skills";
                    draft.scope = "discover";
                  })
                }
                dismissLabel={t("marketplace.c6.dismissTip")}
                onDismiss={() => setTipDismissed(true)}
              />
            </Show>

            <Show when={forYouApps().length > 0}>
              <section class="marketplace-discover-section" aria-label={t("marketplace.section.forYou")}>
                <DiscoverSectionHead title={t("marketplace.section.forYou")} />
                <div class="marketplace-compact-grid">
                  <For each={forYouApps()} keyed={(app) => app.id}>
                    {(app) => <AppDiscoverCard scope={props.scope} app={app()} />}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={newApps().length > 0}>
              <section
                class="marketplace-discover-section"
                aria-label={t("marketplace.section.new", { name: t("marketplace.tab.apps") })}
              >
                <DiscoverSectionHead
                  title={t("marketplace.section.new", { name: t("marketplace.tab.apps") })}
                  seeAllLabel={t("marketplace.skills.seeAll")}
                  onSeeAll={() => {
                    const firstGroup = appCategories(filteredApps())[0];
                    if (firstGroup) nav().go({ kind: "appGroup", category: firstGroup.category });
                  }}
                />
                <div class="marketplace-compact-grid">
                  <For each={newApps()} keyed={(app) => app.id}>
                    {(app) => <AppDiscoverCard scope={props.scope} app={app()} />}
                  </For>
                </div>
              </section>
            </Show>

            <AppList scope={props.scope} lists={props.lists} />
          </section>
        </Show>
      </Show>
    </Show>
  );
}

/** The list of the kind that the top bar selected. */
export function MarketplaceBrowse(props: { scope: MarketplaceScope; lists: BrowseLists }) {
  const { t } = useText();
  const model = () => props.scope.model;
  const nav = () => props.scope.nav;
  const state = () => props.scope.nav.state;

  /* "Your skills" and the agents of each skill row need each agent's skills. */
  createEffect(
    () => state().tab === "skills" || state().scope === "mine",
    (needSkills) => {
      if (needSkills) model().readSkills();
    },
  );

  const clearSkillSource = () =>
    nav().set((draft) => {
      draft.skillSource = null;
    });
  const clearAgentSource = () =>
    nav().set((draft) => {
      draft.agentSource = null;
    });

  const installedAppsCount = () => ownedApps(model().apps()).filter((app) => matchesApp(app, state().query)).length;
  const installedSkillsCount = () => {
    const q = state().query.trim().toLowerCase();
    return userSkills(model(), props.lists.skills()).filter(
      (skill) => !q || `${skill.name} ${skill.description ?? ""}`.toLowerCase().includes(q),
    ).length;
  };
  const installedAgentsCount = () =>
    props.lists.agents().filter((listing) => model().agentState(listing) !== "add").length;
  const hasAnyInstalled = () => installedAppsCount() > 0 || installedSkillsCount() > 0 || installedAgentsCount() > 0;

  return (
    <Show
      when={state().scope === "discover"}
      fallback={
        <div class="marketplace-view marketplace-browse">
          <Show
            when={hasAnyInstalled()}
            fallback={
              <div class="marketplace-empty">
                <MarketplaceNoMatchPlush />
                <h2 class="marketplace-empty-title">{t("marketplace.c6.installedEmptyTitle")}</h2>
                <Text as="p" variant="body-sm" tone="muted">
                  {t("marketplace.c6.installedEmptyDescription")}
                </Text>
              </div>
            }
          >
            <div class="marketplace-stack">
              <Show when={installedAppsCount() > 0}>
                <AppsSectionView scope={props.scope} lists={props.lists} />
              </Show>
              <Show when={installedSkillsCount() > 0}>
                <SkillLibrary
                  scope={props.scope}
                  noMatch={
                    <NoMatch
                      scope={props.scope}
                      tab="skills"
                      counts={props.lists.counts}
                      filtered={false}
                      onClearFilters={clearSkillSource}
                    />
                  }
                />
              </Show>
              <Show when={installedAgentsCount() > 0}>
                <AgentLibrary
                  scope={props.scope}
                  noMatch={
                    <NoMatch
                      scope={props.scope}
                      tab="agents"
                      counts={props.lists.counts}
                      filtered={false}
                      onClearFilters={clearAgentSource}
                    />
                  }
                />
              </Show>
            </div>
          </Show>
        </div>
      }
    >
      <Switch>
        <Match when={state().tab === "skills"}>
          <SkillLibrary
            scope={props.scope}
            noMatch={
              <NoMatch
                scope={props.scope}
                tab="skills"
                counts={props.lists.counts}
                filtered={state().skillSource !== null}
                onClearFilters={clearSkillSource}
              />
            }
          />
        </Match>
        <Match when={state().tab === "agents"}>
          <AgentLibrary
            scope={props.scope}
            noMatch={
              <NoMatch
                scope={props.scope}
                tab="agents"
                counts={props.lists.counts}
                filtered={state().agentSource !== null}
                onClearFilters={clearAgentSource}
              />
            }
          />
        </Match>
        <Match when={state().tab === "apps"}>
          <div class="marketplace-view marketplace-browse">
            <div class="marketplace-stack">
              <Show when={state().missingApp}>
                <MissingNotice>{t("marketplace.plugins.missing")}</MissingNotice>
              </Show>
              <AppsSectionView scope={props.scope} lists={props.lists} />
            </div>
          </div>
        </Match>
      </Switch>
    </Show>
  );
}
