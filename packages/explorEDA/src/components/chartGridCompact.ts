import GridLayout, { type Layout } from "react-grid-layout";
import type { SavedDataStructure } from "@/types/SavedDataStructure";

// The grid's own placement rules, which its published types leave out.
const { compact, correctBounds } = (
  GridLayout as unknown as {
    utils: {
      compact(layout: Layout[], type: "vertical", cols: number): Layout[];
      correctBounds(layout: Layout[], bounds: { cols: number }): Layout[];
    };
  }
).utils;

/**
 * Settings as the wide chart grid holds them: each chart lifted into the
 * empty rows above it. The grid does this to any layout it is given, when
 * settings load and when they are restored, and the result reaches the host
 * through `onStateChange`.
 */
export function compactChartLayouts<
  T extends Pick<SavedDataStructure, "charts" | "gridSettings">,
>(settings: T): T {
  const cols = settings.gridSettings.columnCount;
  const placed = settings.charts.filter((chart) => chart.layout);
  const lifted = compact(
    correctBounds(
      placed.map((chart) => ({ ...chart.layout, i: chart.id })),
      { cols }
    ),
    "vertical",
    cols
  );
  const layouts = new Map(lifted.map((item) => [item.i, item]));
  return {
    ...settings,
    charts: settings.charts.map((chart) => {
      const item = layouts.get(chart.id);
      if (!item) return chart;
      const { x, y, w, h } = item;
      return { ...chart, layout: { x, y, w, h } };
    }),
  };
}

/** Settings as text to compare, without the time they were last read. */
const print = (settings: SavedDataStructure) =>
  JSON.stringify({
    ...settings,
    metadata: { ...settings.metadata, modifiedAt: "" },
  });

/**
 * Tells the grid settling a layout from an edit. `applied` takes the
 * settings as the workspace holds them each time it is given some; `cause`
 * then names a later report "layout" when it is those settings with only
 * their charts lifted.
 */
export function layoutSettling() {
  let settled: string | undefined;
  return {
    applied(settings: SavedDataStructure) {
      settled = print(compactChartLayouts(settings));
    },
    cause: (settings: SavedDataStructure): "edit" | "layout" =>
      print(settings) === settled ? "layout" : "edit",
  };
}
