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
  DSL_CHART_KEYWORDS,
  DSL_OTHER_KEYWORDS,
  chartReference,
  implicitName,
  unquoted,
  viewDeclarations,
  viewHeaders,
  viewName,
} from "@/lib/dsl/compile";
import { parseDocument, type DslDeclaration } from "@/lib/dsl/parse";
import { exportAnalysisText, type AnalysisTextView } from "./analysisText";
import { analysisNameFromPath, type ProjectFolder } from "./folder";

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

/** The text of one analysis file: its own sources, then its views. */
export function analysisFileText(
  folder: ProjectFolder,
  path: string,
  views: AnalysisTextView[],
  project: AnalysisProject,
  name: string = analysisNameFromPath(path)
): string {
  const sources = Object.entries(folder.localSources)
    .filter(([, file]) => file === path)
    .flatMap(([sourceId]) => {
      const source = project.sources.find((item) => item.id === sourceId);
      return source
        ? [
            exportSourceText(
              declaredSource(folder, source),
              folder.paths[sourceId]
            ),
          ]
        : [];
    });
  const { text } = exportAnalysisText(views, {
    project,
    tables: folder.tables,
    name,
  });
  const read = folder.analyses.find((item) => item.path === path);
  const kept = read
    ? keepUnbuilt(
        read.text,
        read.result.skippedCharts.map((chart) => chart.line),
        text
      )
    : text;
  return [...sources, kept].join("\n");
}

function isChart(declaration: DslDeclaration) {
  return (
    Object.hasOwn(DSL_CHART_KEYWORDS, declaration.keyword) ||
    declaration.keyword === "chart"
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
 * Puts back the lines of charts and unknown lines that compile skipped, as
 * the file wrote them, since the views hold no trace of them. Each goes in
 * its own view, after the built charts that came before it there. A view that
 * showed a skipped shared chart still names it, with the settings it changed.
 */
function keepUnbuilt(original: string, skipped: number[], written: string) {
  const source = parseDocument(original).declarations;
  const shared = sharedCharts(source);
  /** The shared chart a view's own line names, such as `size title=…`. */
  const named = (item: DslDeclaration, charts: Map<string, DslDeclaration>) =>
    item.view !== undefined &&
    !isChart(item) &&
    !DSL_OTHER_KEYWORDS.includes(item.keyword)
      ? charts.get(unquoted(item.keyword))
      : undefined;
  const isSkipped = (item: DslDeclaration) => skipped.includes(item.span.line);
  const target = parseDocument(written).declarations;
  const targetShared = sharedCharts(target);
  const sourceViews = viewHeaders(source);
  const targetViews = viewHeaders(target);
  const targetNames = targetViews.map(viewName);
  /** Where the written text has a view of the original, or -1. */
  const targetView = (index: number) =>
    targetNames.indexOf(viewName(sourceViews[index]!, index));
  /**
   * Whether the written text already names a shared chart in a view. One view
   * can build a chart that another view's settings keep from building.
   */
  const isWritten = (name: string, view: number) =>
    target.some(
      (item) =>
        item.view === targetView(view) && unquoted(item.keyword) === name
    );
  /** Whether the written text already defines a chart above its views. */
  const isShared = (item: DslDeclaration) =>
    item.view === undefined &&
    targetShared.has(item.name ?? implicitName(item) ?? "");
  // A block that a kept block holds goes with it, not twice.
  let end = 0;
  const unbuilt = source.filter((item) => {
    const chart = named(item, shared);
    const keep =
      item.keyword !== "view" &&
      item.span.line > end &&
      (chart
        ? isSkipped(chart) && !isWritten(unquoted(item.keyword), item.view!)
        : isChart(item)
          ? isSkipped(item) && !isShared(item)
          : isUnknown(item));
    end = keep ? item.endLine : end;
    return keep;
  });
  if (!unbuilt.length) {
    return written;
  }
  const originalLines = original.split("\n");
  const lines = written.split("\n");
  // Lines to insert before each line index, in the order the file had them.
  const inserts = new Map<number, string[]>();
  const add = (at: number, block: string[]) =>
    inserts.set(at, [...(inserts.get(at) ?? []), ...block]);
  /** Whether a line shows a chart: its own, or a shared one it names. */
  const shows = (item: DslDeclaration, charts: Map<string, DslDeclaration>) =>
    isChart(item) || named(item, charts) !== undefined;
  for (const item of unbuilt) {
    const block = originalLines.slice(item.span.line - 1, item.endLine);
    // A line outside the views of a file that has views is shared by
    // every view: it stays above the first one.
    if (item.view === undefined && sourceViews.length && targetViews.length) {
      const first = targetViews[0]!.span.line - 1;
      add(lines[first - 1] === "" ? first - 1 : first, block);
      continue;
    }
    // Views are matched by name; a view deleted on purpose takes its lines.
    const view = item.view === undefined ? 0 : targetView(item.view);
    if (view < 0) {
      continue;
    }
    const header = targetViews[view];
    const inView = (other: DslDeclaration) => !header || other.view === view;
    const before = source.filter(
      (other) =>
        other.view === item.view &&
        other.span.line < item.span.line &&
        shows(other, shared) &&
        !unbuilt.includes(other)
    ).length;
    const charts = target.filter(
      (other) => inView(other) && shows(other, targetShared)
    );
    const anchor = charts[Math.min(before, charts.length) - 1];
    const next = anchor
      ? undefined
      : (charts[0] ??
        target.find(
          (other) =>
            inView(other) && other.keyword !== "view" && other !== header
        ));
    // A 1-based line number is the 0-based index of the line after it.
    const at = anchor
      ? anchor.endLine
      : next
        ? next.span.line - 1
        : header
          ? header.endLine - 1
          : lines.length;
    const indent = header
      ? `${/^\s*/.exec(lines[header.span.line - 1]!)![0]}  `
      : "";
    const strip = /^\s*/.exec(block[0]!)![0].length;
    add(
      at,
      block.map((line) =>
        /^\s*$/.test(line.slice(0, strip)) ? indent + line.slice(strip) : line
      )
    );
  }
  // A view may show a skipped shared chart by its layout, or by naming no
  // chart at all. The written layout has no such chart, so the view names it.
  sourceViews.forEach((_header, index) => {
    const view = targetView(index);
    const lines = viewDeclarations(source, index);
    const names = [...shared].flatMap(([name, chart]) =>
      isSkipped(chart) &&
      !isWritten(name, index) &&
      lines.some((item) => item.span.line === chart.span.line) &&
      !source.some(
        (item) => item.view === index && named(item, shared) === chart
      )
        ? [chartReference(name)]
        : []
    );
    if (view < 0 || !names.length) return;
    const last = target
      .filter((item) => item.view === view && shows(item, targetShared))
      .at(-1);
    add(
      last?.endLine ?? targetViews[view]!.span.line,
      names.map((name) => `  ${name}`)
    );
  });
  for (const at of [...inserts.keys()].sort((a, b) => b - a)) {
    lines.splice(at, 0, ...inserts.get(at)!);
  }
  return lines.join("\n");
}
