import type { ExploreDraft } from "./explore";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  isDatabaseFile,
  isDataFile,
  isNotebookPath,
  isSnapshotPath,
  readProjectFolder,
  reportOpenEdits,
  snapshotPath,
  textVersion,
  type DatabaseSource,
  type ForeignKey,
  type ProjectFileError,
  type ProjectFolder,
} from "exploreda";
import type {
  AppFiles,
  FetchedRecord,
  ServerInfo,
  ThemePreference,
} from "./httpFiles";
import {
  addConnection,
  addDatabaseSources,
  chartDataFile,
  createAnalysis,
  openView,
  removeSource,
  renameAnalysis,
  replaceDatabaseSource,
} from "./projectActions";
import {
  readErrorText,
  readFailure,
  type ReadFailure,
} from "./DatabaseSourceViews";
import {
  ProjectWorkspace,
  type OpenPanel,
  type ProjectActions,
  type Selection,
} from "./ProjectWorkspace";
import { ReadWatchContext } from "./readProgress";
import { FolderSaver, SaveFailed, type SaveState } from "./saver";

type Loaded =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | {
      status: "ready";
      folder: ProjectFolder;
      /** Where downloaded data files came from, by path. */
      fetched: Record<string, FetchedRecord>;
      info: ServerInfo;
      /** Counts reloads, so the workspace starts over from the new files. */
      generation: number;
      notice?: string;
      /** Keeps the notice up until the folder is read. */
      unread?: boolean;
      /** A panel to show open after this reload. */
      panel?: OpenPanel;
    };

/** Files whose change alters the project: text, notebooks, and data. */
const affectsProject = (path: string) =>
  path.toLowerCase().endsWith(".eda") ||
  isNotebookPath(path) ||
  isDataFile(path);

/** The source a snapshot file belongs to. */
const snapshotSource = (path: string) =>
  decodeURIComponent(
    path
      .split("/")
      .at(-1)!
      .replace(/\.json$/, "")
  );

export function describeChange(
  paths: string[],
  by?: string,
  /** What came of it, when the project didn't reload. */
  outcome = ", so the project reloaded."
) {
  if (paths.every(isSnapshotPath)) {
    const sources = paths.map(snapshotSource).join(", ");
    return by
      ? `${by} refreshed ${sources}${outcome}`
      : `${sources} ${paths.length === 1 ? "was" : "were"} read again from the database${outcome}`;
  }
  const [first, ...rest] = paths;
  const files = rest.length
    ? `${first} and ${rest.length} other file${rest.length === 1 ? "" : "s"}`
    : first;
  return by
    ? `${by} changed ${files}${outcome}`
    : `${files} changed on disk${outcome}`;
}

/** Says that edits to changed files are dropped, when a page edits any. */
function unsaved(paths: string[]) {
  const edited = paths.filter(
    (path) => !isDataFile(path) && !isSnapshotPath(path)
  );
  return edited.length
    ? ` Edits here to ${edited.length === 1 ? edited[0] : "those files"} aren't saved.`
    : "";
}

/** Outside changes the page can't show until its edits are saved. */
interface Waiting {
  paths: string[];
  by?: string;
}
const waitingNotice = ({ paths, by }: Waiting) =>
  `${describeChange(paths, by, ".")} The project reloads once your other edits are saved.${unsaved(paths)}`;

/** What a refresh read, in a sentence. */
export function describeReads(
  read: { sourceId: string; rows: number; connection: string }[]
) {
  const rows = (count: number) =>
    `${count.toLocaleString()} row${count === 1 ? "" : "s"}`;
  if (read.length === 1) {
    const [only] = read;
    return `Read ${rows(only!.rows)} into ${only!.sourceId} from ${only!.connection}.`;
  }
  const total = read.reduce((sum, item) => sum + item.rows, 0);
  return `Read ${rows(total)} into ${read.map((item) => item.sourceId).join(", ")}.`;
}

/** Light or dark follows the preference, or the system when it says so. */
function applyTheme(theme: ThemePreference) {
  const dark =
    theme === "dark" ||
    (theme === "system" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", Boolean(dark));
}

/** For a read's rejection: undefined when there is no such file. */
const orMissing = (error: unknown) => {
  if ((error as Partial<ProjectFileError>).code === "missing") return undefined;
  throw error;
};

/** The files a page was drawn from. */
interface Shown {
  /** Each file the folder held. */
  listed: Set<string>;
  /** Each file's version, and when the page began to read it. */
  reads: Map<string, { at: number; version?: string }>;
}

/** The folder, and on a team server the record of downloaded files. */
async function readAll(files: AppFiles, now: () => number) {
  const shown: Shown = { listed: new Set(), reads: new Map() };
  const noted: AppFiles = {
    ...files,
    async list() {
      const paths = await files.list();
      shown.listed = new Set(paths);
      return paths;
    },
    async read(path) {
      const read: { at: number; version?: string } = { at: now() };
      shown.reads.set(path, read);
      try {
        const text = await files.read(path);
        read.version = textVersion(text);
        return text;
      } catch (error) {
        orMissing(error);
        read.version = textVersion(undefined);
        throw error;
      }
    },
  };
  const [folder, fetched] = await Promise.all([
    readProjectFolder(noted),
    files.intake?.fetched() ?? Promise.resolve({}),
  ]);
  return { folder, fetched, shown };
}

export function App({
  files,
  readOnly = false,
  team,
}: {
  files: AppFiles;
  /** Edits stay in the page and are never saved. */
  readOnly?: boolean;
  /** On a team server: the bar above the project, with sign-out. */
  team?: ReactNode;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [saveState, setSaveState] = useState<SaveState>({ status: "saved" });
  const [saver] = useState(
    () => new FolderSaver(files, setSaveState, undefined, readOnly)
  );
  const selection = useRef<Selection | undefined>(undefined);
  /** Snapshots this page asked for, which it reloads itself. */
  const ownSnapshots = useRef(new Map<string, number>());
  /** Each source's last failed read, shown beside it until a read works. */
  const readErrors = useRef(new Map<string, ReadFailure>());
  // A failed read redraws the page: the button that started it may be gone,
  // as when a project file changed and the workspace started over mid-read.
  const [, setFailures] = useState(0);
  const keepFailure = (sourceId: string, error: unknown) => {
    readErrors.current.set(sourceId, readFailure(error));
    setFailures((count) => count + 1);
  };
  /** Drafted links the user dismissed, kept across reloads. */
  const dismissedLinks = useRef(new Set<string>());
  // An explored source's unsaved edits, kept while the folder reloads.
  const exploreMemory = useRef<ExploreDraft | undefined>(undefined);
  /** Each connection's foreign keys, asked for once. */
  const foreignKeys = useRef(new Map<string, Promise<ForeignKey[]>>());
  // Each notebook's last working block text, kept across reloads.
  const notebookMemory = useRef(
    new Map<string, { current: Record<number, string> }>()
  );
  const [theme, setTheme] = useState<ThemePreference>("system");

  useEffect(() => {
    files
      .config()
      .then((config) => setTheme(config.theme))
      .catch(() => {});
  }, [files]);
  useEffect(() => {
    applyTheme(theme);
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const follow = () => applyTheme(theme);
    media?.addEventListener("change", follow);
    return () => media?.removeEventListener("change", follow);
  }, [theme]);
  const changeTheme = (next: ThemePreference) => {
    setTheme(next);
    void files.setConfig({ theme: next }).catch(() => {});
  };

  // Resolves once React has rendered the state set so far. An edit reaches
  // the saver from an effect, so one made just now has reached it by then.
  const [renders, setRenders] = useState(0);
  const afterRender = useRef<Array<() => void>>([]);
  useEffect(() => {
    for (const done of afterRender.current.splice(0)) done();
  }, [renders]);
  const rendered = () =>
    new Promise<void>((resolve) => {
      afterRender.current.push(resolve);
      setRenders((count) => count + 1);
    });

  /** The last reload asked for. Each waits for the one before it. */
  const reloads = useRef<Promise<unknown>>(Promise.resolve());
  /** Orders file reads and outside changes. */
  const clock = useRef(0);
  const now = () => ++clock.current;
  /** The files the page shows, as last read. */
  const shownFiles = useRef<Shown>({ listed: new Set(), reads: new Map() });
  const waiting = useRef<Waiting | undefined>(undefined);
  const showWaiting = useRef<(() => void) | undefined>(undefined);
  /**
   * Reads the folder with every edit the page has made in it, and starts
   * the workspace over from that. An edit made while the folder is read is
   * saved and the folder read again. The old workspace is gone as soon as
   * the last read is in, so no edit can fall between the two. Reloads run
   * one at a time, so the last one asked for is the one that stays.
   * `needed` is asked when its turn comes; false reads nothing.
   */
  const startOver = (
    change: { notice?: string; panel?: OpenPanel },
    path?: string,
    needed: () => boolean = () => true
  ) => {
    const run = reloads.current.then(() =>
      needed() ? startOverNow(change, path) : undefined
    );
    reloads.current = run.catch(() => {});
    return run;
  };
  const startOverNow = async (
    change: { notice?: string; panel?: OpenPanel },
    path?: string
  ) => {
    const { folder, fetched, shown } = await saver.reading(async () => {
      const read = await readAll(files, now);
      // Text still being typed, such as a chart's title, is an edit once
      // its field is left. The new workspace would drop the field.
      const field = document.activeElement;
      if (field instanceof HTMLElement) field.blur();
      // An edit whose editor stays open without its field, such as an
      // axis's limits, would go with the old workspace too.
      reportOpenEdits();
      await rendered();
      return read;
    });
    shownFiles.current = shown;
    waiting.current = undefined;
    selection.current = path ? { path, index: 0 } : selection.current;
    flushSync(() =>
      setLoaded((previous) =>
        previous.status === "ready"
          ? {
              ...previous,
              folder,
              fetched,
              generation: previous.generation + 1,
              notice: change.notice,
              unread: false,
              panel: change.panel,
            }
          : previous
      )
    );
  };

  /** Saves what is waiting, reads the folder again, and opens `path`. */
  const reload = async (
    path: string | undefined,
    notice?: string,
    panel?: OpenPanel
  ) => {
    try {
      await startOver({ notice, panel }, path);
    } catch (error) {
      if (!(error instanceof SaveFailed)) throw error;
      // Reading the folder now would drop the edits that didn't save.
      setLoaded((previous) =>
        previous.status === "ready"
          ? {
              ...previous,
              notice: `${error.message.replace(/\.?$/, ".")} Your edits are kept here; the folder wasn't read again.${waiting.current ? ` ${waitingNotice(waiting.current)}` : ""}`,
            }
          : previous
      );
    }
  };

  useEffect(() => {
    let current = true;
    // Reloads wait for the first read, and so does the check after a gap.
    reloads.current = Promise.all([files.info(), readAll(files, now)])
      .then(([info, { folder, fetched, shown }]) => {
        if (!current) {
          return;
        }
        shownFiles.current = shown;
        document.title = `${info.name} · explorEDA`;
        setLoaded({ status: "ready", info, folder, fetched, generation: 0 });
      })
      .catch((error: unknown) => {
        if (current) {
          setLoaded({
            status: "failed",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      });
    return () => {
      current = false;
    };
  }, [files]);

  // Outside edits win: drop unsaved changes to those files, save the rest,
  // and read the folder again.
  useEffect(() => {
    const outside = (changed: string[], by?: string) => {
      const cancel = () => {
        for (const path of changed) {
          saver.cancel(path);
        }
      };
      const notice = describeChange(changed, by);
      const at = now();
      // At once, so a write of these files that waits behind a slow save,
      // or behind a reload still under way, never starts.
      cancel();
      const read = () =>
        startOver({ notice }, undefined, () => {
          // A reload that read these files after they changed shows them as
          // they are, and a person may have edited them since.
          if (
            changed.every(
              (file) => (shownFiles.current.reads.get(file)?.at ?? 0) > at
            )
          ) {
            setLoaded((previous) =>
              previous.status === "ready" ? { ...previous, notice } : previous
            );
            return false;
          }
          // Again: one that read them before took the old text as current.
          cancel();
          return true;
        });
      void read()
        // A read that failed is tried once more.
        .catch((error: unknown) => {
          if (error instanceof SaveFailed) throw error;
          return read();
        })
        .catch((error: unknown) => {
          if (error instanceof SaveFailed) {
            // Reading the folder now would drop the edits that didn't save.
            const before = waiting.current ?? { paths: [], by };
            const paths = [...new Set([...before.paths, ...changed])];
            const who = before.by === by ? by : undefined;
            waiting.current = { paths, by: who };
            setLoaded((previous) =>
              previous.status === "ready"
                ? {
                    ...previous,
                    notice: waitingNotice({ paths, by: who }),
                    unread: true,
                  }
                : previous
            );
            return;
          }
          // The page still shows these files as they were, and an edit to
          // them can't save. The next one asks for the folder again.
          setLoaded((previous) =>
            previous.status === "ready"
              ? {
                  ...previous,
                  notice: `${changed.join(", ")} changed on disk, but the folder couldn't be read again: ${(error instanceof Error ? error.message : String(error)).replace(/\.?$/, ".")}${unsaved(changed)}`,
                  unread: true,
                }
              : previous
          );
        });
    };
    // A save the folder refused, because its file changed first, is an
    // outside edit the watcher hasn't reported yet.
    saver.onConflict = (path) => outside([path]);
    showWaiting.current = () => {
      const change = waiting.current;
      waiting.current = undefined;
      if (change) outside(change.paths, change.by);
    };
    // Finds what changed while no change was reported. It takes its turn
    // with the reloads, so what it compares with is what the page shows.
    const catchUp = async () => {
      const { listed, reads } = shownFiles.current;
      const changed = new Set<string>();
      const list = new Set(await files.list());
      for (const path of new Set([...listed, ...list])) {
        if (
          listed.has(path) !== list.has(path) &&
          !saver.knows(path) &&
          affectsProject(path)
        ) {
          changed.add(path);
        }
      }
      await Promise.all(
        [...reads].map(async ([path, { version }]) => {
          if (saver.knows(path)) return;
          try {
            const text = await files.read(path).catch(orMissing);
            // A file that couldn't be read then has no version.
            if (textVersion(text) !== version) changed.add(path);
          } catch {
            // Not a change; a reload would say why it can't be read.
          }
        })
      );
      for (const path of await saver.changedOutside()) changed.add(path);
      if (changed.size) outside([...changed].sort());
      // A save that failed for want of a connection can work now.
      else await saver.flush();
    };
    const onGap = () => {
      reloads.current = reloads.current.then(catchUp).catch(() => {});
    };
    const stop = files.watch?.((paths, by) => {
      const changed = paths.filter((path) => {
        const asked = ownSnapshots.current.get(path);
        if (asked !== undefined && Date.now() - asked < 10_000) {
          ownSnapshots.current.delete(path);
          return false;
        }
        return affectsProject(path);
      });
      if (changed.length) {
        outside(changed, by);
      }
    }, onGap);
    return () => {
      showWaiting.current = undefined;
      saver.onConflict = undefined;
      stop?.();
    };
  }, [files, saver]);

  // The edits that held a reload back are saved, or undone.
  useEffect(() => {
    if (saveState.status === "saved") showWaiting.current?.();
  }, [saveState]);

  // A notice about a reload fades after a few seconds.
  const notice =
    loaded.status === "ready" && !loaded.unread ? loaded.notice : undefined;
  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(
      () =>
        setLoaded((previous) =>
          previous.status === "ready"
            ? { ...previous, notice: undefined }
            : previous
        ),
      6000
    );
    return () => clearTimeout(timer);
  }, [notice]);

  // Leaving the page writes what is still waiting.
  useEffect(() => {
    const flush = () => void saver.flush().catch(() => {});
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [saver]);

  if (loaded.status === "loading") {
    return (
      <main className="app-message" aria-busy="true">
        <p>Reading the project folder…</p>
      </main>
    );
  }
  if (loaded.status === "failed") {
    return (
      <main className="app-message">
        <h1>The project folder couldn't be read</h1>
        <p role="alert">{loaded.message}</p>
        {team ? (
          <p>Reload this page, or go back to your projects.</p>
        ) : (
          <p>
            Check that the <code>exploreda</code> command is still running, then
            reload this page.
          </p>
        )}
      </main>
    );
  }
  const { folder, info } = loaded;
  /**
   * The project text this page shows. The page's own saves count as shown;
   * the folder is as first read.
   */
  const shownText = () => saver.knownText(folder.projectPath ?? "");
  /**
   * Makes a change that puts database sources in the project, reads each,
   * and opens the analysis the change returns.
   */
  const readInto = async (
    sources: { sourceId: string }[],
    change: () => Promise<string>
  ) => {
    await saver.flush();
    const path = await change();
    const read: { sourceId: string; rows: number; connection: string }[] = [];
    const failed: string[] = [];
    for (const { sourceId } of sources) {
      ownSnapshots.current.set(snapshotPath(sourceId), Date.now());
      readErrors.current.delete(sourceId);
      try {
        const snapshot = await files.databases!.refresh(sourceId);
        read.push({
          sourceId,
          rows: snapshot.rowCount,
          connection: snapshot.connection,
        });
      } catch (error) {
        ownSnapshots.current.delete(snapshotPath(sourceId));
        keepFailure(sourceId, error);
        failed.push(
          readFailure(error).code === "cancelled"
            ? `${sources.length === 1 ? `Added ${sourceId}. ` : ""}${readErrorText(error)}`
            : sources.length === 1
              ? `Added ${sourceId}, but it couldn't be read: ${readErrorText(error)}`
              : `${sourceId} couldn't be read: ${readErrorText(error)}`
        );
      }
    }
    await reload(
      path,
      [read.length ? describeReads(read) : "", ...failed]
        .filter(Boolean)
        .join(" ")
    );
  };
  const addSources = (
    sources: { sourceId: string; database: DatabaseSource }[],
    main: string
  ) =>
    readInto(sources, () =>
      addDatabaseSources(files, folder, {
        sources,
        main,
        projectName: info.name,
        layout: info.layout,
      })
    );
  const act =
    (
      run: () => Promise<string | undefined>,
      notice: (path?: string) => string
    ) =>
    async () => {
      try {
        await saver.flush();
        const path = await run();
        await reload(path, notice(path));
      } catch (error) {
        await reload(
          undefined,
          `That didn't work: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    };
  const actions: ProjectActions = {
    chartFile: (dataPath) =>
      act(
        () =>
          chartDataFile(files, folder, {
            dataPath,
            projectName: info.name,
            layout: info.layout,
          }),
        (path) => `Created ${path} to chart ${dataPath}.`
      )(),
    createAnalysis: (name, queryId) =>
      act(
        () => createAnalysis(files, folder, { name, queryId }),
        (path) => `Created ${path}.`
      )(),
    openView: (view, name, project, context) =>
      act(
        () =>
          openView(files, folder, {
            view,
            name,
            project,
            context,
            layout: info.layout,
          }),
        (path) => `Created ${path}.`
      )(),
    renameAnalysis: (path, name) =>
      act(
        () => renameAnalysis(files, folder, { path, name }),
        (next) => `Renamed ${path} to ${next}.`
      )(),
    ...(files.intake && !readOnly
      ? {
          upload: (file: File, path: string) =>
            act(
              async () => {
                await files.intake!.upload(file, path);
                return undefined;
              },
              () =>
                isDatabaseFile(path)
                  ? `Added ${path}. Choose Add database to read its tables.`
                  : `Added ${path}. Chart it to start an analysis.`
            )(),
          fetchUrl: (url: string) => {
            let saved = "";
            return act(
              async () => {
                saved = await files.intake!.fetchUrl({ url });
                return undefined;
              },
              () => `Downloaded ${saved}. Chart it to start an analysis.`
            )();
          },
          refetch: (path: string) =>
            act(
              async () => {
                await files.intake!.fetchUrl({ path });
                return undefined;
              },
              () => `Downloaded a fresh copy of ${path}.`
            )(),
        }
      : {}),
    ...(files.databases && !readOnly
      ? {
          ...(info.canEnterSecrets === false
            ? {}
            : {
                saveSecret: (connectionId: string, secret: string) =>
                  files.databases!.saveSecret(connectionId, secret),
              }),
          database: {
            listTables: (connectionId: string) =>
              files.databases!.listTables(connectionId),
            databaseFiles: async () =>
              (await files.list()).filter((path) =>
                /\.(db|sqlite3?|duckdb)$/i.test(path)
              ),
            addConnection: async (connection, secret) => {
              await saver.flush();
              await addConnection(files, folder, {
                connection,
                projectName: info.name,
                layout: info.layout,
              });
              let problem = "";
              if (secret) {
                await files
                  .databases!.saveSecret(connection.id, secret)
                  .catch((error: unknown) => {
                    problem = ` Its password wasn't kept: ${error instanceof Error ? error.message : String(error)}`;
                  });
              }
              // The panel opens again on the new connection.
              await reload(
                undefined,
                `Added the ${connection.id} connection.${problem}`,
                { addDatabase: connection.id }
              );
            },
            addSource: (sourceId, database) =>
              addSources([{ sourceId, database }], sourceId),
            addSources,
            replaceSource: (sourceId, database) =>
              readInto([{ sourceId }], () =>
                replaceDatabaseSource(files, folder, {
                  sourceId,
                  database,
                  projectName: info.name,
                  shown: shownText(),
                })
              ),
            tableColumns: (connectionId: string, table: string) =>
              files.databases!.tableColumns(connectionId, table),
          } satisfies ProjectActions["database"],
          foreignKeys: (connectionId: string) => {
            let keys = foreignKeys.current.get(connectionId);
            if (!keys) {
              keys = files.databases!.foreignKeys(connectionId);
              // A failed ask is tried again next time.
              keys.catch(() => foreignKeys.current.delete(connectionId));
              foreignKeys.current.set(connectionId, keys);
            }
            return keys;
          },
          removeSource: (sourceId: string) =>
            act(
              async () => {
                await removeSource(files, folder, sourceId, shownText());
                readErrors.current.delete(sourceId);
                return undefined;
              },
              () => `Removed ${sourceId}.`
            )(),
          refreshSources: async (sourceIds: string[]) => {
            await saver.flush();
            const read: {
              sourceId: string;
              rows: number;
              connection: string;
            }[] = [];
            try {
              for (const sourceId of sourceIds) {
                const path = snapshotPath(sourceId);
                ownSnapshots.current.set(path, Date.now());
                try {
                  const info = await files.databases!.refresh(sourceId);
                  readErrors.current.delete(sourceId);
                  read.push({
                    sourceId,
                    rows: info.rowCount,
                    connection: info.connection,
                  });
                } catch (error) {
                  ownSnapshots.current.delete(path);
                  keepFailure(sourceId, error);
                  throw error;
                }
              }
            } finally {
              if (read.length) {
                await reload(undefined, describeReads(read));
              }
            }
          },
        }
      : {}),
    deleteAnalysis: (path) =>
      act(
        async () => {
          await saver.remove(path);
          return undefined;
        },
        () => `Deleted ${path}.`
      )(),
  };

  return (
    <ReadWatchContext.Provider value={files.databases?.watch}>
      <ProjectWorkspace
        key={loaded.generation}
        actions={actions}
        readOnly={readOnly}
        team={team}
        theme={theme}
        onThemeChange={changeTheme}
        folder={loaded.folder}
        fetched={loaded.fetched}
        info={loaded.info}
        saver={saver}
        saveState={saveState}
        notice={loaded.notice}
        readErrors={Object.fromEntries(readErrors.current)}
        initialSelection={selection.current}
        initialPanel={loaded.panel}
        dismissedLinks={dismissedLinks.current}
        onDismissLink={(id) => dismissedLinks.current.add(id)}
        exploreMemory={exploreMemory}
        notebookMemory={(path) => {
          let memory = notebookMemory.current.get(path);
          if (!memory) {
            memory = { current: {} };
            notebookMemory.current.set(path, memory);
          }
          return memory;
        }}
        onSelect={(next) => {
          selection.current = next;
        }}
      />
    </ReadWatchContext.Provider>
  );
}
