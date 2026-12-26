import { pickMark, type PickMode } from "@/lib/pick";
import type { Filter } from "@/types/FilterTypes";
import { describe, expect, it } from "vitest";
import type { datum } from "@/types/ChartTypes";
import { planCalendar } from "./calendarPlan";
import { resolveCalendarTrace } from "./calendarTrace";
import { calendarDefinition, type CalendarSettings } from "./definition";

const dates: datum[] = [
  "2023-12-31T23:59:59.999Z",
  "2024-01-01",
  "2024-01-01T12:00:00",
  "2024-02-29",
  "2024-12-31",
  "bad",
];
const amounts: datum[] = [4, 10, "n/a", 0, -3, 1];

function settings(extra: Partial<CalendarSettings> = {}): CalendarSettings {
  return {
    ...calendarDefinition.createDefaultSettings(
      { x: 0, y: 0, w: 12, h: 4 },
      "date"
    ),
    id: "cal",
    ...extra,
  };
}

function plan(
  extra: Partial<CalendarSettings> = {},
  width = 900,
  month?: number
) {
  const column = (values: datum[]) =>
    Object.fromEntries(values.map((v, id) => [id, v]));
  return planCalendar({
    settings: settings(extra),
    width,
    height: 260,
    month,
    snapshot: {
      revision: "r1",
      allIds: dates.map((_, id) => id),
      liveIds: dates.map((_, id) => id),
      dateData: column(dates),
      measureData: column(amounts),
    },
    getFieldLabel: (field) => field,
  });
}

const day = (result: ReturnType<typeof plan>, key: string) =>
  result.days.find((item) => item.day === key)!;

/** The chart's filters after a click on a day, or on a month's name. */
const pick = (filters: Filter[], min: string, max: string, mode?: PickMode) =>
  pickMark(
    filters,
    [{ type: "date-range", field: "date", min, max }],
    mode ?? "only"
  );

describe("planCalendar", () => {
  it("draws every UTC day of the latest year and reports rows it leaves out", () => {
    const result = plan();
    expect(result.view).toBe("year");
    expect(result.year).toBe(2024);
    expect(result.years).toEqual([2023, 2024]);
    expect(result.days).toHaveLength(366);
    expect(day(result, "2024-01-01")).toMatchObject({
      state: "value",
      value: 2,
    });
    expect(day(result, "2024-01-02")).toMatchObject({
      state: "empty",
      valueText: "No rows",
    });
    expect(result.omitted).toEqual({ invalidDates: 1, otherYears: 1 });
  });

  it("counts a numeric timestamp on its day, as the year list does", () => {
    const noon = Date.UTC(2024, 0, 2, 12);
    const result = planCalendar({
      settings: settings(),
      width: 900,
      height: 260,
      snapshot: {
        revision: "r2",
        allIds: [0, 1],
        liveIds: [0, 1],
        dateData: { 0: noon, 1: "2024-01-01" },
        measureData: { 0: 1, 1: 1 },
      },
      getFieldLabel: (field) => field,
    });
    expect(result.years).toEqual([2024]);
    expect(day(result, "2024-01-02")).toMatchObject({
      state: "value",
      value: 1,
    });
    expect(result.omitted).toEqual({ invalidDates: 0, otherYears: 0 });
  });

  it("places days by week column and weekday row from the chosen week start", () => {
    // 1 January 2024 was a Monday.
    expect(day(plan(), "2024-01-01")).toMatchObject({ column: 0, row: 0 });
    expect(day(plan({ weekStart: "sunday" }), "2024-01-01")).toMatchObject({
      column: 0,
      row: 1,
    });
    expect(day(plan(), "2024-01-08")).toMatchObject({ column: 1, row: 0 });
    expect(
      plan({ weekStart: "sunday" }).weekdayLabels.map((item) => item.label)
    ).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  });

  it("keeps zero, invalid measures, and negative sums apart", () => {
    const result = plan({ aggregation: "sum", measureField: "amount" });
    expect(day(result, "2024-01-01")).toMatchObject({
      state: "value",
      value: 10,
    });
    expect(day(result, "2024-02-29")).toMatchObject({
      state: "value",
      value: 0,
    });
    expect(day(result, "2024-12-31").value).toBe(-3);
    expect(result.scale.kind).toBe("diverging");
    const invalid = plan({
      aggregation: "average",
      measureField: "amount",
      year: 2023,
    });
    expect(day(invalid, "2023-12-31")).toMatchObject({
      state: "value",
      value: 4,
    });
  });

  it("shows the saved year, and selects one day as a one-day date range", () => {
    const earlier = plan({ year: 2023 });
    expect(earlier.days).toHaveLength(365);
    const target = day(earlier, "2023-12-31");
    const filters = pick([], target.day, target.day);
    expect(filters).toEqual([
      {
        type: "date-range",
        field: "date",
        min: "2023-12-31",
        max: "2023-12-31",
      },
    ]);
    const filter = calendarDefinition.getFilterFunction(
      settings({ filters }),
      () => Object.fromEntries(dates.map((v, id) => [id, v]))
    );
    expect(dates.map((_, id) => id).filter(filter)).toEqual([0]);
    const selected = plan({ year: 2023, filters });
    expect(day(selected, "2023-12-31").selected).toBe(true);
    expect(day(selected, "2023-12-30").selected).toBe(false);
    expect(pick(filters, "2023-12-31", "2023-12-31")).toEqual([]);
  });

  it.each([
    ["2024-05", "2024-06"],
    [undefined, "2024-06"],
    ["2024-12", undefined],
    ["2023-12", "2024-01"],
    ["2024-02-28", "2024-02-29"],
    ["2024-05", "2024-05-15"],
    ["2024-05-03T12:00", "2024-05-05T12:00"],
    ["2024-05-03T23:00-05:00", "2024-05-05T23:30+05:00"],
    ["2024-07", "2024-06"],
    ["2024-06-02T01:00+02:00", "2024-06-01T18:00Z"],
  ])("draws as selected the days whose rows pass %s..%s", (min, max) => {
    // An early and a late row on every day, so a bound with a time still
    // leaves a row on the day it cuts.
    const rows: Record<number, datum> = Object.fromEntries(
      Array.from({ length: 366 * 2 }, (_, id) => [
        id,
        new Date(
          Date.UTC(2024, 0, 1 + Math.floor(id / 2), id % 2 ? 23 : 0)
        ).toISOString(),
      ])
    );
    const ids = Object.keys(rows).map(Number);
    const chart = settings({
      filters: [{ type: "date-range", field: "date", min, max }],
    });
    const keep = calendarDefinition.getFilterFunction(chart, () => rows);
    const drawn = planCalendar({
      settings: chart,
      width: 900,
      height: 260,
      snapshot: {
        revision: "r1",
        allIds: ids,
        liveIds: ids,
        dateData: rows,
        measureData: {},
      },
      getFieldLabel: (field) => field,
    }).days.filter((item) => item.selected);
    expect(drawn.map((item) => item.day)).toEqual([
      ...new Set(ids.filter(keep).map((id) => String(rows[id]).slice(0, 10))),
    ]);
  });

  it("leaves unmarked a day whose rows a time bound cuts out", () => {
    const selected = plan({
      year: 2024,
      filters: [
        {
          type: "date-range",
          field: "date",
          min: "2024-01-01T13:00",
          max: "2024-03",
        },
      ],
    });
    // Jan 1 has rows at 00:00 and 12:00 only. Jan 2 has no rows to ask.
    expect(day(selected, "2024-01-01").selected).toBe(false);
    expect(day(selected, "2024-01-02").selected).toBe(true);
    expect(day(selected, "2024-02-29").selected).toBe(true);
  });

  it("reads a selection typed as months as its first and last days", () => {
    const filters = [
      {
        type: "date-range" as const,
        field: "date",
        min: "2024-02",
        max: "2024-02",
      },
    ];
    const selected = plan({ filters });
    expect(selected.selection).toEqual({
      min: "2024-02-01",
      max: "2024-02-29",
    });
    // Shift on a day inside keeps the run; the month's own name clears it.
    expect(pick(filters, "2024-02-10", "2024-02-10", "add")).toMatchObject([
      { min: "2024-02", max: "2024-02" },
    ]);
    expect(pick(filters, "2024-02-01", "2024-02-29")).toEqual([]);
  });

  it("does not take a range that cuts a day short for that whole day", () => {
    const min = "2024-02-10T12:00";
    const max = "2024-02-10T18:00";
    const filters = [{ type: "date-range" as const, field: "date", min, max }];
    // A click selects the whole day rather than clearing the filter.
    expect(pick(filters, "2024-02-10", "2024-02-10")).toMatchObject([
      { min: "2024-02-10", max: "2024-02-10" },
    ]);
    // Shift moves only the end the day passes.
    expect(pick(filters, "2024-02-12", "2024-02-12", "add")).toMatchObject([
      { min, max: "2024-02-12" },
    ]);
  });

  it("switches to one month when a year would not fit", () => {
    const narrow = plan({}, 360);
    expect(narrow.view).toBe("month");
    expect(narrow.month).toBe(11);
    expect(narrow.days).toHaveLength(31);
    const february = plan({}, 360, 1);
    expect(february.days).toHaveLength(29);
    // 1 February 2024 was a Thursday: fourth column when weeks start on Monday.
    expect(day(february, "2024-02-01")).toMatchObject({ row: 0, column: 3 });
  });

  it("explains a day with its interval and contributors", () => {
    const result = plan();
    const trace = resolveCalendarTrace(result, "day", "day:2024-01-01");
    expect(trace?.day.contributors.map((item) => item.sourceId)).toEqual([
      1, 2,
    ]);
    expect(trace?.day.start).toBe(Date.UTC(2024, 0, 1));
  });

  it("stretches a selection with Shift and selects a whole month from its name", () => {
    const start = plan();
    const first = pick([], "2024-02-29", "2024-02-29");
    expect(pick(first, "2024-01-01", "2024-01-01", "add")).toEqual([
      {
        type: "date-range",
        field: "date",
        min: "2024-01-01",
        max: "2024-02-29",
      },
    ]);
    // Without a selection, Shift selects the one day.
    expect(pick([], "2024-01-01", "2024-01-01", "add")).toEqual([
      {
        type: "date-range",
        field: "date",
        min: "2024-01-01",
        max: "2024-01-01",
      },
    ]);
    const february = start.monthLabels[1]!;
    expect(february).toMatchObject({ first: "2024-02-01", last: "2024-02-29" });
    const month = pick([], february.first, february.last);
    expect(pick(month, february.first, february.last)).toEqual([]);
  });

  it("parts months in year view by a gap, not a line", () => {
    const result = plan();
    // 1 February 2024 was a Thursday, so January's last week shares its column.
    const jan31 = day(result, "2024-01-31");
    const feb1 = day(result, "2024-02-01");
    expect(feb1.column).toBe(jan31.column);
    expect(feb1.x).toBeGreaterThan(jan31.x);
  });
});
