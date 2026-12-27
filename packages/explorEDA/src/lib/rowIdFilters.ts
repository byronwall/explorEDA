import { applyFilter } from "@/hooks/applyFilter";
import type { Filter, RangeFilter, ValueFilter } from "@/types/FilterTypes";
import type { SavedChartSettings } from "@/types/SavedDataTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";

/**
 * A filter that picks rows by position (`__ID`): clicked rows, or a range
 * brushed along the row sequence.
 */
export type RowIdFilter = ValueFilter | RangeFilter;

function isRowIdFilter(filter: Filter): filter is RowIdFilter {
  return (
    filter.field === "__ID" &&
    (filter.type === "value" || filter.type === "range")
  );
}

/** The positions a range covers among `count` rows. */
export function rowsInRange(filter: RangeFilter, count: number): number[] {
  const rows: number[] = [];
  for (let row = 0; row < count; row += 1) {
    if (applyFilter(row, filter)) rows.push(row);
  }
  return rows;
}

/**
 * A filter for the positions a range's rows moved to. Rows that are still
 * side by side stay a range, so the chart can draw the brush.
 */
export function movedRange(positions: number[]): RowIdFilter {
  const sorted = [...new Set(positions)].sort((a, b) => a - b);
  const first = sorted[0];
  const last = sorted.at(-1);
  return first !== undefined &&
    last !== undefined &&
    last - first === sorted.length - 1
    ? { type: "range", field: "__ID", min: first - 0.5, max: last + 0.5 }
    : { type: "value", field: "__ID", values: sorted };
}

/**
 * Rewrites every filter the settings hold: chart, chart-local, Rows, and
 * workspace. Return `undefined` to drop a filter. A chart's own filters come
 * with the chart.
 */
export function mapFilters<
  S extends Pick<
    SavedDataStructure,
    "charts" | "rowsSettings" | "workspaceFilters"
  >,
>(
  settings: S,
  map: (filter: Filter, chart?: SavedChartSettings) => Filter | undefined
): S {
  const mapAll = (filters: Filter[], chart?: SavedChartSettings): Filter[] =>
    filters.flatMap((filter) => map(filter, chart) ?? []);
  return {
    ...settings,
    charts: settings.charts.map((chart) => ({
      ...chart,
      filters: mapAll(chart.filters, chart),
      ...(chart.localFilters
        ? { localFilters: mapAll(chart.localFilters) }
        : {}),
    })),
    rowsSettings: settings.rowsSettings
      ? {
          ...settings.rowsSettings,
          filters: mapAll(settings.rowsSettings.filters),
        }
      : undefined,
    ...(settings.workspaceFilters
      ? { workspaceFilters: mapAll(settings.workspaceFilters) }
      : {}),
  };
}

/** Rewrites every row-position filter the settings hold, as `mapFilters`. */
export function mapRowIdFilters(
  settings: SavedDataStructure,
  map: (
    filter: RowIdFilter,
    chart?: SavedChartSettings
  ) => RowIdFilter | undefined
): SavedDataStructure {
  return mapFilters(settings, (filter, chart) =>
    isRowIdFilter(filter) ? map(filter, chart) : filter
  );
}

/** Every row-position filter the settings hold, in any owner. */
export function rowIdFilters(settings: SavedDataStructure): RowIdFilter[] {
  return [
    ...settings.charts.flatMap((chart) => [
      ...chart.filters,
      ...(chart.localFilters ?? []),
    ]),
    ...(settings.rowsSettings?.filters ?? []),
    ...(settings.workspaceFilters ?? []),
  ].filter(isRowIdFilter);
}
