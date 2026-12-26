/* eslint-disable no-console -- a command-line tool prints its results */
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { registerAllCharts } from "@/charts/registerAllCharts";
import {
  compileViews,
  describeDslSource,
  formatDsl,
  DSL_REFERENCE,
  formatDslDiagnostics,
} from "@/lib/dsl";
import type { GeometryAsset } from "@/lib/geometryAssets";
import type { datum } from "@/types/ChartTypes";
import { textVersion } from "@/lib/project/files";
import { readTable } from "@/lib/project/tables";
import {
  readProjectFolder,
  type ProjectFolder,
  type ProjectProblem,
} from "@/lib/project/folder";
import { parseSnapshot, SNAPSHOT_FORMAT } from "@/lib/project/snapshots";
import {
  compileNotebook,
  formatNotebook,
  isNotebookPath,
} from "@/lib/notebook";
import { nodeProjectFiles } from "@/node/projectFiles";
import { reference, suggestedLinks, ToolError } from "@/mcp/tools";

const USAGE = `Usage:
  exploreda-dsl check <dashboard.eda> --data <rows.csv|rows.json> [--json]
  exploreda-dsl check <notebook.eda.md> [--data <rows.csv|rows.json>] [--json]
  exploreda-dsl fields --data <rows.csv|rows.json|snapshot.json>
  exploreda-dsl fmt <dashboard.eda|notebook.eda.md> [--write]
  exploreda-dsl project <folder> [--json]
  exploreda-dsl reference [chart-type|composition|project|notebook]

check   builds the dashboard (every view) and lists each problem with a fix.
        A notebook without --data reads its project's data.
        Exits 0 when complete, 1 when partial, 2 when nothing builds.
fields  lists the fields, types, and example values to write against.
        --data also takes a database source's .exploreda/snapshots file.
project loads a project folder (exploreda.eda, its data, every analysis
        .eda file, and every .eda.md notebook) and builds each against the
        data it names.
        Exits 0 when complete, 1 when partial, 2 when nothing builds.
fmt     indents by brace depth and tidies spacing; --write saves the file.
        In a notebook it formats only the eda blocks.
reference  prints the dashboard grammar, or every setting a chart type
        takes. "project" prints project text: connections, sources, relate,
        and queries. "notebook" prints the .eda.md layout.

Read database sources before checking: exploreda read <folder>.`;

/**
 * Rows from a CSV, a JSON array, a database source's snapshot, or a saved
 * explorEDA analysis (with its map shapes). Throws a one-line reason when
 * the file is none of these.
 */
function readSource(path: string): {
  rows: Array<Record<string, datum>>;
  geometryAssets?: GeometryAsset[];
  /** What the reader changed, such as extra values it left out of rows. */
  notes?: string[];
} {
  const text = readFileSync(path, "utf8");
  if (!path.endsWith(".json")) {
    const { rows, notes } = readTable("data.csv", text);
    return { rows: rows as Array<Record<string, datum>>, notes };
  }
  const json = JSON.parse(text);
  if (Array.isArray(json)) {
    return { rows: json };
  }
  if (json?.format === SNAPSHOT_FORMAT) {
    return { rows: parseSnapshot(text).rows };
  }
  if (Array.isArray(json?.data)) {
    return { rows: json.data, geometryAssets: json.settings?.geometryAssets };
  }
  throw new Error(
    "it isn't an array of rows, a database snapshot, or a saved analysis."
  );
}

/**
 * `--data`'s rows, or undefined after one line saying why it can't be read.
 * Notes about the file go to stderr, so `--json` output stays JSON.
 */
function loadData(path: string) {
  if (!existsSync(path)) {
    console.error(`Can't read ${path}: there is no such file.`);
    return undefined;
  }
  try {
    const source = readSource(path);
    for (const note of source.notes ?? []) {
      console.error(`${path}: ${note}`);
    }
    return source;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Can't read ${path}: ${reason.replace(/\s+/g, " ")}`);
    return undefined;
  }
}

/**
 * Problems from database sources that need a read (unread, or changed since
 * their read), first, with the command that reads them; then the rest.
 */
function sourcesFirst(result: ProjectFolder, folder: string) {
  const needRead = new Set([
    ...result.missingSources.filter((id) => result.databases[id]),
    ...result.staleSources,
  ]);
  const shown = relative(process.cwd(), resolve(folder)) || ".";
  const first: ProjectProblem[] = [];
  const rest: ProjectProblem[] = [];
  for (const item of result.problems) {
    if (item.subject && needRead.has(item.subject)) {
      first.push({
        ...item,
        suggestion: `Run: exploreda read ${shown} ${item.subject}`,
      });
    } else {
      rest.push(item);
    }
  }
  return { first, rest };
}

function formatProblem(item: ProjectProblem) {
  return [
    `${item.path}:${item.line}:${item.column}: ${item.severity}: ${item.message}`,
    ...(item.suggestion ? [`  fix: ${item.suggestion}`] : []),
  ].join("\n");
}

async function checkProject(folder: string, json: boolean) {
  registerAllCharts();
  const read = await readProjectFolder(nodeProjectFiles(folder));
  const { first, rest } = sourcesFirst(read, folder);
  const result = { ...read, problems: [...first, ...rest] };
  const links = suggestedLinks(read);
  if (json) {
    console.log(
      JSON.stringify(
        { ...result, tables: undefined, suggestedLinks: links },
        null,
        2
      )
    );
  } else {
    const { project } = result;
    console.log(
      result.projectPath
        ? `${result.projectPath}: ${project.sources.length} sources, ${project.relationships.length} relationships, ${project.queries.length - result.implicitQueries.length} queries`
        : `no project text yet; ${result.dataFiles.length} data files`
    );
    for (const source of project.sources) {
      const rows = result.tables[source.id]?.length ?? 0;
      const notes = [
        ...(result.missingSources.includes(source.id)
          ? [result.databases[source.id] ? "not read" : "missing"]
          : []),
        ...(result.staleSources.includes(source.id)
          ? ["changed since read"]
          : []),
        ...(result.outsideSources.includes(source.id)
          ? ["outside the folder"]
          : []),
        ...(result.inferredSources.includes(source.id)
          ? ["fields from data"]
          : []),
      ];
      console.log(
        `  source ${source.id}: ${rows} rows${notes.length ? ` (${notes.join(", ")})` : ""}`
      );
    }
    if (links.length) {
      console.log("suggested links (add the right ones to the project text):");
      for (const link of links) {
        console.log(`  ${link.relate}   (${link.matched}/${link.total} match)`);
      }
    }
    for (const analysis of result.analyses) {
      console.log(`${analysis.path}: ${analysis.result.views.length} views`);
      for (const view of analysis.result.views) {
        const charts = view.settings.charts.length;
        console.log(`  ${view.name} (${view.queryId}): ${charts} charts`);
      }
    }
    for (const notebook of result.notebooks) {
      const { blocks } = notebook.result;
      const charts = blocks.reduce(
        (sum, block) => sum + block.charts.length,
        0
      );
      console.log(
        `${notebook.path}: notebook, ${blocks.length} blocks, ${charts} charts (${[notebook.result.queryId, ...Object.keys(notebook.result.queryRows)].join(", ")})`
      );
    }
    for (const item of result.problems) {
      console.log(formatProblem(item));
    }
    const views = result.analyses.reduce(
      (sum, analysis) => sum + analysis.result.views.length,
      0
    );
    const notebooks = result.notebooks.length
      ? `, ${result.notebooks.length} notebook${result.notebooks.length === 1 ? "" : "s"}`
      : "";
    console.log(
      result.problems.length
        ? `partial: ${result.problems.length} problem${result.problems.length === 1 ? "" : "s"}`
        : `ok: ${result.analyses.length} analyses, ${views} views${notebooks}, every declaration applied`
    );
  }
  const charts =
    result.analyses.reduce(
      (sum, analysis) => sum + analysis.result.charts.length,
      0
    ) +
    result.notebooks.reduce(
      (sum, notebook) => sum + notebook.result.charts.length,
      0
    );
  return result.problems.length ? (charts ? 1 : 2) : 0;
}

/** The nearest folder at or above `from` that holds project text. */
function projectFolderOf(from: string): string | undefined {
  let folder = from;
  for (;;) {
    if (
      existsSync(join(folder, "exploreda.eda")) ||
      existsSync(join(folder, ".exploreda", "project.eda"))
    ) {
      return folder;
    }
    const parent = dirname(folder);
    if (parent === folder) {
      return undefined;
    }
    folder = parent;
  }
}

/** Checks a notebook against rows, or against its project's data. */
async function checkNotebook(
  path: string,
  dataPath: string | undefined,
  json: boolean
) {
  registerAllCharts();
  let result;
  let sourceProblems: ProjectProblem[] = [];
  if (dataPath) {
    const source = loadData(dataPath);
    if (!source) {
      return 66;
    }
    const { rows, geometryAssets } = source;
    result = compileNotebook(readFileSync(path, "utf8"), {
      rows,
      geometryAssets,
    });
  } else {
    const folder = projectFolderOf(dirname(path)) ?? dirname(path);
    const read = await readProjectFolder(nodeProjectFiles(folder));
    const inFolder = relative(folder, path).split("\\").join("/");
    const notebook = read.notebooks.find((item) => item.path === inFolder);
    if (!notebook) {
      console.error(
        `${path} is not a notebook in a project folder; pass --data.`
      );
      return 64;
    }
    result = notebook.result;
    // Unread data makes every field look unknown; say why first.
    sourceProblems = sourcesFirst(read, folder).first;
  }
  if (json) {
    console.log(
      JSON.stringify(
        {
          diagnostics: result.diagnostics,
          blocks: result.blocks,
          charts: result.charts,
          skippedCharts: result.skippedCharts,
          complete: result.complete,
          sourceProblems,
        },
        null,
        2
      )
    );
  } else {
    for (const item of sourceProblems) {
      console.log(formatProblem(item));
    }
    console.log(formatDslDiagnostics(result, path));
  }
  return result.complete ? 0 : result.charts.length ? 1 : 2;
}

/**
 * Puts `next` in the file while it still holds `text`: whole or not at all,
 * and never over a save made since the read.
 */
async function replaceText(file: string, text: string, next: string) {
  try {
    // The file a link names is the one to replace, not the link. The write
    // puts a new file in its place, which a read-only file wouldn't stop.
    const target = realpathSync(file);
    accessSync(target, constants.W_OK);
    await nodeProjectFiles(dirname(target)).write(
      basename(target),
      next,
      textVersion(text)
    );
    return 0;
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
}

function main(args: string[]): number | Promise<number> {
  const [command, ...rest] = args;
  const option = (name: string) => {
    const at = rest.indexOf(name);
    return at >= 0 ? rest[at + 1] : undefined;
  };
  const dataPath = option("--data");
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  if (command === "fmt") {
    const file = rest.find((item) => !item.startsWith("--"));
    if (!file) {
      console.error(USAGE);
      return 64;
    }
    const text = readFileSync(file, "utf8");
    const formatted = isNotebookPath(file)
      ? formatNotebook(text)
      : formatDsl(text);
    if (rest.includes("--write")) {
      return replaceText(file, text, formatted);
    }
    process.stdout.write(formatted);
    return 0;
  }
  if (command === "project") {
    const folder = rest.find((item) => !item.startsWith("--")) ?? ".";
    return checkProject(folder, rest.includes("--json"));
  }
  if (command === "reference") {
    const type = rest[0];
    if (!type) {
      console.log(DSL_REFERENCE);
      return 0;
    }
    try {
      console.log(reference({ topic: type }).text);
      return 0;
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      console.error(
        `${type} is not a chart type. Topics: project, notebook, composition, or a chart type.`
      );
      return 64;
    }
  }
  const notebookPath =
    command === "check"
      ? rest.find(
          (item, index) =>
            isNotebookPath(item) && !rest[index - 1]?.startsWith("--")
        )
      : undefined;
  if (notebookPath) {
    return checkNotebook(notebookPath, dataPath, rest.includes("--json"));
  }
  if ((command !== "check" && command !== "fields") || !dataPath) {
    console.error(USAGE);
    return 64;
  }
  const source = loadData(dataPath);
  if (!source) {
    return 66;
  }
  const { rows, geometryAssets } = source;
  if (command === "fields") {
    for (const field of describeDslSource(rows)) {
      console.log(
        `${field.name}\t${field.type}\t${field.missing} missing\t${field.sample}`
      );
    }
    return 0;
  }
  const docPath = rest.find(
    (item, index) =>
      !item.startsWith("--") && !rest[index - 1]?.startsWith("--")
  );
  if (!docPath) {
    console.error(USAGE);
    return 64;
  }
  registerAllCharts();
  const result = compileViews(readFileSync(docPath, "utf8"), {
    rows,
    geometryAssets,
  });
  if (rest.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatDslDiagnostics(result, docPath));
  }
  return result.complete ? 0 : result.charts.length ? 1 : 2;
}

void Promise.resolve(main(process.argv.slice(2))).then((code) => {
  process.exitCode = code;
});
