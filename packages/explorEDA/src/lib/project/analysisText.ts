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
} from "@/lib/dsl";
import { EMPTY_SETTINGS, viewHeaders } from "@/lib/dsl/compile";
import type { SharedDefinitions } from "@/lib/dsl/views";
import { parseDocument, type DslDeclaration } from "@/lib/dsl/parse";
import { encodeScalar } from "@/lib/dsl/paths";

const BIND = "bind.";

export interface AnalysisTextView {
  name: string;
  queryId: string;
  bindings?: Record<string, AnalysisScalar>;
  settings: SavedDataStructure;
}

/** A view to write. One without settings, whose charts start over, has none. */
export type WrittenView = Omit<AnalysisTextView, "settings"> & {
  settings?: SavedDataStructure;
};

export interface AnalysisTextResult {
  name: string;
  views: AnalysisTextView[];
  diagnostics: DslDiagnostic[];
  charts: DslChartResult[];
  skippedCharts: DslChartResult[];
  complete: boolean;
}

export interface AnalysisTextContext {
  project: AnalysisProject;
  tables: Record<string, readonly AnalysisSourceRow[]>;
  /** The query when the text names none. Defaults to the project's first. */
  defaultQueryId?: string;
  /** The name when the text has no `dashboard` line, such as the file's. */
  name?: string;
  /** For writing: the definitions every view shares, such as the file's. */
  shared?: Partial<SharedDefinitions>;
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
  const rowsFor = targets.map((target, index) => {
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
      return [];
    }
    try {
      return evaluateAnalysisQuery(
        project,
        tables,
        query.id,
        target.bindings ?? {}
      ).rows.map((row) => row.data);
    } catch (error) {
      problems.push({
        severity: "error",
        effect: "rows-missing",
        message: `${query.id} can't run: ${error instanceof Error ? error.message : String(error)}`,
        line,
        column: 1,
        length: 4,
      });
      return [];
    }
  });
  const oneRowPer = (index: number) =>
    aggregatedBy(project, targets[index]?.queryId);
  const result = compileViews(
    text,
    { rows: rowsFor[0] ?? [], name: context.name, oneRowPer: oneRowPer(0) },
    (index) => ({
      rows: rowsFor[index] ?? [],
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

/**
 * Writes an analysis's views as text that `readAnalysisText` reads back.
 * The first view's query is named once, on an `eda` line; a view that
 * charts another names its own.
 */
export function exportAnalysisText(
  views: WrittenView[],
  context: AnalysisTextContext
): { text: string; omitted: string[] } {
  const first = views[0];
  if (!first) {
    return { text: "", omitted: [] };
  }
  // Charts are checked against the rows of every query the file's views
  // read, so a view keeps its charts while it shows another query's rows.
  const rowsByQuery = new Map<
    string,
    Parameters<typeof exportViews>[1]["rows"]
  >();
  const rowsOf = (view: WrittenView) => {
    const key = JSON.stringify([view.queryId, view.bindings ?? {}]);
    if (!rowsByQuery.has(key)) {
      try {
        rowsByQuery.set(
          key,
          evaluateAnalysisQuery(
            context.project,
            context.tables,
            view.queryId,
            view.bindings ?? {}
          ).rows.map((row) => row.data)
        );
      } catch {
        rowsByQuery.set(key, []);
      }
    }
    return rowsByQuery.get(key)!;
  };
  views.forEach(rowsOf);
  // Without the file's own, the shared definitions are those of the first
  // view, or of the first with settings when that view's charts started over.
  const withSettings = views.find((view) => view.settings)?.settings;
  const exported = exportViews(
    views.map((view) => ({
      name: view.name,
      settings: view.settings ?? EMPTY_SETTINGS,
    })),
    {
      rows: [...rowsByQuery.values()].flat(),
      name: context.name,
      shared: context.shared ?? (first.settings ? undefined : withSettings),
    }
  );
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
