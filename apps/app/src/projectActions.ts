/**
 * What a person can create in a project, as file changes. Each returns the
 * analysis to show next; the app then reads the folder again.
 */
import {
  addConnectionText,
  addDatabaseSourceText,
  addSourceText,
  analysisFileText,
  analysisPathFor,
  appendProjectText,
  HIDDEN_PROJECT_FILE,
  labelFromId,
  newAnalysisText,
  PROJECT_FILE,
  ProjectFileError,
  projectFileText,
  readProjectFolder,
  removeMoved,
  sourceIdForFile,
  textVersion,
  type AnalysisProject,
  type AnalysisView,
  type ConnectionDefinition,
  type DatabaseSource,
  type ProjectFiles,
  type ProjectFolder,
} from "exploreda";

// The project's own text is never a new analysis's path, even before it
// exists: an analysis named after the project would replace it.
const takenPaths = (folder: ProjectFolder) => [
  ...folder.analyses.map((analysis) => analysis.path),
  PROJECT_FILE,
  ...(folder.projectPath ? [folder.projectPath] : []),
];

/**
 * Writes a new file under the first free name `pathFor` gives and returns
 * its path. The folder list can be old, so the write only makes a file: when
 * another program made one under that name first, the next name is tried. A
 * file that already holds the same text is used as it is.
 */
async function writeFree(
  files: ProjectFiles,
  pathFor: (tried: string[]) => string,
  text: (path: string) => string
) {
  const tried: string[] = [];
  for (;;) {
    const path = pathFor(tried);
    try {
      await files.write(path, text(path), textVersion(undefined));
      return path;
    } catch (error) {
      if (!hasCode(error, "conflict")) throw error;
      tried.push(path);
    }
  }
}

/** Writes a new analysis under the next free name for `name`. */
const writeNew = (
  files: ProjectFiles,
  taken: string[],
  name: string,
  text: (path: string) => string
) =>
  writeFree(
    files,
    (tried) => analysisPathFor(name, [...taken, ...tried]),
    text
  );

/**
 * Changes the project text. `change` gets the text as it is now, undefined
 * when there is none yet. When another tab or program saves in between,
 * `change` runs again on that text, so neither change is lost.
 */
async function changeProjectText(
  files: ProjectFiles,
  folder: ProjectFolder,
  layout: "visible" | "hidden",
  change: (text: string | undefined) => string | Promise<string>
) {
  const path =
    folder.projectPath ??
    (layout === "hidden" ? HIDDEN_PROJECT_FILE : PROJECT_FILE);
  let exists = folder.projectPath !== undefined;
  for (;;) {
    const text = await files.read(path).catch((error: unknown) => {
      // The first change makes the text. One that was here and is gone now
      // was moved or removed, and isn't made again from nothing.
      if (!exists && hasCode(error, "missing")) return undefined;
      throw error;
    });
    // Outside the try: a conflict that `change` throws refuses the change.
    const next = await change(text);
    try {
      await files.write(path, next, textVersion(text));
      return;
    } catch (error) {
      if (!hasCode(error, "conflict")) throw error;
      exists = true;
    }
  }
}

const hasCode = (error: unknown, code: ProjectFileError["code"]) =>
  (error as Partial<ProjectFileError>).code === code;

/** The IDs project text declares, as in `source @orders …`. */
const declaredIds = (text: string | undefined, kind: "source" | "connection") =>
  [...(text ?? "").matchAll(new RegExp(`^${kind} @(\\S+)`, "gm"))].map(
    (match) => match[1]!
  );

/** Refuses an ID that another tab or program took since the page read it. */
function mustBeFree(
  text: string | undefined,
  kind: "source" | "connection",
  id: string
) {
  if (declaredIds(text, kind).includes(id)) {
    throw new Error(`The project already has a ${kind} named ${id}.`);
  }
}

/**
 * Charts a data file: the project text gains a one-line source for it (the
 * first one creates the project text), and a new analysis charts it.
 */
export async function chartDataFile(
  files: ProjectFiles,
  folder: ProjectFolder,
  {
    dataPath,
    projectName,
    layout,
  }: { dataPath: string; projectName: string; layout: "visible" | "hidden" }
) {
  let sourceId = "";
  await changeProjectText(files, folder, layout, (text) => {
    sourceId = sourceIdForFile(dataPath, [
      ...folder.project.sources.map((source) => source.id),
      ...declaredIds(text, "source"),
    ]);
    return addSourceText(text, {
      projectId: projectName,
      sourceId,
      path: dataPath,
    });
  });
  return writeNew(files, takenPaths(folder), sourceId, (path) =>
    newAnalysisText(sourceId, path, labelFromId(sourceId), { starter: true })
  );
}

/** Adds a connection to the project text; the first creates that text. */
export async function addConnection(
  files: ProjectFiles,
  folder: ProjectFolder,
  {
    connection,
    projectName,
    layout,
  }: {
    connection: ConnectionDefinition;
    projectName: string;
    layout: "visible" | "hidden";
  }
) {
  await changeProjectText(files, folder, layout, (text) => {
    mustBeFree(text, "connection", connection.id);
    return addConnectionText(text, { projectId: projectName, connection });
  });
}

/**
 * Adds sources that read a database, and a new analysis that charts `main`,
 * as charting a data file does. The other sources get no analysis of their
 * own; they are there to relate. Returns the analysis.
 */
export async function addDatabaseSources(
  files: ProjectFiles,
  folder: ProjectFolder,
  {
    sources,
    main,
    projectName,
    layout,
  }: {
    sources: { sourceId: string; database: DatabaseSource }[];
    main: string;
    projectName: string;
    layout: "visible" | "hidden";
  }
) {
  await changeProjectText(files, folder, layout, async (text) => {
    let next = text;
    for (const { sourceId, database } of sources) {
      // Before its query's file is made: another tab may have the ID.
      mustBeFree(next, "source", sourceId);
      const { sql, sqlFile } = database;
      next = addDatabaseSourceText(next, {
        projectId: projectName,
        sourceId,
        database:
          sql && sqlFile
            ? {
                ...database,
                // A file there with other text is someone's, or an old
                // query's. The source names the file that holds its own.
                sqlFile: await writeFree(
                  files,
                  (tried) =>
                    tried.length
                      ? sqlFile.replace(/\.sql$/, `-${tried.length + 1}.sql`)
                      : sqlFile,
                  () => `${sql}\n`
                ),
              }
            : database,
      });
    }
    return next!;
  });
  return writeNew(files, takenPaths(folder), main, (analysis) =>
    newAnalysisText(main, analysis, labelFromId(main), { starter: true })
  );
}

/** The lines that declare a source, or undefined when the text has none. */
function sourceLines(text: string, sourceId: string) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) =>
    new RegExp(`^source @${sourceId}(\\s|$)`).test(line)
  );
  if (start < 0) return undefined;
  let end = start;
  if (lines[start]!.trimEnd().endsWith("{")) {
    while (end < lines.length - 1 && lines[end]!.trim() !== "}") {
      end += 1;
    }
  }
  return { lines, start, end, text: lines.slice(start, end + 1).join("\n") };
}

/**
 * Removes a source from the project text, with the analysis adding it made
 * when that analysis is still untouched. Other analyses are kept. `shown` is
 * the project text the page shows: when the source's lines are no longer
 * the ones there, someone corrected them since, and nothing is removed.
 */
export async function removeSource(
  files: ProjectFiles,
  folder: ProjectFolder,
  sourceId: string,
  shown = folder.projectText
) {
  const path = folder.projectPath;
  if (!path) {
    return;
  }
  const seen = sourceLines(shown ?? "", sourceId)?.text;
  let found = false;
  await changeProjectText(files, folder, "visible", (text) => {
    const now = sourceLines(text!, sourceId);
    found = now !== undefined;
    if (!now) {
      return text!;
    }
    if (now.text !== seen) {
      throw new ProjectFileError(
        "conflict",
        path,
        `${path} changed on disk, so ${sourceId} wasn't removed.`
      );
    }
    const { lines, start, end } = now;
    // The blank line that set it apart goes with it.
    const first = start > 0 && !lines[start - 1]!.trim() ? start - 1 : start;
    lines.splice(first, end - first + 1);
    return lines.join("\n");
  });
  if (!found) {
    return;
  }
  for (const analysis of folder.analyses) {
    const starter = newAnalysisText(
      sourceId,
      analysis.path,
      labelFromId(sourceId),
      { starter: true }
    );
    if ((await files.read(analysis.path)) === starter) {
      await files
        .remove(analysis.path, textVersion(starter))
        .catch((error: unknown) => {
          // Someone just started to edit it, so it stays.
          if (!hasCode(error, "conflict")) throw error;
        });
    }
  }
}

/** A new analysis of one of the project's queries. */
export async function createAnalysis(
  files: ProjectFiles,
  folder: ProjectFolder,
  { name, queryId }: { name: string; queryId: string }
) {
  return writeNew(files, takenPaths(folder), name, (path) =>
    newAnalysisText(queryId, path, name.trim() || undefined)
  );
}

/**
 * A view a panel opened, such as a new query from a table: a new analysis
 * file for it, and the project text when the view brings a new query.
 */
export async function openView(
  files: ProjectFiles,
  folder: ProjectFolder,
  {
    view,
    name,
    project,
    context,
    layout,
  }: {
    view: AnalysisView;
    name: string;
    /** A new project to write first, such as one with the view's new query. */
    project?: AnalysisProject;
    /** The project as the page has it, before any new query. */
    context?: AnalysisProject;
    layout: "visible" | "hidden";
  }
) {
  if (project) {
    const held = context ?? folder.project;
    /** `text`, which holds the project `from`, made to hold `to`. */
    const change = (
      text: string | undefined,
      at: ProjectFolder,
      from: AnalysisProject,
      to: AnalysisProject
    ) => {
      const next = projectFileText(at, to);
      return (
        (text && appendProjectText(text, projectFileText(at, from), next)) ||
        next
      );
    };
    await changeProjectText(files, folder, layout, async (text) => {
      if (text === folder.projectText) {
        return change(text, folder, folder.project, project);
      }
      if (text === projectFileText(folder, held)) {
        return change(text, folder, held, project);
      }
      // Another tab or program changed the text: only what the view brings
      // goes into it.
      const now = await readProjectFolder(files);
      const added = project.queries.filter(
        (query) => !held.queries.some((item) => item.id === query.id)
      );
      const clash = added.find((query) =>
        now.project.queries.some((item) => item.id === query.id)
      );
      if (clash) {
        throw new Error(`The project already has a query named ${clash.id}.`);
      }
      const gone = added
        .flatMap((query) => query.steps)
        .find(
          (step) =>
            "sourceId" in step &&
            !now.project.sources.some((item) => item.id === step.sourceId)
        );
      if (gone && "sourceId" in gone) {
        throw new Error(
          `The project no longer has a source named ${gone.sourceId}.`
        );
      }
      return change(text, now, now.project, {
        ...now.project,
        queries: [...now.project.queries, ...added],
      });
    });
  }
  return writeNew(files, takenPaths(folder), name, (path) =>
    view.settings
      ? analysisFileText(
          folder,
          path,
          [{ ...view, name, settings: view.settings }],
          project ?? context ?? folder.project,
          name
        )
      : newAnalysisText(view.queryId, path, name, { starter: true })
  );
}

/** Renames an analysis: its file and the name its text gives it. */
export async function renameAnalysis(
  files: ProjectFiles,
  folder: ProjectFolder,
  { path, name }: { path: string; name: string }
) {
  const others = takenPaths(folder).filter((item) => item !== path);
  const text = await files.read(path);
  const titled = /^dashboard .*$/m.test(text)
    ? text.replace(/^dashboard .*$/m, () => `dashboard ${JSON.stringify(name)}`)
    : `dashboard ${JSON.stringify(name)}\n${text}`;
  // A name that keeps the file's path changes its text only.
  if (analysisPathFor(name, others) === path) {
    await files.write(path, titled, textVersion(text));
    return path;
  }
  // The file's own path stays taken, so a second try can't pick it and
  // then be removed below.
  const next = await writeNew(files, takenPaths(folder), name, () => titled);
  await removeMoved(files, { path, text }, { path: next, text: titled });
  return next;
}
