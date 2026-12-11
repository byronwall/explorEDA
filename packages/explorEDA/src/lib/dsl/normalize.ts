import { chartRegistry, getChartDefinition } from "@/charts/registry";
import type { ChartType } from "@/types/ChartTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";

type SavedChart = SavedDataStructure["charts"][number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Fills what `value` leaves out from `base`: missing members of plain
 * objects, at any depth. Lists and set values are kept as they are.
 */
function fill(base: unknown, value: unknown): unknown {
  if (value === undefined) {
    return base;
  }
  if (!isRecord(base) || !isRecord(value)) {
    return value;
  }
  const out: Record<string, unknown> = { ...base };
  for (const [key, item] of Object.entries(value)) {
    out[key] = fill(base[key], item);
  }
  return out;
}

/**
 * A saved chart with every setting its type defines, taking the type's
 * default wherever the chart leaves one out. A chart saved with a partial
 * axis, such as `xAxis: { grid: true }`, draws the same as its normalized
 * form, so text describes the normalized chart and stays short. An optional
 * record the chart holds in part, such as a line's `time`, and each entry of
 * a keyed record, such as `seriesSettings`, take the rest from the type's
 * `nestedDefaults` and `entryDefaults`.
 */
export function normalizeChart<T extends SavedChart>(chart: T): T {
  if (!chartRegistry.has(chart.type as ChartType)) {
    return chart;
  }
  const definition = getChartDefinition(chart.type as ChartType);
  const defaults: Record<string, unknown> = {
    ...definition.createDefaultSettings(chart.layout, chart.field || undefined),
  };
  const saved = chart as Record<string, unknown>;
  for (const [key, base] of Object.entries(definition.nestedDefaults ?? {})) {
    if (isRecord(saved[key])) {
      defaults[key] = base;
    }
  }
  for (const [key, base] of Object.entries(definition.entryDefaults ?? {})) {
    const entries = saved[key];
    if (isRecord(entries)) {
      defaults[key] = Object.fromEntries(
        Object.keys(entries).map((name) => [name, base])
      );
    }
  }
  const filled = fill(defaults, chart) as T;
  return {
    ...filled,
    id: chart.id,
    xAxis: withoutPlaceholders(filled.xAxis),
    yAxis: withoutPlaceholders(filled.yAxis),
  };
}

/** An axis without the deprecated `min` and `max`, which mean nothing. */
function withoutPlaceholders<A>(axis: A): A {
  if (!isRecord(axis)) {
    return axis;
  }
  const { min: _min, max: _max, ...rest } = axis;
  return rest as A;
}

/** A saved dashboard with every chart normalized. */
export function normalizeDashboard(
  settings: SavedDataStructure
): SavedDataStructure {
  return {
    ...settings,
    charts: settings.charts.map((chart) => normalizeChart(chart)),
  };
}
