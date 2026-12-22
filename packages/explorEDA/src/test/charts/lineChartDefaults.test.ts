import { beforeAll, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { buildChartSettings } from "@/hooks/useCreateCharts";
import { buildFieldProfiles } from "@/lib/fieldProfiles";
import type { LineChartSettings } from "@/components/charts/LineChart/definition";

beforeAll(() => registerAllCharts());

const layout = { x: 0, y: 0, w: 6, h: 4 };
const day = (n: number) =>
  new Date(Date.UTC(2024, 0, 1 + n)).toISOString().slice(0, 10);
function line(days: number[], field = "") {
  const rows = days.map((n, i) => ({ Day: day(n), Units: (i * 7) % 5 }));
  return buildChartSettings(
    "line",
    field,
    layout,
    buildFieldProfiles(rows)
  ) as LineChartSettings;
}

it("starts a line chart on the date column", () => {
  // One row a day is a series already: draw each value on its date.
  const daily = line([0, 1, 2, 3, 4]);
  expect(daily).toMatchObject({ xField: "Day", seriesField: ["Units"] });
  expect(daily.time).toBeUndefined();

  // Several rows on a date are summarized, by a period that fits the range.
  expect(line([0, 0, 5, 9]).time).toMatchObject({
    interval: "day",
    aggregation: "count",
  });
  expect(line([0, 0, 50, 90]).time?.interval).toBe("week");
  expect(line([0, 0, 200, 300]).time?.interval).toBe("month");
  // A type change keeps the number the chart was about.
  expect(line([0, 0, 5, 9], "Units").time).toMatchObject({
    aggregation: "average",
    measureField: "Units",
  });
});

it("numbers the rows when the data has no date", () => {
  const profiles = buildFieldProfiles([{ Units: 1 }, { Units: 2 }]);
  expect(buildChartSettings("line", "", layout, profiles)).toMatchObject({
    xField: "__ID",
    seriesField: ["Units"],
  });
});
