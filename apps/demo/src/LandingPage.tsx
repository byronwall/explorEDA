import { Button } from "@/components/ui/button";
import { ActionTooltip } from "@/components/ui/tooltip";
import { ExampleData, examples, FEATURED_EXAMPLE_ID } from "@/demos/examples";
import {
  parseSavedAnalysis,
  validateSavedAnalysisForData,
  type SavedDataStructure,
} from "exploreda";
import {
  parseAnalysisProject,
  type AnalysisProjectFile,
} from "exploreda/analysis";

import {
  readTableText,
  type DeclaredFieldType,
  type TableFile,
} from "exploreda/readers";
import {
  buildTextViews,
  loadAnalysisTables,
  resolveAnalysisExample,
} from "./demos/analyses/loadAnalysis";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Info } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Link,
  matchPath,
  Navigate,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { toast } from "sonner";
import { CsvUpload } from "./CsvUpload";
import { ExampleSelector } from "./ExampleSelector";
import { IntegrationGuide } from "./landing/IntegrationGuide";
import { ChartGallery } from "./landing/ChartGallery";
import { DailyArchiveLink, DailyLatest } from "./daily/DailyLatest";
import { StartSection } from "./landing/StartSection";
import { WhyWorkspace } from "./landing/WhyWorkspace";
import { Hero } from "./landing/Hero";
import { LandingFooter } from "./landing/LandingFooter";
import { SampleDataButtons } from "./landing/SampleDataButtons";
import { PageFileDrop } from "./landing/PageFileDrop";
import { SectionHeading } from "./landing/SectionHeading";
import { ReportGraphics } from "./landing/ReportGraphics";
import { ExamplesIndex } from "./examples/ExamplesIndex";
import {
  readSavedViewsSessionResult,
  removeSavedSession,
  PROJECT_STORAGE_KEY,
  projectSession,
  STORAGE_KEY,
  type SavedViewsSession,
} from "./savedViewsSession";
import { isDocsPath } from "./docs/paths";
import { SiteThemeToggle } from "./docs/components/theme";
import {
  EXAMPLES_PATH,
  examplePath,
  PROJECT_VIEWER_PATH,
  VIEWER_PATH,
} from "./routes";

// The hero's live order book opens the full order book.
const featuredExample = examples.find(
  (item) => item.id === FEATURED_EXAMPLE_ID
);

// Feature coverage is a development tool. Production builds drop it.
const CoverageMatrix = import.meta.env.DEV
  ? lazy(() =>
      import("./CoverageMatrix").then(({ CoverageMatrix: Matrix }) => ({
        default: Matrix,
      }))
    )
  : null;

const DocsSite = lazy(() =>
  import("./docs/DocsSite").then(({ DocsSite: Site }) => ({ default: Site }))
);

const SavedViewsWorkspace = lazy(() =>
  import("./SavedViewsWorkspace").then(
    ({ SavedViewsWorkspace: Workspace }) => ({
      default: Workspace,
    })
  )
);

export type DatumObject = {
  [key: string]: string | number | boolean | null | undefined;
};

type Workspace =
  | {
      key: number;
      kind: "session";
      session: SavedViewsSession;
      /** The example the session started from, for its title and guide. */
      example?: ExampleData;
    }
  | {
      key: number;
      kind: "rows";
      rows: DatumObject[];
      /** Field types the imported file declared. */
      fieldTypes?: Record<string, DeclaredFieldType>;
      savedData?: SavedDataStructure;
    }
  | { key: number; kind: "example"; example: ExampleData; rows: DatumObject[] };

type WorkspaceInput = Workspace extends infer W
  ? W extends Workspace
    ? Omit<W, "key">
    : never
  : never;

/** The example a workspace shows, if any. */
function workspaceExample(workspace: Workspace | null) {
  return workspace?.kind === "rows" ? undefined : workspace?.example;
}

function hasStoredSession() {
  try {
    return (
      localStorage.getItem(STORAGE_KEY) !== null ||
      localStorage.getItem(PROJECT_STORAGE_KEY) !== null
    );
  } catch {
    return false;
  }
}

function clearStoredSession(key = STORAGE_KEY) {
  try {
    removeSavedSession(key);
  } catch {
    // An unavailable storage area has no session to retain.
  }
}

/** Scrolls the home page to its hash target once the page has rendered. */
function ScrollToHash({ hash }: { hash: string }) {
  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null;
    if (target) {
      target.scrollIntoView?.({ block: "start" });
    } else if (window.scrollY > 0) {
      window.scrollTo({ top: 0 });
    }
  }, [hash]);
  return null;
}

/**
 * The demo site. `/` is always the home page. `/examples/<id>` opens an
 * example, and `/viewer` reopens the last analysis saved in this browser.
 */
export function LandingPage() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const isViewer = location.pathname === VIEWER_PATH;
  // Multi-table projects keep their own saved session.
  const isProjectViewer = isViewer && searchParams.get("project") === "1";
  const viewerKey = isProjectViewer ? PROJECT_STORAGE_KEY : STORAGE_KEY;
  const routeExampleId =
    matchPath("/examples/:exampleId", location.pathname)?.params.exampleId ??
    null;
  // Links from before examples had their own URLs.
  const legacyExampleId =
    location.pathname === "/" ? searchParams.get("example") : null;
  const isExamplesIndex =
    location.pathname === EXAMPLES_PATH ||
    location.pathname === `${EXAMPLES_PATH}/`;
  const isHome = !isViewer && routeExampleId === null && !isExamplesIndex;
  const showCoverage =
    CoverageMatrix !== null && searchParams.get("view") === "coverage";
  const showDocs = isDocsPath(location.pathname);
  const showLanding = !showDocs && !showCoverage;
  // A capability link opens an example at the tab that shows it.
  const initialTab = searchParams.get("tab") ?? undefined;

  const [workspace, setWorkspaceState] = useState<Workspace | null>(null);
  const currentWorkspace = useRef(workspace);
  currentWorkspace.current = workspace;
  const nextKey = useRef(0);
  // A saved analysis's tables still on their way. Leaving the page or opening
  // anything else drops them, so they can't replace what is showing by then.
  const tableLoad = useRef<AbortController | undefined>(undefined);
  const dropTableLoad = useCallback(() => {
    if (tableLoad.current) {
      tableLoad.current.abort();
      tableLoad.current = undefined;
      setIsLoading(false);
    }
  }, []);
  const setWorkspace = useCallback(
    (value: WorkspaceInput | null) => {
      dropTableLoad();
      setWorkspaceState(
        value && ({ ...value, key: ++nextKey.current } as Workspace)
      );
    },
    [dropTableLoad]
  );
  const [restoreFailed, setRestoreFailed] = useState(false);
  // What the person chose to open, while the page asks about the edited
  // analysis it would replace.
  const [replacement, setReplacement] = useState<{
    kind: "analysis" | "project";
    open: () => void;
    cancel?: () => void;
  }>();
  // The example the person agreed to open over their own analysis.
  const agreedExample = useRef<string>(undefined);
  const openOver = (kind: "analysis" | "project", open: () => void) => {
    const saved = readSavedViewsSessionResult(
      kind === "project" ? PROJECT_STORAGE_KEY : STORAGE_KEY
    ).session;
    if (saved && saved.history.length > 1) setReplacement({ kind, open });
    else open();
  };
  const [analysisJson, setAnalysisJson] = useState("");
  const [analysisJsonError, setAnalysisJsonError] = useState<string | null>(
    null
  );
  const workspaceRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion();
  const motionY = shouldReduceMotion ? 0 : 20;

  const example = workspaceExample(workspace);
  const counterpart = counterpartLink(example);
  const hasData = workspace !== null;
  const canResume = isHome && !hasData && hasStoredSession();

  useEffect(() => {
    if (!hasData || !workspaceRef.current) {
      return;
    }

    workspaceRef.current.focus({ preventScroll: true });
    workspaceRef.current.scrollIntoView?.({ block: "start" });
  }, [workspace?.key, hasData]);

  const fetchExampleData = useCallback(
    async (url: string, signal: AbortSignal) => {
      const response = await fetch(url, { signal });
      if (!response.ok) {
        throw new Error(`Failed to fetch data: ${response.statusText}`);
      }
      return readTableText(await response.text(), { name: url })
        .rows as DatumObject[];
    },
    []
  );

  // Home is a reset: it shows the landing page and leaves the saved
  // analysis in place for /viewer.
  const handleBack = () => {
    setRestoreFailed(false);
    setAnalysisJson("");
    setAnalysisJsonError(null);
    setLoadError(null);
    navigate("/");
  };

  const handleExampleSelect = useCallback(
    (id: string, tab?: string) => {
      setRestoreFailed(false);
      navigate(examplePath(id, tab));
    },
    [navigate]
  );

  const openSession = useCallback(
    (session: SavedViewsSession) => {
      const example = examples.find((item) => item.id === session.exampleId);
      // An analysis session saves a reference to its example's files.
      const source = session.tablesFrom
        ? examples.find((item) => item.id === session.tablesFrom)
        : undefined;
      if (session.tablesFrom && !session.tables) {
        if (!source?.analysis) {
          setRestoreFailed(true);
          return;
        }
        dropTableLoad();
        const load = new AbortController();
        tableLoad.current = load;
        setIsLoading(true);
        loadAnalysisTables(source.analysis, load.signal)
          .then((tables) => {
            if (!load.signal.aborted) {
              setWorkspace({
                kind: "session",
                session: { ...session, tables },
                example,
              });
            }
          })
          .catch(() => {
            if (!load.signal.aborted) {
              dropTableLoad();
              setLoadError("Could not load this analysis's tables. Try again.");
              toast.error("Failed to load example data");
            }
          });
        return;
      }
      setWorkspace({ kind: "session", session, example });
    },
    [setWorkspace, dropTableLoad]
  );

  useEffect(() => {
    dropTableLoad();
    if (isViewer) {
      setIsLoading(false);
      setLoadError(null);
      // Data imported a moment ago is already showing.
      const current = currentWorkspace.current;
      if (current && current.kind !== "example") {
        return;
      }
      const result = readSavedViewsSessionResult(viewerKey);
      setRestoreFailed(result.failed);
      if (result.session) {
        openSession(result.session);
        return;
      }
      // With no single-table analysis, reopen the last project instead.
      const project = isProjectViewer
        ? undefined
        : readSavedViewsSessionResult(PROJECT_STORAGE_KEY).session;
      if (!result.failed && project) {
        navigate(PROJECT_VIEWER_PATH, { replace: true });
        return;
      }
      setWorkspace(null);
      if (!result.failed) {
        // Nothing saved yet: the home page is where analyses start.
        navigate("/", { replace: true });
      }
      return;
    }
    if (routeExampleId === null) {
      setIsLoading(false);
      setWorkspace(null);
      setLoadError(null);
      return;
    }

    const selectedExample = examples.find((item) => item.id === routeExampleId);
    if (!selectedExample) {
      setIsLoading(false);
      setWorkspace(null);
      setLoadError("That example does not exist. Choose another example.");
      return;
    }
    const current = currentWorkspace.current;
    if (workspaceExample(current)?.id === selectedExample.id) {
      return;
    }
    // The example's URL reopens the session saved from it.
    const isProject = Boolean(
      selectedExample.project || selectedExample.analysis
    );
    const saved = readSavedViewsSessionResult(
      isProject ? PROJECT_STORAGE_KEY : STORAGE_KEY
    ).session;
    if (saved?.exampleId === selectedExample.id) {
      setIsLoading(false);
      setLoadError(null);
      openSession(saved);
      return;
    }
    // An example saves over the last analysis as soon as it opens. Ask when
    // that is the person's own file, not when they go from example to example.
    const agreed = agreedExample.current === selectedExample.id;
    agreedExample.current = undefined;
    if (saved && !saved.exampleId && saved.history.length > 1 && !agreed) {
      setIsLoading(false);
      setLoadError(null);
      setWorkspace(null);
      setReplacement({
        kind: isProject ? "project" : "analysis",
        open: () => {
          agreedExample.current = selectedExample.id;
          setRetryCount((count) => count + 1);
        },
        cancel: () => navigate("/", { replace: true }),
      });
      return () => setReplacement(undefined);
    }

    const controller = new AbortController();
    setIsLoading(true);
    setLoadError(null);
    setWorkspace(null);

    (selectedExample.analysis
      ? resolveAnalysisExample(selectedExample, controller.signal).then(
          (example) => ({ example, rows: [] })
        )
      : selectedExample.project
        ? Promise.resolve({ example: selectedExample, rows: [] })
        : fetchExampleData(selectedExample.data, controller.signal).then(
            (rows) => {
              if (!selectedExample.text) {
                return { example: selectedExample, rows };
              }
              const built = buildTextViews(selectedExample.text, rows);
              return {
                example: {
                  ...selectedExample,
                  savedData: built.savedData,
                  views: built.views,
                  viewName: built.name,
                },
                rows,
              };
            }
          )
    )
      .then(({ example: loaded, rows }) => {
        setWorkspace({ kind: "example", example: loaded, rows });
      })
      .catch((error) => {
        if (error instanceof Error && error.name === "AbortError") {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Unknown error";
        setLoadError(`Could not load this example (${message}). Try again.`);
        toast.error("Failed to load example data");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    isViewer,
    isProjectViewer,
    viewerKey,
    routeExampleId,
    retryCount,
    fetchExampleData,
    navigate,
    openSession,
    setWorkspace,
    dropTableLoad,
  ]);

  const openImported = (
    rows: DatumObject[],
    savedData?: SavedDataStructure,
    fieldTypes?: Record<string, DeclaredFieldType>,
    notes: string[] = []
  ) =>
    openOver("analysis", () => {
      setRestoreFailed(false);
      // A new source starts a new saved analysis.
      clearStoredSession();
      setWorkspace({ kind: "rows", rows, fieldTypes, savedData });
      setLoadError(null);
      navigate(VIEWER_PATH);
      if (notes.length > 0) toast(notes.join(" "));
    });

  const handleTableImport = (table: TableFile) =>
    openImported(
      table.rows as DatumObject[],
      undefined,
      table.fieldTypes,
      table.notes
    );

  // A project file keeps its own saved session beside the single-table one.
  const handleProjectImport = (file: AnalysisProjectFile, focus?: string) =>
    openOver("project", () => {
      setSchemaFocus(focus);
      setRestoreFailed(false);
      setAnalysisJsonError(null);
      setLoadError(null);
      openSession(projectSession(file));
      navigate(PROJECT_VIEWER_PATH);
    });

  // Add source in a single-table workspace opens it as a project, with the
  // new table selected in the Schema diagram. The single-table session stays
  // saved and restorable.
  const [schemaFocus, setSchemaFocus] = useState<string>();

  const handleAnalysisJson = () => {
    try {
      if (JSON.parse(analysisJson).format === "exploreda-project") {
        const file = parseAnalysisProject(analysisJson);
        handleProjectImport(file);
        return;
      }
      const analysis = parseSavedAnalysis(analysisJson);
      if (!validateSavedAnalysisForData(analysis)) {
        throw new Error("Analysis formulas do not match the saved source rows");
      }
      setAnalysisJsonError(null);
      openImported(analysis.data as DatumObject[], analysis.settings);
    } catch (error) {
      setAnalysisJsonError(
        error instanceof Error ? error.message : "Invalid analysis JSON"
      );
    }
  };

  if (legacyExampleId) {
    return <Navigate replace to={examplePath(legacyExampleId)} />;
  }

  return (
    <div className="min-h-screen bg-background text-foreground ">
      <div
        className={
          // The docs and the home page's hero band draw their own full-width frame.
          !hasData && (showDocs || showLanding)
            ? "flex flex-col"
            : "flex flex-col items-center gap-6 px-3 py-3 sm:px-5"
        }
      >
        {restoreFailed && (
          <div
            role="alert"
            className="w-full max-w-6xl rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm"
          >
            <p>
              Saved data could not be restored. The stored value is still
              available.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const result = readSavedViewsSessionResult(viewerKey);
                  setRestoreFailed(result.failed);
                  if (!result.session) {
                    return;
                  }
                  openSession(result.session);
                  navigate(
                    result.session.project ? PROJECT_VIEWER_PATH : VIEWER_PATH
                  );
                }}
              >
                Retry restore
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  // The user can still import a new source if storage is unavailable.
                  clearStoredSession(viewerKey);
                  setRestoreFailed(false);
                  setWorkspace(null);
                  navigate("/");
                }}
              >
                Clear saved data and start with new data
              </Button>
            </div>
          </div>
        )}
        <AnimatePresence mode="wait">
          {!hasData ? (
            <motion.div
              key="selector"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -motionY }}
              transition={shouldReduceMotion ? { duration: 0 } : undefined}
              className={
                showCoverage
                  ? "mx-auto w-full min-w-0 px-1 pt-2 sm:px-0"
                  : showDocs
                    ? "w-full"
                    : showLanding
                      ? "landing w-full"
                      : "landing mx-auto w-full max-w-6xl"
              }
            >
              {isExamplesIndex ? (
                <ExamplesIndex />
              ) : routeExampleId !== null && !loadError ? (
                // An example URL waits for its data; the home page never shows.
                <main className="min-h-[60vh]" aria-busy="true" />
              ) : showDocs ? (
                <Suspense fallback={null}>
                  <DocsSite />
                </Suspense>
              ) : showCoverage && CoverageMatrix ? (
                <Suspense fallback={null}>
                  <CoverageMatrix />
                </Suspense>
              ) : (
                <>
                  <ScrollToHash hash={location.hash} />
                  <PageFileDrop
                    onProjectImport={handleProjectImport}
                    onImport={handleTableImport}
                  />
                  <main>
                    {featuredExample && (
                      <Hero
                        onOpenFeatured={() =>
                          handleExampleSelect(featuredExample.id)
                        }
                        canResume={canResume}
                      />
                    )}
                    <div className="mx-auto mt-14 max-w-6xl space-y-20 px-4 pb-10 sm:px-6">
                      <StartSection
                        upload={
                          <CsvUpload
                            onProjectImport={handleProjectImport}
                            onImport={handleTableImport}
                          />
                        }
                        samples={
                          <SampleDataButtons onImport={handleTableImport} />
                        }
                        savedAnalysis={
                          <>
                            <h3 id="json-heading" className="font-semibold">
                              Reopen a saved analysis
                            </h3>
                            <p className="mt-1 text-sm text-muted-foreground">
                              Paste full analysis JSON to restore its source
                              rows and settings.
                            </p>
                            <textarea
                              value={analysisJson}
                              onChange={(event) => {
                                setAnalysisJson(event.target.value);
                                setAnalysisJsonError(null);
                              }}
                              aria-label="Full analysis JSON"
                              aria-describedby={
                                analysisJsonError
                                  ? "analysis-json-error"
                                  : undefined
                              }
                              placeholder="Paste full analysis JSON here"
                              className="mt-3 max-h-[50vh] min-h-40 w-full resize-y rounded-md border border-input bg-background p-3 font-mono text-xs transition-[border-color,box-shadow] duration-150 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                            />
                            {analysisJsonError && (
                              <p
                                id="analysis-json-error"
                                role="alert"
                                aria-live="assertive"
                                className="mt-2 text-sm text-destructive"
                              >
                                {analysisJsonError}
                              </p>
                            )}
                          </>
                        }
                        openAnalysis={
                          <Button
                            variant="brand"
                            onClick={handleAnalysisJson}
                            disabled={!analysisJson.trim()}
                          >
                            Open analysis JSON
                          </Button>
                        }
                      />
                      <WhyWorkspace />
                      <ChartGallery />
                      <section aria-labelledby="daily-heading">
                        <SectionHeading
                          id="daily-heading"
                          heading="A new data viz every day"
                        >
                          Notebooks, graphics, and dashboards built from public
                          datasets.
                        </SectionHeading>
                        <div className="mt-8">
                          <DailyLatest />
                          <DailyArchiveLink>
                            Browse the archive
                          </DailyArchiveLink>
                        </div>
                      </section>
                      {loadError && (
                        <div
                          role="alert"
                          className="rounded-md border border-destructive/50 p-4 text-sm"
                        >
                          <p>{loadError}</p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-3"
                            onClick={() => setRetryCount((count) => count + 1)}
                          >
                            Try again
                          </Button>
                        </div>
                      )}
                      <section aria-labelledby="examples-heading">
                        <div className="mb-8">
                          <SectionHeading
                            id="examples-heading"
                            heading="Example analyses"
                          />
                        </div>
                        <ExampleSelector onSelect={handleExampleSelect} />
                        <Link
                          to={EXAMPLES_PATH}
                          className="mt-4 inline-flex items-center gap-1 rounded-sm text-sm font-medium text-site-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          Browse all {examples.length} examples
                          <ArrowRight className="size-4" aria-hidden="true" />
                        </Link>
                      </section>
                      <ReportGraphics />
                      <IntegrationGuide />
                    </div>
                  </main>
                  <div className="mx-auto max-w-6xl px-4 sm:px-6">
                    <LandingFooter />
                  </div>
                </>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="plot"
              initial={false}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -motionY }}
              transition={shouldReduceMotion ? { duration: 0 } : undefined}
              className="mx-auto w-full max-w-[1600px]"
              ref={workspaceRef}
              tabIndex={-1}
            >
              <header className="eda-page-header">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={handleBack}
                  aria-label="Back to examples"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
                <div className="min-w-0 flex-1">
                  <h1 className="flex items-center gap-1.5 text-lg font-semibold">
                    <span className="truncate">
                      {example?.title ?? "Explore your data"}
                    </span>
                    {example && (
                      <ActionTooltip content={example.description}>
                        <button
                          type="button"
                          aria-label="About this example"
                          className="shrink-0 rounded-sm p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Info className="size-4" aria-hidden="true" />
                        </button>
                      </ActionTooltip>
                    )}
                  </h1>
                </div>
                {counterpart && (
                  <Link
                    className="inline-flex shrink-0 items-center gap-1 rounded-sm text-xs font-medium text-site-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    to={examplePath(counterpart.id)}
                  >
                    <span className="sm:hidden">{counterpart.short}</span>
                    <span className="hidden sm:inline">
                      {counterpart.label}
                    </span>
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </Link>
                )}
                <Link
                  className="inline-flex shrink-0 items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  to="/#integration"
                >
                  Embed in React
                  <ArrowRight className="size-3" aria-hidden="true" />
                </Link>
                <SiteThemeToggle />
              </header>
              <main>
                <Suspense
                  fallback={
                    <div role="status" aria-live="polite">
                      Loading workspace…
                    </div>
                  }
                >
                  {workspace?.kind === "session" ? (
                    <SavedViewsWorkspace
                      key={workspace.key}
                      data={[]}
                      initialSession={workspace.session}
                      viewName="Analysis"
                      initialTab={initialTab}
                      schemaFocus={schemaFocus}
                    />
                  ) : workspace?.kind === "rows" ? (
                    <SavedViewsWorkspace
                      key={workspace.key}
                      data={workspace.rows}
                      fieldTypes={workspace.fieldTypes}
                      initialSettings={workspace.savedData}
                      viewName="Analysis"
                      onPromoteToProject={handleProjectImport}
                    />
                  ) : workspace?.kind === "example" ? (
                    <SavedViewsWorkspace
                      key={workspace.key}
                      data={workspace.rows}
                      initialSettings={workspace.example.savedData}
                      initialViews={workspace.example.views}
                      initialProject={workspace.example.project}
                      sourceTables={workspace.example.tables}
                      queryPresets={workspace.example.queryPresets}
                      viewName={
                        workspace.example.viewName ?? workspace.example.title
                      }
                      exampleId={workspace.example.id}
                      tablesFromExample={Boolean(workspace.example.analysis)}
                      initialTab={initialTab}
                      onPromoteToProject={handleProjectImport}
                    />
                  ) : null}
                </Suspense>
              </main>
            </motion.div>
          )}
        </AnimatePresence>
        {replacement && (
          <ReplaceDialog
            kind={replacement.kind}
            onCancel={() => {
              setReplacement(undefined);
              replacement.cancel?.();
            }}
            onReplace={() => {
              setReplacement(undefined);
              replacement.open();
            }}
          />
        )}
        {isLoading && (
          <div
            className="fixed inset-0 bg-background/80 backdrop-blur-sm flex items-center justify-center"
            role="status"
            aria-live="polite"
            aria-busy="true"
          >
            <div className="flex flex-col items-center gap-4">
              <div className="motion-safe:animate-spin rounded-full h-16 w-16 border-b-2 border-site-accent" />
              <span>Loading example data…</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Asks before opening data drops an analysis the person has edited. */
function ReplaceDialog({
  kind,
  onCancel,
  onReplace,
}: {
  kind: "analysis" | "project";
  onCancel: () => void;
  onReplace: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="replace-heading"
      aria-describedby="replace-text"
      onClose={onCancel}
      className="m-auto w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-border bg-card p-5 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <h2 id="replace-heading" className="font-semibold">
        Replace your last {kind}?
      </h2>
      <p id="replace-text" className="mt-1.5 text-sm text-muted-foreground">
        This browser keeps one, so your changes to it would be lost. To keep
        them, cancel, reopen it, and export it first.
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="destructive" size="sm" onClick={onReplace}>
          Replace {kind}
        </Button>
      </div>
    </dialog>
  );
}

/** The header link to the same analysis built the other way. */
function counterpartLink(example: ExampleData | null | undefined) {
  const target = example?.counterpart;
  if (!target) {
    return null;
  }
  const composed = examples
    .find(({ id }) => id === target.id)
    ?.savedData?.charts.some(({ type }) => type === "composition");
  return {
    ...target,
    short: composed ? "Composition" : "Built-in chart",
  };
}
