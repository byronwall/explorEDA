import { beforeAll, expect, it } from "vitest";
import { chartRegistry } from "@/charts/registry";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { buildChartSettings, changeChartType } from "@/hooks/useCreateCharts";
import { compileDocument } from "@/lib/dsl/compile";
import { exportDocument } from "@/lib/dsl/export";
import { buildFieldProfiles } from "@/lib/fieldProfiles";
import type { ChartSettings } from "@/types/ChartTypes";

const rows = [
  {
    Day: "2024-01-02",
    Ends: "2024-01-05",
    Channel: "Web",
    Region: "East",
    Customer: "a",
    Revenue: 100,
    Units: 3,
  },
  {
    Day: "2024-01-03",
    Ends: "2024-01-09",
    Channel: "Store",
    Region: "West",
    Customer: "b",
    Revenue: 50,
    Units: 1,
  },
  {
    Day: "2024-01-04",
    Ends: "2024-01-06",
    Channel: "Web",
    Region: "West",
    Customer: "c",
    Revenue: 75,
    Units: null,
  },
];
const profiles = buildFieldProfiles(rows);
const layout = { x: 0, y: 0, w: 6, h: 4 };

beforeAll(() => registerAllCharts());

/** Save one chart to text and reopen it, as the analysis file does. */
function reopen(chart: ChartSettings) {
  const base = compileDocument("bar Channel", { rows }).settings;
  const { text } = exportDocument({ ...base, charts: [chart] }, { rows });
  return { text, ...compileDocument(text, { rows }) };
}

// #773, #772, #781: every type the picker offers, changed to every other type,
// saves a chart that reopens as that type, with no problems and its own title.
it("keeps every chart through a type change, a save and a reopen", () => {
  // A map needs latitude and longitude fields, which nothing picks for a new
  // map yet, so a map is left out on both sides.
  const types = chartRegistry
    .getAll()
    .map((def) => def.type)
    .filter((type) => type !== "map");
  const broken: string[] = [];
  let checked = 0;
  for (const from of types) {
    const source = {
      ...buildChartSettings(from, "", layout, profiles),
      id: "chart-1",
      title: "Orders by region",
    } as ChartSettings;
    const before = reopen(source);
    if (before.diagnostics.length) {
      broken.push(`${from} does not reopen before a type change`);
      continue;
    }
    for (const type of types) {
      if (type === from) continue;
      checked++;
      const { text, diagnostics, settings } = reopen(
        changeChartType(
          before.settings.charts[0] as ChartSettings,
          type,
          profiles
        )
      );
      const chart = settings.charts[0];
      const problems = [
        chart?.type !== type && "chart gone",
        chart && chart.title !== "Orders by region" && `title=${chart.title}`,
        ...diagnostics.map((item) => item.message),
      ].filter(Boolean);
      if (problems.length) {
        broken.push(`${from} -> ${type}: ${problems.join("; ")}\n${text}`);
      }
    }
  }
  console.log(`type change: ${checked - broken.length}/${checked} kept`);
  expect(broken).toEqual([]);
});
