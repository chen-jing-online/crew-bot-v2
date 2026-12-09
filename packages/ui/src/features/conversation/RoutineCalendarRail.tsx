import { type CalendarDay, calendarDayOf } from "@crewbot/team-client/routine-calendar-dates";
import { Button, Check, IconButton, X } from "@crewbot/ui";
import { createMemo, For, Show } from "solid-js";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import type {
  RoutineCalendarAgent,
  RoutineCalendarRoutine,
  RoutineCalendarRun,
  RoutineCalendarStatus,
} from "./RoutineCalendar";
import { minutesOfDay } from "./RoutineCalendarGrid";
import type { RoutineColorSlot } from "./routine-calendar-colors";
import { routineScheduleSummary } from "./routine-schedule-ui";

/** A run with its routine and agents, around now. */
export interface RoutineRailEntry {
  run: RoutineCalendarRun;
  routine: RoutineCalendarRoutine;
  agents: RoutineCalendarAgent[];
}

/** The first letter of a routine, for its round badge, as the sample draws "日" for 每日资讯摘要. */
export function routineInitial(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? "·";
}

const TICKS = [0, 3, 6, 9, 12, 15, 18, 21, 24];
const DAY_MINUTES = 24 * 60;

/**
 * Today on one line from 00:00 to 24:00: each run is a badge in its routine colour at its time, done
 * runs are filled, failed ones are red, runs to come are rings. A terracotta rule marks now.
 */
export function RoutineTodayRail(props: {
  entries: readonly RoutineRailEntry[];
  now: Date;
  timeZone: string;
  dayLabel: string;
  colorOf: (routineId: string) => RoutineColorSlot;
  timeText: (at: string) => string;
  statusText: (status: RoutineCalendarStatus) => string;
  onOpenRoutine: (routineId: string) => void;
}) {
  const { t } = useText();
  const nowMinutes = () => minutesOfDay(props.now, props.timeZone);
  const percent = (minutes: number) => `${((minutes / DAY_MINUTES) * 100).toFixed(3)}%`;
  const counts = createMemo(() => {
    const now = props.now.getTime();
    let remaining = 0;
    let completed = 0;
    let failed = 0;
    for (const entry of props.entries) {
      if (entry.run.status === "failed") failed += 1;
      else if (entry.run.status === "completed") completed += 1;
      else if (Date.parse(entry.run.at) >= now) remaining += 1;
    }
    return { remaining, completed, failed };
  });
  const summary = () =>
    [
      t("routine.calendar.todayRemaining", { count: counts().remaining }),
      t("routine.calendar.todayCompleted", { count: counts().completed }),
      ...(counts().failed > 0 ? [t("routine.calendar.todayFailed", { count: counts().failed })] : []),
    ].join(" · ");
  const nowText = () => t("routine.calendar.nowAt", { time: props.timeText(props.now.toISOString()) });

  return (
    <section class="routine-today" aria-labelledby="routine-today-heading">
      <div class="routine-today-head">
        <h3 id="routine-today-heading">{t("routine.calendar.todayTitle", { day: props.dayLabel })}</h3>
        <p>{summary()}</p>
      </div>
      <div class="routine-today-track">
        <span class="routine-today-axis" aria-hidden="true" />
        <span class="routine-today-past" style={{ width: percent(nowMinutes()) }} aria-hidden="true" />
        <For each={TICKS}>
          {(hour) => (
            <span class="routine-today-tick" style={{ "inset-inline-start": percent(hour * 60) }} aria-hidden="true">
              {`${String(hour).padStart(2, "0")}:00`}
            </span>
          )}
        </For>
        <ul class="routine-today-pins">
          <For each={props.entries}>
            {(entry) => (
              <li style={{ "inset-inline-start": percent(minutesOfDay(new Date(entry.run.at), props.timeZone)) }}>
                <Button
                  variant="ghost"
                  class="routine-today-pin"
                  data-color={props.colorOf(entry.routine.id)}
                  data-status={entry.run.status}
                  aria-label={t("routine.calendar.runLabel", {
                    name: entry.routine.name,
                    time: props.timeText(entry.run.at),
                    status: props.statusText(entry.run.status),
                  })}
                  title={`${props.timeText(entry.run.at)} ${entry.routine.name}`}
                  onClick={() => props.onOpenRoutine(entry.routine.id)}
                >
                  {routineInitial(entry.routine.name)}
                </Button>
              </li>
            )}
          </For>
        </ul>
        <span class="routine-today-now" style={{ "inset-inline-start": percent(nowMinutes()) }}>
          <span class="routine-today-now-label">{nowText()}</span>
        </span>
      </div>
    </section>
  );
}

interface WeekItem {
  routine: RoutineCalendarRoutine;
  agents: RoutineCalendarAgent[];
  next: RoutineRailEntry;
  /** For each of the next 7 days, whether the routine runs on it. */
  days: boolean[];
}

const WEEK_LIMIT = 6;
const RECENT_LIMIT = 4;
const DAY_MS = 86_400_000;

/**
 * The side column: how long until the next run, the next 7 days by routine (not by run, so a daily
 * routine is one row), and the last results. There is no failure reason in the data, so a failure
 * only says it failed.
 */
export function RoutineSideColumn(props: {
  routines: readonly RoutineCalendarRoutine[];
  entries: readonly RoutineRailEntry[];
  now: Date;
  /** The next 7 days, today first. */
  week: readonly CalendarDay[];
  timeZone: string;
  colorOf: (routineId: string) => RoutineColorSlot;
  whenText: (at: string) => string;
  dayText: (day: CalendarDay, options: Intl.DateTimeFormatOptions) => string;
  onOpenRoutine: (routineId: string) => void;
  onOpenAgent: (agentId: string) => void;
}) {
  const text = useText();
  const { t } = text;
  const nowTime = () => props.now.getTime();
  const isActive = (entry: RoutineRailEntry) => entry.routine.active !== false && entry.run.status === "active";

  const next = createMemo(() =>
    props.entries.find((entry) => isActive(entry) && Date.parse(entry.run.at) >= nowTime()),
  );

  /** "in 2 h 28 min": whole minutes, rounded up, so a run a few seconds away is "in 1 min". */
  const countdown = (at: string) => {
    const minutes = Math.max(1, Math.ceil((Date.parse(at) - nowTime()) / 60_000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return t("routine.calendar.countdownDays", { days, hours });
    if (hours > 0) return t("routine.calendar.countdownHours", { hours, minutes: minutes % 60 });
    return t("routine.calendar.countdownMinutes", { minutes });
  };

  const weekItems = createMemo(() => {
    const end = nowTime() + 7 * DAY_MS;
    const days = new Map(props.week.map((day, index) => [day, index]));
    const items = new Map<string, WeekItem>();
    for (const entry of props.entries) {
      const at = Date.parse(entry.run.at);
      if (!isActive(entry) || at < nowTime() || at >= end) continue;
      let item = items.get(entry.routine.id);
      if (!item) {
        item = { routine: entry.routine, agents: entry.agents, next: entry, days: props.week.map(() => false) };
        items.set(entry.routine.id, item);
      }
      const index = days.get(calendarDayOf(new Date(at), props.timeZone));
      if (index !== undefined) item.days[index] = true;
    }
    return [...items.values()].slice(0, WEEK_LIMIT);
  });

  const recent = createMemo(() =>
    props.entries
      .filter(
        (entry) =>
          Date.parse(entry.run.at) < nowTime() && (entry.run.status === "completed" || entry.run.status === "failed"),
      )
      .slice(-RECENT_LIMIT)
      .reverse(),
  );

  const scheduleText = (routine: RoutineCalendarRoutine) => routineScheduleSummary(routine.schedule, false, text);
  const weekRange = () =>
    t("routine.calendar.dayRange", {
      start: props.dayText(props.week[0] ?? "", { weekday: "short" }),
      end: props.dayText(props.week.at(-1) ?? "", { weekday: "short" }),
    });

  return (
    <aside class="routine-side" aria-label={t("routine.calendar.upcoming")}>
      <section class="routine-side-card routine-countdown" aria-labelledby="routine-countdown-heading">
        <h3 id="routine-countdown-heading" class="routine-side-label">
          {t("routine.calendar.nextRunTitle")}
        </h3>
        <Show when={next()} fallback={<p class="routine-planner-note">{t("routine.calendar.upcomingEmpty")}</p>}>
          {(entry) => (
            <>
              <p class="routine-countdown-value">{countdown(entry().run.at)}</p>
              <p class="routine-countdown-when">
                {props.whenText(entry().run.at)} · {scheduleText(entry().routine)}
              </p>
              <div class="routine-countdown-what">
                <Show when={entry().agents[0]}>
                  {(agent) => (
                    <IconButton
                      variant="ghost"
                      class="routine-planner-agent"
                      label={t("routine.calendar.openAgent", { name: agent().name })}
                      data-cuelume-tap="navigate"
                      onClick={() => props.onOpenAgent(agent().id)}
                    >
                      <AgentAvatar agent={agent()} class="routine-countdown-avatar" />
                    </IconButton>
                  )}
                </Show>
                <Button
                  variant="ghost"
                  class="routine-countdown-routine"
                  aria-label={t("routine.card.open", { name: entry().routine.name })}
                  onClick={() => props.onOpenRoutine(entry().routine.id)}
                >
                  <span class="routine-countdown-name">{entry().routine.name}</span>
                  <span class="routine-countdown-agents">
                    {entry()
                      .agents.map((agent) => agent.name)
                      .join(" · ")}
                  </span>
                </Button>
              </div>
            </>
          )}
        </Show>
      </section>

      <section class="routine-side-card" aria-labelledby="routine-week-heading">
        <div class="routine-side-head">
          <h3 id="routine-week-heading" class="routine-side-label">
            {t("routine.calendar.next7Days")}
          </h3>
          <span>{weekRange()}</span>
        </div>
        <Show
          when={weekItems().length > 0}
          fallback={<p class="routine-planner-note">{t("routine.calendar.upcomingEmpty")}</p>}
        >
          <ul class="routine-week-list">
            <For each={weekItems()}>
              {(item) => (
                <li>
                  <Button
                    variant="ghost"
                    class="routine-week-row"
                    aria-label={t("routine.card.open", { name: item.routine.name })}
                    onClick={() => props.onOpenRoutine(item.routine.id)}
                  >
                    <span class="routine-color-dot" data-color={props.colorOf(item.routine.id)} aria-hidden="true" />
                    <span class="routine-week-name">{item.routine.name}</span>
                    <span class="routine-week-when">{props.whenText(item.next.run.at)}</span>
                    <span class="routine-week-schedule">
                      {[scheduleText(item.routine), ...item.agents.map((agent) => agent.name)].join(" · ")}
                    </span>
                    <span class="routine-week-days" data-color={props.colorOf(item.routine.id)} aria-hidden="true">
                      <For each={item.days}>{(runs) => <i data-runs={runs ? "" : undefined} />}</For>
                    </span>
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>

      <section class="routine-side-card" aria-labelledby="routine-recent-heading">
        <h3 id="routine-recent-heading" class="routine-side-label">
          {t("routine.calendar.recentTitle")}
        </h3>
        <Show
          when={recent().length > 0}
          fallback={<p class="routine-planner-note">{t("routine.calendar.recentEmpty")}</p>}
        >
          <ul class="routine-recent-list">
            <For each={recent()}>
              {(entry) => (
                <li>
                  <Button
                    variant="ghost"
                    class="routine-recent-row"
                    data-status={entry.run.status}
                    aria-label={t("routine.calendar.runLabel", {
                      name: entry.routine.name,
                      time: props.whenText(entry.run.at),
                      status:
                        entry.run.status === "failed" ? t("routine.runStatus.failed") : t("routine.calendar.completed"),
                    })}
                    onClick={() => props.onOpenRoutine(entry.routine.id)}
                  >
                    <span class="routine-recent-mark" aria-hidden="true">
                      <Show when={entry.run.status === "failed"} fallback={<Check />}>
                        <X />
                      </Show>
                    </span>
                    <span class="routine-recent-name">{entry.routine.name}</span>
                    <span class="routine-recent-when">{props.whenText(entry.run.at)}</span>
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </aside>
  );
}
