import { aggregationLabel, type AggregateContributor } from "@/lib/aggregates";
import { DAY_MS, rollupByDay, utcDay } from "@/lib/dailyRollup";
import type { datum } from "@/types/ChartTypes";
import type { DateRangeFilter } from "@/types/FilterTypes";
import { dateBound } from "@/lib/valueParsing";
import { heatFill, heatText, planHeatScale } from "../heatScale";
import type { CalendarSettings } from "./definition";

export interface CalendarSnapshot {
  revision: string;
  /** Every source row ID. Years come from them so the year list holds while filtering. */
  allIds: number[];
  /** Rows after other filters. */
  liveIds: number[];
  dateData: Record<number, datum>;
  measureData: Record<number, datum>;
}

/** Empty: no source rows that day. Invalid: rows, but none with a valid measure. */
export type CalendarDayState = "value" | "empty" | "invalid";

export interface CalendarDay {
  id: string;
  /** `YYYY-MM-DD` in UTC. */
  day: string;
  /** UTC midnight; the day covers [start, start + 1 day). */
  start: number;
  label: string;
  dayOfMonth: number;
  state: CalendarDayState;
  value: number | undefined;
  valueText: string;
  rowCount: number;
  contributors: AggregateContributor[];
  /** Grid position: week column and weekday row in year view, or row and column in month view. */
  column: number;
  row: number;
  x: number;
  y: number;
  size: number;
  height: number;
  /** Where the value sits on the color scale: 0 to 1, or -1 to 1 when diverging. */
  position: number;
  fill: string;
  textFill: string;
  selected: boolean | undefined;
}

export interface CalendarPlan {
  revision: string;
  view: "year" | "month";
  year: number;
  years: number[];
  /** Month on show in month view, 0 to 11. */
  month: number;
  width: number;
  height: number;
  margin: { top: number; right: number; bottom: number; left: number };
  days: CalendarDay[];
  monthLabels: {
    label: string;
    x: number;
    month: number;
    first: string;
    last: string;
  }[];
  weekdayLabels: { label: string; position: number }[];
  /** Columns in the grid, used for keyboard movement. */
  columns: number;
  metricLabel: string;
  fieldLabel: string;
  scale: {
    kind: "sequential" | "diverging";
    domain: [number, number];
    population: string;
  };
  hasEmpty: boolean;
  hasInvalid: boolean;
  /** Rows the chart leaves out: unreadable dates, and dates in other years. */
  omitted: { invalidDates: number; otherYears: number };
  /**
   * The filter's ends. An end that takes in a whole day is that day, as
   * `YYYY-MM-DD`; one that cuts a day short keeps the filter's text.
   */
  selection?: { min?: string; max?: string };
  scopeNote: string;
}

export interface CalendarPlanInput {
  settings: CalendarSettings;
  width: number;
  height: number;
  snapshot: CalendarSnapshot;
  /** Month to show when the chart is too narrow for a whole year. */
  month?: number;
  getFieldLabel: (field: string) => string;
  formatFieldValue?: (field: string, value: datum) => string;
}

export const HEADER_HEIGHT = 30;
const MONTH_LABEL_HEIGHT = 16;
/** Space between months in the year view, as a share of a cell width. */
const MONTH_GAP = 0.4;
/** Smallest year-view cell that still takes a pointer comfortably. */
const MIN_YEAR_CELL = 9;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function planCalendar({
  settings,
  width,
  height,
  snapshot,
  month: requestedMonth,
  getFieldLabel,
  formatFieldValue,
}: CalendarPlanInput): CalendarPlan {
  const measureField =
    settings.aggregation === "count" ? undefined : settings.measureField;
  const yearSet = new Set<number>();
  for (const id of snapshot.allIds) {
    const parsed = utcDay(snapshot.dateData[id]);
    if (parsed) {
      yearSet.add(new Date(parsed.start).getUTCFullYear());
    }
  }
  const years = [...yearSet].sort((a, b) => a - b);
  const year =
    settings.year !== undefined && yearSet.has(settings.year)
      ? settings.year
      : (years.at(-1) ?? new Date().getUTCFullYear());

  const rollupOf = (ids: number[]) =>
    rollupByDay(ids, snapshot.dateData, snapshot.measureData, {
      dateField: settings.field,
      aggregation: settings.aggregation,
      measureField,
    });
  const rollup = rollupOf(snapshot.liveIds);
  // All rows set the colors and the month shown, so filtering moves neither.
  const fitted = settings.scaleTo === "filtered";
  const stable = fitted ? rollup : rollupOf(snapshot.allIds);
  let otherYears = 0;
  for (const bucket of rollup.days.values()) {
    if (new Date(bucket.start).getUTCFullYear() !== year) {
      otherYears += bucket.rowCount;
    }
  }

  const yearStart = Date.UTC(year, 0, 1);
  const dayCount = (Date.UTC(year + 1, 0, 1) - yearStart) / DAY_MS;
  const weekStartDay = settings.weekStart === "sunday" ? 0 : 1;
  const weekdayRow = (start: number) =>
    (new Date(start).getUTCDay() - weekStartDay + 7) % 7;
  const firstOffset = weekdayRow(yearStart);
  const weekCount = Math.ceil((dayCount + firstOffset) / 7);

  // Fit a year if cells stay usable; otherwise show one month.
  const left = settings.margin.left + 34;
  const right = settings.margin.right;
  const yearTop = settings.margin.top + HEADER_HEIGHT + MONTH_LABEL_HEIGHT;
  const bottom = settings.margin.bottom + 16;
  // Cells may widen up to 1.8 times their height so a year fills wide panels.
  const yearCellHeight = Math.min((height - yearTop - bottom) / 7, 22);
  // Each month after January shifts right by a gap, so months part by
  // space instead of a ruled line.
  const yearCellWidth = Math.min(
    (width - left - right) / (weekCount + 11 * MONTH_GAP),
    yearCellHeight * 1.8
  );
  // The gaps must not push a panel that fit a year into the month view.
  const view: CalendarPlan["view"] =
    Math.min((width - left - right) / weekCount, yearCellHeight) >=
    MIN_YEAR_CELL
      ? "year"
      : "month";

  const allDays = Array.from(
    { length: dayCount },
    (_, index) => yearStart + index * DAY_MS
  );
  const latestWithRows = [...stable.days.values()]
    .filter((bucket) => new Date(bucket.start).getUTCFullYear() === year)
    .reduce((latest, bucket) => Math.max(latest, bucket.start), yearStart);
  const month =
    requestedMonth !== undefined && requestedMonth >= 0 && requestedMonth < 12
      ? requestedMonth
      : new Date(latestWithRows).getUTCMonth();

  let shown: number[];
  let columns: number;
  let cellWidth: number;
  let cellHeight: number;
  let top: number;
  const place: (
    start: number,
    index: number
  ) => { column: number; row: number } =
    view === "year"
      ? (start, index) => ({
          column: Math.floor((index + firstOffset) / 7),
          row: weekdayRow(start),
        })
      : (start) => {
          const first = Date.UTC(year, month, 1);
          const offset = weekdayRow(first);
          const position = (start - first) / DAY_MS + offset;
          return { column: position % 7, row: Math.floor(position / 7) };
        };
  if (view === "year") {
    shown = allDays;
    columns = weekCount;
    cellWidth = yearCellWidth;
    cellHeight = yearCellHeight;
    top = yearTop;
  } else {
    shown = allDays.filter((start) => new Date(start).getUTCMonth() === month);
    const first = Date.UTC(year, month, 1);
    const rows = Math.ceil((weekdayRow(first) + shown.length) / 7);
    columns = 7;
    top = settings.margin.top + HEADER_HEIGHT + MONTH_LABEL_HEIGHT;
    cellWidth = Math.max(8, (width - settings.margin.left - right) / 7);
    cellHeight = Math.max(
      8,
      Math.min(cellWidth, (height - top - bottom) / rows)
    );
  }
  const marginLeft = view === "year" ? left : settings.margin.left;
  const monthGap = (start: number) =>
    view === "year" ? new Date(start).getUTCMonth() * MONTH_GAP * cellWidth : 0;

  const bucketsOf = (days: typeof rollup.days) =>
    allDays.map((start) =>
      days.get(new Date(start).toISOString().slice(0, 10))
    );
  const valuesOf = (list: ReturnType<typeof bucketsOf>) =>
    list.flatMap((bucket) =>
      bucket &&
      typeof bucket.value === "number" &&
      Number.isFinite(bucket.value)
        ? [bucket.value]
        : []
    );
  const buckets = bucketsOf(rollup.days);
  const values = valuesOf(buckets);
  const scale = planHeatScale(
    fitted ? values : [...values, ...valuesOf(bucketsOf(stable.days))]
  );
  const format = (value: number) =>
    measureField && formatFieldValue
      ? formatFieldValue(measureField, value)
      : value.toLocaleString("en-US", { maximumFractionDigits: 3 });

  const filter = settings.filters.find(
    (item): item is DateRangeFilter =>
      item.type === "date-range" && item.field === settings.field
  );
  // The row filter's own bounds: "2024-06" reaches the end of June.
  const from = filter?.min === undefined ? -Infinity : dateBound(filter.min);
  const to = filter?.max === undefined ? Infinity : dateBound(filter.max, true);
  const inFilter = (start: number) =>
    from <= to && start + DAY_MS > from && start <= to;
  // A day or month name clears only a selection of exactly its own days.
  const endDay = (text: string | undefined, time: number, edge: number) =>
    edge % DAY_MS === 0 ? new Date(time).toISOString().slice(0, 10) : text;

  const days: CalendarDay[] = shown.map((start) => {
    const index = (start - yearStart) / DAY_MS;
    const bucket = buckets[index];
    const day = new Date(start).toISOString().slice(0, 10);
    const state: CalendarDayState = !bucket
      ? "empty"
      : typeof bucket.value === "number" && Number.isFinite(bucket.value)
        ? "value"
        : "invalid";
    const position = state === "value" ? scale.position(bucket!.value!) : 0;
    const fill =
      state === "value" ? heatFill(position, scale.kind) : "transparent";
    const { column, row } = place(start, index);
    return {
      id: `day:${day}`,
      day,
      start,
      label: dateLabel.format(start),
      dayOfMonth: new Date(start).getUTCDate(),
      state,
      value: bucket?.value,
      valueText:
        state === "value"
          ? format(bucket!.value!)
          : state === "empty"
            ? "No rows"
            : "No valid values",
      rowCount: bucket?.rowCount ?? 0,
      contributors: bucket?.contributors ?? [],
      column,
      row,
      x: column * cellWidth + monthGap(start),
      y: row * cellHeight,
      size: cellWidth,
      height: cellHeight,
      position,
      fill,
      textFill: state === "value" ? heatText(position) : "currentColor",
      selected: filter ? inFilter(start) : undefined,
    };
  });

  const monthLabels =
    view === "year"
      ? MONTHS.map((label, index) => ({
          label,
          month: index,
          first: new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10),
          last: new Date(Date.UTC(year, index + 1, 0))
            .toISOString()
            .slice(0, 10),
          x:
            place(
              Date.UTC(year, index, 1),
              (Date.UTC(year, index, 1) - yearStart) / DAY_MS
            ).column *
              cellWidth +
            monthGap(Date.UTC(year, index, 1)),
        }))
      : [];
  const weekdayOrder = Array.from(
    { length: 7 },
    (_, row) => WEEKDAYS[(row + weekStartDay) % 7]!
  );
  const weekdayLabels =
    view === "year"
      ? weekdayOrder
          .map((label, row) => ({
            label,
            position: row * cellHeight + cellHeight / 2,
          }))
          .filter((_, row) => cellHeight >= 13 || row % 2 === 1)
      : weekdayOrder.map((label, column) => ({
          label,
          position: column * cellWidth + cellWidth / 2,
        }));

  return {
    revision: snapshot.revision,
    view,
    year,
    years,
    month,
    width,
    height,
    margin: { top, right, bottom, left: marginLeft },
    days,
    monthLabels,
    weekdayLabels,
    columns,
    metricLabel:
      settings.aggregation === "count"
        ? "Row count"
        : `${aggregationLabel(settings.aggregation)} of ${getFieldLabel(measureField ?? "")}`,
    fieldLabel: getFieldLabel(settings.field),
    scale: {
      kind: scale.kind,
      domain: scale.domain,
      population: fitted
        ? `days in ${year} after other filters (fitted to filtered rows)`
        : `days in ${year} over all rows`,
    },
    hasEmpty: days.some((day) => day.state === "empty"),
    hasInvalid: days.some((day) => day.state === "invalid"),
    omitted: { invalidDates: rollup.invalidDateIds.length, otherYears },
    selection: filter
      ? {
          min: endDay(filter.min, from, from),
          max: endDay(filter.max, to, to + 1),
        }
      : undefined,
    scopeNote:
      "Days in UTC. Rows after other filters; this chart's selected day is outlined",
  };
}

/** The filter change that selects one day, or clears it when that day is already selected. */
export function toggleDayFilter(
  settings: CalendarSettings,
  plan: CalendarPlan,
  day: CalendarDay
) {
  const rest = settings.filters.filter(
    (item) => item.type !== "date-range" || item.field !== settings.field
  );
  const current = plan.selection;
  if (current?.min === day.day && current?.max === day.day) {
    return rest;
  }
  return [
    ...rest,
    {
      type: "date-range" as const,
      field: settings.field,
      min: day.day,
      max: day.day,
    },
  ];
}

/**
 * The filter change that stretches the selection to take in a day, as a
 * Shift-click does. Without a selection it selects the day.
 */
export function extendDayFilter(
  settings: CalendarSettings,
  plan: CalendarPlan,
  day: CalendarDay
) {
  const current = settings.filters.find(
    (item): item is DateRangeFilter =>
      item.type === "date-range" && item.field === settings.field
  );
  if (!current?.min || !current.max) {
    return toggleDayFilter(settings, plan, day);
  }
  // Only the end the day passes moves; the other keeps its own text.
  return selectDayRange(
    settings,
    day.start < dateBound(current.min) ? day.day : current.min,
    day.start + DAY_MS - 1 > dateBound(current.max, true)
      ? day.day
      : current.max
  );
}

/** The filter change that selects a run of days, or clears it when it is already the selection. */
export function toggleDayRange(
  settings: CalendarSettings,
  plan: CalendarPlan,
  min: string,
  max: string
) {
  if (plan.selection?.min === min && plan.selection?.max === max) {
    return settings.filters.filter(
      (item) => item.type !== "date-range" || item.field !== settings.field
    );
  }
  return selectDayRange(settings, min, max);
}

function selectDayRange(settings: CalendarSettings, min: string, max: string) {
  return [
    ...settings.filters.filter(
      (item) => item.type !== "date-range" || item.field !== settings.field
    ),
    { type: "date-range" as const, field: settings.field, min, max },
  ];
}
