import { getChartDefinition } from "@/charts/registry";
import {
  useDataLayer,
  useDataLayerSnapshot,
} from "@/providers/DataLayerProvider";
import { defaultMissingnessFields } from "@/components/charts/JointMissingness/jointMissingnessPlan";
import { missingRowCount } from "@/lib/fieldProfiles";
import { rankGroupFields, rankMeasureFields } from "@/lib/fieldRanking";
import { DEFAULT_TIME_SERIES } from "@/components/charts/LineChart/definition";
import { DAY_MS, type TimeInterval } from "@/lib/dailyRollup";
import { timestampOf } from "@/lib/valueParsing";
import { nextFreeSpot } from "@/components/plot/chartPlacement";
import type { FieldProfile } from "@/lib/fieldProfiles";
import { ChartLayout, ChartSettings, ChartType } from "@/types/ChartTypes";

export function useCreateCharts() {
  const profiles = useDataLayer((s) => s.fieldProfiles);
  // Read when a chart is built; a subscription would re-render every caller.
  const getState = useDataLayerSnapshot();
  const addChart = useDataLayer((s) => s.addChart);

  /** Default settings for a new chart, without adding it to the grid. */
  const buildChart = (
    type: ChartType,
    field: string,
    initialLayout?: ChartLayout
  ) => {
    const { charts, gridSettings } = getState();
    const layout =
      initialLayout ??
      nextFreeSpot(
        {
          w: type === "metric-card" ? 4 : type === "composition" ? 12 : 6,
          h: type === "metric-card" ? 3 : type === "composition" ? 7 : 4,
        },
        charts.map((chart) => chart.layout),
        gridSettings.columnCount
      );

    return buildChartSettings(type, field, layout, profiles);
  };

  const createChart = (
    type: ChartType,
    field: string,
    initialLayout?: ChartLayout
  ) => {
    addChart(buildChart(type, field, initialLayout));
  };

  return { buildChart, createChart };
}

/**
 * Default settings for a new chart of `type`, with every required setting
 * filled from the data's fields. `field` is the field the chart starts from.
 */
export function buildChartSettings(
  type: ChartType,
  field: string,
  layout: ChartLayout,
  profiles: FieldProfile[]
) {
  const definition = getChartDefinition(type);
  if (!definition) {
    throw new Error(`Chart type ${type} not registered`);
  }

  // Likely keys go last, so defaults skip ids like ss_ticket_number.
  const numeric = rankMeasureFields(
    profiles
      .filter((profile) => profile.dataType === "numeric")
      .map((profile) => profile.name),
    profiles
  );
  const categories = rankGroupFields(
    profiles
      .filter((profile) => profile.dataType !== "numeric")
      .map((profile) => profile.name),
    profiles
  );
  const selectedField =
    field ||
    (type === "row" ||
    type === "heatmap" ||
    type === "waterfall" ||
    type === "donut"
      ? categories[0]
      : numeric[0]) ||
    rankGroupFields(
      profiles.map((profile) => profile.name),
      profiles
    )[0] ||
    "";
  const settings = definition.createDefaultSettings(layout, selectedField);
  if (settings.type === "scatter" || settings.type === "3d-scatter") {
    settings.xField = numeric[0] || "__ID";
    settings.yField = field || numeric[1] || numeric[0] || "__ID";
    settings.xAxisLabel = "";
    settings.yAxisLabel = "";
    if (settings.type === "3d-scatter")
      settings.zField = numeric[2] || numeric[0] || "__ID";
  }
  if (settings.type === "line") {
    const date = profiles.find((profile) => profile.dataType === "datetime");
    settings.xField = date?.name ?? "__ID";
    settings.seriesField = selectedField ? [selectedField] : [];
    // Rows that share a date would draw as spikes, so summarize them by period.
    if (date && date.uniqueCount < date.totalCount - missingRowCount(date)) {
      const measured = numeric.includes(field);
      settings.time = {
        ...DEFAULT_TIME_SERIES,
        interval: startInterval(date),
        aggregation: measured ? "average" : "count",
        measureField: measured ? field : undefined,
      };
    }
    settings.xAxisLabel = "";
    settings.yAxisLabel = "";
  }
  if (settings.type === "data-table")
    // The starting field leads, so a type change keeps the chart's field.
    settings.columns = [
      ...new Set([field, ...profiles.map((profile) => profile.name)]),
    ]
      .filter(Boolean)
      .slice(0, 8)
      .map((name) => ({ id: name, field: name }));
  if (settings.type === "pivot") {
    settings.rowFields = categories.slice(0, 1);
    settings.columnField = categories[1] || "";
    settings.valueFields = selectedField
      ? [{ field: selectedField, aggregation: "count" }]
      : [];
  }
  if (settings.type === "color-legend")
    settings.fields = categories.slice(0, 1);
  if (settings.type === "bar" || settings.type === "row") {
    settings.xAxisLabel = settings.type === "row" ? "Records" : "";
    settings.yAxisLabel = settings.type === "bar" ? "Records" : "";
  }
  if (settings.type === "boxplot") settings.yAxisLabel = "";
  if (settings.type === "sankey") {
    // Few-valued categories make readable stages.
    const stages = profiles
      .filter(
        (profile) => profile.dataType !== "numeric" && profile.uniqueCount <= 12
      )
      .map((profile) => profile.name);
    const start = stages.includes(selectedField) ? [selectedField] : [];
    settings.stages = [...new Set([...start, ...stages])].slice(0, 3);
  }
  if (settings.type === "funnel") {
    // An event log: a few-valued event field, a date, and a many-valued ID.
    const fewValued = (name: string) => {
      const profile = profiles.find((item) => item.name === name);
      return (
        profile?.dataType === "categorical" &&
        profile.uniqueCount >= 2 &&
        profile.uniqueCount <= 30
      );
    };
    const event = fewValued(field)
      ? field
      : (profiles.find((profile) => fewValued(profile.name))?.name ?? "");
    const time =
      profiles.find((profile) => profile.dataType === "datetime")?.name ?? "";
    const entity =
      profiles
        .filter(
          (profile) =>
            profile.dataType === "categorical" &&
            profile.name !== event &&
            profile.name !== time
        )
        .sort((a, b) => b.uniqueCount - a.uniqueCount)[0]?.name ?? "";
    settings.field = event;
    settings.timeField = time;
    settings.entityField = entity;
    settings.steps = (
      profiles.find((profile) => profile.name === event)?.categories
        ?.topValues ?? []
    )
      .slice(0, 4)
      .map((item) => item.value);
  }
  if (settings.type === "joint-missingness") {
    settings.fields = defaultMissingnessFields(
      profiles.map((profile) => profile.name),
      (name) => {
        const profile = profiles.find((item) => item.name === name);
        return profile ? missingRowCount(profile) : 0;
      }
    );
  }
  if (settings.type === "timeline") {
    // Two dates make an interval; a few-valued category makes the lanes.
    const dates = profiles
      .filter((profile) => profile.dataType === "datetime")
      .map((profile) => profile.name);
    settings.startField = dates[0] ?? "";
    settings.endField = dates[1] ?? "";
    settings.field =
      profiles.find(
        (profile) =>
          profile.dataType === "categorical" &&
          profile.uniqueCount >= 2 &&
          profile.uniqueCount <= 40
      )?.name ?? "";
  }
  if (settings.type === "retention") {
    // An event log: a date and a many-valued ID; every event counts.
    settings.timeField =
      profiles.find((profile) => profile.dataType === "datetime")?.name ?? "";
    settings.entityField =
      profiles
        .filter(
          (profile) =>
            profile.dataType === "categorical" &&
            profile.name !== settings.timeField
        )
        .sort((a, b) => b.uniqueCount - a.uniqueCount)[0]?.name ?? "";
    settings.field = "";
  }
  if (settings.type === "hierarchy") {
    // Nest few-valued categories, the selected one outermost.
    const levels = profiles
      .filter(
        (profile) => profile.dataType !== "numeric" && profile.uniqueCount <= 12
      )
      .map((profile) => profile.name);
    const start = levels.includes(selectedField) ? [selectedField] : [];
    settings.levels = [...new Set([...start, ...levels])].slice(0, 2);
  }
  if (settings.type === "scatter-matrix") {
    // Numbers first, then a few low-cardinality categories.
    const groups = profiles
      .filter(
        (profile) =>
          profile.dataType !== "numeric" &&
          profile.uniqueCount > 1 &&
          profile.uniqueCount <= 12
      )
      .map((profile) => profile.name);
    const start = selectedField ? [selectedField] : [];
    settings.fields = [
      ...new Set([...start, ...numeric.slice(0, 4), ...groups.slice(0, 1)]),
    ].slice(0, 5);
  }
  if (settings.type === "parallel-coordinates") {
    const start = numeric.includes(selectedField) ? [selectedField] : [];
    settings.axes = [...new Set([...start, ...numeric])]
      .slice(0, 5)
      .map((name) => ({ field: name, inverted: false }));
  }
  if (settings.type === "calendar" && !field)
    settings.field =
      profiles.find((profile) => profile.dataType === "datetime")?.name ??
      settings.field;
  if (settings.type === "heatmap")
    settings.columnField =
      categories.find((name) => name !== settings.field) ?? "";
  if (settings.type === "ecdf" && !numeric.includes(settings.field))
    settings.field = numeric[0] ?? settings.field;
  settings.title = "";
  return settings;
}

/** The calendar period that draws a date field's range as a readable line. */
function startInterval(date: FieldProfile): TimeInterval {
  let first = Infinity;
  let last = -Infinity;
  for (const { value } of date.categories?.distribution ?? []) {
    const time = timestampOf(value);
    if (time === undefined) continue;
    first = Math.min(first, time);
    last = Math.max(last, time);
  }
  const days = (last - first) / DAY_MS;
  if (days > 3650) return "year";
  if (days > 180) return "month";
  if (days > 60) return "week";
  return "day";
}

/**
 * The chart the type picker makes when it turns `chart` into `type`: a new
 * chart of that type from the same field, with the chart's ID, place, and title.
 * A title that is only the old type's name becomes the new type's name.
 * Settings only the old type knows are dropped, so the file can reopen it.
 */
export function changeChartType(
  chart: ChartSettings,
  type: ChartType,
  profiles: FieldProfile[]
): ChartSettings {
  const typeName = (of: ChartType) =>
    getChartDefinition(of)?.createDefaultSettings(chart.layout, "").title;
  return {
    ...buildChartSettings(type, mainField(chart), chart.layout, profiles),
    id: chart.id,
    title: chart.title === typeName(chart.type) ? typeName(type) : chart.title,
  } as ChartSettings;
}

/** The field a chart is about, so a type change starts from it. */
function mainField(settings: ChartSettings): string {
  const record = settings as unknown as {
    field?: string;
    columns?: Array<{ field?: string }>;
    yField?: string;
    time?: { measureField?: string };
    seriesField?: string[];
    xField?: string;
  };
  // A new scatter or line puts the starting field on Y or the series.
  return (
    [
      record.field,
      record.columns?.[0]?.field,
      record.yField,
      record.time?.measureField,
      record.seriesField?.[0],
      record.xField,
    ].find((name) => name && name !== "__ID") ?? ""
  );
}
