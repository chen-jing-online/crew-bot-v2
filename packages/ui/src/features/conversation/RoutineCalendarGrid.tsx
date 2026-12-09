import { type CalendarDay, calendarDayDate, calendarHourOf } from "@crewbot/team-client/routine-calendar-dates";
import { Button, X } from "@crewbot/ui";
import { createMemo, For, onSettled, Show } from "solid-js";
import { useText } from "../../text";
import type { RoutineCalendarRoutine, RoutineCalendarRun, RoutineCalendarStatus } from "./RoutineCalendar";
import type { RoutineColorSlot } from "./routine-calendar-colors";
import { routineScheduleSummary } from "./routine-schedule-ui";

/** A run with its routine, as the calendar places it. */
export interface RoutineGridEntry {
  run: RoutineCalendarRun;
  routine: RoutineCalendarRoutine;
}

interface GridCommon {
  today: CalendarDay;
  timeZone: string;
  entriesByDay: ReadonlyMap<CalendarDay, readonly RoutineGridEntry[]>;
  colorOf: (routineId: string) => RoutineColorSlot;
  timeText: (at: string) => string;
  statusText: (status: RoutineCalendarStatus) => string;
  dayText: (day: CalendarDay, options: Intl.DateTimeFormatOptions) => string;
  longDay: (day: CalendarDay) => string;
  onOpenDay: (day: CalendarDay) => void;
  onOpenRoutine: (routineId: string) => void;
}

/** A routine that runs on this many days of a week row draws one line across them, not a chip a day. */
const LINE_DAYS = 3;
/** A week row draws this many lines; a further repeating routine shows as chips. */
const LINE_LIMIT = 2;
/** A month day shows this many chips; the rest are one step away, in the day view. */
const CHIP_LIMIT = 2;

const isWeekend = (day: CalendarDay) => {
  const weekday = calendarDayDate(day).getUTCDay();
  return weekday === 0 || weekday === 6;
};

/** One day's runs of a routine read as one state: a failure shows, and a day is paused only when all is. */
function dayStatus(entries: readonly RoutineGridEntry[]): RoutineCalendarStatus {
  if (entries.some((entry) => entry.run.status === "failed")) return "failed";
  if (entries.every((entry) => entry.run.status === "paused")) return "paused";
  if (entries.every((entry) => entry.run.status === "completed")) return "completed";
  return "active";
}

/**
 * The month: weekday columns, one row a week. A routine that runs on most days of a week is a thin
 * line along the bottom of that row, so a daily routine takes no room in each day. Other runs are
 * chips, two a day, then "+N more".
 */
export function RoutineMonthGrid(
  props: GridCommon & {
    days: readonly CalendarDay[];
    outside: (day: CalendarDay) => boolean;
  },
) {
  const text = useText();
  const { t } = text;
  const weeks = createMemo(() => {
    const rows: CalendarDay[][] = [];
    for (let index = 0; index < props.days.length; index += 7) rows.push(props.days.slice(index, index + 7));
    return rows;
  });

  /** The routines of a week row that draw a line, in a stable order. */
  const lineRoutines = (week: readonly CalendarDay[]) => {
    const days = new Map<string, { routine: RoutineCalendarRoutine; count: number }>();
    for (const day of week) {
      const seen = new Set<string>();
      for (const entry of props.entriesByDay.get(day) ?? []) {
        if (seen.has(entry.routine.id)) continue;
        seen.add(entry.routine.id);
        const item = days.get(entry.routine.id);
        if (item) item.count += 1;
        else days.set(entry.routine.id, { routine: entry.routine, count: 1 });
      }
    }
    return [...days.values()]
      .filter((item) => item.count >= LINE_DAYS)
      .map((item) => item.routine)
      .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
      .slice(0, LINE_LIMIT);
  };

  return (
    <ol class="routine-planner-week routine-month-weeks">
      <For each={weeks()}>
        {(week) => {
          const lines = createMemo(() => lineRoutines(week));
          return (
            <For each={week}>
              {(day, column) => {
                const dayEntries = () => props.entriesByDay.get(day) ?? [];
                const lineIds = () => new Set(lines().map((routine) => routine.id));
                const chips = () => dayEntries().filter((entry) => !lineIds().has(entry.routine.id));
                const hidden = () => Math.max(0, chips().length - CHIP_LIMIT);
                const runsOf = (routineId: string, other: CalendarDay | undefined) =>
                  other ? (props.entriesByDay.get(other) ?? []).filter((entry) => entry.routine.id === routineId) : [];
                return (
                  <li
                    class="routine-planner-day"
                    aria-current={day === props.today ? "date" : undefined}
                    data-past={day < props.today ? "" : undefined}
                    data-outside={props.outside(day) ? "" : undefined}
                    data-weekend={isWeekend(day) ? "" : undefined}
                    data-lines={String(lines().length)}
                  >
                    <h3 class="routine-planner-day-heading">
                      <Button
                        variant="ghost"
                        size="xs"
                        class="routine-planner-day-button"
                        aria-label={t("routine.calendar.openDay", { day: props.longDay(day) })}
                        data-cuelume-tap="navigate"
                        onClick={() => props.onOpenDay(day)}
                      >
                        <span>{props.dayText(day, { weekday: "short" })}</span>
                        <strong>{props.dayText(day, { day: "numeric" })}</strong>
                      </Button>
                    </h3>
                    {/* Bars of repeating routines sit under the date, one row each, in every day of the
                     * week row, so a bar that spans several days lines up with the empty slots beside it. */}
                    <For each={lines()}>
                      {(routine) => {
                        const runs = () => runsOf(routine.id, day);
                        const startsHere = () =>
                          runs().length > 0 && (column() === 0 || runsOf(routine.id, week[column() - 1]).length === 0);
                        /** The days of the bar that starts here: this day and the next days the routine runs on. */
                        const span = () => {
                          const days: CalendarDay[] = [];
                          for (let index = column(); index < week.length; index += 1) {
                            const other = week[index];
                            if (!other || runsOf(routine.id, other).length === 0) break;
                            days.push(other);
                          }
                          return days;
                        };
                        const spanRuns = () => span().flatMap((other) => runsOf(routine.id, other));
                        const failedDays = () =>
                          span().flatMap((other, index) =>
                            dayStatus(runsOf(routine.id, other)) === "failed" ? [index] : [],
                          );
                        const summary = () => routineScheduleSummary(routine.schedule, false, text);
                        return (
                          <>
                            <div class="routine-bar-slot">
                              <Show when={startsHere()}>
                                <Button
                                  variant="ghost"
                                  class="routine-bar"
                                  data-color={props.colorOf(routine.id)}
                                  data-status={dayStatus(spanRuns())}
                                  data-ends={column() + span().length === week.length ? "" : undefined}
                                  style={{
                                    // The days it covers, with the padding and 1px border between each two.
                                    width: `calc(${span().length} * 100% + ${span().length - 1} * (var(--crewbot-space-2) * 2 + 1px))`,
                                  }}
                                  aria-label={[
                                    t("routine.calendar.barLabel", { name: routine.name, schedule: summary() }),
                                    ...(failedDays().length > 0 ? [props.statusText("failed")] : []),
                                  ].join(" · ")}
                                  onClick={() => props.onOpenRoutine(routine.id)}
                                >
                                  <span class="routine-bar-name">{routine.name}</span>
                                  <span class="routine-bar-schedule">{summary()}</span>
                                  <For each={failedDays()}>
                                    {(index) => (
                                      <span
                                        class="routine-bar-fail"
                                        style={{ "inset-inline-start": `${((index + 0.5) / span().length) * 100}%` }}
                                        aria-hidden="true"
                                      >
                                        <X />
                                      </span>
                                    )}
                                  </For>
                                </Button>
                              </Show>
                            </div>
                            {/* A narrow page lists each day: the routine is a row with its time there. */}
                            <Show when={runs().length > 0}>
                              <Button
                                variant="ghost"
                                class="routine-bar-day"
                                data-color={props.colorOf(routine.id)}
                                data-status={dayStatus(runs())}
                                aria-label={t("routine.calendar.runLabel", {
                                  name: routine.name,
                                  time: props.timeText(runs()[0]?.run.at ?? ""),
                                  status: props.statusText(dayStatus(runs())),
                                })}
                                onClick={() => props.onOpenRoutine(routine.id)}
                              >
                                <span class="routine-planner-run-time">{props.timeText(runs()[0]?.run.at ?? "")}</span>
                                <span class="routine-planner-run-name">{routine.name}</span>
                                <Show when={dayStatus(runs()) === "failed"}>
                                  <span class="routine-planner-run-fail">{props.statusText("failed")}</span>
                                </Show>
                              </Button>
                            </Show>
                          </>
                        );
                      }}
                    </For>
                    <Show when={chips().length > 0}>
                      <ul class="routine-planner-runs">
                        <For each={chips().slice(0, CHIP_LIMIT)}>
                          {(entry) => (
                            <li>
                              <RoutineChip
                                entry={entry}
                                slot={props.colorOf(entry.routine.id)}
                                timeText={props.timeText}
                                statusText={props.statusText}
                                onOpenRoutine={props.onOpenRoutine}
                              />
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                    <Show when={hidden() > 0}>
                      <Button
                        variant="ghost"
                        size="xs"
                        class="routine-planner-more"
                        aria-label={t("routine.calendar.showAll", {
                          count: dayEntries().length,
                          day: props.longDay(day),
                        })}
                        data-cuelume-tap="navigate"
                        onClick={() => props.onOpenDay(day)}
                      >
                        {t("routine.calendar.more", { count: hidden() })}
                      </Button>
                    </Show>
                  </li>
                );
              }}
            </For>
          );
        }}
      </For>
    </ol>
  );
}

/** One run as a chip: a colour bar, the time and the routine. A failure says so; a pause is dashed. */
function RoutineChip(props: {
  entry: RoutineGridEntry;
  slot: RoutineColorSlot;
  timeText: (at: string) => string;
  statusText: (status: RoutineCalendarStatus) => string;
  onOpenRoutine: (routineId: string) => void;
}) {
  const { t } = useText();
  return (
    <Button
      variant="ghost"
      class="routine-planner-run"
      data-status={props.entry.run.status}
      data-color={props.slot}
      aria-label={t("routine.calendar.runLabel", {
        name: props.entry.routine.name,
        time: props.timeText(props.entry.run.at),
        status: props.statusText(props.entry.run.status),
      })}
      onClick={() => props.onOpenRoutine(props.entry.routine.id)}
    >
      <span class="routine-planner-run-time">{props.timeText(props.entry.run.at)}</span>
      <span class="routine-planner-run-name">{props.entry.routine.name}</span>
      <Show when={props.entry.run.status === "failed"}>
        <span class="routine-planner-run-fail">{props.statusText("failed")}</span>
      </Show>
    </Button>
  );
}

/** Minutes since midnight of `at` on the wall clock of `timeZone`. */
export function minutesOfDay(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "numeric", hourCycle: "h23", timeZone })
    .formatToParts(at)
    .reduce<Record<string, number>>((result, part) => {
      if (part.type === "hour" || part.type === "minute") result[part.type] = Number(part.value);
      return result;
    }, {});
  return (parts.hour ?? 0) * 60 + (parts.minute ?? 0);
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/**
 * The week by the hour: seven columns of 24 hours. Each hour of a day shows its first run and a
 * count of the rest. Today's column has a line at the current time. It opens at the first run of
 * today, or of the week when today is not in it.
 */
export function RoutineWeekGrid(props: GridCommon & { days: readonly CalendarDay[]; now: Date }) {
  const { t, format } = useText();
  let scroller: HTMLDivElement | undefined;

  const byHour = (day: CalendarDay) => {
    const hours = new Map<number, RoutineGridEntry[]>();
    for (const entry of props.entriesByDay.get(day) ?? []) {
      const hour = calendarHourOf(new Date(entry.run.at), props.timeZone);
      const list = hours.get(hour);
      if (list) list.push(entry);
      else hours.set(hour, [entry]);
    }
    return hours;
  };
  const hoursByDay = createMemo(() => new Map(props.days.map((day) => [day, byHour(day)])));
  const nowMinutes = () => minutesOfDay(props.now, props.timeZone);
  const hourLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

  onSettled(() => {
    const days = props.days.includes(props.today) ? [props.today] : props.days;
    const firstHour = Math.min(
      ...days.flatMap((day) => [...(hoursByDay().get(day)?.keys() ?? [])]),
      props.days.includes(props.today) ? Math.floor(nowMinutes() / 60) : 24,
    );
    const row = scroller?.querySelector<HTMLElement>(`[data-hour="${Math.max(0, Math.min(23, firstHour - 1))}"]`);
    if (scroller && row) scroller.scrollTop = row.offsetTop - (scroller.querySelector("thead")?.offsetHeight ?? 0);
  });

  return (
    <div
      class="routine-week-scroll"
      ref={(element) => {
        scroller = element;
      }}
    >
      <table class="routine-week-table">
        <thead>
          <tr>
            <th class="routine-week-gutter" scope="col">
              <span class="sr-only">{t("routine.calendar.viewWeek")}</span>
            </th>
            <For each={props.days}>
              {(day) => (
                <th scope="col" data-weekend={isWeekend(day) ? "" : undefined}>
                  <Button
                    variant="ghost"
                    size="xs"
                    class="routine-week-day"
                    aria-current={day === props.today ? "date" : undefined}
                    aria-label={t("routine.calendar.openDay", { day: props.longDay(day) })}
                    data-cuelume-tap="navigate"
                    onClick={() => props.onOpenDay(day)}
                  >
                    <span>{props.dayText(day, { weekday: "short" })}</span>
                    <strong class="routine-week-day-number">{props.dayText(day, { day: "numeric" })}</strong>
                  </Button>
                </th>
              )}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={HOURS}>
            {(hour) => (
              <tr data-hour={String(hour)}>
                <th class="routine-week-gutter" scope="row">
                  {hourLabel(hour)}
                </th>
                <For each={props.days}>
                  {(day) => {
                    const entries = () => hoursByDay().get(day)?.get(hour) ?? [];
                    const showsNow = () => day === props.today && Math.floor(nowMinutes() / 60) === hour;
                    return (
                      <td
                        data-weekend={isWeekend(day) ? "" : undefined}
                        data-today={day === props.today ? "" : undefined}
                      >
                        <Show when={entries()[0]}>
                          {(first) => (
                            <RoutineChip
                              entry={first()}
                              slot={props.colorOf(first().routine.id)}
                              timeText={props.timeText}
                              statusText={props.statusText}
                              onOpenRoutine={props.onOpenRoutine}
                            />
                          )}
                        </Show>
                        <Show when={entries().length > 1}>
                          <Button
                            variant="ghost"
                            size="xs"
                            class="routine-planner-more"
                            aria-label={t("routine.calendar.showAll", {
                              count: (props.entriesByDay.get(day) ?? []).length,
                              day: props.longDay(day),
                            })}
                            data-cuelume-tap="navigate"
                            onClick={() => props.onOpenDay(day)}
                          >
                            {t("routine.calendar.more", { count: entries().length - 1 })}
                          </Button>
                        </Show>
                        <Show when={showsNow()}>
                          <span
                            class="routine-now-line"
                            style={{ top: `${((nowMinutes() % 60) / 60) * 100}%` }}
                            aria-hidden="true"
                          />
                        </Show>
                      </td>
                    );
                  }}
                </For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
      <p class="sr-only">
        {t("routine.calendar.nowAt", {
          time: format.date(props.now, {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
            timeZone: props.timeZone,
          }),
        })}
      </p>
    </div>
  );
}
