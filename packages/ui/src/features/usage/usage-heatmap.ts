import { type AnalyticsDay, analyticsTokens } from "@crewbot/contracts/ipc";

export const HEATMAP_WEEKS = 53;
export const HEATMAP_DAYS_PER_WEEK = 7;
export const HEATMAP_CELL_COUNT = HEATMAP_WEEKS * HEATMAP_DAYS_PER_WEEK;
const DAY_MS = 86_400_000;

export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;
export type HeatmapView = "daily" | "weekly" | "cumulative";

export interface HeatmapDayCell {
  index: number;
  date: string;
  tokens: number;
  level: HeatmapLevel;
  weekIndex: number;
  weekday: number;
  future: boolean;
}

export interface HeatmapMonthMark {
  weekIndex: number;
  date: string;
}

export interface HeatmapWeekPoint {
  weekIndex: number;
  startDate: string;
  endDate: string;
  tokens: number;
  level: HeatmapLevel;
}

export interface HeatmapCumulativePoint {
  date: string;
  tokens: number;
  cumulativeTokens: number;
}

export interface HeatmapModel {
  cells: HeatmapDayCell[];
  months: HeatmapMonthMark[];
  weeks: HeatmapWeekPoint[];
  cumulative: HeatmapCumulativePoint[];
  activeDays: number;
  longestStreak: number;
  totalTokens: number;
  latestActiveIndex: number;
  startDate: string;
  endDate: string;
}

function parseUtcDate(dateStr: string): Date {
  return new Date(`${dateStr}T12:00:00Z`);
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Computes quartile thresholds [q1, q2, q3] on positive (non-zero) values.
 * Zero always maps to level 0; positive values map cleanly to levels 1..4.
 */
export function computeQuartileThresholds(values: readonly number[]): readonly [number, number, number] | null {
  const nonZero = values.filter((value) => value > 0).sort((a, b) => a - b);
  if (nonZero.length === 0) return null;
  const at = (p: number): number => {
    const idx = Math.min(nonZero.length - 1, Math.floor(p * (nonZero.length - 1)));
    return nonZero[idx] ?? 0;
  };
  return [at(0.25), at(0.5), at(0.75)] as const;
}

export function classifyHeatLevel(value: number, thresholds: readonly [number, number, number] | null): HeatmapLevel {
  if (value <= 0 || thresholds === null) return 0;
  const [q1, q2, q3] = thresholds;
  if (value > q3) return 4;
  if (value > q2) return 3;
  if (value > q1) return 2;
  return 1;
}

/**
 * Builds the 53-week x 7-day heatmap grid (latest week on the rightmost column),
 * quartile intensity levels, month anchors, weekly totals, cumulative curve, and streaks.
 */
export function buildHeatmapModel(
  daily: readonly AnalyticsDay[],
  rangeEndDate: string,
  rangeStartDate?: string,
): HeatmapModel {
  const tokenByDate = new Map<string, number>();
  for (const day of daily) {
    const tokens = analyticsTokens(day);
    tokenByDate.set(day.date, (tokenByDate.get(day.date) ?? 0) + tokens);
  }

  const endDate = rangeEndDate || daily[daily.length - 1]?.date || new Date().toISOString().slice(0, 10);
  const endMs = parseUtcDate(endDate).getTime();
  const endWeekday = new Date(endMs).getUTCDay(); // 0=Sun .. 6=Sat
  const gridEndMs = endMs + (6 - endWeekday) * DAY_MS;
  const gridStartMs = gridEndMs - (HEATMAP_CELL_COUNT - 1) * DAY_MS;
  const effectiveStartDate = rangeStartDate || formatUtcDate(endMs - 364 * DAY_MS);

  const rawCells: Array<{
    index: number;
    date: string;
    tokens: number;
    weekIndex: number;
    weekday: number;
    future: boolean;
  }> = [];

  for (let index = 0; index < HEATMAP_CELL_COUNT; index += 1) {
    const cellMs = gridStartMs + index * DAY_MS;
    const date = formatUtcDate(cellMs);
    const future = date > endDate;
    const tokens = future ? 0 : (tokenByDate.get(date) ?? 0);
    rawCells.push({
      index,
      date,
      tokens,
      weekIndex: Math.floor(index / HEATMAP_DAYS_PER_WEEK),
      weekday: index % HEATMAP_DAYS_PER_WEEK,
      future,
    });
  }

  const dayThresholds = computeQuartileThresholds(rawCells.filter((cell) => !cell.future).map((cell) => cell.tokens));

  const cells: HeatmapDayCell[] = rawCells.map((cell) => ({
    ...cell,
    level: cell.future ? 0 : classifyHeatLevel(cell.tokens, dayThresholds),
  }));

  // Active days, longest streak, total tokens, and cumulative curve across the 365-day window.
  let activeDays = 0;
  let longestStreak = 0;
  let currentStreak = 0;
  let totalTokens = 0;
  let running = 0;
  const cumulative: HeatmapCumulativePoint[] = [];

  for (const cell of cells) {
    if (cell.future || cell.date < effectiveStartDate) continue;
    running += cell.tokens;
    cumulative.push({
      date: cell.date,
      tokens: cell.tokens,
      cumulativeTokens: running,
    });
    if (cell.tokens > 0) {
      activeDays += 1;
      currentStreak += 1;
      if (currentStreak > longestStreak) longestStreak = currentStreak;
      totalTokens += cell.tokens;
    } else {
      currentStreak = 0;
    }
  }

  // Month marks: emit whenever the month changes from the previous week column,
  // avoiding a cramped label on week 0 when week 1 or 2 already starts a new month.
  const months: HeatmapMonthMark[] = [];
  let prevMonth = -1;
  for (let week = 0; week < HEATMAP_WEEKS; week += 1) {
    const weekStartCell = cells[week * HEATMAP_DAYS_PER_WEEK];
    if (!weekStartCell || weekStartCell.future) continue;
    const month = parseUtcDate(weekStartCell.date).getUTCMonth();
    if (month !== prevMonth) {
      if (months.length > 0 && week - (months[months.length - 1]?.weekIndex ?? -10) < 3) {
        months.pop();
      }
      months.push({ weekIndex: week, date: weekStartCell.date });
      prevMonth = month;
    }
  }

  // Weekly totals aligned to the 53 grid columns.
  const rawWeeks: Array<{ weekIndex: number; startDate: string; endDate: string; tokens: number }> = [];
  for (let week = 0; week < HEATMAP_WEEKS; week += 1) {
    const slice = cells.slice(week * HEATMAP_DAYS_PER_WEEK, (week + 1) * HEATMAP_DAYS_PER_WEEK);
    const valid = slice.filter((cell) => !cell.future);
    const start = valid[0]?.date ?? slice[0]?.date ?? endDate;
    const end = valid[valid.length - 1]?.date ?? endDate;
    const sum = valid.reduce((acc, cell) => acc + cell.tokens, 0);
    rawWeeks.push({ weekIndex: week, startDate: start, endDate: end, tokens: sum });
  }
  const weekThresholds = computeQuartileThresholds(rawWeeks.map((week) => week.tokens));
  const weeks: HeatmapWeekPoint[] = rawWeeks.map((week) => ({
    ...week,
    level: classifyHeatLevel(week.tokens, weekThresholds),
  }));

  let latestActiveIndex = 0;
  for (let i = cells.length - 1; i >= 0; i -= 1) {
    if (!cells[i]?.future) {
      latestActiveIndex = i;
      break;
    }
  }

  return {
    cells,
    months,
    weeks,
    cumulative,
    activeDays,
    longestStreak,
    totalTokens,
    latestActiveIndex,
    startDate: effectiveStartDate,
    endDate,
  };
}
