import { chartRegistry, getChartDefinition } from "@/charts/registry";
import { pickMark, type PickMode } from "@/lib/pick";
import {
  useDataLayer,
  useDataLayerSnapshot,
} from "@/providers/DataLayerProvider";
import type { ChartSettings } from "@/types/ChartTypes";
import type { Filter } from "@/types/FilterTypes";

/** A filter without its field, as a sparkline mark or brush produces it. */
export type FieldFilterSpec = Filter extends infer F
  ? F extends Filter
    ? Omit<F, "field">
    : never
  : never;

/**
 * Field filters that the summary table and the field list set. They live on
 * one Summary Table chart, so they show in the filter bar, clear with its
 * controls, and save with the workspace. `chart` picks the chart; without
 * it the first Summary Table holds them, and the first filter set with none
 * adds a Summary Table below the other charts.
 */
export function useFieldFilter(chart?: ChartSettings) {
  // Only the summary chart: every field row uses this hook, and a whole-list
  // subscription would re-render them all on any chart's edit.
  const summary = useDataLayer((state) =>
    state.charts.find((item) => item.type === "summary")
  );
  const getState = useDataLayerSnapshot();
  const updateChart = useDataLayer((state) => state.updateChart);
  const addChart = useDataLayer((state) => state.addChart);
  const target = chart ?? summary;
  const filters = target?.filters ?? [];

  /** Replace a field's filter, or clear it with undefined. */
  const setFilter = (field: string, spec?: FieldFilterSpec) => {
    const others = filters.filter((item) => item.field !== field);
    const next = spec ? [...others, { ...spec, field } as Filter] : others;
    if (target) {
      updateChart(target.id, { filters: next });
      return;
    }
    if (!spec || !chartRegistry.has("summary")) return;
    const layout = {
      x: 0,
      y: Math.max(
        0,
        ...getState().charts.map((item) => item.layout.y + item.layout.h)
      ),
      w: 6,
      h: 6,
    };
    const created = getChartDefinition("summary").createDefaultSettings(
      layout,
      ""
    );
    addChart({ ...created, filters: next });
  };

  /**
   * Set a field's filter, or clear it when the same filter is set again.
   * With `add`, the filter's values join the field's values.
   */
  const toggleFilter = (
    field: string,
    spec: FieldFilterSpec,
    mode: PickMode = "only"
  ) => {
    const own = filters.filter(
      (item) => item.field === field && item.type !== "text"
    );
    const [next] = pickMark(own, [{ ...spec, field } as Filter], mode);
    setFilter(field, next);
  };

  return {
    target,
    filterFor: (field: string) => filters.find((item) => item.field === field),
    setFilter,
    toggleFilter,
  };
}
