import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  analysisFileText,
  exportAnalysisText,
  ExplorEdaNotebook,
  ExplorEdaProject,
  HIDDEN_PROJECT_FILE,
  PROJECT_FILE,
  projectFileText,
  proposeLinks,
  withoutLocalSources,
  withScaleEdits,
  sourceUsage,
  type AnalysisProject,
  type ForeignKey,
  type AnalysisView,
  type ExplorEdaProjectChange,
  type ExplorEdaProjectHandle,
  type ExplorEdaStateChange,
  type ProjectFolder,
  type SavedDataStructure,
} from "exploreda";
import { createAnalysisWorker } from "exploreda/analysis";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Redo2, Undo2 } from "lucide-react";
import { AddData } from "./AddData";
import type { FetchedRecord, ServerInfo, ThemePreference } from "./httpFiles";
import type { FolderSaver, SaveState } from "./saver";
import type { AddDatabaseActions } from "./AddDatabase";
import { visibleProblems, waitingFor } from "./databaseSources";
import { type ReadFailure, WaitingForData } from "./DatabaseSourceViews";
import { ProjectRail } from "./ProjectRail";
import { IconButton, Tip } from "./RailParts";
import {
  exploreView,
  liveNotebook,
  notebookViews,
  ownQuery,
  savedName,
  usedByText,
  type ExploreDraft,
} from "./explore";

/** What one undo step puts back. */
interface Step {
  project: AnalysisProject;
  views: Map<string, AnalysisView[]>;
  draft?: ExploreDraft;
}

const MAX_STEPS = 100;
const MOD_KEY =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? "⌘"
    : "Ctrl+";

/** A field that keeps its own Undo, such as a text input or the editor. */
const ownsUndo = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    Boolean(target.closest("input, textarea, select, [role='combobox']")));

/** A view's ID: its analysis file and its place in that file. */
const viewId = (path: string, index: number) => `${path}#${index}`;

function folderViews(folder: ProjectFolder): Map<string, AnalysisView[]> {
  return new Map(
    folder.analyses.map((analysis) => [
      analysis.path,
      analysis.result.views.map((view, index) => ({
        id: viewId(analysis.path, index),
        name: view.name,
        queryId: view.queryId,
        ...(view.bindings ? { bindings: view.bindings } : {}),
        settings: view.settings,
      })),
    ])
  );
}

const textViews = (views: AnalysisView[]) =>
  views.map((view) => ({
    name: view.name,
    queryId: view.queryId,
    ...(view.bindings ? { bindings: view.bindings } : {}),
    settings: view.settings ?? ({} as SavedDataStructure),
  }));

interface Lifted {
  /** The view as its file has it. */
  written: SavedDataStructure;
  /** The same view once the grid lifted its charts into empty rows. */
  shown: SavedDataStructure;
}

/**
 * Settings with each chart back where its file has it, unless someone moved
 * a chart since the grid lifted them. A new chart that would cover one of
 * them goes below.
 */
function asWritten(settings: SavedDataStructure, lifted?: Lifted) {
  if (!lifted) return settings;
  const { written, shown } = lifted;
  const placesIn = ({ charts }: SavedDataStructure) =>
    new Map(charts.map((chart) => [chart.id, chart.layout]));
  const [from, to] = [placesIn(shown), placesIn(written)];
  const moved = settings.charts.some(({ id, layout }) => {
    const at = from.get(id);
    return (
      at &&
      (["x", "y", "w", "h"] as const).some((key) => at[key] !== layout[key])
    );
  });
  if (
    moved ||
    settings.gridSettings.columnCount !== written.gridSettings.columnCount
  ) {
    return settings;
  }
  const places = [...to.values()];
  return {
    ...settings,
    charts: settings.charts.map((chart) => {
      const { x, y, w, h } = chart.layout;
      let layout = to.get(chart.id);
      if (!layout) {
        const covers = places.some(
          (at) =>
            x < at.x + at.w && at.x < x + w && y < at.y + at.h && at.y < y + h
        );
        const bottom = Math.max(...places.map((at) => at.y + at.h));
        layout = covers ? { ...chart.layout, y: bottom } : chart.layout;
        places.push(layout);
      }
      return { ...chart, layout };
    }),
  };
}

export interface ProjectActions {
  chartFile(dataPath: string): Promise<void>;
  createAnalysis(name: string, queryId: string): Promise<void>;
  /** A new analysis for a view a panel opened, with its new query if any. */
  openView(
    view: AnalysisView,
    name: string,
    project?: AnalysisProject,
    /** The project as the page has it, before any new query. */
    context?: AnalysisProject
  ): Promise<void>;
  renameAnalysis(path: string, name: string): Promise<void>;
  deleteAnalysis(path: string): Promise<void>;
  /** On a team server: add a data file from this computer or a URL. */
  upload?(file: File, path: string): Promise<void>;
  fetchUrl?(url: string): Promise<void>;
  refetch?(path: string): Promise<void>;
  /** Removes a database source that couldn't be read. */
  removeSource?(sourceId: string): Promise<void>;
  /** Reads database sources again; rejects with why one couldn't. */
  refreshSources?(sourceIds: string[]): Promise<void>;
  /** Checks a connection's password and keeps it outside the project. */
  saveSecret?(connectionId: string, secret: string): Promise<void>;
  /** Adding database sources from the app, where the server reads them. */
  database?: Omit<AddDatabaseActions, "saveSecret">;
  /** Foreign keys a connection declares, to draft relationships from. */
  foreignKeys?(connectionId: string): Promise<ForeignKey[]>;
}

/** What to show open when the workspace starts again after a reload. */
export interface OpenPanel {
  /** The add-database panel, on this connection. */
  addDatabase?: string;
}

export interface Selection {
  path?: string;
  index: number;
  /** A source explored on its own, in an unsaved view. */
  source?: string;
}

export function ProjectWorkspace({
  folder,
  info,
  saver,
  saveState,
  notice,
  readErrors = {},
  initialSelection,
  initialPanel,
  onSelect,
  notebookMemory,
  dismissedLinks,
  onDismissLink,
  exploreMemory,
  actions,
  theme,
  onThemeChange,
  readOnly = false,
  team,
  fetched = {},
}: {
  /** Where downloaded data files came from, by path. */
  fetched?: Record<string, FetchedRecord>;
  actions: ProjectActions;
  /** Viewing only: no saving, creating, renaming, or deleting. */
  readOnly?: boolean;
  team?: ReactNode;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  folder: ProjectFolder;
  info: ServerInfo;
  saver: FolderSaver;
  saveState: SaveState;
  notice?: string;
  /** Each source's last failed read, by source ID. */
  readErrors?: Record<string, ReadFailure>;
  initialSelection?: Selection;
  initialPanel?: OpenPanel;
  onSelect: (selection: Selection) => void;
  /** A notebook's last working block text, kept by the host across reloads. */
  notebookMemory?: (path: string) => { current: Record<number, string> };
  /** Drafted links the user dismissed, kept by the host across reloads. */
  dismissedLinks?: ReadonlySet<string>;
  onDismissLink?: (id: string) => void;
  /** The explored source's unsaved edits, kept by the host across reloads. */
  exploreMemory?: { current?: ExploreDraft };
}) {
  const [project, setProject] = useState<AnalysisProject>(folder.project);
  const [views, setViews] = useState(() => folderViews(folder));
  const [addingDatabase, setAddingDatabase] = useState(
    initialPanel?.addDatabase !== undefined
  );
  const [selected, setSelectedState] = useState<Selection>(() =>
    (initialSelection?.path &&
      [...folder.analyses, ...folder.notebooks].some(
        (item) => item.path === initialSelection.path
      )) ||
    (initialSelection?.source &&
      folder.project.sources.some(
        (item) => item.id === initialSelection.source
      ))
      ? initialSelection!
      : {
          path: folder.analyses[0]?.path ?? folder.notebooks[0]?.path,
          index: 0,
        }
  );
  const notebook = folder.notebooks.find((item) => item.path === selected.path);
  // Notebook text as the app holds it, with chart edits written back.
  const [notebookTexts, setNotebookTexts] = useState(
    () => new Map(folder.notebooks.map((item) => [item.path, item.text]))
  );
  // The explored source's charts, filters, and inputs, until it is saved or
  // left. The host keeps them while the folder reloads under it.
  const [draft, setDraftState] = useState<ExploreDraft | undefined>(() => {
    const kept = exploreMemory?.current;
    // A draft made for a query, or for fields, that have since changed on
    // disk starts over: a renamed column leaves the query's text as it was.
    return kept &&
      kept.source === selected.source &&
      kept.query === ownQuery(folder.project, kept.source)
      ? kept
      : undefined;
  });
  useEffect(() => {
    // A draft the reload set aside stays set aside, even if its query
    // comes back as it was.
    if (exploreMemory && exploreMemory.current !== draft) {
      exploreMemory.current = draft;
    }
    // The explored source is gone after a reload: the fallback is selected
    // now, and the source's draft goes with it.
    if (
      initialSelection?.source &&
      selected.source !== initialSelection.source
    ) {
      if (exploreMemory) exploreMemory.current = undefined;
      onSelect(selected);
    }
    // Once, for the selection this workspace opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setDraft = (next: ExploreDraft | undefined) => {
    setDraftState(next);
    if (exploreMemory) exploreMemory.current = next;
  };
  const setSelected = (next: Selection) => {
    if (next.source !== selected.source) {
      setDraft(undefined);
      // The left source's draft is gone, so steps that only changed it
      // would undo nothing. Steps that changed the project stay.
      // Neighbors left with the same project and views collapse to one.
      const kept = (steps: Step[]) =>
        steps
          .filter(
            (step, index) =>
              (step.project !== project || step.views !== views) &&
              (step.project !== steps[index + 1]?.project ||
                step.views !== steps[index + 1]?.views)
          )
          .map((step) => ({ ...step, draft: undefined }));
      setPast(kept);
      setFuture(kept);
    }
    setSelectedState(next);
    onSelect(next);
  };

  const names = useMemo(
    () =>
      new Map(
        folder.analyses.map((analysis) => [analysis.path, analysis.result.name])
      ),
    [folder]
  );

  // Where project text goes; a folder without it gets it on the first
  // definition edit, such as a calculation on a source's own query.
  const projectPath =
    folder.projectPath ??
    (folder.layout === "hidden" ? HIDDEN_PROJECT_FILE : PROJECT_FILE);

  // Where the file has each view's charts, and where the grid lifted them to.
  const lifted = useRef(new Map<string, Lifted>());

  /** A file's views as its text places their charts. */
  const writtenViews = (path: string, views: Map<string, AnalysisView[]>) =>
    textViews(
      (views.get(path) ?? []).map((item) => ({
        ...item,
        settings:
          item.settings &&
          asWritten(item.settings, lifted.current.get(item.id)),
      }))
    );

  /** The text each file would hold for the project and views as they are. */
  const fileText = (
    path: string,
    state: { project: AnalysisProject; views: Map<string, AnalysisView[]> }
  ) =>
    path === projectPath
      ? projectFileText(folder, state.project)
      : analysisFileText(
          folder,
          path,
          writtenViews(path, state.views),
          state.project,
          names.get(path)
        );

  // What the folder holds now, in the form a save would write it. A file
  // is written only when an edit changes that text.
  useEffect(() => {
    const initial = { project: folder.project, views: folderViews(folder) };
    saver.startOver();
    for (const analysis of folder.analyses) {
      saver.known(
        analysis.path,
        fileText(analysis.path, initial),
        analysis.text
      );
    }
    // Missing project text that would say nothing new stays unwritten.
    saver.known(
      projectPath,
      fileText(projectPath, initial),
      folder.projectText
    );
    for (const item of folder.notebooks) {
      saver.known(item.path, item.text, item.text);
    }
    // The saver and folder are fixed for this workspace's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What each saved file has no text for, or skips when it opens again.
  const [leftOut, setLeftOut] = useState(new Map<string, string[]>());
  const unchecked = useRef(new Set<string>());

  const dirty = useRef(new Set<string>());
  const workspace = useRef<ExplorEdaProjectHandle>(null);
  useEffect(() => {
    for (const path of dirty.current) {
      saver.queue(path, fileText(path, { project, views }));
      if (path !== projectPath) unchecked.current.add(path);
    }
    dirty.current.clear();
    // fileText reads only folder and names, which don't change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, views, saver]);

  useEffect(() => {
    if (saveState.status !== "saved" || !unchecked.current.size) return;
    const found = [...unchecked.current].map((path) => {
      const read = folder.analyses.find((item) => item.path === path);
      const saved = withScaleEdits(
        writtenViews(path, views),
        read?.result.views ?? []
      );
      const { omitted } = exportAnalysisText(saved, {
        project,
        tables: folder.tables,
        name: names.get(path),
      });
      return [path, omitted] as const;
    });
    unchecked.current.clear();
    setLeftOut((previous) => new Map([...previous, ...found]));
    // Once for each finished save, for the views it wrote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveState]);

  // Session undo. Each project or chart change is one step, and an undo
  // saves like any edit. A reload from disk remounts this workspace, so a
  // step never puts back state from before the reload.
  const [past, setPast] = useState<Step[]>([]);
  const [future, setFuture] = useState<Step[]>([]);
  const stepOpen = useRef(false);
  const checkpoint = () => {
    // What one action reports, such as a project change and then its
    // settings, is one step.
    if (stepOpen.current) return;
    stepOpen.current = true;
    queueMicrotask(() => {
      stepOpen.current = false;
    });
    setPast((previous) => [
      ...previous.slice(1 - MAX_STEPS),
      { project, views, draft },
    ]);
    setFuture([]);
  };
  const restore = (step: Step) => {
    // Only files the step changes are written, so an undo never rewrites a
    // file it didn't touch, such as one that just changed on disk.
    const now = { project, views };
    for (const path of new Set([projectPath, ...step.views.keys()])) {
      if (fileText(path, now) !== fileText(path, step)) dirty.current.add(path);
    }
    setProject(step.project);
    setViews(step.views);
    if (selected.source) {
      setDraft(step.draft?.source === selected.source ? step.draft : undefined);
    }
  };
  const undo = () => {
    const step = past.at(-1);
    if (!step) return;
    setPast(past.slice(0, -1));
    setFuture([...future, { project, views, draft }]);
    restore(step);
  };
  const redo = () => {
    const step = future.at(-1);
    if (!step) return;
    setFuture(future.slice(0, -1));
    setPast([...past, { project, views, draft }]);
    restore(step);
  };
  const canUndo = !readOnly && !notebook && past.length > 0;
  const canRedo = !readOnly && !notebook && future.length > 0;
  // Undo and Redo follow the platform keys unless a field owns them.
  const shortcut = useRef({ undo, redo, canUndo, canRedo });
  shortcut.current = { undo, redo, canUndo, canRedo };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const isRedo = (key === "z" && event.shiftKey) || key === "y";
      const isUndo = key === "z" && !event.shiftKey;
      if (!isUndo && !isRedo) return;
      if (
        event.defaultPrevented ||
        ownsUndo(event.target) ||
        document.querySelector("[role='dialog'], [role='alertdialog']")
      ) {
        return;
      }
      const current = shortcut.current;
      if (isUndo ? !current.canUndo : !current.canRedo) return;
      event.preventDefault();
      if (isUndo) current.undo();
      else current.redo();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const analysisViews =
    selected.path && !notebook ? (views.get(selected.path) ?? []) : [];
  const explored = useMemo(
    () =>
      selected.source
        ? exploreView(project, folder.tables, selected.source)
        : undefined,
    [selected.source, project, folder.tables]
  );
  const exploring = Boolean(selected.source && explored);
  const view = explored
    ? {
        ...explored,
        ...draft?.view,
        id: explored.id,
        name: explored.name,
        queryId: explored.queryId,
      }
    : (analysisViews[selected.index] ?? analysisViews[0]);
  // A notebook edited here reads as its text is now, not as loaded: the
  // page draws these rows, and "Used by" counts these queries. A block with a
  // problem counts as the last valid text the page still draws.
  const notebooks = useMemo(
    () =>
      new Map(
        folder.notebooks.map((item) => [
          item.path,
          liveNotebook(item, notebookTexts.get(item.path) ?? item.text, {
            folder,
            project,
            lastValid: notebookMemory?.(item.path).current,
          }),
        ])
      ),
    // The memory is a ref the notebook fills as it draws; a text change is
    // what makes it matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [folder, notebookTexts, project]
  );
  // Notebooks read queries too, so checks before removing one count them.
  const allViews = useMemo(
    () => [
      ...[...views.values()].flat(),
      ...[...notebooks].flatMap(([path, result]) =>
        notebookViews(path, result)
      ),
    ],
    [views, notebooks]
  );

  // Each source's analyses and notebooks, by the files' names, as the
  // Schema diagram traces them.
  const usedBy = useMemo(() => {
    const fileName = (path: string) =>
      names.get(path) ??
      folder.notebooks.find((item) => item.path === path)?.result.settings
        .metadata.name ??
      path;
    const usage = sourceUsage(project, folder.tables, allViews);
    return Object.fromEntries(
      [...usage].map(([sourceId, viewIds]) => [
        sourceId,
        [
          ...new Set(
            viewIds.map((id) => fileName(id.slice(0, id.lastIndexOf("#"))))
          ),
        ],
      ])
    );
  }, [project, folder, allViews, names]);

  const updateView = (id: string, change: Partial<AnalysisView>) => {
    const path = id.slice(0, id.lastIndexOf("#"));
    dirty.current.add(path);
    setViews((previous) => {
      const next = new Map(previous);
      const list = next.get(path);
      if (list) {
        next.set(
          path,
          list.map((item) => (item.id === id ? { ...item, ...change } : item))
        );
      }
      return next;
    });
  };

  const onProjectChange = ({
    project: next,
    view: changed,
  }: ExplorEdaProjectChange) => {
    // Inspecting a query step changes only what the file doesn't keep; that
    // is not an edit.
    const kept = ({ inspection: _inspection, ...rest }: AnalysisView) =>
      JSON.stringify(rest);
    if (
      JSON.stringify(next) !== JSON.stringify(project) ||
      !view ||
      kept(changed) !== kept(view)
    ) {
      checkpoint();
    }
    dirty.current.add(projectPath);
    // An analysis that brings its own source writes it in its own file.
    for (const path of new Set(Object.values(folder.localSources))) {
      dirty.current.add(path);
    }
    if (exploring && selected.source) {
      // The explorer stays on the source's own query. When that query's
      // steps change, its charts start again from the new fields.
      const query = ownQuery(next, selected.source);
      const { id: _id, name: _name, queryId: _queryId, ...kept } = changed;
      setDraft(
        query === ownQuery(project, selected.source)
          ? { source: selected.source, query, view: kept }
          : undefined
      );
    } else {
      updateView(changed.id, changed);
    }
    setProject(next);
  };
  const onStateChange = (
    settings: SavedDataStructure,
    change: ExplorEdaStateChange
  ) => {
    // The grid lifts charts into empty rows of any layout it is given: on
    // open, after an undo, and when a narrow window widens. That is not an
    // edit, so it is no undo step and it writes no file.
    if (change.cause === "layout") {
      if (view?.settings) {
        const written = asWritten(view.settings, lifted.current.get(view.id));
        lifted.current.set(view.id, { written, shown: settings });
      }
      return;
    }
    // Settings the workspace reports back unchanged are not an edit.
    if (view && JSON.stringify(settings) === JSON.stringify(view.settings)) {
      return;
    }
    checkpoint();
    if (exploring && selected.source) {
      setDraft({
        source: selected.source,
        query: ownQuery(project, selected.source),
        view: { ...draft?.view, settings },
      });
    } else if (view) {
      updateView(view.id, { settings });
    }
  };

  const { upload, fetchUrl } = actions;
  const addData =
    upload && fetchUrl
      ? (onDone?: () => void) => (
          <AddData
            existing={folder.dataFiles}
            onUpload={upload}
            onFetch={fetchUrl}
            onDone={onDone}
          />
        )
      : undefined;

  const databaseIds = Object.keys(folder.databases);
  // Connections with two or more sources: the tables links are drafted for.
  const linkedConnections = [
    ...new Set(
      databaseIds
        .map((id) => folder.databases[id]!.connection)
        .filter((connection, index, all) => all.indexOf(connection) !== index)
    ),
  ];
  const [keys, setKeys] = useState<Record<string, ForeignKey[]>>({});
  const [dismissed, setDismissed] = useState(
    () => new Set(dismissedLinks ?? [])
  );
  useEffect(() => {
    if (readOnly) return;
    for (const connection of linkedConnections) {
      actions.foreignKeys?.(connection).then(
        (list) => setKeys((previous) => ({ ...previous, [connection]: list })),
        // Without declared keys, links are drafted from names alone.
        () => {}
      );
    }
    // Asked once per connection; the app caches the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedConnections.join("\u0000"), readOnly]);
  const proposals = useMemo(
    () =>
      readOnly
        ? []
        : proposeLinks({
            project: withoutLocalSources(project, folder.localSources),
            tables: folder.tables,
            databases: folder.databases,
            foreignKeys: keys,
            dismissed,
          }),
    [readOnly, project, folder, keys, dismissed]
  );
  const dismissLink = (id: string) => {
    setDismissed((previous) => new Set(previous).add(id));
    onDismissLink?.(id);
  };
  const canAddDatabase = !readOnly && Boolean(actions.database);
  const waiting = view ? waitingFor(folder, project, view.queryId) : [];

  const usedFiles = new Set(Object.values(folder.paths));
  const looseFiles = folder.dataFiles.filter((path) => !usedFiles.has(path));

  const source = explored
    ? project.sources.find((item) => item.id === explored.queryId)
    : undefined;
  const saveExplored = () => {
    if (!view || !source) return;
    // The inputs and charts on screen, from one finished query result: an
    // input that still runs isn't drawn yet, so it isn't saved either.
    const shown = workspace.current?.getShown?.() ?? view;
    const name = savedName(source.name, names.values());
    // Written against the project as it is now; the project's own text
    // saves through the saver, as any edit does.
    void actions.openView(
      { ...view, bindings: shown.bindings, settings: shown.settings },
      name,
      undefined,
      project
    );
  };
  const exploreHead = source && (
    <div className="app-explore-head">
      <h2>{source.name}</h2>
      <span className="app-muted">
        {plural(folder.tables[source.id]?.length ?? 0, "row")}
        {folder.paths[source.id] ? ` · ${folder.paths[source.id]}` : ""}
        {` · ${usedByText(usedBy[source.id])}`}
      </span>
    </div>
  );
  const exploreActions = source && !readOnly && (
    <button
      type="button"
      className="app-button app-button-sm app-button-primary"
      onClick={saveExplored}
    >
      Save as analysis
    </button>
  );

  const undoButtons = !readOnly && (
    <Tooltip.Provider delayDuration={140} skipDelayDuration={150}>
      <div className="app-undo">
        <Tip side="bottom" content={`Undo (${MOD_KEY}Z)`}>
          <IconButton label="Undo" disabled={!canUndo} onClick={undo}>
            <Undo2 aria-hidden="true" />
          </IconButton>
        </Tip>
        <Tip side="bottom" content={`Redo (${MOD_KEY}Shift+Z)`}>
          <IconButton label="Redo" disabled={!canRedo} onClick={redo}>
            <Redo2 aria-hidden="true" />
          </IconButton>
        </Tip>
      </div>
    </Tooltip.Provider>
  );

  const tabs = (
    <div className="app-tabs" role="tablist" aria-label="Views">
      {analysisViews.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={item.id === view?.id}
          className="app-tab"
          onClick={() => setSelected({ path: selected.path, index })}
        >
          {item.name}
        </button>
      ))}
    </div>
  );

  return (
    <div className="app">
      <ProjectRail
        folder={folder}
        project={project}
        info={info}
        team={team}
        readOnly={readOnly}
        saveState={saveState}
        leftOut={leftOut}
        notice={notice}
        readErrors={readErrors}
        fetched={fetched}
        actions={actions}
        theme={theme}
        onThemeChange={onThemeChange}
        selected={selected}
        onSelect={setSelected}
        addingDatabase={addingDatabase}
        onAddingDatabase={setAddingDatabase}
        initialConnection={initialPanel?.addDatabase || undefined}
        problems={visibleProblems(folder, project, notebooks)}
        suggestedLinks={proposals.length}
        usedBy={usedBy}
        onOpenSchema={
          project.sources.length > 1 && view && !notebook
            ? (viewId?: string) =>
                workspace.current?.openSchema?.(viewId ? { viewId } : undefined)
            : undefined
        }
      />

      <main className="app-main">
        {notebook ? (
          <ExplorEdaNotebook
            key={notebook.path}
            text={notebookTexts.get(notebook.path) ?? notebook.text}
            data={(notebooks.get(notebook.path) ?? notebook.result).rows}
            queries={
              (notebooks.get(notebook.path) ?? notebook.result).queryRows
            }
            fields={(notebooks.get(notebook.path) ?? notebook.result).fields}
            queryFields={
              (notebooks.get(notebook.path) ?? notebook.result).queryFields
            }
            problems={
              (notebooks.get(notebook.path) ?? notebook.result).queryProblems
            }
            name={notebook.result.settings.metadata.name}
            lastValid={notebookMemory?.(notebook.path)}
            onTextChange={
              readOnly
                ? undefined
                : (next) => {
                    setNotebookTexts((previous) =>
                      new Map(previous).set(notebook.path, next)
                    );
                    saver.queue(notebook.path, next);
                  }
            }
          />
        ) : view && waiting.length ? (
          <WaitingForData
            analysis={
              source?.name ?? names.get(selected.path ?? "") ?? view.name
            }
            sourceIds={waiting}
            connections={[
              ...new Set(waiting.map((id) => folder.databases[id]!.connection)),
            ]}
            lastError={waiting.map((id) => readErrors[id]).find(Boolean)}
            onRead={readOnly ? undefined : actions.refreshSources}
            onSaveSecret={readOnly ? undefined : actions.saveSecret}
          />
        ) : view ? (
          <ExplorEdaProject
            ref={workspace}
            key={view.id}
            project={project}
            tables={folder.tables}
            view={view}
            views={allViews}
            onProjectChange={onProjectChange}
            onStateChange={onStateChange}
            fixedQuery={exploring}
            onOpenView={
              readOnly
                ? undefined
                : (next, name, nextProject) =>
                    void actions.openView(next, name, nextProject, project)
            }
            onAddSource={
              canAddDatabase ? () => setAddingDatabase(true) : undefined
            }
            linkProposals={proposals}
            onDismissLinkProposal={dismissLink}
            createWorker={createAnalysisWorker}
            toolbarStart={exploreHead || tabs}
            toolbarEnd={
              undoButtons || exploreActions ? (
                <>
                  {undoButtons}
                  {exploreActions}
                </>
              ) : undefined
            }
          />
        ) : (
          <FirstRun
            addData={addData}
            readOnly={readOnly}
            dataFiles={looseFiles}
            onChart={(path) => void actions.chartFile(path)}
            onAddDatabase={
              canAddDatabase ? () => setAddingDatabase(true) : undefined
            }
          />
        )}
      </main>
    </div>
  );
}

const plural = (count: number, word: string) =>
  `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

function FirstRun({
  dataFiles,
  onChart,
  readOnly,
  addData,
  onAddDatabase,
}: {
  dataFiles: string[];
  onChart: (path: string) => void;
  readOnly: boolean;
  addData?: () => ReactNode;
  onAddDatabase?: () => void;
}) {
  if (readOnly) {
    return (
      <div className="app-message">
        <h2>No analyses yet</h2>
        <p>An author of this project hasn't made one yet.</p>
      </div>
    );
  }
  if (!dataFiles.length && addData) {
    return (
      <div className="app-message">
        <h2>Add data to start</h2>
        <p>
          Add a CSV or JSON file to this project. Then chart it to start an
          analysis.
        </p>
        {addData()}
      </div>
    );
  }
  if (!dataFiles.length) {
    return (
      <div className="app-message">
        <h2>Add data to start</h2>
        <p>
          Put a CSV or JSON file in this folder. It shows up here as soon as
          it's saved, ready to chart.
        </p>
        {onAddDatabase && (
          <>
            <p>Or read a table or a query from a database.</p>
            <button
              type="button"
              className="app-button app-button-primary"
              onClick={onAddDatabase}
            >
              Add a database
            </button>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="app-message">
      <h2>Chart a data file to start</h2>
      <p>
        {addData
          ? "Charting a file adds it to the project and creates an analysis."
          : "Charting a file adds it to the project and creates an analysis. Both are text files in this folder, ready to commit."}
      </p>
      <ul className="app-start-list">
        {dataFiles.map((path) => (
          <li key={path}>
            <code>{path}</code>
            <button
              type="button"
              className="app-button app-button-primary"
              aria-label={`Chart ${path}`}
              onClick={() => onChart(path)}
            >
              Chart
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
