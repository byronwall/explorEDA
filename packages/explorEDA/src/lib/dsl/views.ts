import type { SavedDataStructure } from "@/types/SavedDataStructure";
import type { SerializedColorScale } from "@/types/SavedDataTypes";
import {
  chartReference,
  compileDocument,
  viewHeaders,
  type DslChartResult,
  type DslCompileOptions,
  type DslDiagnostic,
} from "./compile";
import {
  exportParts,
  sharedBlocks,
  skippedChart,
  type DslChartPart,
  type DslExportOptions,
  type DslExportParts,
  type DslSharedPart,
} from "./export";
import { block } from "./print";
import { parseDocument } from "./parse";
import { encodeScalar } from "./paths";

/** One saved view: a name and the dashboard it shows. */
export interface DslView {
  name: string;
  settings: SavedDataStructure;
}

export interface DslViewResult extends DslView {
  /** The `view` line, or undefined for text without one. */
  line?: number;
  charts: DslChartResult[];
  skippedCharts: DslChartResult[];
}

export interface DslViewsResult {
  /** The `dashboard name=` value, which names the whole set of views. */
  name: string;
  views: DslViewResult[];
  /** Every problem once, even when it touches several views. */
  diagnostics: DslDiagnostic[];
  charts: DslChartResult[];
  skippedCharts: DslChartResult[];
  complete: boolean;
}

export interface DslViewsExportOptions extends DslExportOptions {
  /** Names the set of views. Defaults to the first view's name. */
  name?: string;
}

/** What one view is written against, when views read different rows. */
export interface DslViewExportOptions extends DslExportOptions {
  /**
   * What the view's rows come from, such as its query. Views of one source
   * share their definitions, which the first of them gives. The text holds
   * every source's definitions, since a view of another source may be the
   * only one that can run a calculation.
   */
  source?: string;
}

/** The parts of a saved view that every view shares. */
const SHARED_KEYS = [
  "calculations",
  "colorScales",
  "fieldSettings",
  "aggregates",
] as const;

function sharedSignature(settings: SavedDataStructure) {
  return JSON.stringify(
    SHARED_KEYS.map((key) =>
      key === "fieldSettings" ? (settings[key] ?? {}) : (settings[key] ?? [])
    )
  );
}

/**
 * Builds every view from text. Text without `view` lines is one view. Shared
 * definitions (fields, calculations, color scales, grouped summaries) hold
 * for every view; the grid, the Rows view, and charts belong to the `view`
 * section they sit in.
 */
export function compileViews(
  text: string,
  options: DslCompileOptions,
  /** Options for one view, such as rows from that view's own query. */
  optionsFor?: (view: number) => DslCompileOptions
): DslViewsResult {
  const { declarations } = parseDocument(text);
  const headers = viewHeaders(declarations);
  const dashboard = declarations.find((item) => item.keyword === "dashboard");
  const named = (
    dashboard?.positional[0]?.value ??
    dashboard?.pairs.find((pair) => pair.key === "name")?.value
  )?.items[0]?.text;

  const views = (headers.length ? headers : [undefined]).map(
    (header, index) => {
      const result = compileDocument(text, optionsFor?.(index) ?? options, {
        view: header ? index : undefined,
      });
      return {
        name: result.settings.metadata.name,
        line: header?.span.line,
        settings: result.settings,
        charts: result.charts,
        skippedCharts: result.skippedCharts,
        diagnostics: result.diagnostics,
      };
    }
  );

  // A chart's color= adds a scale to its own view only. Scales are shared,
  // so every view gets each one; generated IDs match across views.
  // A view on a query without a scale's field reads the scale without it, so
  // the scale comes from a view that has the field.
  const scales = new Map<string, SerializedColorScale>();
  for (const scale of views.flatMap((view) => view.settings.colorScales)) {
    if (scale.sourceField || !scales.get(scale.id)?.sourceField) {
      scales.set(scale.id, scale);
    }
  }
  for (const view of views) {
    view.settings.colorScales = [...scales.values()];
  }

  // Shared lines are checked once per view; report each problem once.
  const seen = new Set<string>();
  const diagnostics = views
    .flatMap((view) => view.diagnostics)
    .filter((item) => {
      const key = `${item.line}:${item.column}:${item.message}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line || a.column - b.column);

  return {
    name: named ?? options.name ?? views[0]!.name,
    views: views.map(({ diagnostics: _, ...view }) => view),
    diagnostics,
    charts: views.flatMap((view) => view.charts),
    skippedCharts: views.flatMap((view) => view.skippedCharts),
    complete: diagnostics.length === 0,
  };
}

/** Each view's own lines, and the definitions every view shares. */
export function viewParts(
  views: DslView[],
  options: DslViewsExportOptions,
  /** Options for one view, such as rows from that view's own query. */
  optionsFor?: (view: number) => DslViewExportOptions
): {
  parts: DslExportParts[];
  definitions: DslSharedPart[];
  omitted: string[];
} {
  const omitted: string[] = [];
  // The first view of each source gives that source's shared definitions.
  const leaders = new Map<string | undefined, number>();
  const parts = views.map((view, index) => {
    const own: DslViewExportOptions = optionsFor?.(index) ?? options;
    if (!leaders.has(own.source)) {
      leaders.set(own.source, index);
    }
    const leader = views[leaders.get(own.source)!]!;
    if (sharedSignature(view.settings) !== sharedSignature(leader.settings)) {
      omitted.push(
        `${view.name}: its own fields, calculations, color scales, or grouped summaries; the text gives it those of ${leader.name}`
      );
    }
    // A view writes against the definitions its rows can run, not those
    // of a view on other rows.
    const result = exportParts(
      {
        ...view.settings,
        ...Object.fromEntries(
          SHARED_KEYS.map((key) => [key, leader.settings[key]])
        ),
      },
      own
    );
    omitted.push(...result.omitted.map((item) => `${view.name}: ${item}`));
    return result;
  });
  // Every source's definitions, each once. The first source to define a
  // name wins, as the first view does within a source. A color scale comes
  // from a source that has its field.
  const namesField = (part: DslSharedPart) =>
    part.kind !== "scale" ||
    parseDocument(part.lines.join("\n")).declarations[0]!.pairs.some(
      (pair) => pair.key === "field"
    );
  const definitions = new Map<string, DslSharedPart>();
  for (const index of leaders.values()) {
    for (const part of parts[index]!.shared) {
      const key = `${part.kind} ${part.name}`;
      const kept = definitions.get(key);
      if (!kept || (namesField(part) && !namesField(kept))) {
        definitions.set(key, part);
      } else if (kept.lines.join("\n") !== part.lines.join("\n")) {
        omitted.push(
          `${views[index]!.name}: its own ${part.name}; the text keeps the one an earlier view defines`
        );
      }
    }
  }
  return { parts, definitions: [...definitions.values()], omitted };
}

/**
 * Writes a set of views as one text that rebuilds all of them. Shared
 * definitions come first, once; then each view's own lines sit in its
 * `view "Name" { }` body.
 */
export function exportViews(
  views: DslView[],
  options: DslViewsExportOptions,
  /** Options for one view, such as rows from that view's own query. */
  optionsFor?: (view: number) => DslViewExportOptions
): { text: string; omitted: string[] } {
  const first = views[0];
  if (!first) {
    return { text: "", omitted: [] };
  }
  const { parts, definitions, omitted } = viewParts(views, options, optionsFor);

  // A grid every view shares is written once; a view's own grid overrides it.
  const gridOf = (part: DslExportParts) =>
    (part.view[0] ?? []).filter((line) => line.startsWith("grid"));
  const grids = new Set(parts.map((part) => gridOf(part).join("\n")));
  const sharedGrid = grids.size === 1 ? gridOf(parts[0]!) : [];
  const name = options.name ?? first.name;

  // A chart in several views is defined once above them; each view names it
  // in order, with only the settings and child lines it changes.
  const variants = new Map<string, DslChartPart[]>();
  for (const part of parts) {
    for (const chart of part.charts) {
      variants.set(chart.id, [...(variants.get(chart.id) ?? []), chart]);
    }
  }
  const shared = new Map<string, { tokens: Set<string>; children: boolean }>();
  for (const [id, list] of variants) {
    if (list.length < 2 || new Set(list.map((item) => item.head)).size > 1) {
      continue;
    }
    const tokens = new Set(
      list[0]!.tokens.filter((token) =>
        list.every((item) => item.tokens.includes(token))
      )
    );
    const children = list.every(
      (item) => item.children.join("\n") === list[0]!.children.join("\n")
    );
    shared.set(id, { tokens, children });
  }
  const library: string[] = [];
  const defined = new Set<string>();
  for (const part of parts) {
    for (const chart of part.charts) {
      const entry = shared.get(chart.id);
      if (!entry || defined.has(chart.id)) continue;
      defined.add(chart.id);
      library.push(
        ...block(
          chart.head,
          chart.tokens.filter((token) => entry.tokens.has(token)),
          entry.children ? chart.children : []
        )
      );
    }
  }
  const viewCharts = (part: DslExportParts) =>
    part.charts.flatMap((chart) => {
      const entry = shared.get(chart.id);
      if (!entry) {
        return block(chart.head, chart.tokens, chart.children);
      }
      return block(
        chartReference(chart.name),
        chart.tokens.filter((token) => !entry.tokens.has(token)),
        entry.children ? [] : chart.children
      );
    });

  const blocks = [
    [`dashboard ${JSON.stringify(name)}`, ...sharedGrid],
    ...sharedBlocks(definitions),
    library,
    ...parts.map((part, index) => [
      `view ${encodeScalar(views[index]!.name)} {`,
      ...[
        ...(part.view[0] ?? []).filter(
          (line) => !sharedGrid.length || !line.startsWith("grid")
        ),
        ...part.context,
        ...viewCharts(part),
        ...part.layout,
        // A view body that names no shared chart, by line or layout, reads
        // as every shared chart. An empty layout keeps them out of a view
        // that shows none: one with no charts, or with only its own charts
        // at explicit positions, which overlapping charts are written with.
        ...(!part.layout.length &&
        library.length &&
        !part.charts.some((chart) => shared.has(chart.id))
          ? ["layout {", "}"]
          : []),
      ].map((line) => `  ${line}`),
      "}",
    ]),
  ].filter((block) => block.length);
  const text = `${blocks.map((block) => block.join("\n")).join("\n\n")}\n`;
  const read = compileViews(
    text,
    { ...options, geometryAssets: first.settings.geometryAssets },
    (index) => ({
      ...(optionsFor?.(index) ?? options),
      geometryAssets: views[index]!.settings.geometryAssets,
    })
  );
  return {
    text,
    omitted: [
      ...omitted,
      ...read.views.flatMap((view, index) =>
        view.skippedCharts.map(
          (chart) =>
            `${views[index]!.name}: ${skippedChart(chart, read.diagnostics)}`
        )
      ),
    ],
  };
}
