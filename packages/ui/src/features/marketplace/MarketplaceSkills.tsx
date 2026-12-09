import {
  githubSkillUrl,
  type InstalledSkill,
  type MarketplaceSkillSort,
  type MarketplaceSkillSummary,
  SKILL_CATEGORIES,
  type SkillCategory,
} from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import {
  Button,
  buttonVariants,
  ChevronDown,
  ChevronRight,
  Code,
  DropdownMenu,
  ExternalLink,
  FileText,
  Heading,
  IconButton,
  Input,
  Palette,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidingTabs,
  Text,
  Zap,
} from "@crewbot/ui";
import { SkillGradient } from "@crewbot/ui/skill-gradient";
import { useText } from "@crewbot/ui/text";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { CompactAddSkillButton, DialogAgents, type DialogSkill } from "./MarketplaceAgentsDialog";
import { useInstalls } from "./MarketplaceCards";
import {
  CompactMarketplaceCard,
  DiscoverSectionHead,
  formatStarCount,
  MarketplaceFilterChips,
} from "./MarketplaceDiscover";
import { ListingPanel, MenuCheck, MissingNotice, SkillMark } from "./MarketplaceParts";
import { MarketplaceShowcase, topStarredSkills } from "./MarketplaceShowcase";
import { createGithubRead, GithubTrustNote, githubLinkOf, githubListings } from "./marketplace-github";
import { CATEGORY_LABELS, createMarketplaceListing } from "./marketplace-listing";
import type { MarketplaceModel } from "./marketplace-model";
import { moveView } from "./marketplace-motion";
import {
  agentsWith,
  bySort,
  matches,
  outdated,
  type SortKey,
  userSkills,
  useSkillWords,
} from "./marketplace-skill-state";
import {
  type MarketplaceNavigation,
  type MarketplaceScope,
  type SkillGroup,
  type SkillSource,
  sourceVerified,
} from "./marketplace-view";

/** A group on the Skills tab shows this many skills. "See all" opens the group on its own page. */
const GROUP_LIMIT = 6;
/** "For you" beside the star leaderboard shows 4 cards in a 2×2 grid. */
const FOR_YOU_LIMIT = 4;
/** Star leaderboard shows top 5 skills ranked strictly by real `stars`. */
const TOP_STARS_LIMIT = 5;
/** "Your skills" on its own page shows this many, and Load more adds this many. */
const PAGE_SIZE = 24;
/** A catalog group page starts with this many cards. */
const FEATURED_LIMIT = 3;

const SKILL_SCENARIOS = [
  { category: "productivity", descKey: "marketplace.scenario.productivityDesc" },
  { category: "documents", descKey: "marketplace.scenario.documentsDesc" },
  { category: "design", descKey: "marketplace.scenario.designDesc" },
  { category: "coding", descKey: "marketplace.scenario.codingDesc" },
] as const satisfies readonly { category: SkillCategory; descKey: AppTextKey }[];

/**
 * Returns skills sorted newest-first by their real `updatedAt` timestamp (with `installs` and
 * `name` as deterministic tie-breakers). Skills missing `updatedAt` sort after dated entries.
 */
export function newestSkills(
  skills: readonly MarketplaceSkillSummary[],
  limit = GROUP_LIMIT,
): MarketplaceSkillSummary[] {
  const stampOf = (value: string | undefined): number => {
    if (!value) return Number.NEGATIVE_INFINITY;
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
  };
  return [...skills]
    .sort(
      (left, right) =>
        stampOf(right.updatedAt) - stampOf(left.updatedAt) ||
        (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "") ||
        right.installs - left.installs ||
        left.name.localeCompare(right.name),
    )
    .slice(0, limit);
}

const SORTS: readonly MarketplaceSkillSort[] = ["installs", "updated", "name"];
const SORT_LABEL = {
  installs: "marketplace.skills.sort.installs",
  updated: "marketplace.skills.sort.updated",
  name: "marketplace.skills.sort.name",
} as const satisfies Record<MarketplaceSkillSort, AppTextKey>;

const SOURCES: readonly SkillSource[] = ["verified", "public"];
const SOURCE_LABEL = {
  verified: "marketplace.skills.source.verified",
  public: "marketplace.skills.source.public",
} as const satisfies Record<SkillSource, AppTextKey>;

function sourceOfValue(value: string): SkillSource | null {
  return SOURCES.find((source) => source === value) ?? null;
}

function groupLabel(group: SkillGroup): AppTextKey {
  if (group === "yours") return "marketplace.skills.yours";
  if (group === "all") return "marketplace.skills.all";
  return CATEGORY_LABELS[group];
}

/**
 * The rows of the Skills tab and of a group page. "Your skills": the skills that the agents have, by
 * name. The catalog: the skills of `items` that no agent has, by category. A source shows only the
 * catalog skills of that source; a skill made on this computer then does not show.
 */
function createSkillRows(scope: MarketplaceScope, items: () => readonly MarketplaceSkillSummary[]) {
  const model = () => scope.model;
  const state = () => scope.nav.state;
  /* Each listing that a list brought, so a row of the user's keeps its icon and its source after a search. */
  const seen = new Map<string, MarketplaceSkillSummary>();
  /* The listings of the user's skills that no page brought: a page holds only the first skills of the catalog. */
  const [read, setRead] = createStore<{ listings: Record<string, MarketplaceSkillSummary> }>({ listings: {} });
  const listings = createMemo(() => {
    for (const listing of Object.values(read.listings)) seen.set(listing.id, listing);
    for (const listing of scope.skills.items()) seen.set(listing.id, listing);
    for (const listing of items()) seen.set(listing.id, listing);
    return new Map(seen);
  });
  const listingOf = (skillId: string) => listings().get(skillId);
  const fromSource = (skillId: string) => {
    const source = state().skillSource;
    if (source === null) return true;
    const listing = listingOf(skillId);
    return listing !== undefined && (listing.verified === true) === (source === "verified");
  };
  const owned = (skillId: string) => agentsWith(model(), skillId).length > 0;
  /** Each skill of the user's, with no source and no search. */
  const all = createMemo(() => userSkills(model(), scope.skills.items()));
  /* A skill made on this computer has no catalog source, so it needs no listing. Each skill is read once. */
  const asked = new Set<string>();
  createEffect(
    () => all().filter((skill) => skill.origin !== "local" && !asked.has(skill.skillId) && !listingOf(skill.skillId)),
    (missing) => {
      for (const skill of missing) {
        asked.add(skill.skillId);
        void model()
          .skillListing(skill.skillId)
          .then((listing) => {
            if (!listing) return;
            setRead((draft) => {
              draft.listings[listing.id] = listing;
            });
          });
      }
    },
  );
  const mine = createMemo(() =>
    all().filter(
      (skill) => fromSource(skill.skillId) && matches(state().query, `${skill.name} ${skill.description ?? ""}`),
    ),
  );
  /* The listing already holds only the source and the search. */
  const available = createMemo(() => items().filter((skill) => !owned(skill.id)));
  const sortKey = (skill: InstalledSkill): SortKey => {
    const listing = listingOf(skill.skillId);
    return { name: skill.name, installs: listing?.installs ?? 0, updatedAt: listing?.updatedAt ?? "" };
  };
  /** A catalog skill opens its page. A skill with no loaded listing opens the page of the installed skill. */
  const open = (skillId: string) => {
    const listing = listingOf(skillId);
    // `go`, so that a skill opened from a group page goes back to it.
    scope.nav.go(listing ? { kind: "skill", listing } : { kind: "localSkill", skillId });
  };
  return { listingOf, all, mine, available, sortKey, open };
}
type SkillRows = ReturnType<typeof createSkillRows>;

/** Update on each of the agents that has an older version. An icon: the row line already says "Update available". */
function UpdateButton(props: { model: MarketplaceModel; skill: DialogSkill; version: number | undefined }) {
  const { t } = useText();
  const old = () =>
    agentsWith(props.model, props.skill.id).filter((agent) =>
      outdated(props.model.installedSkill(agent.id, props.skill.id), props.version),
    );
  return (
    <Show when={old().length > 0}>
      <IconButton
        type="button"
        variant="outline"
        label={t("skill.updateName", { name: props.skill.name })}
        disabled={props.model.skillBusy(props.skill.id)}
        onClick={() =>
          void props.model.updateSkill(
            props.skill,
            old().map((agent) => agent.id),
          )
        }
      >
        <RefreshCw aria-hidden="true" />
      </IconButton>
    </Show>
  );
}

/** The shield after a verified skill's or agent's name. */
export function VerifiedMark(props: { on: boolean }) {
  const { t } = useText();
  return (
    <Show when={props.on}>
      <ShieldCheck class="marketplace-skill-verified" aria-hidden="true" />
      <span class="marketplace-visually-hidden">{t("marketplace.skills.source.verified")}</span>
    </Show>
  );
}

/** One skill as an app row. The hit area opens the skill page; the actions go at the end. */
function LibraryRow(props: {
  name: string;
  iconUrl: string | null | undefined;
  verified: boolean;
  /** A state that asks the user to act. It replaces the resting line. */
  line: string | undefined;
  fallback: string;
  onOpen: () => void;
  children: JSX.Element;
}) {
  const { t } = useText();
  const mark = () => ({ iconUrl: props.iconUrl ?? null });
  return (
    <li class="marketplace-app-row marketplace-skill-row">
      <Button
        type="button"
        variant="ghost"
        class="marketplace-app-row-hit"
        aria-label={t("marketplace.open", { name: props.name })}
        onClick={props.onOpen}
      />
      <SkillMark skill={mark()} size="md" />
      <span class="marketplace-app-row-copy">
        <span class="marketplace-skill-name">
          <span class="marketplace-app-row-name">{props.name}</span>
          <VerifiedMark on={props.verified} />
        </span>
        <span class={{ "marketplace-app-row-tagline": true, "marketplace-skill-attention": props.line !== undefined }}>
          {props.line ?? props.fallback}
        </span>
      </span>
      <span class="marketplace-app-row-status marketplace-skill-row-actions">{props.children}</span>
    </li>
  );
}

function OwnRows(props: { scope: MarketplaceScope; rows: SkillRows; skills: readonly InstalledSkill[] }) {
  const words = useSkillWords(() => props.scope.model);
  const version = (skillId: string) => props.rows.listingOf(skillId)?.version;
  return (
    <ul class="marketplace-app-list marketplace-skill-list">
      <For each={props.skills} keyed={(skill) => skill.skillId}>
        {(skill) => (
          <LibraryRow
            name={skill().name}
            iconUrl={props.rows.listingOf(skill().skillId)?.iconUrl}
            verified={props.rows.listingOf(skill().skillId)?.verified === true}
            line={words.stateOn(skill().skillId, version(skill().skillId))}
            fallback={words.restingLine(skill())}
            onOpen={() => props.rows.open(skill().skillId)}
          >
            <UpdateButton
              model={props.scope.model}
              skill={{ id: skill().skillId, name: skill().name }}
              version={version(skill().skillId)}
            />
            <DialogAgents
              model={props.scope.model}
              skill={{
                id: skill().skillId,
                name: skill().name,
                iconUrl: props.rows.listingOf(skill().skillId)?.iconUrl,
              }}
            />
          </LibraryRow>
        )}
      </For>
    </ul>
  );
}

function CatalogRows(props: { scope: MarketplaceScope; rows: SkillRows; skills: readonly MarketplaceSkillSummary[] }) {
  return (
    <ul class="marketplace-app-list marketplace-skill-list">
      <For each={props.skills} keyed={(skill) => skill.id}>
        {(skill) => (
          <LibraryRow
            name={skill().name}
            iconUrl={skill().iconUrl}
            verified={skill().verified === true}
            line={undefined}
            fallback={skill().description}
            onOpen={() => props.rows.open(skill().id)}
          >
            <DialogAgents model={props.scope.model} skill={skill()} />
          </LibraryRow>
        )}
      </For>
    </ul>
  );
}

/** All, Verified or Public, at the top right of the Skills and Agents tabs and of each group page. */
export function SourceSwitch(props: { value: SkillSource | null; onChange: (source: SkillSource | null) => void }) {
  const { t } = useText();
  return (
    <SlidingTabs.Root
      value={props.value ?? "all"}
      onChange={(value: string) => moveView("swap", () => props.onChange(sourceOfValue(value)))}
    >
      <SlidingTabs.List class="marketplace-skill-source" aria-label={t("marketplace.skills.sourceLabel")}>
        <SlidingTabs.Trigger value="all">{t("marketplace.skills.source.all")}</SlidingTabs.Trigger>
        <For each={SOURCES}>
          {(source) => (
            <SlidingTabs.Trigger value={source}>
              <Show when={source === "verified"}>
                <ShieldCheck aria-hidden="true" />
              </Show>
              {t(SOURCE_LABEL[source])}
            </SlidingTabs.Trigger>
          )}
        </For>
      </SlidingTabs.List>
    </SlidingTabs.Root>
  );
}

/** The Skills tab's source switch. */
function SkillSourceSwitch(props: { nav: MarketplaceNavigation }) {
  return (
    <SourceSwitch
      value={props.nav.state.skillSource}
      onChange={(source) =>
        props.nav.set((draft) => {
          draft.skillSource = source;
        })
      }
    />
  );
}

/** The search of the Marketplace. The Skills and Agents tabs and their group pages share it. */
export function MarketplaceSearch(props: {
  nav: MarketplaceNavigation;
  label?: string | undefined;
  placeholder?: string | undefined;
}) {
  const { t } = useText();
  const label = () => props.label ?? t("marketplace.search.label");
  const placeholder = () => props.placeholder ?? props.label ?? t("marketplace.search.placeholder");
  return (
    <label class="search-field marketplace-search">
      <Search aria-hidden="true" />
      <Input
        type="search"
        aria-label={label()}
        placeholder={placeholder()}
        value={props.nav.state.query}
        onInput={(event) => {
          const value = event.currentTarget.value;
          props.nav.set((draft) => {
            draft.query = value;
          });
        }}
      />
    </label>
  );
}

/** The head of a group: its name, the count of "Your skills", and "See all" when the group has more than it shows. */
export function GroupHead(props: {
  id: string;
  label: string;
  count?: number | undefined;
  more: boolean;
  onSeeAll: () => void;
}) {
  const { t, format } = useText();
  return (
    <div class="marketplace-skill-group-head">
      <h4 id={props.id} class="marketplace-app-group-title">
        {props.label}
        <Show when={props.count}>
          {(count) => <span class="marketplace-app-group-count">{format.number(count())}</span>}
        </Show>
      </h4>
      <Show when={props.more}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t("marketplace.skills.seeAllName", { name: props.label })}
          onClick={props.onSeeAll}
        >
          {t("marketplace.skills.seeAll")}
          <ChevronRight aria-hidden="true" />
        </Button>
      </Show>
    </div>
  );
}

/** "Your skills" when the agents have none: what a skill is, and where to get one. */
function NoSkills() {
  const { t } = useText();
  return (
    <div class="marketplace-skill-empty">
      <SkillMark skill={{ iconUrl: null }} size="md" />
      <div>
        <Text as="p" variant="body">
          {t("marketplace.skills.none")}
        </Text>
        <Text as="p" variant="body-sm" tone="muted">
          {t("marketplace.skills.noneHint")}
        </Text>
      </div>
    </div>
  );
}

/** "Create skill": a chat in the open agent asks what the skill must do. */
function CreateSkill(props: { model: MarketplaceModel }) {
  const { t } = useText();
  const create = () => (props.model.agents().length > 0 ? props.model.createSkill : undefined);
  return (
    <Show when={create()}>
      {(create) => (
        <Button type="button" size="sm" variant="outline" onClick={() => create()(props.model.activeAgentId())}>
          <Plus aria-hidden="true" />
          {t("skill.toolbar.create")}
        </Button>
      )}
    </Show>
  );
}

/**
 * The skills under a GitHub link in the search, in place of the catalog: the server reads the link
 * at its newest commit. "Add" installs that commit. crew bot did not review these skills, so the note
 * says so above the rows.
 */
function GithubSkills(props: { scope: MarketplaceScope; link: string }) {
  const { t } = useText();
  const model = () => props.scope.model;
  const read = createGithubRead(model, () => props.link);
  const found = () => {
    const value = read();
    return value !== null && value !== "reading" && value.status === "found" ? value.source : null;
  };
  const failed = () => {
    const value = read();
    return value !== null && value !== "reading" && value.status === "failed" ? value.message : null;
  };
  const repository = (owner: string, repo: string) => `${owner}/${repo}`;
  return (
    <section class="marketplace-app-group marketplace-github" aria-labelledby="marketplace-skills-github">
      <Switch>
        <Match when={failed()}>
          {(message) => (
            <div class="marketplace-empty" role="alert">
              <Text as="p" variant="body-sm" tone="muted" id="marketplace-skills-github">
                {message()}
              </Text>
            </div>
          )}
        </Match>
        <Match when={found()}>
          {(source) => (
            <>
              <div class="marketplace-skill-group-head">
                <h4 id="marketplace-skills-github" class="marketplace-app-group-title">
                  {repository(source().owner, source().repo)}
                  <span class="marketplace-app-group-count">{source().skills.length}</span>
                </h4>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("marketplace.skills.github.openName", {
                    repository: repository(source().owner, source().repo),
                  })}
                  onClick={() => model().openUrl(githubSkillUrl(source()))}
                >
                  {t("marketplace.skills.github.open")}
                  <ExternalLink aria-hidden="true" />
                </Button>
              </div>
              <GithubTrustNote />
              <ul class="marketplace-app-list marketplace-skill-list">
                <For each={githubListings(source())} keyed={(skill) => skill.id}>
                  {(skill) => (
                    <LibraryRow
                      name={skill().name}
                      iconUrl={null}
                      verified={false}
                      line={undefined}
                      fallback={skill().description}
                      onOpen={() => props.scope.nav.go({ kind: "skill", listing: skill() })}
                    >
                      <DialogAgents model={model()} skill={skill()} />
                    </LibraryRow>
                  )}
                </For>
              </ul>
            </>
          )}
        </Match>
        <Match when={read() === "reading"}>
          <Text as="p" variant="body-sm" tone="muted" role="status" id="marketplace-skills-github">
            {t("marketplace.skills.github.reading")}
          </Text>
        </Match>
      </Switch>
    </section>
  );
}

/** Compact verified pill shown beside verified skill names on Discover cards. */
function VerifiedPill(props: { on: boolean }) {
  const { t } = useText();
  return (
    <Show when={props.on}>
      <span class="marketplace-verified-pill">{t("marketplace.skills.source.verified")}</span>
    </Show>
  );
}

/** Scenario icon matching the four curated skill scenarios. */
function ScenarioIcon(props: { category: (typeof SKILL_SCENARIOS)[number]["category"] }) {
  return (
    <Switch>
      <Match when={props.category === "productivity"}>
        <Zap aria-hidden="true" />
      </Match>
      <Match when={props.category === "documents"}>
        <FileText aria-hidden="true" />
      </Match>
      <Match when={props.category === "design"}>
        <Palette aria-hidden="true" />
      </Match>
      <Match when={props.category === "coding"}>
        <Code aria-hidden="true" />
      </Match>
    </Switch>
  );
}

/** Compact Discover skill card with icon on the left; verified badge, description, and meta/actions footer on the right. */
function SkillDiscoverCard(props: { scope: MarketplaceScope; skill: MarketplaceSkillSummary }) {
  const { t, format } = useText();
  const model = () => props.scope.model;
  const nav = () => props.scope.nav;
  const open = () => nav().go({ kind: "skill", listing: props.skill });

  const packCount = () => props.skill.packChildren?.length ?? props.skill.childCount ?? 0;
  const badge = () => (packCount() > 0 ? t("marketplace.skills.packCount", { count: packCount() }) : undefined);

  const meta = () => {
    const parts = [props.skill.creatorName];
    if (typeof props.skill.stars === "number" && props.skill.stars > 0) {
      parts.push(`★ ${formatStarCount(props.skill.stars)}`);
    } else if (props.skill.installs > 0) {
      parts.push(
        t("marketplace.installs", { count: props.skill.installs, installs: format.number(props.skill.installs) }),
      );
    }
    return parts.join(" · ");
  };

  const handleTry = () => {
    const run = model().trySkill;
    if (run) {
      const readyAgent =
        model()
          .agents()
          .find((agent) => {
            if (agent.id !== model().activeAgentId()) return false;
            const installed = model().installedSkill(agent.id, props.skill.id);
            return installed !== undefined && installed.enabled !== false && installed.state !== "needs-repair";
          }) ??
        model()
          .agents()
          .find((agent) => {
            const installed = model().installedSkill(agent.id, props.skill.id);
            return installed !== undefined && installed.enabled !== false && installed.state !== "needs-repair";
          });
      if (readyAgent) {
        void model()
          .loadSkill(props.skill.id)
          .then((full) => {
            if (full) run(readyAgent.id, full);
            else open();
          });
        return;
      }
    }
    open();
  };

  return (
    <CompactMarketplaceCard
      class="marketplace-cover-card"
      icon={<SkillMark skill={props.skill} size="md" />}
      title={props.skill.name}
      nameMark={<VerifiedPill on={props.skill.verified === true} />}
      badge={badge()}
      description={props.skill.tagline ?? props.skill.description}
      meta={meta()}
      metaTitle={t("marketplace.card.by", { name: props.skill.creatorName })}
      openLabel={t("marketplace.open", { name: props.skill.name })}
      onOpen={open}
      actions={
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            class="marketplace-compact-try-btn"
            aria-label={`${t("marketplace.card.try")} ${props.skill.name}`}
            onClick={handleTry}
          >
            <span>{t("marketplace.card.try")}</span>
          </Button>
          <CompactAddSkillButton model={model()} skill={props.skill} />
        </>
      }
    />
  );
}

/** The Skills tab: "Discover" curated layout or "Mine" installed list controlled by the top bar. */
export function SkillLibrary(props: { scope: MarketplaceScope; noMatch: JSX.Element }) {
  const nav = () => props.scope.nav;
  const model = () => props.scope.model;
  const rows = createSkillRows(props.scope, () => props.scope.skills.items());
  const githubLink = () => (nav().state.scope === "discover" ? githubLinkOf(model(), nav().state.query) : null);

  return (
    <div class="marketplace-view marketplace-browse">
      <Show when={githubLink()} fallback={<SkillCatalog scope={props.scope} rows={rows} noMatch={props.noMatch} />}>
        {(link) => (
          <div class="marketplace-stack">
            <GithubSkills scope={props.scope} link={link()} />
          </div>
        )}
      </Show>
    </div>
  );
}

/** Discover (Hero + For You + New + Categories) or Mine ("Your skills") of the Skills tab. */
function SkillCatalog(props: { scope: MarketplaceScope; rows: SkillRows; noMatch: JSX.Element }) {
  const { t } = useText();
  const nav = () => props.scope.nav;
  const model = () => props.scope.model;
  const rows = props.rows;
  const searching = () => nav().state.query.trim() !== "";
  const filtered = () => nav().state.skillSource !== null;
  const isMine = () => nav().state.scope === "mine";
  const seeAll = (group: SkillGroup) => nav().go({ kind: "skillGroup", group });

  const catalogItems = createMemo(() => {
    const query = nav().state.query;
    const source = nav().state.skillSource;
    const verifiedFilter = source === null ? undefined : source === "verified";
    return props.scope.skills.items().filter((skill) => {
      if (verifiedFilter !== undefined && (skill.verified === true) !== verifiedFilter) return false;
      return matches(query, `${skill.name} ${skill.tagline ?? ""} ${skill.description} ${skill.creatorName}`);
    });
  });

  /* The chips over the page pick one category for the deck, For you and New. */
  const [category, setCategory] = createSignal<SkillCategory | null>(null);
  const categories = createMemo(() =>
    SKILL_CATEGORIES.filter((each) => catalogItems().some((skill) => skill.category === each)),
  );
  const shownItems = createMemo(() => {
    const picked = category();
    return picked === null ? catalogItems() : catalogItems().filter((skill) => skill.category === picked);
  });

  const topStars = createMemo(() => topStarredSkills(shownItems(), TOP_STARS_LIMIT));

  const forYouSkills = createMemo(() => {
    const explicit = shownItems().filter((skill) => skill.section === "for-you" || skill.section === "hero");
    if (explicit.length > 0) return explicit.slice(0, FOR_YOU_LIMIT);
    return shownItems().slice(0, FOR_YOU_LIMIT);
  });

  const newSkills = createMemo(() => newestSkills(shownItems(), GROUP_LIMIT));

  const visibleScenarios = createMemo(() => SKILL_SCENARIOS.filter((scene) => categories().includes(scene.category)));

  const pickScenario = (nextCategory: SkillCategory) => {
    setCategory(nextCategory);
    const target = document.getElementById("marketplace-skill-filters");
    if (!target || typeof target.scrollIntoView !== "function") return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
  };

  const quickStart = () => {
    const create = model().createSkill;
    const agentId = model().activeAgentId() || model().agents()[0]?.id;
    if (create && agentId) return () => create(agentId);
    if (model().readGithubSkills) {
      return () => {
        document.querySelector<HTMLInputElement>(".skills-marketplace .marketplace-top-search input")?.focus();
      };
    }
    return undefined;
  };

  return (
    <Show
      when={!isMine()}
      fallback={
        <div class="marketplace-stack">
          <DiscoverSectionHead
            title={t("marketplace.skills.yours")}
            count={rows.mine().length}
            seeAllLabel={rows.mine().length > GROUP_LIMIT ? t("marketplace.skills.seeAll") : undefined}
            onSeeAll={rows.mine().length > GROUP_LIMIT ? () => seeAll("yours") : undefined}
          />
          <Show
            when={rows.mine().length > 0}
            fallback={
              <div class="marketplace-stack">
                <NoSkills />
                <CreateSkill model={model()} />
              </div>
            }
          >
            <OwnRows scope={props.scope} rows={rows} skills={rows.mine()} />
          </Show>
        </div>
      }
    >
      <section class="marketplace-stack" aria-label={t("marketplace.description.skills")}>
        <Show when={nav().state.missingListing === "skill"}>
          <MissingNotice>{t("marketplace.skills.missing")}</MissingNotice>
        </Show>
        <ListingPanel
          listing={props.scope.skills}
          loadingLabel={t("marketplace.loading.skills")}
          count={catalogItems().length}
          paged={searching() || filtered()}
          empty={props.noMatch}
        >
          <Show
            when={!searching() && !filtered()}
            fallback={
              <div class="marketplace-compact-grid">
                <For each={catalogItems()} keyed={(skill) => skill.id}>
                  {(skill) => <SkillDiscoverCard scope={props.scope} skill={skill()} />}
                </For>
              </div>
            }
          >
            <MarketplaceShowcase
              skills={catalogItems()}
              onOpenSkill={(skill) => nav().go({ kind: "skill", listing: skill })}
              onQuickStart={quickStart()}
              onOpenUrl={(url) => model().openUrl(url)}
            />

            <MarketplaceFilterChips
              id="marketplace-skill-filters"
              label={t("marketplace.filter.label")}
              allLabel={t("marketplace.filter.all")}
              options={categories().map((each) => ({ id: each, label: t(CATEGORY_LABELS[each]) }))}
              value={category()}
              onChange={(value) => setCategory(SKILL_CATEGORIES.find((each) => each === value) ?? null)}
            />

            <Show when={topStars().length > 0 || forYouSkills().length > 0}>
              <div
                class="marketplace-featured-split"
                data-solo={topStars().length === 0 || forYouSkills().length === 0 ? "true" : undefined}
              >
                <Show when={topStars().length > 0}>
                  <section
                    class="marketplace-discover-section marketplace-rank-section"
                    aria-labelledby="marketplace-top-stars-heading"
                  >
                    <DiscoverSectionHead
                      titleId="marketplace-top-stars-heading"
                      title={t("marketplace.section.topStars")}
                      seeAllLabel={t("marketplace.skills.seeAll")}
                      seeAllAriaLabel={t("marketplace.skills.seeAllName", { name: t("marketplace.section.topStars") })}
                      onSeeAll={() => seeAll(category() ?? "all")}
                    />
                    <ol class="marketplace-rank-list">
                      <For each={topStars()} keyed={(skill) => skill.id}>
                        {(skill, index) => (
                          <li class="marketplace-rank-row">
                            <Button
                              type="button"
                              variant="ghost"
                              class="marketplace-hitarea"
                              data-cuelume-tap="navigate"
                              aria-label={t("marketplace.open", { name: skill().name })}
                              onClick={() => nav().go({ kind: "skill", listing: skill() })}
                            />
                            <span
                              class="marketplace-rank-num"
                              data-top={index() < 3 ? "true" : undefined}
                              aria-hidden="true"
                            >
                              {index() + 1}
                            </span>
                            <span class="marketplace-rank-icon" aria-hidden="true">
                              <SkillMark skill={skill()} size="md" />
                            </span>
                            <span class="marketplace-rank-copy">
                              <span class="marketplace-rank-name-row">
                                <span class="marketplace-rank-name">{skill().name}</span>
                                <VerifiedMark on={skill().verified === true} />
                              </span>
                              <span class="marketplace-rank-meta">
                                {`${skill().creatorName} · ★ ${formatStarCount(skill().stars ?? 0)}`}
                              </span>
                            </span>
                            <span class="marketplace-rank-action">
                              <CompactAddSkillButton model={model()} skill={skill()} />
                            </span>
                          </li>
                        )}
                      </For>
                    </ol>
                  </section>
                </Show>

                <Show when={forYouSkills().length > 0}>
                  <section
                    class="marketplace-discover-section marketplace-foryou-section"
                    aria-labelledby="marketplace-foryou-heading"
                  >
                    <DiscoverSectionHead titleId="marketplace-foryou-heading" title={t("marketplace.section.forYou")} />
                    <div class="marketplace-foryou-grid">
                      <For each={forYouSkills()} keyed={(skill) => skill.id}>
                        {(skill) => <SkillDiscoverCard scope={props.scope} skill={skill()} />}
                      </For>
                    </div>
                  </section>
                </Show>
              </div>
            </Show>

            <Show when={newSkills().length > 0}>
              <section class="marketplace-discover-section" aria-labelledby="marketplace-new-skills-heading">
                <DiscoverSectionHead
                  titleId="marketplace-new-skills-heading"
                  title={t("marketplace.section.new", { name: t("marketplace.tab.skills") })}
                  seeAllLabel={t("marketplace.skills.seeAll")}
                  seeAllAriaLabel={t("marketplace.skills.seeAllName", { name: t("marketplace.tab.skills") })}
                  onSeeAll={() => seeAll(category() ?? "all")}
                />
                <div class="marketplace-compact-grid">
                  <For each={newSkills()} keyed={(skill) => skill.id}>
                    {(skill) => <SkillDiscoverCard scope={props.scope} skill={skill()} />}
                  </For>
                </div>
              </section>
            </Show>

            <Show when={visibleScenarios().length > 0}>
              <section
                class="marketplace-discover-section marketplace-scenarios-section"
                aria-labelledby="marketplace-scenarios-heading"
              >
                <DiscoverSectionHead
                  titleId="marketplace-scenarios-heading"
                  title={t("marketplace.section.scenarios")}
                />
                <div class="marketplace-scenarios-grid">
                  <For each={visibleScenarios()} keyed={(scene) => scene.category}>
                    {(scene) => (
                      <article
                        class="marketplace-scenario-card"
                        data-active={category() === scene().category ? "true" : undefined}
                      >
                        <Button
                          type="button"
                          variant="ghost"
                          class="marketplace-hitarea"
                          data-cuelume-tap="select"
                          aria-pressed={category() === scene().category ? "true" : "false"}
                          aria-label={t(CATEGORY_LABELS[scene().category])}
                          onClick={() => pickScenario(scene().category)}
                        />
                        <span class="marketplace-scenario-icon" aria-hidden="true">
                          <ScenarioIcon category={scene().category} />
                        </span>
                        <h3 class="marketplace-scenario-title">{t(CATEGORY_LABELS[scene().category])}</h3>
                        <p class="marketplace-scenario-desc">{t(scene().descKey)}</p>
                      </article>
                    )}
                  </For>
                </div>
              </section>
            </Show>
          </Show>
        </ListingPanel>
      </section>
    </Show>
  );
}

/** "Most used ▾": one choice, as a menu beside the search. */
function SortMenu(props: { value: MarketplaceSkillSort; onChange: (value: MarketplaceSkillSort) => void }) {
  const { t } = useText();
  return (
    <DropdownMenu.Root placement="bottom-end" gutter={4}>
      <DropdownMenu.Trigger
        class={buttonVariants({ variant: "ghost", size: "sm" })}
        aria-label={t("marketplace.skills.sortName", { name: t(SORT_LABEL[props.value]) })}
      >
        {t(SORT_LABEL[props.value])}
        <ChevronDown aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="marketplace-menu">
          <DropdownMenu.RadioGroup
            aria-label={t("marketplace.skills.sortLabel")}
            value={props.value}
            onChange={(value: string) => {
              const sort = SORTS.find((one) => one === value);
              if (sort) props.onChange(sort);
            }}
          >
            <For each={SORTS}>
              {(sort) => (
                <DropdownMenu.RadioItem value={sort} closeOnSelect>
                  <MenuCheck on={props.value === sort} />
                  {t(SORT_LABEL[sort])}
                </DropdownMenu.RadioItem>
              )}
            </For>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** The highlights of a group, as cards over their artwork. Each card opens the skill page. */
function FeaturedSkills(props: {
  scope: MarketplaceScope;
  rows: SkillRows;
  skills: readonly MarketplaceSkillSummary[];
}) {
  const { t } = useText();
  const installs = useInstalls();
  return (
    <section class="marketplace-skill-featured" aria-labelledby="marketplace-skills-featured">
      <h4 id="marketplace-skills-featured" class="marketplace-app-group-title">
        {t("marketplace.skills.featured")}
      </h4>
      <div class="marketplace-skill-featured-grid">
        <For each={props.skills} keyed={(skill) => skill.id}>
          {(skill) => (
            <article
              class="marketplace-card marketplace-skill-feature"
              aria-labelledby={`marketplace-skill-feature-${skill().id}`}
            >
              <Button
                type="button"
                variant="ghost"
                class="marketplace-hitarea"
                aria-label={t("marketplace.open", { name: skill().name })}
                onClick={() => props.rows.open(skill().id)}
              />
              <div class="marketplace-skill-feature-art">
                <SkillGradient name={skill().name} />
                <SkillMark skill={skill()} size="md" />
              </div>
              <div class="marketplace-card-head">
                <Heading as="h5" size="sm" class="marketplace-card-name" id={`marketplace-skill-feature-${skill().id}`}>
                  {skill().name}
                  <VerifiedMark on={skill().verified === true} />
                </Heading>
                <div class="marketplace-card-action">
                  <DialogAgents model={props.scope.model} skill={skill()} />
                </div>
              </div>
              <Text as="p" variant="body-sm" class="marketplace-card-body">
                {skill().description}
              </Text>
              <div class="marketplace-card-foot">
                <Text as="span" variant="caption" tone="muted">
                  {`${skill().creatorName} · ${installs(skill().installs)}`}
                </Text>
              </div>
            </article>
          )}
        </For>
      </div>
    </section>
  );
}

/**
 * The featured skills of one category: the catalog's own picks with the most uses. A category with no
 * pick, or a failed read, shows the loaded skills with the most uses. No agent has a skill that shows.
 */
function createFeatured(
  scope: MarketplaceScope,
  category: SkillCategory,
  available: () => readonly MarketplaceSkillSummary[],
) {
  const [state, setState] = createStore<{ picks: MarketplaceSkillSummary[] }>({ picks: [] });
  let version = 0;
  onCleanup(() => {
    version++;
  });
  createEffect(
    () => sourceVerified(scope.nav.state.skillSource),
    (verified) => {
      const current = ++version;
      void untrack(() =>
        scope.model.listSkills({
          featured: true,
          category,
          ...(verified === undefined ? {} : { verified }),
          sort: "installs",
          limit: FEATURED_LIMIT,
        }),
      ).then(
        (page) => {
          if (current === version)
            setState((draft) => {
              draft.picks = page.items;
            });
        },
        () => {
          if (current === version)
            setState((draft) => {
              draft.picks = [];
            });
        },
      );
    },
  );
  return createMemo(() => {
    const owned = (skillId: string) => agentsWith(scope.model, skillId).length > 0;
    const picks = state.picks.filter((skill) => !owned(skill.id));
    if (picks.length > 0) return picks.slice(0, FEATURED_LIMIT);
    return [...available()].sort(bySort("installs")).slice(0, FEATURED_LIMIT);
  });
}

/** The catalog skills of one category (or all skills) on its own page, from the server in pages. */
function CategoryPage(props: { scope: MarketplaceScope; category?: SkillCategory | undefined }) {
  const { t } = useText();
  const category = untrack(() => props.category);
  const nav = () => props.scope.nav;
  const listing = createMarketplaceListing<MarketplaceSkillSummary>({
    list: (query) => props.scope.model.listSkills(query),
    query: () => nav().state.query,
    category: () => category ?? null,
    sort: () => nav().state.skillSort,
    verified: () => sourceVerified(nav().state.skillSource),
  });
  const rows = createSkillRows(props.scope, () => listing.items());
  const pickedFeatured = createFeatured(props.scope, category ?? "coding", rows.available);
  const featured = () => (category && nav().state.query.trim() === "" ? pickedFeatured() : []);
  const listed = createMemo(() => {
    const above = new Set(featured().map((skill) => skill.id));
    return rows.available().filter((skill) => !above.has(skill.id));
  });
  return (
    <ListingPanel
      listing={listing}
      loadingLabel={t("marketplace.loading.skills")}
      count={rows.available().length}
      empty={
        <Text as="p" variant="body" tone="muted">
          {t("marketplace.noMatch.skills")}
        </Text>
      }
    >
      <Show when={featured().length > 0}>
        <FeaturedSkills scope={props.scope} rows={rows} skills={featured()} />
      </Show>
      <Show when={listed().length > 0}>
        <section
          class="marketplace-skill-group-list"
          aria-label={category ? t(CATEGORY_LABELS[category]) : t("marketplace.skills.all")}
        >
          <Show when={featured().length > 0}>
            <h4 class="marketplace-app-group-title">{t("marketplace.skills.all")}</h4>
          </Show>
          <CatalogRows scope={props.scope} rows={rows} skills={listed()} />
        </section>
      </Show>
    </ListingPanel>
  );
}

/** Each skill of the user's on one page, in the chosen order, 24 more at a time. */
function YoursPage(props: { scope: MarketplaceScope; rows: SkillRows }) {
  const { t } = useText();
  const rows = untrack(() => props.rows);
  const [page, setPage] = createStore({ shown: PAGE_SIZE });
  const sorted = createMemo(() => {
    const order = bySort(props.scope.nav.state.skillSort);
    return rows
      .mine()
      .map((skill) => ({ skill, key: rows.sortKey(skill) }))
      .sort((left, right) => order(left.key, right.key))
      .map((one) => one.skill);
  });
  return (
    <Show
      when={sorted().length > 0}
      fallback={
        <Text as="p" variant="body" tone="muted">
          {t("marketplace.noMatch.skills")}
        </Text>
      }
    >
      <section class="marketplace-skill-group-list" aria-label={t("marketplace.skills.yours")}>
        <OwnRows scope={props.scope} rows={rows} skills={sorted().slice(0, page.shown)} />
        <Show when={sorted().length > page.shown}>
          <Button
            type="button"
            variant="outline"
            class="marketplace-load-more"
            data-cuelume-tap="navigate"
            onClick={() =>
              setPage((draft) => {
                draft.shown += PAGE_SIZE;
              })
            }
          >
            {t("marketplace.loadMore")}
          </Button>
        </Show>
      </section>
    </Show>
  );
}

/**
 * One group on its own page, for a catalog of thousands. A category starts with three featured cards,
 * so the page does not start as a flat list; a search hides them. Then the rest in two columns, as on
 * the Skills tab. The search and the sort stay at the top while the list scrolls.
 */
export function SkillGroupPage(props: { scope: MarketplaceScope; group: SkillGroup }) {
  const { t } = useText();
  const group = untrack(() => props.group);
  const nav = () => props.scope.nav;
  const label = () => t(groupLabel(group));
  const yours = createSkillRows(props.scope, () => props.scope.skills.items());
  const sortBy = (sort: MarketplaceSkillSort) =>
    moveView("swap", () =>
      nav().set((draft) => {
        draft.skillSort = sort;
      }),
    );
  // An effect, not `onSettled`: the read goes through the owner's props, which `onSettled` refuses.
  createEffect(
    () => props.group,
    () => props.scope.model.readSkills(),
  );

  return (
    <div class="marketplace-view marketplace-browse marketplace-skill-group-page">
      <header class="marketplace-skill-head-row">
        <div class="marketplace-browse-copy">
          <Heading as="h3" size="lg" class="marketplace-browse-title">
            {label()}
          </Heading>
          {/* A catalog group has no total: the server sends pages. */}
          <Show when={group === "yours"}>
            <Text as="p" variant="body" tone="muted">
              {t("marketplace.skills.count", { count: yours.mine().length })}
            </Text>
          </Show>
        </div>
        <SkillSourceSwitch nav={nav()} />
      </header>
      <div class="marketplace-toolbar marketplace-skill-group-bar">
        <MarketplaceSearch nav={nav()} label={t("marketplace.skills.searchIn", { name: label() })} />
        <SortMenu value={nav().state.skillSort} onChange={sortBy} />
      </div>
      <Show
        when={group !== "yours" && group !== "all"}
        fallback={
          <Show when={group === "all"} fallback={<YoursPage scope={props.scope} rows={yours} />}>
            <CategoryPage scope={props.scope} category={undefined} />
          </Show>
        }
      >
        <CategoryPage scope={props.scope} category={group === "yours" || group === "all" ? undefined : group} />
      </Show>
    </div>
  );
}
