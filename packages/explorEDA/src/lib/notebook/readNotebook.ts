/**
 * Reads a notebook in a project. Its rows come from the query the first
 * `eda query=` line names, as an analysis file's do, or the project's first.
 * A block that names another query charts that query's rows, with the other
 * blocks that name it.
 */
import {
  aggregatedBy,
  evaluateAnalysisQuery,
} from "@/lib/analysis/evaluateProject";
import { declaredFields } from "@/components/project/queryInput";
import type { DslDiagnostic } from "@/lib/dsl";
import type { DslField } from "@/lib/dsl/compile";
import type {
  AnalysisDiagnostic,
  AnalysisProject,
  AnalysisSourceRow,
} from "@/types/AnalysisProject";
import { projectSchemaGraph } from "@/lib/schema/schemaGraph";
import { querySources } from "@/lib/schema/sourceUsage";
import type { datum } from "@/types/ChartTypes";
import {
  blockQueries,
  compileNotebook,
  type NotebookCompileResult,
} from "./compileNotebook";
import { parseNotebook } from "./parseNotebook";

export interface NotebookContext {
  project: AnalysisProject;
  tables: Record<string, readonly AnalysisSourceRow[]>;
  /** The query when the notebook names none. Defaults to the project's first. */
  defaultQueryId?: string;
  /** The notebook's name, such as its file's. */
  name?: string;
  /** Each block's last valid text; see compileNotebook. */
  lastValid?: Record<number, string>;
}

type Rows = Array<Record<string, datum>>;

interface QueryOutput {
  rows: Rows;
  fields: DslField[];
}

export interface NotebookReadResult extends NotebookCompileResult {
  queryId: string;
  /** The rows the notebook's own blocks chart; write-back needs them too. */
  rows: Rows;
  /** Rows of each other query a block names, by query ID. */
  queryRows: Record<string, Rows>;
  /** The fields `rows` have, which a query with no rows still declares. */
  fields: DslField[];
  /** The fields of each other query, by query ID. */
  queryFields: Record<string, DslField[]>;
  /** The charts each other query's blocks compile to, by query ID. */
  querySettings: Record<string, NotebookCompileResult["settings"]>;
  /** Queries the text names that can't give rows, at the lines that do. */
  queryProblems: DslDiagnostic[];
}

type Failure = Pick<DslDiagnostic, "message" | "suggestion">;

const problemsAt = (
  failures: Failure[] = [],
  { line, column }: { line: number; column: number }
): DslDiagnostic[] =>
  failures.map((failure) => ({
    severity: "error",
    effect: "rows-missing",
    ...failure,
    line,
    column,
    length: 4,
  }));

/** Codes that leave a query without its answer; the rest describe its rows. */
const BLOCKING: ReadonlySet<AnalysisDiagnostic["code"]> = new Set([
  "invalid-query",
  "missing-parameter",
  "missing-source",
  "unknown-field",
]);

/** Why an evaluated query has no answer, once per field a step names. */
function blockingFailures(
  queryId: string,
  diagnostics: readonly AnalysisDiagnostic[],
  { project, tables }: NotebookContext
): Failure[] {
  // A source with no rows may not be read yet, so its fields aren't known.
  const unread = () =>
    [
      ...(querySources(projectSchemaGraph(project, tables)).get(queryId) ?? []),
    ].some((id) => !tables[id]?.length);
  const found = new Map<string, Failure>();
  for (const { code, message, stepId, fieldId } of diagnostics) {
    const key = `${stepId}:${fieldId}`;
    if (!BLOCKING.has(code) || found.has(key)) continue;
    if (code === "unknown-field" && unread()) continue;
    found.set(key, {
      message: `${queryId} can't answer: ${message.replace(/\.$/, "")}.`,
      ...(code === "missing-parameter" && {
        suggestion:
          "A notebook can't set parameters. Name a query without one, or chart this query in an analysis file.",
      }),
    });
  }
  return [...found.values()];
}

export function readNotebookText(
  text: string,
  context: NotebookContext
): NotebookReadResult {
  const { project, tables } = context;
  const named = blockQueries(parseNotebook(text));
  const first = named.find(Boolean);
  const queryId =
    first?.id ?? context.defaultQueryId ?? project.queries[0]?.id ?? "";
  const known = project.queries.map((item) => item.id);
  // Why a query can't answer, by its ID. Each block that reads it says so.
  const failures = new Map<string, Failure[]>();
  const outputOf = (id: string): QueryOutput | undefined => {
    if (!known.includes(id)) {
      failures.set(id, [
        {
          message: id
            ? `No query is named ${id}.`
            : first
              ? "eda query= names no query."
              : "The project has no query for this notebook to chart.",
          suggestion: known.length
            ? `Name one of the project's queries: ${known.join(", ")}.`
            : "Add a source with path= so the notebook has rows.",
        },
      ]);
      return undefined;
    }
    try {
      const evaluation = evaluateAnalysisQuery(project, tables, id, {});
      const blocking = blockingFailures(id, evaluation.diagnostics, context);
      if (blocking.length) failures.set(id, blocking);
      return {
        rows: evaluation.rows.map((row) => row.data),
        fields: declaredFields(evaluation),
      };
    } catch (error) {
      failures.set(id, [
        {
          message: `${id} can't run: ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
      return { rows: [], fields: [] };
    }
  };
  const { rows, fields } = outputOf(queryId) ?? { rows: [], fields: [] };
  const queryRows: Record<string, Rows> = {};
  const queryFields: Record<string, DslField[]> = {};
  for (const id of new Set(named.map((query) => query?.id ?? queryId))) {
    if (id === queryId) continue;
    const found = outputOf(id);
    if (!found) continue;
    queryRows[id] = found.rows;
    queryFields[id] = found.fields;
  }
  const groups = Object.keys(queryRows);
  const options = { name: context.name, lastValid: context.lastValid, groups };
  const main = compileNotebook(text, {
    ...options,
    rows,
    fields,
    oneRowPer: aggregatedBy(project, queryId),
  });
  // Each other query's blocks compile apart, against that query's rows.
  const others = groups.map((group) =>
    compileNotebook(text, {
      ...options,
      rows: queryRows[group]!,
      fields: queryFields[group]!,
      group,
      oneRowPer: aggregatedBy(project, group),
    })
  );
  const all = [main, ...others];
  const blocks = main.blocks.map((block, index) => {
    const group = main.groups[index]!;
    return others[groups.indexOf(group)]?.blocks[index] ?? block;
  });
  // A failure shows where a block names its query, and on a block that names
  // none but still draws from it.
  const problems = named.flatMap((query, index) => {
    const { charts, findings } = blocks[index]!;
    const at =
      query ??
      (charts.length || findings.length
        ? { line: main.notebook.blocks[index]!.startLine, column: 1 }
        : undefined);
    return at ? problemsAt(failures.get(query?.id ?? queryId), at) : [];
  });
  // With no such block, the failure is the notebook's.
  if (!problems.length)
    problems.push(...problemsAt(failures.get(queryId), { line: 1, column: 1 }));
  const diagnostics = [
    ...problems,
    ...all.flatMap((item) => item.diagnostics),
  ].sort((a, b) => a.line - b.line || a.column - b.column);
  return {
    ...main,
    blocks,
    diagnostics,
    charts: all.flatMap((item) => item.charts),
    skippedCharts: all.flatMap((item) => item.skippedCharts),
    complete: diagnostics.length === 0,
    queryId,
    rows,
    queryRows,
    fields,
    queryFields,
    queryProblems: problems,
    querySettings: Object.fromEntries(
      groups.map((group, index) => [group, others[index]!.settings])
    ),
  };
}
