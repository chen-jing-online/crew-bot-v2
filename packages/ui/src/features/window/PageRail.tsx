import { AppLogo, type AppLogoVariant, ProviderLogo } from "@crewbot/brand";
import { usageTone } from "@crewbot/team-client/plan-limits";
import {
  BookOpen,
  type Bot,
  Button,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CircleQuestionMark,
  DropdownMenu,
  Ellipsis,
  Folder,
  Gauge,
  MarketplaceIcon,
  MessageCircle,
  MotionTooltip,
  Pin,
  Search,
  Settings,
  Waypoints,
  Zap,
} from "@crewbot/ui";
import { PanelResizer } from "@crewbot/ui/components/PanelResizer";
import { AccountUsageDetails, AccountUsageWindowList } from "@crewbot/ui/features/account/AccountUsageDetails";
import { type AccountUsageProviderRow, accountUsageRowKey } from "@crewbot/ui/features/account/account-usage-view";
import { useText } from "@crewbot/ui/text";
import { Dynamic, type JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

/** One rail button. Its name shows as a tooltip, unless it has a `card`: the card shows instead. */
function RailButton(props: {
  label: string;
  /** Renders the card while it is open. */
  card?: () => JSX.Element;
  current?: boolean;
  class?: string;
  onClick: (button: HTMLElement) => void;
  children: JSX.Element;
  /** A word beside the icon. The button stays the icon size; the word fades. */
  caption?: string;
  /** The drawer is open, so the caption shows. */
  expanded?: boolean;
}) {
  const button = () => (
    <Button
      variant="ghost"
      type="button"
      class={props.class ? `window-rail-button ${props.class}` : "window-rail-button"}
      aria-label={props.label}
      aria-current={props.current ? "page" : undefined}
      onClick={(event) => props.onClick(event.currentTarget)}
    >
      {props.children}
    </Button>
  );
  const control = () => (
    <Show when={props.caption !== undefined} fallback={button()}>
      <div class="window-rail-usage-row">
        {button()}
        <span class="window-rail-row-label" hidden={!props.expanded}>
          {props.caption}
        </span>
      </div>
    </Show>
  );
  return (
    <Show when={props.card} fallback={<MotionTooltip content={props.label}>{control()}</MotionTooltip>}>
      {(card) => (
        <MotionTooltip
          content={card()()}
          class="ui-popover-menu-surface account-usage-popover window-rail-usage-card"
          placement="right-end"
          openDelay={250}
          closeDelay={75}
        >
          {control()}
        </MotionTooltip>
      )}
    </Show>
  );
}

/** Two tracks in a 34px box, with 4.5px between their centers. */
const RING = { size: 34, stroke: 2.25, spacing: 4.5 };

/**
 * The limits of one provider as concentric rings: the outer ring is the longest window, the inner
 * ring the shortest. Each arc shows how much is left, in the tone of that window. The hover card
 * shows the windows with their reset times. `shared` are the readings that count the same quota, such
 * as Cursor on a merged Grok plan: the card lists them, with no ring of their own. The ring draws the
 * reading with the least left, so a shared reading that runs out first still shows.
 */
function UsageRings(props: {
  row: AccountUsageProviderRow;
  shared: readonly AccountUsageProviderRow[];
  onOpen: (button: HTMLElement) => void;
  expanded: boolean;
}) {
  const { t, format } = useText();
  const rows = () => [props.row, ...props.shared];
  const caption = () => {
    const value = lowestRemaining(rows());
    return value === null
      ? props.row.name
      : t("app.rail.usageLeft", { name: props.row.name, percent: format.percent(value / 100) });
  };
  const label = () =>
    t("app.rail.usageRings", {
      name: format.list(rows().map((row) => row.name)),
      windows: rows()
        .flatMap((row) => row.windows)
        .map((window) => t("account.usage.row.window", { window: window.label, percent: window.remainingPercent }))
        .join(", "),
    });
  const ringRow = () =>
    rows().reduce((lowest, row) => ((row.remainingPercent ?? 100) < (lowest.remainingPercent ?? 100) ? row : lowest));
  const windows = () => [...ringRow().ringWindows].reverse().slice(0, 2);
  const outerRadius = (RING.size - RING.stroke) / 2;
  return (
    <RailButton
      label={label()}
      card={() => (
        <AccountUsageDetails
          rows={rows()}
          loading={false}
          error={null}
          refreshActive={false}
          refreshDisabled
          onRefresh={() => undefined}
          title={<h2 class="account-usage-popover-title">{t("account.usage.title")}</h2>}
        />
      )}
      class="window-rail-usage"
      onClick={props.onOpen}
      caption={caption()}
      expanded={props.expanded}
    >
      <svg class="window-rail-usage-ring" viewBox={`0 0 ${RING.size} ${RING.size}`} fill="none" aria-hidden="true">
        <For each={windows()} keyed={false}>
          {(window, index) => (
            <g>
              <circle
                class="window-rail-usage-track"
                cx={RING.size / 2}
                cy={RING.size / 2}
                r={outerRadius - index * RING.spacing}
                stroke-width={RING.stroke}
              />
              <Show when={window().remainingPercent > 0}>
                <circle
                  class="window-rail-usage-arc"
                  data-usage-tone={window().tone}
                  cx={RING.size / 2}
                  cy={RING.size / 2}
                  r={outerRadius - index * RING.spacing}
                  stroke-width={RING.stroke}
                  stroke-linecap="round"
                  pathLength={100}
                  stroke-dasharray={`${window().remainingPercent} 100`}
                />
              </Show>
            </g>
          )}
        </For>
      </svg>
      <ProviderLogo provider={props.row.provider} class="window-rail-usage-logo" />
    </RailButton>
  );
}

/** The answer of one custom agent to its usage prompt. crew bot cannot read a percent from it. */
export interface CustomAgentUsageRailRow {
  id: string;
  name: string;
  text: string;
}

/**
 * The plan usage of one custom agent: the agent logo, with no ring. The hover card shows the answer
 * as the agent wrote it.
 */
function CustomAgentUsageButton(props: {
  row: CustomAgentUsageRailRow;
  onOpen: (button: HTMLElement) => void;
  expanded: boolean;
}) {
  const { t } = useText();
  return (
    <RailButton
      label={t("app.rail.customAgentUsage", { name: props.row.name })}
      caption={t("app.rail.agentUsageLine", { name: props.row.name })}
      expanded={props.expanded}
      card={() => (
        <div class="window-rail-agent-usage">
          <h2 class="account-usage-popover-title">{props.row.name}</h2>
          <p class="window-rail-agent-usage-text">{props.row.text}</p>
        </div>
      )}
      class="window-rail-usage"
      onClick={props.onOpen}
    >
      <ProviderLogo provider="acp" class="window-rail-usage-logo window-rail-agent-usage-logo" />
    </RailButton>
  );
}

/** The credits of a media service that a canvas step spends, such as Sunra. */
export interface MediaCreditsRailRow {
  provider: "sunra";
  name: string;
  /** The credits that the account can spend now. */
  available: number;
  /** The limit of a team member, or null for an account with no limit of its own. */
  quota: number | null;
}

/**
 * The credits of one media service. A team quota draws a ring with the part that is left, as the
 * plan limits of a provider do. An account with no limit of its own shows the logo alone, as a custom
 * agent does. The hover card shows the number.
 */
function MediaCreditsButton(props: {
  row: MediaCreditsRailRow;
  onOpen: (button: HTMLElement) => void;
  expanded: boolean;
}) {
  const { t, format } = useText();
  /** The part of the quota that is left, 0 to 100. A quota of 0 has nothing left. */
  const percent = () => {
    const quota = props.row.quota ?? 0;
    return quota > 0 ? Math.min(100, Math.round((props.row.available / quota) * 100)) : 0;
  };
  const label = () => {
    const credits = format.number(props.row.available);
    const quota = props.row.quota;
    return quota !== null
      ? t("app.rail.mediaCreditsQuota", { name: props.row.name, credits, quota: format.number(quota) })
      : t("app.rail.mediaCredits", { name: props.row.name, credits });
  };
  const caption = () => {
    const quota = props.row.quota;
    return quota === null || quota <= 0
      ? t("app.rail.creditsLeft", { name: props.row.name, credits: format.number(props.row.available) })
      : t("app.rail.usageLeft", { name: props.row.name, percent: format.percent(percent() / 100) });
  };
  const radius = (RING.size - RING.stroke) / 2;
  return (
    <RailButton
      label={label()}
      card={() => (
        <ul class="account-usage-providers" aria-label={props.row.name}>
          <li class="account-usage-provider">
            <ProviderLogo provider={props.row.provider} class="account-usage-provider-logo" />
            <Show
              when={props.row.quota !== null}
              fallback={
                <>
                  <span class="account-usage-provider-copy">
                    <strong class="account-usage-provider-name">{props.row.name}</strong>
                    <span class="account-usage-provider-meta">{t("app.rail.mediaCreditsMeta")}</span>
                  </span>
                  <strong class="account-usage-provider-remaining">{format.number(props.row.available)}</strong>
                </>
              }
            >
              <strong class="account-usage-provider-name">{props.row.name}</strong>
              <AccountUsageWindowList
                windows={[
                  {
                    label: t("app.rail.mediaCreditsWindow", {
                      credits: format.number(props.row.available),
                      quota: format.number(props.row.quota ?? 0),
                    }),
                    remainingPercent: percent(),
                    tone: usageTone(percent()),
                    resetsAt: null,
                    resetsAtLabel: null,
                  },
                ]}
                now={Date.now()}
              />
            </Show>
          </li>
        </ul>
      )}
      class="window-rail-usage"
      onClick={props.onOpen}
      caption={caption()}
      expanded={props.expanded}
    >
      <Show
        when={props.row.quota !== null}
        fallback={
          <ProviderLogo provider={props.row.provider} class="window-rail-usage-logo window-rail-agent-usage-logo" />
        }
      >
        <svg class="window-rail-usage-ring" viewBox={`0 0 ${RING.size} ${RING.size}`} fill="none" aria-hidden="true">
          <circle
            class="window-rail-usage-track"
            cx={RING.size / 2}
            cy={RING.size / 2}
            r={radius}
            stroke-width={RING.stroke}
          />
          <Show when={percent() > 0}>
            <circle
              class="window-rail-usage-arc"
              data-usage-tone={usageTone(percent())}
              cx={RING.size / 2}
              cy={RING.size / 2}
              r={radius}
              stroke-width={RING.stroke}
              stroke-linecap="round"
              pathLength={100}
              stroke-dasharray={`${percent()} 100`}
            />
          </Show>
        </svg>
        <ProviderLogo provider={props.row.provider} class="window-rail-usage-logo" />
      </Show>
    </RailButton>
  );
}

/** The rail pages. Agents and Routines show the same page with a different sidebar list. */
export type PageRailPage =
  | "agents"
  | "routines"
  | "workflows"
  | "schedule"
  | "usage"
  | "library"
  | "knowledge"
  | "marketplace"
  | "settings";

/** The pages that the user can pin to the rail, in rail order. Agents always shows. */
export const PAGE_RAIL_PINNABLE_PAGES = [
  "routines",
  "workflows",
  "schedule",
  "usage",
  "library",
  "knowledge",
] as const satisfies readonly PageRailPage[];
export type PageRailPinnablePage = (typeof PAGE_RAIL_PINNABLE_PAGES)[number];

export interface PageRailProps {
  hidden: boolean;
  /** The page in the card, or `null` while a page that the rail does not open shows. */
  current: PageRailPage | null;
  /** The pages that show as rail buttons. The More menu has all pages, with a pin for each one. */
  pinned: readonly PageRailPinnablePage[];
  onPinChange: (page: PageRailPinnablePage, pinned: boolean) => void;
  /** The plan limits of each provider account. Each one with a reported window shows as rings. */
  usageRows: readonly AccountUsageProviderRow[];
  /** The answers of the custom agents on this computer that have a usage prompt. Absent on the web. */
  customAgentUsage?: readonly CustomAgentUsageRailRow[] | undefined;
  /** The credits of the media services that the open Canvas page can spend. Absent on other pages. */
  mediaCredits?: readonly MediaCreditsRailRow[] | undefined;
  /** Opens the app page of a media service. */
  onMediaCredits?: ((provider: MediaCreditsRailRow["provider"]) => void) | undefined;
  onAgents: () => void;
  /** Absent when the server has no routines. */
  onRoutines?: (() => void) | undefined;
  /** Absent when the server has no workflows. */
  onWorkflows?: (() => void) | undefined;
  /** Absent where there is no schedule page. */
  onSchedule?: ((button: HTMLElement) => void) | undefined;
  /** Absent when the rail closes usage out of main navigation into the account menu. */
  onUsage?: ((button: HTMLElement) => void) | undefined;
  /** Absent where the server keeps no files, such as the web client. */
  onLibrary?: ((button: HTMLElement) => void) | undefined;
  /** Absent when the active host does not support `knowledge-v1`. */
  onKnowledge?: ((button: HTMLElement) => void) | undefined;
  /** Absent while Marketplace cannot open. */
  onMarketplace?: (() => void) | undefined;
  /** Absent when settings opens from the bottom account menu. */
  onSettings?: ((button: HTMLElement) => void) | undefined;
  /** A notice for the Settings button, such as an update, when no other place shows it. A dot marks it. */
  settingsNotice?: string | undefined;
  /** The Help menu, between Marketplace and Settings. Absent when moved into the account menu. */
  help?: JSX.Element | undefined;
  /** Opens global search. The rail row calls it in both states. Absent where the window has no search. */
  onOpenSearch?: (() => void) | undefined;
  /** The menu of the open server, below Settings. Absent where the window has one server and no menu. */
  server?: JSX.Element | undefined;
  /** The bottom-left user avatar row + account menu (1A+2A). */
  account?: JSX.Element | undefined;
  /** Optional A10 alert card placed in the expanded drawer directly above the server row. */
  alertCard?: JSX.Element | undefined;
  /**
   * The labeled drawer. Omitted, the rail keeps its own open state for this mount. A narrow window
   * passes false and leaves the saved choice in the caller.
   */
  expanded?: boolean;
  onExpandedChange?: ((expanded: boolean) => void) | undefined;
  /** Expanded drawer width in pixels. Defaults to 150. */
  expandedWidth?: number | undefined;
  /** Default expanded drawer width used when resetting via double-click. Defaults to 150. */
  defaultExpandedWidth?: number | undefined;
  /** Minimum expanded drawer width in pixels. Defaults to 124. */
  minExpandedWidth?: number | undefined;
  /** Maximum expanded drawer width in pixels. Defaults to 260. */
  maxExpandedWidth?: number | undefined;
  /** Dragging narrower than this collapses the rail back to icons. Defaults to 96. */
  collapseThreshold?: number | undefined;
  /** Enables the trailing resize handle while expanded. */
  onResizeWidth?: ((width: number) => void) | undefined;
  /** Called when a resize gesture commits a width. */
  onResizeWidthEnd?: ((width: number) => void) | undefined;
  /** Whether the rail draws its floating edge expand toggle button (hidden when header owns it). */
  showExpandButton?: boolean | undefined;
  /** Whether the rail shows the "More" overflow menu. When false, all available pages render directly. Defaults to true. */
  showMoreMenu?: boolean | undefined;
  /**
   * The crew bot logo in the top row, for a window that has no macOS window buttons there. With
   * `href`, the logo is a link to the crew bot site.
   */
  logo?: { variant: AppLogoVariant; href?: string | undefined } | undefined;
}

/** A page that the user can pin to the rail. */
interface RailPage {
  id: PageRailPinnablePage;
  label: string;
  icon: typeof Bot;
  open: (button: HTMLElement) => void;
}

/**
 * The More button of the rail. Its menu lists every page that the user can pin. A row opens its page;
 * the pin at the end of the row pins or unpins it, and the menu stays open. When the open page has no
 * rail button, the More button shows as the current page.
 */
function RailMoreMenu(props: {
  pages: readonly RailPage[];
  current: PageRailPage | null;
  pinned: readonly PageRailPinnablePage[];
  onPinChange: (page: PageRailPinnablePage, pinned: boolean) => void;
  /** The drawer is open, so the word shows and the tooltip stays closed. */
  expanded: boolean;
}) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  let trigger: HTMLElement | undefined;
  // A pin adds or removes a rail button above More, so the trigger moves. The menu keeps the place
  // where it opened, so the row under the pointer stays the same.
  let anchor: DOMRect | undefined;
  const changeOpen = (next: boolean) => {
    anchor = next ? trigger?.getBoundingClientRect() : undefined;
    setOpen(next);
  };
  const pinned = (page: PageRailPinnablePage) => props.pinned.includes(page);
  const currentInMenu = () => props.pages.some((page) => page.id === props.current && !pinned(page.id));
  return (
    <DropdownMenu.Root
      placement="right-start"
      gutter={10}
      onOpenChange={changeOpen}
      getAnchorRect={(element?: HTMLElement) => anchor ?? element?.getBoundingClientRect()}
    >
      <MotionTooltip content={t("app.rail.more")} suppressed={open() || props.expanded}>
        <DropdownMenu.Trigger
          ref={(element: HTMLElement) => {
            trigger = element;
          }}
          class="window-rail-button window-rail-row-button"
          aria-label={t("app.rail.more")}
          aria-current={currentInMenu() ? "page" : undefined}
        >
          <span class="window-rail-row-icon">
            <Ellipsis aria-hidden="true" />
          </span>
          <span class="window-rail-row-label" hidden={!props.expanded}>
            {t("app.rail.more")}
          </span>
        </DropdownMenu.Trigger>
      </MotionTooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="agent-context-menu window-rail-more-menu" aria-label={t("app.rail.more")}>
          <For each={props.pages} keyed={(page) => page.id}>
            {(page) => (
              // The pin is its own menu item beside the page, so the keyboard reaches it.
              <div role="none" class="window-rail-more-row" data-pinned={pinned(page().id) ? "" : undefined}>
                <DropdownMenu.Item onSelectAfterClose={() => trigger && page().open(trigger)}>
                  <Dynamic component={page().icon} class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{page().label}</span>
                </DropdownMenu.Item>
                <DropdownMenu.CheckboxItem
                  class="window-rail-more-pin"
                  closeOnSelect={false}
                  checked={pinned(page().id)}
                  onChange={(checked: boolean) => props.onPinChange(page().id, checked)}
                  aria-label={t("app.rail.pinPage", { name: page().label })}
                >
                  <Pin class="agent-context-icon size-4" aria-hidden="true" />
                </DropdownMenu.CheckboxItem>
              </div>
            )}
          </For>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** The logo in the top row of the rail, in line with the icons of the rail and the server logo of the sidebar. */
function RailLogo(props: { variant: AppLogoVariant; href: string | undefined; expanded: boolean }) {
  const { t } = useText();
  const mark = () => (
    <>
      <AppLogo variant={props.variant} />
      <span class="window-rail-logo-name" hidden={!props.expanded}>
        {t("menu.trayTooltip")}
      </span>
    </>
  );
  return (
    <div class="window-rail-logo">
      <Show when={props.href} fallback={mark()}>
        {(href) => (
          <MotionTooltip content={t("app.rail.website")}>
            <a
              class="window-rail-logo-link"
              href={href()}
              target="_blank"
              rel="noopener"
              aria-label={t("app.rail.website")}
            >
              {mark()}
            </a>
          </MotionTooltip>
        )}
      </Show>
    </div>
  );
}

/**
 * One page of the rail. Collapsed and expanded use this same button and the same icon slot. The
 * label sits beside the icon and fades while the rail is icons, so the icon does not move.
 */
function RailDrawerItem(props: {
  label: string;
  /** The screen reader name when it is longer than the visible label, such as a settings notice. */
  name?: string;
  /** The drawer is open, so the label is available and the tooltip stays closed. */
  expanded: boolean;
  current?: boolean;
  notice?: boolean;
  onClick: (button: HTMLElement) => void;
  icon: JSX.Element;
}) {
  return (
    <MotionTooltip content={props.name ?? props.label} suppressed={props.expanded}>
      <div class="window-rail-row">
        <Button
          variant="ghost"
          type="button"
          class="window-rail-button window-rail-row-button"
          aria-label={props.name ?? props.label}
          aria-current={props.current ? "page" : undefined}
          onClick={(event) => props.onClick(event.currentTarget)}
        >
          <span class="window-rail-row-icon">{props.icon}</span>
          <span class="window-rail-row-label" hidden={!props.expanded}>
            {props.label}
          </span>
          <Show when={props.notice}>
            <span class="window-rail-notice" aria-hidden="true" />
          </Show>
        </Button>
      </div>
    </MotionTooltip>
  );
}

/** The lowest remaining amount among a provider and the readings that share its quota. */
function lowestRemaining(rows: readonly AccountUsageProviderRow[]): number | null {
  let lowest: number | null = null;
  for (const row of rows) {
    const value = row.remainingPercent;
    if (value === null) continue;
    if (lowest === null || value < lowest) lowest = value;
  }
  return lowest;
}

/** Search under the logo. Collapsed it is the magnifier; expanded the same row is the field. Both open search. */
function RailSearch(props: { expanded: boolean; onOpen: () => void }) {
  const { t } = useText();
  return (
    <MotionTooltip content={t("common.search")} suppressed={props.expanded}>
      <Button
        variant="ghost"
        type="button"
        class="window-rail-button window-rail-row-button window-rail-search"
        aria-label={t("common.search")}
        aria-haspopup="dialog"
        onClick={() => props.onOpen()}
      >
        <span class="window-rail-row-icon">
          <Search aria-hidden="true" />
        </span>
        <span class="window-rail-search-word" hidden={!props.expanded}>
          {t("common.search")}
        </span>
      </Button>
    </MotionTooltip>
  );
}

/** What's new as one rail row. The rail keeps the Help menu in both states. The version is not shown. */
export function RailHelpDetails(props: { onOpenWhatsNew: () => void }) {
  const { t } = useText();
  return (
    <div class="window-rail-help-details">
      <RailDrawerItem
        label={t("app.help.whatsNew")}
        expanded
        onClick={() => props.onOpenWhatsNew()}
        icon={<CircleQuestionMark aria-hidden="true" />}
      />
    </div>
  );
}

/**
 * The page rail at the left of the window, on desktop and on the web. Its buttons change the page in
 * the card. Collapsed and expanded are the same rows: a word fades in beside each icon. A usage ring
 * shows the plan limits of one provider and opens the usage page. The button on its edge opens the
 * drawer, which pushes the card aside.
 */
export function PageRail(props: PageRailProps) {
  const { t } = useText();
  const railId = createUniqueId();
  const [ownExpanded, setOwnExpanded] = createSignal(false);
  const expanded = () => (props.expanded !== undefined ? props.expanded : ownExpanded());
  function changeExpanded(next: boolean): void {
    if (props.expanded === undefined) setOwnExpanded(next);
    props.onExpandedChange?.(next);
  }
  /**
   * One ring per reading, except a reading that counts the quota of another provider's own sign-in,
   * such as Cursor on a merged Grok plan: that ring's card lists it instead.
   */
  const rings = createMemo(() => {
    const rows = props.usageRows.filter((row) => row.reportsUsage && row.windows.length > 0);
    const owner = (row: AccountUsageProviderRow) =>
      rows.find((other) => other.accountId === null && other.provider === row.sharedQuotaWith);
    return rows
      .filter((row) => !owner(row))
      .map((row) => ({ row, shared: rows.filter((other) => owner(other) === row) }));
  });
  const hasUsage = () =>
    rings().length > 0 || (props.customAgentUsage?.length ?? 0) > 0 || (props.mediaCredits?.length ?? 0) > 0;
  /** The pages that this server has, in rail order. */
  const pages = createMemo((): RailPage[] => {
    const list: RailPage[] = [];
    const { onRoutines, onWorkflows, onSchedule } = props;
    if (onRoutines) {
      list.push({
        id: "routines",
        label: t("sidebar.view.routines"),
        icon: Zap,
        open: () => onRoutines(),
      });
    }
    if (onWorkflows) {
      list.push({
        id: "workflows",
        label: t("app.rail.workflows"),
        icon: Waypoints,
        open: () => onWorkflows(),
      });
    }
    if (onSchedule) {
      list.push({
        id: "schedule",
        label: t("app.rail.schedule"),
        icon: Calendar,
        open: onSchedule,
      });
    }
    const onUsage = props.onUsage;
    if (onUsage) {
      list.push({ id: "usage", label: t("app.rail.usage"), icon: Gauge, open: onUsage });
    }
    const onLibrary = props.onLibrary;
    if (onLibrary) {
      list.push({ id: "library", label: t("app.rail.library"), icon: Folder, open: onLibrary });
    }
    const onKnowledge = props.onKnowledge;
    if (onKnowledge) {
      list.push({ id: "knowledge", label: t("app.rail.knowledge"), icon: BookOpen, open: onKnowledge });
    }
    return list;
  });
  const pinnedPages = createMemo(() => pages().filter((page) => props.pinned.includes(page.id)));
  const visiblePages = createMemo(() => (props.showMoreMenu === false ? pages() : pinnedPages()));
  const settingsName = () =>
    props.settingsNotice ? t("app.rail.settingsNotice", { notice: props.settingsNotice }) : t("app.rail.settings");
  return (
    <nav
      id={railId}
      class="window-rail"
      aria-label={t("app.rail.label")}
      hidden={props.hidden}
      data-expanded={expanded() ? "" : undefined}
      style={
        expanded() && props.expandedWidth !== undefined
          ? { "--window-rail-expanded": `${props.expandedWidth}px` }
          : undefined
      }
    >
      <Show when={props.showExpandButton !== false}>
        <Button
          type="button"
          variant="outline"
          size="icon-xs"
          class="window-rail-expand"
          aria-expanded={expanded() ? "true" : "false"}
          aria-label={expanded() ? t("app.rail.collapse") : t("app.rail.expand")}
          onClick={() => changeExpanded(!expanded())}
        >
          <Show when={expanded()} fallback={<ChevronRight aria-hidden="true" />}>
            <ChevronLeft aria-hidden="true" />
          </Show>
        </Button>
      </Show>
      <Show when={props.logo}>
        {(logo) => <RailLogo variant={logo().variant} href={logo().href} expanded={expanded()} />}
      </Show>
      <div class="window-rail-body">
        <div class="window-rail-group">
          <Show when={props.onOpenSearch}>
            {(onOpenSearch) => <RailSearch expanded={expanded()} onOpen={() => onOpenSearch()()} />}
          </Show>
          <RailDrawerItem
            label={t("app.rail.agents")}
            expanded={expanded()}
            current={props.current === "agents"}
            onClick={props.onAgents}
            icon={<MessageCircle aria-hidden="true" />}
          />
          <For each={visiblePages()} keyed={(page) => page.id}>
            {(page) => (
              <RailDrawerItem
                label={page().label}
                expanded={expanded()}
                current={props.current === page().id}
                onClick={page().open}
                icon={<Dynamic component={page().icon} aria-hidden="true" />}
              />
            )}
          </For>
          <Show when={props.onMarketplace}>
            {(onMarketplace) => (
              <RailDrawerItem
                label={t("app.rail.marketplace")}
                expanded={expanded()}
                current={props.current === "marketplace"}
                onClick={() => onMarketplace()()}
                icon={<MarketplaceIcon aria-hidden="true" />}
              />
            )}
          </Show>
          <Show when={props.showMoreMenu !== false}>
            <RailMoreMenu
              pages={pages()}
              current={props.current}
              pinned={props.pinned}
              onPinChange={props.onPinChange}
              expanded={expanded()}
            />
          </Show>
        </div>
        <div class="window-rail-end">
          <div class="window-rail-group">
            <Show when={hasUsage() && props.onUsage}>
              {(onUsage) => (
                <div class="window-rail-usage-slot">
                  <div class="window-rail-usage-icons">
                    <For each={rings()} keyed={(ring) => accountUsageRowKey(ring.row)}>
                      {(ring) => (
                        <UsageRings row={ring().row} shared={ring().shared} onOpen={onUsage()} expanded={expanded()} />
                      )}
                    </For>
                    <For each={props.customAgentUsage ?? []} keyed={(row) => row.id}>
                      {(row) => <CustomAgentUsageButton row={row()} onOpen={onUsage()} expanded={expanded()} />}
                    </For>
                    <For each={props.mediaCredits ?? []} keyed={(row) => row.provider}>
                      {(row) => (
                        <MediaCreditsButton
                          row={row()}
                          onOpen={() => props.onMediaCredits?.(row().provider)}
                          expanded={expanded()}
                        />
                      )}
                    </For>
                  </div>
                </div>
              )}
            </Show>
            <Show when={props.help}>{(help) => <div class="window-rail-help">{help()}</div>}</Show>
            <Show when={props.onSettings}>
              {(onSettings) => (
                <RailDrawerItem
                  label={t("app.rail.settings")}
                  name={settingsName()}
                  expanded={expanded()}
                  current={props.current === "settings"}
                  notice={Boolean(props.settingsNotice)}
                  onClick={onSettings()}
                  icon={<Settings aria-hidden="true" />}
                />
              )}
            </Show>
          </div>
          <Show when={expanded() && props.alertCard}>
            <div class="window-rail-alert-slot">{props.alertCard}</div>
          </Show>
          {/* The slot shows no line while it is empty. On desktop it renders the user avatar row; legacy callers pass server. */}
          <div class="window-rail-server-slot">{props.account ?? props.server}</div>
        </div>
      </div>
      <Show when={expanded() && props.onResizeWidth}>
        {(onResize) => (
          <PanelResizer
            class="window-rail-resizer"
            label={t("app.rail.resize")}
            controls={railId}
            direction="left"
            value={props.expandedWidth ?? props.defaultExpandedWidth ?? 150}
            defaultValue={props.defaultExpandedWidth ?? 150}
            min={props.minExpandedWidth ?? 124}
            max={props.maxExpandedWidth ?? 260}
            onResize={(width) => onResize()(width)}
            onResizeEnd={(width) => props.onResizeWidthEnd?.(width)}
            snap={{
              compactValue: 52,
              compact: !expanded(),
              collapseThreshold: props.collapseThreshold ?? 96,
              expandThreshold: props.minExpandedWidth ?? 124,
              onCompactChange: (compact) => changeExpanded(!compact),
            }}
          />
        )}
      </Show>
    </nav>
  );
}
