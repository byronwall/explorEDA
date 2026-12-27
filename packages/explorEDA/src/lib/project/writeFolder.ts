/**
 * Text for a project folder's files from the project and views as they are
 * now. A save writes only files whose text changed, so an edit to one chart
 * rewrites one analysis file. Parts the folder reader supplied, such as
 * fields read from data and queries made for an analysis's own source,
 * are written the way the files declared them.
 */
import type {
  AnalysisProject,
  SourceDefinition,
} from "@/types/AnalysisProject";
import { exportProjectText, exportSourceText } from "@/lib/dsl/project";
import {
  DSL_OTHER_KEYWORDS,
  implicitName,
  unquoted,
  viewDeclarations,
  viewHeaders,
  viewName,
} from "@/lib/dsl/compile";
import { parseLayout, placeLayout } from "@/lib/dsl/layout";
import { parseDocument, type DslDeclaration } from "@/lib/dsl/parse";
import { block } from "@/lib/dsl/print";
import type { ChartLayout } from "@/types/ChartTypes";
import type {
  SavedChartSettings,
  SerializedColorScale,
} from "@/types/SavedDataTypes";
import { editAnalysisText, editSources, isChart } from "./editAnalysis";
import {
  analysisParts,
  exportAnalysisText,
  type AnalysisTextContext,
  type AnalysisTextView,
} from "./analysisText";
import {
  analysisNameFromPath,
  type FolderAnalysis,
  type ProjectFolder,
} from "./folder";

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A source as its file should declare it: unchanged inferred sources keep
 * the short form their text used.
 */
function declaredSource(
  folder: ProjectFolder,
  source: SourceDefinition
): SourceDefinition {
  const declared = folder.declaredSources[source.id];
  const loaded = folder.project.sources.find((item) => item.id === source.id);
  return declared && sameJson(loaded, source) ? declared : source;
}

/** The project text for the folder's project file. */
export function projectFileText(
  folder: ProjectFolder,
  project: AnalysisProject
): string {
  // A query made for one source stays unwritten until someone edits it.
  const loaded = new Map(
    folder.project.queries.map((query) => [query.id, query])
  );
  const queries = project.queries.filter(
    (query) =>
      !folder.implicitQueries.includes(query.id) ||
      !sameJson(query, loaded.get(query.id))
  );
  // A written query reads its sources from this file, since the project
  // file compiles before analyses that declare their own.
  const read = new Set(
    queries.flatMap((query) =>
      query.steps.flatMap((step) =>
        step.kind === "source" || step.kind === "append" ? [step.sourceId] : []
      )
    )
  );
  const local = new Set(
    Object.keys(folder.localSources).filter((id) => !read.has(id))
  );
  const sources = project.sources
    .filter((source) => !local.has(source.id))
    .map((source) => declaredSource(folder, source));
  const paths = Object.fromEntries(
    sources
      .filter((source) => folder.paths[source.id] !== undefined)
      .map((source) => [source.id, folder.paths[source.id]!])
  );
  return exportProjectText(
    {
      ...project,
      id: project.id || "project",
      sources,
      queries,
    },
    {
      paths,
      connections: folder.connections,
      databases: Object.fromEntries(
        sources
          .filter((source) => folder.databases[source.id])
          .map((source) => [source.id, folder.databases[source.id]!])
      ),
    }
  );
}

/**
 * Views with each edit to a color scale in all of them. A file holds one
 * line for a scale, but the app keeps a copy for each view, and an edit
 * changes only the copy of the view on screen. Where two views changed one
 * setting, each keeps its own.
 */
export function withScaleEdits(
  views: AnalysisTextView[],
  read: AnalysisTextView[]
): AnalysisTextView[] {
  const loaded = new Map(
    read.flatMap(({ settings }) =>
      settings.colorScales.map((scale) => [scale.id, scale] as const)
    )
  );
  const edits = new Map<string, Record<string, unknown>>();
  const changes = (scale: SerializedColorScale) => {
    const was = loaded.get(scale.id);
    return was
      ? Object.entries(scale).filter(
          ([key, value]) => !sameJson(value, was[key as keyof typeof was])
        )
      : [];
  };
  for (const { settings } of views) {
    for (const scale of settings.colorScales ?? []) {
      // The first view to change a setting gives it to the others.
      edits.set(scale.id, {
        ...Object.fromEntries(changes(scale)),
        ...edits.get(scale.id),
      });
    }
  }
  return views.map((view) => ({
    ...view,
    settings: {
      ...view.settings,
      colorScales: view.settings.colorScales?.map(
        (scale) =>
          ({
            ...scale,
            ...edits.get(scale.id),
            ...Object.fromEntries(changes(scale)),
          }) as SerializedColorScale
      ),
    },
  }));
}

/** The text of one analysis file: its own sources, then its views. */
export function analysisFileText(
  folder: ProjectFolder,
  path: string,
  shown: AnalysisTextView[],
  project: AnalysisProject,
  name: string = analysisNameFromPath(path)
): string {
  const written = (source: SourceDefinition | undefined) =>
    source &&
    exportSourceText(declaredSource(folder, source), folder.paths[source.id]);
  const sources = Object.keys(folder.localSources)
    .filter((id) => folder.localSources[id] === path)
    .map((id) => {
      const of = ({ sources }: AnalysisProject) =>
        written(sources.find((item) => item.id === id));
      return { id, before: of(folder.project), after: of(project) };
    });
  const context = { project, tables: folder.tables, name };
  const read = folder.analyses.find((item) => item.path === path);
  const views = read ? withScaleEdits(shown, read.result.views) : shown;
  if (read && name === read.result.name) {
    const edited = editAnalysisText(read.text, read.result, views, context);
    const whole =
      edited === undefined ? undefined : editSources(edited, sources);
    if (whole !== undefined) return whole;
  }
  const { text } = exportAnalysisText(views, context);
  const kept = read ? keepUnbuilt(read, text, unwritten(views, context)) : text;
  return [...sources.flatMap(({ after }) => after ?? []), kept].join("\n");
}

/**
 * The charts each view holds that its query has no fields for now, so the
 * printed text lacks them.
 */
function unwritten(views: AnalysisTextView[], context: AnalysisTextContext) {
  const { parts } = analysisParts(views, context);
  return views.map(({ settings }, index) =>
    settings.charts.filter(
      ({ id }) => !parts[index]!.charts.some((part) => part.id === id)
    )
  );
}

/** The charts a text with views defines above them, by the name views use. */
function sharedCharts(declarations: DslDeclaration[]) {
  const charts = new Map<string, DslDeclaration>();
  for (const item of declarations) {
    if (item.view !== undefined || !isChart(item)) continue;
    const name = item.name ?? implicitName(item);
    if (name !== undefined && !charts.has(name)) charts.set(name, item);
  }
  return charts;
}

/** A line compile knows no meaning for, such as `note "…"`. */
function isUnknown(declaration: DslDeclaration) {
  return (
    !declaration.alias &&
    !isChart(declaration) &&
    !DSL_OTHER_KEYWORDS.includes(declaration.keyword)
  );
}

/**
 * Puts back the lines of charts and unknown lines that the reader skipped,
 * since the views hold no trace of them, and of charts that a view's new
 * query can't build. Each goes in its own view, after the built charts that
 * came before it there. A shared chart goes into each view that skipped it,
 * with that view's settings and place, since another view may have built it
 * and written it.
 */
function keepUnbuilt(
  { text, result }: FolderAnalysis,
  written: string,
  unwritten: SavedChartSettings[][]
) {
  const original = text.split("\n");
  const source = parseDocument(text).declarations;
  const shared = sharedCharts(source);
  const lines = written.split("\n");
  const target = parseDocument(written).declarations;
  const targetShared = sharedCharts(target);
  const targetViews = viewHeaders(target);
  const targetNames = targetViews.map(viewName);
  const linesOf = (item: DslDeclaration) =>
    original.slice(item.span.line - 1, item.endLine);
  // Lines to insert before each line index, in the order the file had them.
  const inserts = new Map<number, string[]>();
  const add = (at: number, block: string[], indent = "") => {
    const strip = /^\s*/.exec(block[0]!)![0].length;
    inserts.set(at, [
      ...(inserts.get(at) ?? []),
      ...block.map((line) =>
        /^\s*$/.test(line.slice(0, strip)) ? indent + line.slice(strip) : line
      ),
    ]);
  };
  /** The shared chart a view's own line names, such as `size title=…`. */
  const named = (item: DslDeclaration, charts: Map<string, DslDeclaration>) =>
    item.view !== undefined &&
    !isChart(item) &&
    !DSL_OTHER_KEYWORDS.includes(item.keyword)
      ? charts.get(unquoted(item.keyword))
      : undefined;
  /** Whether a line shows a chart: its own, or a shared one it names. */
  const shows = (item: DslDeclaration, charts: Map<string, DslDeclaration>) =>
    isChart(item) || named(item, charts) !== undefined;
  /** A block that a kept block holds goes with it, not twice. */
  const outer = (items: DslDeclaration[]) => {
    let end = 0;
    return items.filter((item) => {
      const keep = item.span.line > end;
      end = keep ? item.endLine : end;
      return keep;
    });
  };

  // A scale loses its field when no view's rows had that field.
  for (const item of target) {
    if (item.keyword !== "scale") continue;
    const raw = source
      .find((was) => was.keyword === "scale" && was.name === item.name)
      ?.pairs.find((pair) => pair.key === "field")?.value.raw;
    // The printed text names fields in full.
    const alias = source.find((was) => was.alias?.name === raw && raw)?.alias;
    const field = alias?.field.raw ?? raw;
    if (
      !field ||
      item.pairs.some((pair) => /^(field|sourceField)$/.test(pair.key))
    )
      continue;
    const at = item.span.line - 1;
    lines[at] = lines[at]!.replace(
      /^\s*scale(\s+@("[^"]*"|\S+))?/,
      (start) => `${start} field=${field}`
    );
  }

  const headers = viewHeaders(source);
  // An unknown line above the views of a file is shared by every view.
  const above = headers.length
    ? outer(source.filter((item) => item.view === undefined && isUnknown(item)))
    : [];
  for (const item of above) {
    const first = targetViews[0]!.span.line - 1;
    add(lines[first - 1] === "" ? first - 1 : first, linesOf(item));
  }

  result.viewCharts.forEach(({ charts: built, skippedCharts }, index) => {
    const header = headers[index];
    // Views are matched by name, and one with a new name by its place. A view
    // deleted on purpose takes its lines.
    let view = header ? targetNames.indexOf(viewName(header, index)) : 0;
    if (
      view < 0 &&
      headers.length === targetViews.length &&
      !headers.some((item, at) => viewName(item, at) === targetNames[index])
    )
      view = index;
    if (view < 0) return;
    const lacking = new Map(
      unwritten[view]?.flatMap(({ id, layout }) =>
        built.flatMap((chart) =>
          chart.id === id ? [[chart.line, layout] as const] : []
        )
      )
    );
    const skipped = new Set([
      ...skippedCharts.map((chart) => chart.line),
      ...lacking.keys(),
    ]);
    const own = source.filter((item) => item.view === header?.view);
    const isSkipped = (item: DslDeclaration) =>
      skipped.has((named(item, shared) ?? item).span.line);
    const lost = outer(
      own.filter(
        (item) =>
          item.keyword !== "view" &&
          (shows(item, shared) ? isSkipped(item) : isUnknown(item))
      )
    );
    const out = targetViews[view];
    const inView = target.filter(
      (item) => item.view === out?.view && item !== out
    );
    const charts = inView.filter((item) => shows(item, targetShared));
    const indent = out ? `${/^\s*/.exec(lines[out.span.line - 1]!)![0]}  ` : "";
    /** The line index after the chart that `before` built ones precede. */
    const indexAfter = (before: number) => {
      const anchor = charts[Math.min(before, charts.length) - 1];
      if (anchor) return anchor.endLine;
      const next = charts[0] ?? inView[0];
      return next ? next.span.line - 1 : out ? out.endLine - 1 : lines.length;
    };

    // Shared charts, as this view showed them: its layout says where.
    const layout = own.filter((item) => item.keyword === "layout").at(-1);
    const { columnCount } = result.views[index]!.settings.gridSettings;
    const placesIn = (item: DslDeclaration | undefined) =>
      item
        ? placeLayout(parseLayout(item, []), columnCount, (name) => name, [])
        : new Map<string, ChartLayout>();
    const places = placesIn(layout);
    // The printed layout has cells for the charts the view still holds.
    const printed = placesIn(inView.find((item) => item.keyword === "layout"));
    const wholeChart = (chart: DslDeclaration) => {
      const name = chart.name ?? implicitName(chart) ?? "";
      const place = printed.has(name)
        ? undefined
        : (lacking.get(chart.span.line) ?? places.get(name));
      const pairs = chart.pairs.filter(
        (pair) => pair.key !== "at" || !(place || printed.has(name))
      );
      return block(
        [
          chart.keyword,
          ...(chart.keyword === "chart" && chart.positional.length
            ? [chart.positional[0]!.value.raw]
            : []),
          ...(chart.name === undefined ? [] : [`@${chart.name}`]),
          ...chart.positional
            .slice(chart.keyword === "chart" ? 1 : 0)
            .map((item) => item.value.raw),
        ].join(" "),
        [
          ...(place ? [`at=${place.x},${place.y},${place.w},${place.h}`] : []),
          ...pairs.map((pair) => `${pair.key}=${pair.value.raw}`),
        ],
        chart.children.flatMap((child) =>
          linesOf(child).map((line) => line.trim())
        )
      );
    };
    const shown = header ? viewDeclarations(source, index) : [];
    const order = shown.map((item) => item.span.line);
    const whole = new Map(
      shown
        .filter(
          (item) =>
            skipped.has(item.span.line) &&
            [...shared.values()].some(
              (chart) => chart.span.line === item.span.line
            )
        )
        .map((item) => [item.span.line, item])
    );
    for (const item of lost) {
      const chart = named(item, shared);
      const before = own.filter(
        (other) =>
          other.span.line < item.span.line &&
          shows(other, shared) &&
          !isSkipped(other)
      ).length;
      const line = chart?.span.line ?? 0;
      add(
        indexAfter(before),
        chart ? wholeChart(whole.get(line)!) : linesOf(item),
        indent
      );
      whole.delete(line);
    }
    // Each keeps its place in the view's order of charts, also one that no
    // query of the view could build yet.
    const present = built.filter((chart) => !lacking.has(chart.line));
    for (const chart of whole.values()) {
      const at = order.indexOf(chart.span.line);
      const before = present.filter(
        ({ line }) => order.indexOf(line) < at
      ).length;
      add(indexAfter(before), wholeChart(chart), indent);
    }
  });
  // The printed text names fields in full, so an alias that a kept line uses
  // is defined again.
  const words = new Set([...inserts.values()].flat().join(" ").split(/\W+/));
  const aliases = source.flatMap(({ alias }) =>
    alias && words.has(alias.name) ? [`${alias.name}=${alias.field.raw}`] : []
  );
  const heading = target.find((item) => item.keyword === "dashboard");
  if (aliases.length) add(heading?.endLine ?? 0, aliases);
  for (const at of [...inserts.keys()].sort((a, b) => b - a)) {
    lines.splice(at, 0, ...inserts.get(at)!);
  }
  return lines.join("\n");
}
