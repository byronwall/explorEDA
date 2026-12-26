/**
 * An analysis file: dashboard text whose views chart a project's queries.
 * `eda query=` names the file's query; a view line can name its own and
 * give parameter values, as in
 * `view "Aster in January" query=customer-instance bind.customerId=C1`.
 */
import type {
  AnalysisProject,
  AnalysisScalar,
  AnalysisSourceRow,
} from "@/types/AnalysisProject";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import {
  aggregatedBy,
  evaluateAnalysisQuery,
} from "@/lib/analysis/evaluateProject";
import {
  compileViews,
  exportViews,
  type DslChartResult,
  type DslDiagnostic,
  type DslViewResult,
} from "@/lib/dsl";
import { viewParts } from "@/lib/dsl/views";
import { viewHeaders, type DslCompileOptions } from "@/lib/dsl/compile";
import { FIELD_TYPES } from "@/components/project/queryInput";
import { parseDocument, type DslDeclaration } from "@/lib/dsl/parse";
import { encodeScalar } from "@/lib/dsl/paths";

const BIND = "bind.";

type QueryResult = Pick<DslCompileOptions, "rows" | "fields">;

/** Each context's query results: one save reads and writes them many times. */
const results = new WeakMap<object, Map<string, Required<QueryResult>>>();

/**
 * A query's rows and the fields it declares, which a result with no rows
 * still has. Reading and writing both start here, so they agree on what a
 * view can chart.
 */
function queryResult(
  context: Pick<AnalysisTextContext, "project" | "tables">,
  queryId: string,
  bindings: Record<string, AnalysisScalar> = {}
): Required<QueryResult> {
  const known = results.get(context) ?? new Map();
  results.set(context, known);
  const key = JSON.stringify([queryId, bindings]);
  if (known.has(key)) return known.get(key);
  const evaluation = evaluateAnalysisQuery(
    context.project,
    context.tables,
    queryId,
    bindings
  );
  const result = {
    rows: evaluation.rows.map((row) => row.data),
    fields: evaluation.fields.map((field) => ({
      name: field.id,
      ...(field.type && field.type !== "unknown"
        ? { type: FIELD_TYPES[field.type] }
        : {}),
    })),
  };
  known.set(key, result);
  return result;
}

const NO_RESULT: Required<QueryResult> = { rows: [], fields: [] };

export interface AnalysisTextView {
  name: string;
  queryId: string;
  bindings?: Record<string, AnalysisScalar>;
  settings: SavedDataStructure;
}

export interface AnalysisTextResult {
  name: string;
  views: AnalysisTextView[];
  diagnostics: DslDiagnostic[];
  charts: DslChartResult[];
  skippedCharts: DslChartResult[];
  /** The charts each view built and skipped, by the line that defines them. */
  viewCharts: Array<Pick<DslViewResult, "charts" | "skippedCharts">>;
  complete: boolean;
}

export interface AnalysisTextContext {
  project: AnalysisProject;
  tables: Record<string, readonly AnalysisSourceRow[]>;
  /** The query when the text names none. Defaults to the project's first. */
  defaultQueryId?: string;
  /** The name when the text has no `dashboard` line, such as the file's. */
  name?: string;
}

function pairText(declaration: DslDeclaration | undefined, key: string) {
  const pair = declaration?.pairs.find((item) => item.key === key);
  return pair?.value.items.map((item) => item.text).join(",");
}

function bindValue(item: { text: string; quoted: boolean }): AnalysisScalar {
  if (item.quoted) {
    return item.text;
  }
  if (item.text === "null") {
    return null;
  }
  if (item.text === "true" || item.text === "false") {
    return item.text === "true";
  }
  const number = Number(item.text);
  return item.text.trim() !== "" && Number.isFinite(number)
    ? number
    : item.text;
}

function bindingsOf(header: DslDeclaration | undefined) {
  const pairs = header?.pairs.filter((pair) => pair.key.startsWith(BIND));
  if (!pairs?.length) {
    return undefined;
  }
  return Object.fromEntries(
    pairs.map((pair) => [
      pair.key.slice(BIND.length),
      bindValue(pair.value.items[0] ?? { text: "", quoted: false }),
    ])
  );
}

/** The query and parameter values each view of the text reads. */
export function analysisViewQueries(
  text: string,
  defaultQueryId?: string
): Array<{ queryId?: string; bindings?: Record<string, AnalysisScalar> }> {
  const { declarations } = parseDocument(text);
  const fileQuery =
    pairText(
      declarations.find((item) => item.keyword === "eda"),
      "query"
    ) ?? defaultQueryId;
  const headers = viewHeaders(declarations);
  return (headers.length ? headers : [undefined]).map((header) => {
    const bindings = bindingsOf(header);
    return {
      queryId: pairText(header, "query") ?? fileQuery,
      ...(bindings ? { bindings } : {}),
    };
  });
}

/** Builds every view of an analysis from its own query's rows. */
export function readAnalysisText(
  text: string,
  context: AnalysisTextContext
): AnalysisTextResult {
  const { project, tables } = context;
  const fallback = context.defaultQueryId ?? project.queries[0]?.id;
  const targets = analysisViewQueries(text, fallback);
  const headers = viewHeaders(parseDocument(text).declarations);
  const problems: DslDiagnostic[] = [];
  const resultFor = targets.map((target, index): QueryResult => {
    const line = headers[index]?.span.line ?? 1;
    const query = project.queries.find((item) => item.id === target.queryId);
    if (!query) {
      problems.push({
        severity: "error",
        effect: "rows-missing",
        message: target.queryId
          ? `No query is named ${target.queryId}.`
          : "The project has no query for this analysis to chart.",
        line,
        column: 1,
        length: 4,
        suggestion: project.queries.length
          ? `Use query=${project.queries.map((item) => item.id).join(", query=")}.`
          : "Add a source with path= so the analysis has rows.",
      });
      return NO_RESULT;
    }
    try {
      return queryResult(context, query.id, target.bindings);
    } catch (error) {
      problems.push({
        severity: "error",
        effect: "rows-missing",
        message: `${query.id} can't run: ${error instanceof Error ? error.message : String(error)}`,
        line,
        column: 1,
        length: 4,
      });
      return NO_RESULT;
    }
  });
  const oneRowPer = (index: number) =>
    aggregatedBy(project, targets[index]?.queryId);
  const result = compileViews(
    text,
    {
      ...(resultFor[0] ?? NO_RESULT),
      name: context.name,
      oneRowPer: oneRowPer(0),
    },
    (index) => ({
      ...(resultFor[index] ?? NO_RESULT),
      name: context.name,
      oneRowPer: oneRowPer(index),
    })
  );
  // Aliases, calc, and group lines reach every view, so with views on
  // two queries, a field one query lacks fails in the other's view. The
  // usual fixes then point at the other query's names; say the real rule.
  const queries = [...new Set(targets.map((target) => target.queryId))];
  const scoped =
    queries.length > 1
      ? result.diagnostics.map((item) =>
          /not a field|needs by=|could not run/.test(item.message)
            ? {
                ...item,
                suggestion: `This file's views chart ${queries.join(" and ")}. Alias, calc, and group lines reach every view, so each must name fields that every one of those queries has. Put views on another query in a file of their own.`,
              }
            : item
        )
      : result.diagnostics;
  const diagnostics = [...problems, ...scoped];
  return {
    name: result.name,
    views: result.views.map((view, index) => ({
      name: view.name,
      queryId: targets[index]?.queryId ?? "",
      ...(targets[index]?.bindings
        ? { bindings: targets[index]!.bindings }
        : {}),
      settings: view.settings,
    })),
    diagnostics,
    charts: result.charts,
    skippedCharts: result.skippedCharts,
    viewCharts: result.views.map(({ charts, skippedCharts }) => ({
      charts,
      skippedCharts,
    })),
    complete: diagnostics.length === 0,
  };
}

function bindTokens(bindings: Record<string, AnalysisScalar> | undefined) {
  return Object.entries(bindings ?? {})
    .filter(([, value]) => value !== undefined)
    .map(
      ([key, value]) =>
        `${BIND}${key}=${encodeScalar(value as string | number | boolean | null)}`
    );
}

/** What each view is written against: its own query's rows and fields. */
function writeOptions(views: AnalysisTextView[], context: AnalysisTextContext) {
  // Each view is written against its own query's rows: a sibling view's
  // query may name the same data differently, or lack it.
  const resultOf = (view: AnalysisTextView): QueryResult => {
    try {
      return queryResult(context, view.queryId, view.bindings);
    } catch {
      return NO_RESULT;
    }
  };
  return [
    views.map((view) => ({ name: view.name, settings: view.settings })),
    { ...resultOf(views[0]!), name: context.name },
    (index: number) => ({
      ...resultOf(views[index]!),
      source: views[index]!.queryId,
    }),
  ] as const;
}

/** The pieces `exportAnalysisText` writes each view from. */
export function analysisParts(
  views: AnalysisTextView[],
  context: AnalysisTextContext
) {
  return viewParts(...writeOptions(views, context));
}

/**
 * Writes an analysis's views as text that `readAnalysisText` reads back.
 * The first view's query is named once, on an `eda` line; a view that
 * charts another names its own.
 */
export function exportAnalysisText(
  views: AnalysisTextView[],
  context: AnalysisTextContext
): { text: string; omitted: string[] } {
  const first = views[0];
  if (!first) {
    return { text: "", omitted: [] };
  }
  const exported = exportViews(...writeOptions(views, context));
  // The first view's query is the file's; other views name their own.
  const shared = first.queryId;
  let index = 0;
  const lines = exported.text.split("\n").map((line) => {
    const match = /^view (.+) \{$/.exec(line);
    if (!match) {
      return line;
    }
    const view = views[index++];
    const tokens = [
      ...(view && view.queryId !== shared ? [`query=${view.queryId}`] : []),
      ...bindTokens(view?.bindings),
    ];
    return tokens.length ? `view ${match[1]} ${tokens.join(" ")} {` : line;
  });
  return {
    text: `eda query=${shared}\n${lines.join("\n")}`,
    omitted: exported.omitted,
  };
}
