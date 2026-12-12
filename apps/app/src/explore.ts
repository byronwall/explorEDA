import {
  readAnalysisText,
  readNotebookText,
  type AnalysisProject,
  type AnalysisSourceRow,
  type AnalysisView,
  type NotebookReadResult,
  type ProjectFolder,
} from "exploreda";
import { evaluateAnalysisQuery } from "exploreda/analysis";

/** The ID of the unsaved view that explores a source. */
export const exploreId = (sourceId: string) => `explore:${sourceId}`;

/**
 * What changed in an explored source's unsaved view: its charts, filters,
 * inputs, and inspection. It holds only while the source's query and the
 * fields it gives are as they were, so `query` keeps them to compare.
 */
export interface ExploreDraft {
  source: string;
  query: string;
  view: Partial<AnalysisView>;
}

/**
 * The fields the source's query gives. They come from empty tables, so a
 * query with no rows, or one that waits on an input, still has them.
 */
function outputFields(project: AnalysisProject, sourceId: string) {
  const empty = Object.fromEntries(
    project.sources.map((source) => [source.id, []])
  );
  try {
    return evaluateAnalysisQuery(project, empty, sourceId).fields;
  } catch {
    return [];
  }
}

/**
 * The source's own query and the fields it gives, as text, to tell when
 * either changed. A column renamed outside the app keeps the query's text
 * but changes its fields.
 */
export const ownQuery = (project: AnalysisProject, sourceId: string) =>
  JSON.stringify({
    query: project.queries.find((query) => query.id === sourceId),
    // By ID: columns that only move in the file change nothing the draft
    // reads.
    fields: outputFields(project, sourceId)
      .map((field) => [field.id, field.type ?? ""])
      .sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0)),
  });

/**
 * Dashboard text for exploring one source: the summary of every field
 * beside every row. Every source has a query of its own ID that reads it.
 */
export function exploreText(sourceId: string, name: string) {
  return `eda query=${sourceId}
dashboard ${JSON.stringify(name)}
summary @fields title=Fields
table @rows title=Rows
layout {
  10: fields:6 rows:6
}
`;
}

/** Which analyses read a source, in a few words. */
export function usedByText(names: string[] = []) {
  if (!names.length) return "not in an analysis yet";
  if (names.length <= 2) return `used by ${names.join(" and ")}`;
  return `used by ${names[0]} and ${names.length - 1} more`;
}

/** A name no analysis has yet: the source's name, then "Orders 2" and on. */
export function savedName(base: string, taken: Iterable<string>) {
  const used = new Set(taken);
  let name = base;
  for (let n = 2; used.has(name); n += 1) name = `${base} ${n}`;
  return name;
}

/** The unsaved view a click on a source opens, or undefined without one. */
export function exploreView(
  project: AnalysisProject,
  tables: Record<string, readonly AnalysisSourceRow[]>,
  sourceId: string
): AnalysisView | undefined {
  const source = project.sources.find((item) => item.id === sourceId);
  if (!source || !project.queries.some((query) => query.id === sourceId)) {
    return undefined;
  }
  // The compiler lists the query's fields even when it returns no rows.
  const settings = readAnalysisText(exploreText(sourceId, source.name), {
    project,
    tables,
    defaultQueryId: sourceId,
  }).views[0]?.settings;
  return settings
    ? {
        id: exploreId(sourceId),
        name: source.name,
        queryId: sourceId,
        settings,
      }
    : undefined;
}

/**
 * A notebook as its text reads now. A query keeps the rows it gave when the
 * folder was read, so text that keeps its queries keeps the notebook's data,
 * and a query the text now names brings its own rows. A block whose text has
 * a problem reads as its last valid text, as the page draws it.
 */
export function liveNotebook(
  item: ProjectFolder["notebooks"][number],
  text: string,
  context: {
    project: AnalysisProject;
    tables: Record<string, readonly AnalysisSourceRow[]>;
    /** Each block's last valid text, the page's memory of the notebook. */
    lastValid?: Record<number, string>;
  }
): NotebookReadResult {
  if (
    text === item.text &&
    item.result.blocks.every((block) => block.status === "ok")
  )
    return item.result;
  const live = readNotebookText(text, {
    ...context,
    defaultQueryId: item.result.queryId,
    name: item.result.settings.metadata.name,
  });
  const loaded: Record<string, NotebookReadResult["rows"]> = {
    ...item.result.queryRows,
    [item.result.queryId]: item.result.rows,
  };
  return {
    ...live,
    rows: loaded[live.queryId] ?? live.rows,
    queryRows: Object.fromEntries(
      Object.entries(live.queryRows).map(([id, rows]) => [
        id,
        loaded[id] ?? rows,
      ])
    ),
  };
}

/**
 * A notebook's views for "Used by": one per query that one of its charts or
 * findings reads. The ID is `<path>#<index>`, with index 0 the notebook's own
 * query and the rest its other queries in order.
 */
export function notebookViews(path: string, result: NotebookReadResult) {
  const reads = (group: string) =>
    result.blocks.some(
      (block, index) =>
        (result.groups[index] ?? "") === group &&
        (block.charts.length > 0 || block.findings.length > 0)
    );
  return [result.queryId, ...Object.keys(result.queryRows)].flatMap(
    (queryId, index) =>
      reads(index ? queryId : "")
        ? [
            {
              id: `${path}#${index}`,
              name: result.settings.metadata.name || path,
              queryId,
              // Each query's blocks compile apart, to their own charts.
              settings: index
                ? (result.querySettings[queryId] ?? result.settings)
                : result.settings,
            },
          ]
        : []
  );
}
