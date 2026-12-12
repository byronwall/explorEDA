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
  HIDDEN_PROJECT_FILE,
  labelFromId,
  newAnalysisText,
  PROJECT_FILE,
  projectFileText,
  sourceIdForFile,
  textVersion,
  type AnalysisProject,
  type AnalysisView,
  type ConnectionDefinition,
  type DatabaseSource,
  type ProjectFileError,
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
 * Writes a new analysis under the next free name for `name` and returns its
 * path. The folder list can be old, so the write only makes a file: when
 * another program made one under that name first, the next name is tried.
 */
async function writeNew(
  files: ProjectFiles,
  taken: string[],
  name: string,
  text: (path: string) => string
) {
  const tried = [...taken];
  for (;;) {
    const path = analysisPathFor(name, tried);
    try {
      await files.write(path, text(path), textVersion(undefined));
      return path;
    } catch (error) {
      if ((error as Partial<ProjectFileError>).code !== "conflict") {
        throw error;
      }
      tried.push(path);
    }
  }
}

/** The project text's path, and its text when it exists yet. */
async function projectText(
  files: ProjectFiles,
  folder: ProjectFolder,
  layout: "visible" | "hidden"
) {
  const path =
    folder.projectPath ??
    (layout === "hidden" ? HIDDEN_PROJECT_FILE : PROJECT_FILE);
  const text = folder.projectPath
    ? await files.read(folder.projectPath)
    : undefined;
  return { path, text };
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
  const sourceId = sourceIdForFile(
    dataPath,
    folder.project.sources.map((source) => source.id)
  );
  const { path: projectPath, text: existing } = await projectText(
    files,
    folder,
    layout
  );
  await files.write(
    projectPath,
    addSourceText(existing, {
      projectId: projectName,
      sourceId,
      path: dataPath,
    })
  );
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
  const { path, text } = await projectText(files, folder, layout);
  await files.write(
    path,
    addConnectionText(text, { projectId: projectName, connection })
  );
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
  const { path, text } = await projectText(files, folder, layout);
  let next = text;
  for (const { sourceId, database } of sources) {
    next = addDatabaseSourceText(next, {
      projectId: projectName,
      sourceId,
      database,
    });
  }
  await files.write(path, next!);
  return writeNew(files, takenPaths(folder), main, (analysis) =>
    newAnalysisText(main, analysis, labelFromId(main), { starter: true })
  );
}

/**
 * Removes a source from the project text, with the analysis adding it made
 * when that analysis is still untouched. Other analyses are kept.
 */
export async function removeSource(
  files: ProjectFiles,
  folder: ProjectFolder,
  sourceId: string
) {
  if (!folder.projectPath) {
    return;
  }
  const lines = (await files.read(folder.projectPath)).split("\n");
  const start = lines.findIndex((line) =>
    new RegExp(`^source @${sourceId}(\\s|$)`).test(line)
  );
  if (start < 0) {
    return;
  }
  let end = start;
  if (lines[start]!.trimEnd().endsWith("{")) {
    while (end < lines.length - 1 && lines[end]!.trim() !== "}") {
      end += 1;
    }
  }
  // The blank line that set it apart goes with it.
  const first = start > 0 && !lines[start - 1]!.trim() ? start - 1 : start;
  lines.splice(first, end - first + 1);
  await files.write(folder.projectPath, lines.join("\n"));
  for (const analysis of folder.analyses) {
    const starter = newAnalysisText(
      sourceId,
      analysis.path,
      labelFromId(sourceId),
      { starter: true }
    );
    if ((await files.read(analysis.path)) === starter) {
      await files.remove(analysis.path);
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
    /** The project to write the view against, leaving the project text be. */
    context?: AnalysisProject;
    layout: "visible" | "hidden";
  }
) {
  if (project) {
    const { path } = await projectText(files, folder, layout);
    await files.write(path, projectFileText(folder, project));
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
    ? text.replace(/^dashboard .*$/m, `dashboard ${JSON.stringify(name)}`)
    : `dashboard ${JSON.stringify(name)}\n${text}`;
  // A name that keeps the file's path changes its text only.
  if (analysisPathFor(name, others) === path) {
    await files.write(path, titled);
    return path;
  }
  // The file's own path stays taken, so a second try can't pick it and
  // then be removed below.
  const next = await writeNew(files, takenPaths(folder), name, () => titled);
  await files.remove(path);
  return next;
}
