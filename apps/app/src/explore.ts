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
 * but changes its fields. The key counts too: a draft's selection names rows
 * by it, and an undeclared key can move to another column.
 */
export const ownQuery = (project: AnalysisProject, sourceId: string) =>
  JSON.stringify({
    query: project.queries.find((query) => query.id === sourceId),
    key: project.sources.find((source) => source.id === sourceId)?.entityKey,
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

interface Reads {
  /** Each query's rows. */
  rows: Map<string, NotebookReadResult["rows"]>;
  /** Each notebook's last read without a problem, by its path. */
  notebooks: Map<string, { text: string; result: NotebookReadResult }>;
}
/** What notebooks read, for the project and tables it came from. */
const reads = new WeakMap<AnalysisProject, WeakMap<object, Reads>>();

/**
 * A notebook as its text and the project read now, by the same rules as a
 * folder read. While the project stays the same, a query keeps the same rows
 * array, so an edit to the text doesn't reload the page's data, and an
 * untouched notebook isn't read again. A block whose
 * text has a problem reads as its last valid text, as the page draws it.
 */
export function liveNotebook(
  item: ProjectFolder["notebooks"][number],
  text: string,
  {
    folder,
    project,
    lastValid,
  }: {
    folder: Pick<ProjectFolder, "project" | "tables">;
    /** The project as edited here; the folder's own until an edit. */
    project: AnalysisProject;
    /** Each block's last valid text, the page's memory of the notebook. */
    lastValid?: Record<number, string>;
  }
): NotebookReadResult {
  const { tables } = folder;
  const loaded = project === folder.project;
  if (
    loaded &&
    text === item.text &&
    item.result.blocks.every((block) => block.status === "ok")
  )
    return item.result;
  const byTables = reads.get(project) ?? new WeakMap<object, Reads>();
  reads.set(project, byTables);
  const { rows: kept, notebooks } = byTables.get(tables) ?? {
    rows: new Map(),
    notebooks: new Map(),
  };
  byTables.set(tables, { rows: kept, notebooks });
  const last = notebooks.get(item.path);
  if (last?.text === text) return last.result;
  const live = readNotebookText(text, {
    project,
    tables,
    lastValid,
    name: item.result.settings.metadata.name,
  });
  if (loaded) {
    // The page already draws these.
    kept.set(item.result.queryId, item.result.rows);
    for (const [id, rows] of Object.entries(item.result.queryRows))
      kept.set(id, rows);
  }
  const keep = (id: string, rows: NotebookReadResult["rows"]) => {
    if (!kept.has(id)) kept.set(id, rows);
    return kept.get(id)!;
  };
  const result = {
    ...live,
    rows: keep(live.queryId, live.rows),
    queryRows: Object.fromEntries(
      Object.entries(live.queryRows).map(([id, rows]) => [id, keep(id, rows)])
    ),
  };
  // A block with a problem reads as its last valid text, which can change.
  if (live.blocks.every((block) => block.status === "ok"))
    notebooks.set(item.path, { text, result });
  return result;
}

/**
 * A notebook's views for "Used by": one per query that one of its charts or
 * findings reads. The ID is `<path>#<index>`, with index 0 the notebook's own
 * query and the rest its other queries in order.
 */
export function notebookViews(path: string, result: NotebookReadResult) {
  const settingsOf = (group: string) =>
    (group && result.querySettings[group]) || result.settings;
  const reads = (group: string) =>
    // Compiled findings: a finding that was skipped reads nothing.
    Boolean(settingsOf(group).findings?.length) ||
    result.blocks.some(
      (block, index) =>
        (result.groups[index] ?? "") === group && block.charts.length > 0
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
              settings: settingsOf(index ? queryId : ""),
            },
          ]
        : []
  );
}
