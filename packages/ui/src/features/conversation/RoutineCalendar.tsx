import type { RoutineSchedule } from "@crewbot/contracts/ipc";
import type { AppTextKey } from "@crewbot/i18n";
import {
  addCalendarDays,
  addCalendarMonths,
  type CalendarDay,
  calendarDayDate,
  calendarDayOf,
  calendarDays,
  calendarHourOf,
  calendarMonthStart,
  calendarWeekStart,
  clockChangeDay,
} from "@crewbot/team-client/routine-calendar-dates";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  Badge,
  Button,
  Check,
  ChevronLeft,
  ChevronRight,
  CirclePause,
  DropdownMenu,
  IconButton,
  Plus,
  Skeleton,
  SlidingTabs,
  X,
} from "@crewbot/ui";
import { PageHeader, type PageHeaderFrame } from "@crewbot/ui/features/window/PageHeader";
import { createMemo, createSignal, createStore, For, Match, Show, Switch, untrack } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { RoutineCalendarEmpty } from "./RoutineCalendarEmpty";
import { minutesOfDay, RoutineMonthGrid, RoutineWeekGrid } from "./RoutineCalendarGrid";
import { RoutineSideColumn, RoutineTodayRail } from "./RoutineCalendarRail";
import { type RoutineColorSlot, routineColorSlots } from "./routine-calendar-colors";
import { routineScheduleSummary } from "./routine-schedule-ui";

export { type RoutineColorSlot, routineColorSlots } from "./routine-calendar-colors";

/**
 * A run is `active` or `paused` before it happens, and `completed` or `failed` after it. A paused
 * routine still shows its runs, so the person sees what resuming it brings back.
 */
export type RoutineCalendarStatus = "active" | "paused" | "failed" | "completed";
export type RoutineCalendarView = "month" | "week" | "day";
export type RoutineCalendarAgent = Pick<AgentProfile, "id" | "name" | "avatarSeed" | "avatarHue" | "avatarUrl">;

export interface RoutineCalendarRoutine {
  id: string;
  name: string;
  agentIds: string[];
  schedule: RoutineSchedule;
  /** False for a paused routine. The header counts the routines that run; without it, a routine runs. */
  active?: boolean;
}

/** One run of a routine. The host expands the schedules, so the calendar never parses a cron. */
export interface RoutineCalendarRun {
  id: string;
  routineId: string;
  at: string;
  status: RoutineCalendarStatus;
}

export interface RoutineCalendarProps {
  routines: RoutineCalendarRoutine[];
  runs: RoutineCalendarRun[];
  /**
   * The runs around now (recent results and the next week), whatever range the calendar shows. The
   * side column and today's line read them with `runs`. Without them, they read `runs` alone.
   */
  nearbyRuns?: RoutineCalendarRun[];
  agents: RoutineCalendarAgent[];
  now: Date;
  /** The viewer's IANA time zone. Days and times show in it. */
  timeZone: string;
  state?: "ready" | "loading" | "error";
  errorText?: string;
  initialView?: RoutineCalendarView;
  /** 0 is Sunday, 1 is Monday. */
  weekStartsOn?: number;
  /** The first and last day the calendar shows, after each move, so the host can load their runs. */
  onRangeChange?: (first: CalendarDay, last: CalendarDay) => void;
  onOpenRoutine: (routineId: string) => void;
  onOpenAgent: (agentId: string) => void;
  onRetry?: () => void;
  /** Starts a new routine for the agent. Without it, the empty calendar has no action. */
  onCreateRoutine?: (agentId: string) => void;
  /** A full-pane calendar has a way back. With it, the heading takes focus when the calendar opens. */
  onBack?: () => void;
  /** The host whose routines show, after the title. */
  hostName?: string;
  /** In the app window, the header has no Back button and no server name. */
  frame?: PageHeaderFrame | undefined;
}

interface CalendarEntry {
  run: RoutineCalendarRun;
  routine: RoutineCalendarRoutine;
  agents: RoutineCalendarAgent[];
}

const STATUS_LABEL = {
  active: "routine.settings.active",
  paused: "routine.settings.paused",
  failed: "routine.runStatus.failed",
  completed: "routine.calendar.completed",
} as const satisfies Record<RoutineCalendarStatus, AppTextKey>;

const PREVIOUS_LABEL = {
  month: "routine.calendar.previousMonth",
  week: "routine.calendar.previousWeek",
  day: "routine.calendar.previousDay",
} as const satisfies Record<RoutineCalendarView, AppTextKey>;

const NEXT_LABEL = {
  month: "routine.calendar.nextMonth",
  week: "routine.calendar.nextWeek",
  day: "routine.calendar.nextDay",
} as const satisfies Record<RoutineCalendarView, AppTextKey>;

export function RoutineCalendar(props: RoutineCalendarProps) {
  const text = useText();
  const { t, format } = text;
  const today = () => calendarDayOf(props.now, props.timeZone);
  const [section, setSection] = createSignal<"calendar" | "routines">("calendar");
  // The props only seed the view: after that, the person moves it.
  const [state, setState] = createStore(
    untrack(() => ({
      view: props.initialView ?? "month",
      anchor: calendarDayOf(props.now, props.timeZone),
    })),
  );

  const daysFor = (anchor: CalendarDay, view: RoutineCalendarView) => {
    if (view === "day") return [anchor];
    const weekStartsOn = props.weekStartsOn ?? 1;
    if (view === "week") return calendarDays(calendarWeekStart(anchor, weekStartsOn), 7);
    // Whole weeks, from the week of the first day to the week of the last day: four to six rows.
    const next = addCalendarMonths(anchor, 1);
    const days: CalendarDay[] = [];
    for (let week = calendarWeekStart(calendarMonthStart(anchor), weekStartsOn); week < next; ) {
      days.push(...calendarDays(week, 7));
      week = addCalendarDays(week, 7);
    }
    return days;
  };
  const visibleDays = createMemo(() => daysFor(state.anchor, state.view));

  const entries = createMemo(() => {
    const routines = new Map(props.routines.map((routine) => [routine.id, routine]));
    const agents = new Map(props.agents.map((agent) => [agent.id, agent]));
    const result: CalendarEntry[] = [];
    for (const run of props.runs) {
      const routine = routines.get(run.routineId);
      if (!routine) continue;
      const runAgents = routine.agentIds.flatMap((id) => agents.get(id) ?? []);
      result.push({ run, routine, agents: runAgents });
    }
    return result.sort((left, right) => Date.parse(left.run.at) - Date.parse(right.run.at));
  });

  const entriesByDay = createMemo(() => {
    const byDay = new Map<CalendarDay, CalendarEntry[]>();
    for (const entry of entries()) {
      const day = calendarDayOf(new Date(entry.run.at), props.timeZone);
      const list = byDay.get(day);
      if (list) list.push(entry);
      else byDay.set(day, [entry]);
    }
    return byDay;
  });

  /** The runs the calendar shows and the runs around now, once each: the side column and today's line read them. */
  const aroundEntries = createMemo(() => {
    const routines = new Map(props.routines.map((routine) => [routine.id, routine]));
    const agents = new Map(props.agents.map((agent) => [agent.id, agent]));
    const seen = new Set<string>();
    const result: CalendarEntry[] = [];
    for (const run of [...(props.nearbyRuns ?? []), ...props.runs]) {
      const routine = routines.get(run.routineId);
      if (!routine || seen.has(run.id)) continue;
      seen.add(run.id);
      result.push({ run, routine, agents: routine.agentIds.flatMap((id) => agents.get(id) ?? []) });
    }
    return result.sort((left, right) => Date.parse(left.run.at) - Date.parse(right.run.at));
  });
  const todayEntries = createMemo(() =>
    aroundEntries().filter((entry) => calendarDayOf(new Date(entry.run.at), props.timeZone) === today()),
  );
  const nextRunOf = (routineId: string) =>
    aroundEntries().find(
      (entry) =>
        entry.routine.id === routineId &&
        entry.run.status === "active" &&
        Date.parse(entry.run.at) >= props.now.getTime(),
    );

  /** A month grid fills its first and last rows with days of the months next to it. */
  const outsideMonth = (day: CalendarDay) =>
    state.view === "month" && calendarMonthStart(day) !== calendarMonthStart(state.anchor);
  const clockChange = createMemo(() =>
    clockChangeDay(
      visibleDays().filter((day) => !outsideMonth(day)),
      props.timeZone,
    ),
  );

  const dayText = (day: CalendarDay, options: Intl.DateTimeFormatOptions) =>
    format.date(calendarDayDate(day), { ...options, timeZone: "UTC" });
  const longDay = (day: CalendarDay) => dayText(day, { weekday: "long", month: "long", day: "numeric" });
  const timeText = (at: string) => clockText(format, at, props.timeZone);
  const statusText = (status: RoutineCalendarStatus) => t(STATUS_LABEL[status]);
  const colorSlots = createMemo(() => routineColorSlots(props.routines.map((routine) => routine.id)));
  const colorOf = (routineId: string): RoutineColorSlot => colorSlots().get(routineId) ?? "muted";
  const gridProps = () => ({
    today: today(),
    timeZone: props.timeZone,
    entriesByDay: entriesByDay(),
    colorOf,
    timeText,
    statusText,
    dayText,
    longDay,
    onOpenDay: (day: CalendarDay) => moveFrom(day, "day"),
    onOpenRoutine: props.onOpenRoutine,
  });
  const activeCount = () => props.routines.filter((routine) => routine.active !== false).length;
  /** "Shown in Taipei Time (UTC+8) · 4 scheduled tasks on": the zone in words, never its IANA id. */
  const subtitle = () => {
    const parts = [t("routine.calendar.timeZone", timeZoneLabel(text.locale(), props.timeZone, props.now))];
    if (props.routines.length > 0) parts.push(t("routine.calendar.activeCount", { count: activeCount() }));
    return parts.join(" · ");
  };

  const rangeLabel = () => {
    const days = visibleDays();
    const first = days[0] ?? state.anchor;
    const last = days.at(-1) ?? state.anchor;
    if (state.view === "day") return longDay(first);
    if (state.view === "month") return dayText(state.anchor, { month: "long", year: "numeric" });
    return t("routine.calendar.range", {
      start: dayText(first, { month: "short", day: "numeric" }),
      end: dayText(last, { month: "short", day: "numeric", year: "numeric" }),
    });
  };

  let heading: HTMLHeadingElement | undefined;
  const moveTo = (anchor: CalendarDay, view: RoutineCalendarView = state.view) => {
    setState((draft) => {
      draft.anchor = anchor;
      draft.view = view;
    });
    const days = daysFor(anchor, view);
    const first = days[0];
    const last = days.at(-1);
    if (first && last) props.onRangeChange?.(first, last);
  };
  /** Today disables itself, and a day or "+N more" leaves the week: focus goes to the heading, not to the page. */
  const moveFrom = (anchor: CalendarDay, view?: RoutineCalendarView) => {
    setSlide(undefined);
    moveTo(anchor, view);
    heading?.focus();
  };
  const [slide, setSlide] = createSignal<"next" | "previous" | undefined>(undefined);
  const step = (direction: -1 | 1) => {
    setSlide(direction === 1 ? "next" : "previous");
    moveTo(
      state.view === "month"
        ? addCalendarMonths(state.anchor, direction)
        : addCalendarDays(state.anchor, direction * (state.view === "week" ? 7 : 1)),
    );
  };
  const showsToday = () =>
    state.view === "month"
      ? calendarMonthStart(state.anchor) === calendarMonthStart(today())
      : visibleDays().includes(today());

  const upcomingWhen = (at: string) => {
    const day = calendarDayOf(new Date(at), props.timeZone);
    const time = timeText(at);
    if (day === today()) return t("routine.history.today", { time });
    if (day === addCalendarDays(today(), 1)) return t("routine.calendar.tomorrowAt", { time });
    return t("routine.card.nextRunAt", {
      day: dayText(day, { weekday: "short", month: "short", day: "numeric" }),
      time,
    });
  };

  /** The month grid names the weekdays once, above its columns. */
  const weekdayHeads = () => (
    <Show when={state.view === "month"}>
      <div class="routine-planner-weekdays" aria-hidden="true">
        <For each={visibleDays().slice(0, 7)}>{(day) => <span>{dayText(day, { weekday: "short" })}</span>}</For>
      </div>
    </Show>
  );

  /** With no routine, there is nothing to move through: the calendar shows its G8 empty state. */
  const empty = () => (props.state ?? "ready") === "ready" && props.routines.length === 0;
  const emptyMonth = createMemo(() => daysFor(today(), "month"));
  const agentsById = createMemo(() => new Map(props.agents.map((agent) => [agent.id, agent])));

  const renderCreateButton = () => (
    <Show when={props.onCreateRoutine}>
      {(create) => (
        <Switch>
          <Match when={props.agents.length === 1 ? props.agents[0] : undefined}>
            {(agent) => (
              <Button type="button" variant="default" size="sm" onClick={() => create()(agent().id)}>
                <Plus aria-hidden="true" />
                <span>{t("routine.c6.createTask")}</span>
              </Button>
            )}
          </Match>
          <Match when={props.agents.length > 1}>
            <DropdownMenu.Root placement="bottom-end" gutter={4}>
              <DropdownMenu.Trigger as={Button} type="button" variant="default" size="sm">
                <Plus aria-hidden="true" />
                <span>{t("routine.c6.createTask")}</span>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="routine-planner-empty-menu">
                  <For each={props.agents} keyed={(agent) => agent.id}>
                    {(agent) => (
                      <DropdownMenu.Item
                        class="routine-planner-empty-agent"
                        onSelectAfterClose={() => create()(agent().id)}
                      >
                        <AgentAvatar agent={agent()} class="routine-planner-avatar" />
                        <span>{agent().name}</span>
                      </DropdownMenu.Item>
                    )}
                  </For>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </Match>
        </Switch>
      )}
    </Show>
  );

  return (
    <section
      class="routine-planner"
      aria-labelledby="routine-planner-heading"
      data-view={state.view}
      data-frame={props.frame}
    >
      <div class="routine-planner-header">
        <Show
          when={props.onBack}
          fallback={
            <div class="routine-planner-title">
              <h1
                id="routine-planner-heading"
                ref={(element) => {
                  heading = element;
                }}
                tabindex={-1}
                class="routine-planner-main-title"
              >
                {t("routine.c6.title")}
              </h1>
              <p class="routine-planner-subtitle">{subtitle()}</p>
            </div>
          }
        >
          <PageHeader
            class="routine-planner-title"
            title={t("routine.c6.title")}
            hostName={props.hostName}
            headingId="routine-planner-heading"
            onBack={props.onBack}
            frame={props.frame}
            headingRef={(element) => {
              heading = element;
            }}
          >
            <p class="routine-planner-subtitle">{subtitle()}</p>
          </PageHeader>
        </Show>

        {/* Three columns: the sections at the start, the range in the middle, the view and New at the end. */}
        <div class="routine-planner-toolbar">
          <div class="routine-planner-sections">
            <SlidingTabs.Root
              value={section()}
              onChange={(value) => setSection(value === "routines" ? "routines" : "calendar")}
            >
              <SlidingTabs.List aria-label={t("routine.c6.title")}>
                <SlidingTabs.Trigger value="calendar" data-cuelume-tap="navigate">
                  {t("routine.c6.tabCalendar")}
                </SlidingTabs.Trigger>
                <SlidingTabs.Trigger value="routines" data-cuelume-tap="navigate">
                  {t("routine.c6.tabRoutines")}
                </SlidingTabs.Trigger>
              </SlidingTabs.List>
            </SlidingTabs.Root>
          </div>

          <div class="routine-planner-nav">
            <Show when={section() === "calendar" && !empty()}>
              <IconButton
                variant="ghost"
                size="icon-sm"
                label={t(PREVIOUS_LABEL[state.view])}
                data-cuelume-tap="navigate"
                onClick={() => step(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </IconButton>
              <p class="routine-planner-range" aria-live="polite">
                {rangeLabel()}
              </p>
              <IconButton
                variant="ghost"
                size="icon-sm"
                label={t(NEXT_LABEL[state.view])}
                data-cuelume-tap="navigate"
                onClick={() => step(1)}
              >
                <ChevronRight aria-hidden="true" />
              </IconButton>
              <Button
                variant="outline"
                size="sm"
                disabled={showsToday()}
                data-cuelume-tap="navigate"
                onClick={() => moveFrom(today())}
              >
                {t("routine.calendar.today")}
              </Button>
            </Show>
          </div>

          <div class="routine-planner-actions">
            <Show when={section() === "calendar" && !empty()}>
              <SlidingTabs.Root
                value={state.view === "week" ? "week" : "month"}
                onChange={(value) => {
                  setSlide(undefined);
                  moveTo(state.anchor, value === "week" ? "week" : "month");
                }}
              >
                <SlidingTabs.List aria-label={t("routine.calendar.view")}>
                  <SlidingTabs.Trigger value="month">{t("routine.calendar.viewMonth")}</SlidingTabs.Trigger>
                  <SlidingTabs.Trigger value="week">{t("routine.calendar.viewWeek")}</SlidingTabs.Trigger>
                </SlidingTabs.List>
              </SlidingTabs.Root>
            </Show>
            {renderCreateButton()}
          </div>
        </div>
        <Show when={section() === "calendar" && !empty() && clockChange()}>
          {(day) => (
            <p class="routine-planner-clock-change">{t("routine.calendar.clockChange", { day: longDay(day()) })}</p>
          )}
        </Show>
      </div>

      <Switch>
        <Match when={(props.state ?? "ready") === "loading"}>
          <div class="routine-planner-body" aria-busy="true">
            <p class="sr-only" role="status">
              {t("routine.calendar.loading")}
            </p>
            <div class="routine-planner-grid">
              {weekdayHeads()}
              <div class="routine-planner-week routine-planner-loading">
                <For each={visibleDays()}>
                  {(day) => (
                    <div class="routine-planner-day" data-outside={outsideMonth(day) ? "" : undefined}>
                      <Skeleton class="routine-planner-skeleton-heading" />
                      <Skeleton class="routine-planner-skeleton-run" />
                      <Skeleton class="routine-planner-skeleton-run" />
                    </div>
                  )}
                </For>
              </div>
            </div>
          </div>
        </Match>
        <Match when={props.state === "error"}>
          <Alert tone="danger" class="routine-planner-error">
            <AlertContent>
              <AlertDescription>{props.errorText ?? t("routine.calendar.loadFailed")}</AlertDescription>
            </AlertContent>
            <Show when={props.onRetry}>
              <AlertActions>
                <Button variant="outline" size="sm" onClick={() => props.onRetry?.()}>
                  {t("common.retry")}
                </Button>
              </AlertActions>
            </Show>
          </Alert>
        </Match>
        <Match when={empty()}>
          <RoutineCalendarEmpty
            days={emptyMonth()}
            today={today()}
            agents={props.agents}
            onCreateRoutine={props.onCreateRoutine}
          />
        </Match>
        <Match when={section() === "routines"}>
          <div class="routine-list-card">
            <For each={props.routines} keyed={(routine) => routine.id}>
              {(routine) => {
                const routineAgents = () => routine().agentIds.flatMap((id) => agentsById().get(id) ?? []);
                return (
                  <Button
                    type="button"
                    variant="ghost"
                    class="routine-list-row"
                    onClick={() => props.onOpenRoutine(routine().id)}
                  >
                    <span class="routine-color-dot" data-color={colorOf(routine().id)} aria-hidden="true" />
                    <RoutineCalendarAvatars agents={routineAgents()} />
                    <span class="routine-list-copy">
                      <span class="routine-list-name">{routine().name}</span>
                      <span class="routine-list-schedule">
                        {routineScheduleSummary(routine().schedule, false, text)}
                      </span>
                    </span>
                    <Show when={routine().active !== false && nextRunOf(routine().id)}>
                      {(next) => (
                        <span class="routine-list-next">
                          {t("routine.calendar.nextRun", { when: upcomingWhen(next().run.at) })}
                        </span>
                      )}
                    </Show>
                    <Show when={routineAgents()[0]}>
                      {(agent) => <Badge variant="secondary">{agent().name}</Badge>}
                    </Show>
                  </Button>
                );
              }}
            </For>
          </div>
        </Match>
        <Match when={true}>
          <div class="routine-planner-body">
            <div class="routine-planner-main">
              <RoutineTodayRail
                entries={todayEntries()}
                now={props.now}
                timeZone={props.timeZone}
                dayLabel={dayText(today(), { month: "long", day: "numeric", weekday: "short" })}
                colorOf={colorOf}
                timeText={timeText}
                statusText={statusText}
                onOpenRoutine={props.onOpenRoutine}
              />
              <Show
                when={state.view !== "day"}
                fallback={
                  <RoutineCalendarDay
                    entries={entriesByDay().get(state.anchor) ?? []}
                    timeZone={props.timeZone}
                    now={state.anchor === today() ? props.now : undefined}
                    timeText={timeText}
                    statusText={statusText}
                    onOpenRoutine={props.onOpenRoutine}
                    onOpenAgent={props.onOpenAgent}
                  />
                }
              >
                {/* A new range is a new grid, so it slides in from the side the person stepped to. */}
                <For each={[`${state.view}:${state.anchor}`]}>
                  {() => (
                    <Show
                      when={state.view === "month"}
                      fallback={
                        <div class="routine-planner-grid routine-planner-grid-week" data-slide={slide()}>
                          <RoutineWeekGrid {...gridProps()} days={visibleDays()} now={props.now} />
                        </div>
                      }
                    >
                      <div class="routine-planner-grid" data-slide={slide()}>
                        {weekdayHeads()}
                        <RoutineMonthGrid {...gridProps()} days={visibleDays()} outside={outsideMonth} />
                      </div>
                    </Show>
                  )}
                </For>
              </Show>
            </div>

            <RoutineSideColumn
              routines={props.routines}
              entries={aroundEntries()}
              now={props.now}
              week={calendarDays(today(), 7)}
              timeZone={props.timeZone}
              colorOf={colorOf}
              whenText={upcomingWhen}
              dayText={dayText}
              onOpenRoutine={props.onOpenRoutine}
              onOpenAgent={props.onOpenAgent}
            />
          </div>
        </Match>
      </Switch>
    </section>
  );
}

interface RoutineCalendarDayProps {
  entries: CalendarEntry[];
  timeZone: string;
  /** Set only when the day is today. */
  now?: Date | undefined;
  timeText: (at: string) => string;
  statusText: (status: RoutineCalendarStatus) => string;
  onOpenRoutine: (routineId: string) => void;
  onOpenAgent: (agentId: string) => void;
}

/** One day, in hours. Many runs at one hour stay a list under that hour, never a pile. */
function RoutineCalendarDay(props: RoutineCalendarDayProps) {
  const { t, format } = useText();
  const hours = createMemo(() => {
    const byHour = new Map<number, CalendarEntry[]>();
    for (const entry of props.entries) {
      const hour = calendarHourOf(new Date(entry.run.at), props.timeZone);
      const list = byHour.get(hour);
      if (list) list.push(entry);
      else byHour.set(hour, [entry]);
    }
    return [...byHour.values()];
  });
  /** Today's list has a "now" rule before the first hour still to come. Other days have none. */
  const nowIndex = () => {
    const now = props.now;
    if (!now) return -1;
    const minutes = minutesOfDay(now, props.timeZone);
    const next = hours().findIndex((group) => minutesOfDay(new Date(group[0]?.run.at ?? 0), props.timeZone) > minutes);
    return next < 0 ? hours().length : next;
  };
  const nowMark = () => (
    <p class="routine-day-now">
      <span>{t("routine.calendar.nowAt", { time: clockText(format, props.now?.getTime() ?? 0, props.timeZone) })}</span>
    </p>
  );
  return (
    <div class="routine-planner-day-view">
      <Show when={hours().length > 0} fallback={<p class="routine-planner-note">{t("routine.calendar.dayEmpty")}</p>}>
        <For each={hours()}>
          {(group, index) => (
            <>
              <Show when={index() === nowIndex()}>{nowMark()}</Show>
              <section class="routine-planner-hour">
                <h3>{hourText(format, group[0]?.run.at ?? "", props.timeZone)}</h3>
                <ul class="routine-planner-entries">
                  <For each={group}>
                    {(entry) => (
                      <RoutineCalendarEntry
                        entry={entry}
                        when={props.timeText(entry.run.at)}
                        statusText={props.statusText}
                        onOpenRoutine={props.onOpenRoutine}
                        onOpenAgent={props.onOpenAgent}
                      />
                    )}
                  </For>
                </ul>
              </section>
            </>
          )}
        </For>
        <Show when={nowIndex() === hours().length}>{nowMark()}</Show>
      </Show>
    </div>
  );
}

interface RoutineCalendarEntryProps {
  entry: CalendarEntry;
  when: string;
  statusText: (status: RoutineCalendarStatus) => string;
  onOpenRoutine: (routineId: string) => void;
  onOpenAgent: (agentId: string) => void;
}

/** A run with its routine, recurrence and agents. The routine and each agent open on their own. */
function RoutineCalendarEntry(props: RoutineCalendarEntryProps) {
  const text = useText();
  const { t } = text;
  return (
    <li class="routine-planner-entry" data-status={props.entry.run.status}>
      <Button
        variant="ghost"
        class="routine-planner-entry-main"
        aria-label={t("routine.card.open", { name: props.entry.routine.name })}
        onClick={() => props.onOpenRoutine(props.entry.routine.id)}
      >
        <RoutineCalendarStatusMark status={props.entry.run.status} />
        <span class="routine-planner-entry-text">
          <span class="routine-planner-entry-name">{props.entry.routine.name}</span>
          <span class="routine-planner-entry-meta">
            {t("routine.calendar.entryMeta", {
              when: props.when,
              schedule: routineScheduleSummary(props.entry.routine.schedule, false, text),
              status: props.statusText(props.entry.run.status),
            })}
          </span>
        </span>
      </Button>
      <span class="routine-planner-entry-agents">
        <For each={props.entry.agents}>
          {(agent) => (
            <IconButton
              variant="ghost"
              class="routine-planner-agent"
              label={t("routine.calendar.openAgent", { name: agent.name })}
              data-cuelume-tap="navigate"
              onClick={() => props.onOpenAgent(agent.id)}
            >
              <AgentAvatar agent={agent} class="routine-planner-avatar" />
            </IconButton>
          )}
        </For>
      </span>
    </li>
  );
}

function RoutineCalendarAvatars(props: { agents: RoutineCalendarAgent[] }) {
  return (
    <span class="routine-planner-avatars" aria-hidden="true">
      <For each={props.agents.slice(0, 2)}>
        {(agent) => <AgentAvatar agent={agent} motion="idle" class="routine-planner-avatar" />}
      </For>
    </span>
  );
}

function RoutineCalendarStatusMark(props: { status: RoutineCalendarStatus }) {
  return (
    <span class="routine-planner-status" data-status={props.status} aria-hidden="true">
      <Switch fallback={<span class="routine-planner-status-dot" />}>
        <Match when={props.status === "paused"}>
          <CirclePause />
        </Match>
        <Match when={props.status === "failed"}>
          <X />
        </Match>
        <Match when={props.status === "completed"}>
          <Check />
        </Match>
      </Switch>
    </span>
  );
}

type DateText = { date: (value: Date, options: Intl.DateTimeFormatOptions) => string };

/** "09:00": every time on the page is two-digit, 24-hour wall-clock time in the viewer's zone. */
function clockText(format: DateText, at: string | number, timeZone: string): string {
  return format.date(new Date(at), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
}

/** "09:00" for any run between 9:00 and 9:59 in `timeZone`: the day view heads each hour this way. */
function hourText(format: DateText, at: string, timeZone: string): string {
  const instant = Date.parse(at);
  if (Number.isNaN(instant)) return "";
  // Seconds agree in every zone; minutes do not where the offset has half or quarter hours.
  const minute = Number(
    new Intl.DateTimeFormat("en-US", { minute: "numeric", timeZone })
      .formatToParts(instant)
      .find((part) => part.type === "minute")?.value ?? 0,
  );
  return clockText(format, instant - (instant % 60_000) - minute * 60_000, timeZone);
}

/**
 * The zone of the page in words and as an offset, such as "Taipei Time" and "UTC+8". The IANA id
 * ("Asia/Taipei") reads as code to most people, so it shows only when the runtime has no name.
 */
export function timeZoneLabel(locale: string, timeZone: string, at: Date): { zone: string; offset: string } {
  const part = (style: Intl.DateTimeFormatOptions["timeZoneName"]) => {
    try {
      return new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: style })
        .formatToParts(at)
        .find((item) => item.type === "timeZoneName")?.value;
    } catch {
      return undefined;
    }
  };
  const offset = (part("shortOffset") ?? "GMT").replace(/^GMT/, "UTC");
  // A zone with no generic name, such as UTC, gets "GMT+00:00" back; its long name reads better.
  const named = (name: string | undefined) => (name && !/^(GMT|UTC)([+-−]|$)/.test(name) ? name : undefined);
  const zone = named(part("longGeneric")) ?? named(part("long")) ?? timeZone.replaceAll("_", " ");
  return { zone, offset };
}
