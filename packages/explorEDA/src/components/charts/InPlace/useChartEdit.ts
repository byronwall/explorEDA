import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import isEqual from "react-fast-compare";
import { useDataLayer } from "@/providers/DataLayerProvider";
import type { ChartSettings } from "@/types/ChartTypes";

/**
 * One in-place edit of a chart's settings. Changes apply immediately through
 * `updateChart`, the same path the settings popover uses, but the host hears
 * about them once, when the edit ends. A typed title or a dragged axis is
 * therefore one undo step. `cancel` restores the values the edit started
 * with, so an abandoned edit leaves no step at all.
 */
export function useChartEdit(chartId: string) {
  const updateChart = useDataLayer((state) => state.updateChart);
  const holdStateChanges = useDataLayer((state) => state.holdStateChanges);
  // Only this chart: a whole-list subscription re-renders every panel on
  // any chart's edit.
  const chart = useDataLayer((state) =>
    state.charts.find((item) => item.id === chartId)
  );
  const chartRef = useRef(chart);
  chartRef.current = chart;
  const session = useRef<{
    release: () => void;
    original: Partial<ChartSettings>;
    /** What the edit set, last value of each. The host's own values leave. */
    applied: Partial<ChartSettings>;
  } | null>(null);

  const finish = useCallback(() => {
    session.current?.release();
    session.current = null;
  }, []);

  // An unmounted editor must not hold the host's changes forever.
  useEffect(() => finish, [finish]);

  const begin = useCallback(() => {
    if (session.current) return;
    session.current = {
      release: holdStateChanges(),
      original: {},
      applied: {},
    };
  }, [holdStateChanges]);

  const apply = useCallback(
    (updates: Partial<ChartSettings>) => {
      begin();
      const chart = chartRef.current;
      const original = session.current!.original;
      for (const key of Object.keys(updates) as (keyof ChartSettings)[]) {
        if (!(key in original))
          Object.assign(original, { [key]: chart?.[key] });
      }
      Object.assign(session.current!.applied, updates);
      updateChart(chartId, updates);
    },
    [begin, chartId, updateChart]
  );

  // The host changed the chart under the edit, such as by adding rows, and
  // its settings brought back the values from before the edit. The edit
  // goes on over them. A value the host itself changed stays, also when the
  // edit is cancelled.
  useLayoutEffect(() => {
    if (!chart || !session.current) return;
    const { original, applied } = session.current;
    const undone: (keyof ChartSettings)[] = [];
    for (const key of Object.keys(applied) as (keyof ChartSettings)[]) {
      if (isEqual(chart[key], applied[key])) continue;
      if (isEqual(chart[key], original[key])) undone.push(key);
      else {
        delete applied[key];
        delete original[key];
      }
    }
    if (undone.length)
      updateChart(
        chartId,
        Object.fromEntries(undone.map((key) => [key, applied[key]]))
      );
  }, [chart, chartId, updateChart]);

  const cancel = useCallback(() => {
    const original = session.current?.original;
    if (original && Object.keys(original).length)
      updateChart(chartId, original);
    finish();
  }, [chartId, finish, updateChart]);

  return { begin, apply, commit: finish, cancel };
}
