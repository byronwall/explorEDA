import { createPortal } from "react-dom";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Rows3,
} from "lucide-react";
import {
  compileNotebook,
  compileViews,
  ExplorEda,
  ExplorEdaNotebook,
  exploreChartCopy,
  NotebookSourceEditor,
  notebookSheets,
  parseNotebook,
  readNotebookText,
  type SavedDataStructure,
} from "exploreda";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { siteLinkClass } from "../docs/components/chrome";
import { SiteNav } from "../landing/SiteNav";
import {
  assetPath,
  dailyPath,
  formatDay,
  kindLabel,
  kindLabels,
  loadDailyEntry,
  partName,
  publishedEntries,
  remakeEntries,
  todayKey,
  type DailyEntry,
} from "./corpus";
import { DailyCard } from "./DailyCard";
import { OriginalCredit } from "./RemakesPage";
import { useDailyCatalog } from "./useDailyCatalog";
import { DailyMeta } from "./DailyMeta";
import { ExploreAside } from "./ExploreAside";
import "./daily.css";

type LoadedEntry = Awaited<ReturnType<typeof loadDailyEntry>>;

/** The workspace's toolbar and status line, around the chart grid. */
const WORKSPACE_CHROME = 100;

/**
 * Heights that fit the saved layout without an inner scroll: the grid's rows
 * on wide screens, and below 960 px the stacked flow, two charts to a row
 * from 640 px and one below.
 */
function workspaceHeights(settings: SavedDataStructure): CSSProperties {
  const { rowHeight, containerPadding } = settings.gridSettings;
  const layouts = settings.charts.map((chart) => chart.layout);
  const rows = Math.max(...layouts.map((item) => item.y + item.h));
  const stacked = layouts.reduce((sum, item) => sum + item.h, 0);
  const pairs = layouts.reduce(
    (sum, item, index) =>
      index % 2 ? sum : sum + Math.max(item.h, layouts[index + 1]?.h ?? 0),
    0
  );
  const height = (count: number) =>
    `${count * rowHeight + containerPadding * 2 + WORKSPACE_CHROME}px`;
  return {
    "--daily-wide": height(rows),
    "--daily-two": height(pairs),
    "--daily-one": height(stacked),
  } as CSSProperties;
}

/**
 * A composition draws its artboard to fit its panel. The saved height only
 * fits the width the layout planned: narrower, as when the grid stacks on a
 * phone, it leaves blank space above and below the artboard; wider, it
 * shrinks the artboard to a small figure in a wide box. So the panel takes
 * the rows the artboard needs at this width.
 */
function artboardRows(
  chart: SavedDataStructure["charts"][number],
  width: number,
  grid: SavedDataStructure["gridSettings"]
) {
  const { h, w } = chart.layout;
  if (chart.type !== "composition" || !width) return h;
  const { artboard } = chart.composition;
  const inner = width - grid.containerPadding * 2;
  // The stacked grid gives a chart wider than half the layout a whole row.
  const panel =
    width < 960 && w > grid.columnCount / 2
      ? inner
      : (inner * w) / grid.columnCount;
  // Panel margin, border, and padding take 24 px across, and with its
  // header 58 px down.
  const tall = ((panel - 24) * artboard.height) / artboard.width + 58;
  return Math.ceil(tall / grid.rowHeight);
}

/**
 * Sizes the workspace to its content once charts lay out, so the page
 * scrolls instead of the grid. The estimate above sets the first frame.
 */
function useFittedHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let observer: ResizeObserver | undefined;
    const fit = () => {
      const grid = host.querySelector<HTMLElement>(".react-grid-layout");
      const content = host.firstElementChild;
      if (!grid || !content) return false;
      // The workspace lays out at its natural height: toolbar, grid, and
      // status line. Match it, borders included, so nothing spills over the
      // page below or gives the wrapper a scroll bar.
      const next = Math.ceil(
        content.getBoundingClientRect().height +
          host.offsetHeight -
          host.clientHeight
      );
      setHeight((current) =>
        current && Math.abs(current - next) < 2 ? current : next
      );
      if (!observer) {
        observer = new ResizeObserver(() => fit());
        observer.observe(grid);
        observer.observe(content);
      }
      return true;
    };
    const watcher = new MutationObserver(() => {
      if (fit()) watcher.disconnect();
    });
    if (!fit()) watcher.observe(host, { childList: true, subtree: true });
    return () => {
      watcher.disconnect();
      observer?.disconnect();
    };
  }, []);
  return { ref, height };
}

const WIDE = "(min-width: 1024px)";

/** Whether the page lays the brief out in two columns. */
function useWide() {
  return useSyncExternalStore(
    (change) => {
      const query = matchMedia(WIDE);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => matchMedia(WIDE).matches
  );
}

/** Names a row filter by its rows, to tell which finding it came from. */
const rowsKey = (ids: readonly unknown[] = []) =>
  ids.length ? `${ids.length}:${ids[0]}:${ids.at(-1)}` : "";

function Findings({
  loaded,
  shown,
  onShow,
}: {
  loaded: LoadedEntry;
  /** The finding whose rows the workspace shows. */
  shown: number;
  onShow: (index: number) => void;
}) {
  return (
    <section aria-labelledby="findings-heading">
      <h2
        id="findings-heading"
        className="text-sm font-semibold text-muted-foreground"
      >
        Published findings
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Calculated from the published data; chart selections do not change these
        findings.
      </p>
      <ul className="mt-2 space-y-1.5 text-base leading-relaxed">
        {loaded.findings.map((finding, index) => (
          <li
            key={finding.statement}
            className="daily-finding flex gap-2"
            data-shown={index === shown || undefined}
          >
            <span aria-hidden="true" className="text-site-accent">
              ·
            </span>
            <span>
              {finding.statement}{" "}
              {finding.ids ? (
                <button
                  type="button"
                  aria-pressed={index === shown}
                  aria-label={`Show these ${finding.rows.length.toLocaleString()} rows in the charts`}
                  className="daily-finding-rows"
                  onClick={() => onShow(index)}
                >
                  {finding.rows.length.toLocaleString()} rows
                </button>
              ) : (
                <span className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">
                  {finding.rows.length.toLocaleString()} rows
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EntryContent({
  entry,
  tools,
}: {
  entry: DailyEntry;
  /** Where the piece puts its view controls. */
  tools: HTMLElement | null;
}) {
  const [loaded, setLoaded] = useState<LoadedEntry | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setLoaded(null);
    loadDailyEntry(entry, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setLoaded(result);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error
              ? reason.message
              : "Could not open this piece."
          );
      });
    return () => controller.abort();
  }, [entry, attempt]);
  if (error)
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6" role="alert">
        <p>{error}</p>
        <Button
          className="mt-3"
          variant="outline"
          onClick={() => setAttempt(attempt + 1)}
        >
          Try again
        </Button>
      </div>
    );
  if (!loaded)
    return (
      <p
        className="mx-auto min-h-[70vh] max-w-6xl px-4 py-10 text-muted-foreground sm:px-6"
        role="status"
      >
        Loading the analysis and its data…
      </p>
    );
  if (entry.kind === "notebook")
    return <NotebookContent entry={entry} loaded={loaded} tools={tools} />;
  return (
    <WorkspaceContent
      entry={entry}
      loaded={loaded}
      attempt={attempt}
      tools={tools}
    />
  );
}

function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
      onClick={() =>
        navigator.clipboard?.writeText(text).then(() => setCopied(true))
      }
    >
      {copied ? (
        <Check className="size-3.5" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/**
 * Read or Source on the header's facts line, with a way back to the
 * published text after edits. Hosts add their own actions after it.
 */
function ViewBar({
  tools,
  edited,
  onReset,
  children,
}: {
  tools: HTMLElement | null;
  edited: boolean;
  onReset: () => void;
  children?: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const source = params.get("view") === "source";
  const setView = (view: "" | "source") => {
    const next = new URLSearchParams(params);
    if (view) next.set("view", view);
    else next.delete("view");
    setParams(next, { replace: true });
  };
  if (!tools) return null;
  return createPortal(
    <div className="daily-notebook-bar">
      <div role="group" aria-label="View" className="daily-segmented">
        {(
          [
            ["", "Read", BookOpen],
            ["source", "Source", Code2],
          ] as const
        ).map(([value, label, Icon]) => (
          <button
            key={label}
            type="button"
            aria-pressed={source === Boolean(value)}
            onClick={() => setView(value)}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      {edited && (
        <p className="text-sm text-muted-foreground">
          Edited here only.{" "}
          <button
            type="button"
            className="text-site-accent hover:text-foreground"
            onClick={onReset}
          >
            Reset
          </button>
        </p>
      )}
      {children}
    </div>,
    tools
  );
}

function NotebookContent({
  entry,
  loaded,
  tools,
}: {
  entry: DailyEntry;
  loaded: LoadedEntry;
  tools: HTMLElement | null;
}) {
  const [params, setParams] = useSearchParams();
  // Source shows the notebook's text beside it. Edits there, or to a chart,
  // change this copy of the text only, until the page reloads.
  const source = params.get("view") === "source";
  const [text, setText] = useState(loaded.text);
  const edited = text !== loaded.text;
  const sourceResult = useMemo(
    () =>
      readNotebookText(text, {
        project: loaded.project,
        tables: loaded.tables,
        name: entry.title,
      }),
    [text, loaded.project, loaded.tables, entry.title]
  );
  const queryProblem = sourceResult.diagnostics.find(
    (item) => item.effect === "rows-missing"
  );
  // A query's rows don't depend on the text, so the first answer is kept:
  // an edit then doesn't reload the charts.
  const kept = useRef(new Map([[entry.query, loaded.rows]]));
  const keep = (id: string, rows: typeof loaded.rows) => {
    const found = kept.current.get(id);
    if (found) return found;
    kept.current.set(id, rows);
    return rows;
  };
  // While the first query's name matches none, its blocks show the rows of
  // the last one that did. Each other query still counts its own rows.
  const lastId = useRef(entry.query);
  if (loaded.project.queries.some((item) => item.id === sourceResult.queryId))
    lastId.current = sourceResult.queryId;
  const shownId = lastId.current;
  const rows = keep(shownId, sourceResult.rows);
  const queryRows = Object.fromEntries(
    Object.entries(sourceResult.queryRows).map(([id, found]) => [
      id,
      keep(id, found),
    ])
  );
  const typesOf = (queryId: string) =>
    queryId === entry.query ? loaded.fieldTypes : undefined;
  const sourceInvalid = sourceResult.diagnostics.some(
    (item) => item.severity === "error"
  );
  const sheets = useMemo(
    () => notebookSheets(parseNotebook(text)).sheets,
    [text]
  );
  // A book's sheets are named by its `#` headings and chosen in the URL, so
  // a link opens the sheet it points at.
  const book = sheets.length > 1;
  const [, title = "", body = text] = book
    ? []
    : (text.match(/^(# .+\n)([\s\S]*)$/) ?? []);
  const first = sheets[0]?.id ?? "";
  const sheet = params.get("sheet") ?? first;
  // Explore holds copies of charts pulled aside, and keeps what someone
  // changed there when another chart joins them.
  const [aside, setAside] = useState<{
    settings: SavedDataStructure;
    version: number;
    rowsOpen: boolean;
    queryId: string;
    data: typeof loaded.rows;
  }>();
  const latest = useRef<SavedDataStructure>(undefined);
  const open = (
    queryId: string,
    settings: SavedDataStructure,
    rowsOpen = false
  ) => {
    latest.current = settings;
    setAside((current) => ({
      settings,
      version: (current?.version ?? 0) + 1,
      rowsOpen,
      queryId,
      data: queryId === shownId ? rows : queryRows[queryId]!,
    }));
  };
  useEffect(() => {
    document.body.toggleAttribute("data-daily-aside", Boolean(aside));
    return () => document.body.removeAttribute("data-daily-aside");
  }, [aside]);
  const notebook = (
    <ExplorEdaNotebook
      onExploreChart={(id, settings, queryId = shownId) =>
        // Copies share the panel only while they count the same rows.
        open(
          queryId,
          exploreChartCopy(
            settings,
            id,
            aside?.queryId === queryId ? latest.current : undefined
          )
        )
      }
      // The page header shows the title; a notebook with one starts at its
      // lede, and edits put the title back.
      text={body}
      onTextChange={source ? (next) => setText(title + next) : undefined}
      data={rows}
      queries={queryRows}
      fieldTypes={typesOf(shownId)}
      name={entry.title}
      layout="sections"
      sheet={sheet}
      onSheetChange={(id) => {
        const next = new URLSearchParams(params);
        if (id === first) next.delete("sheet");
        else next.set("sheet", id);
        setParams(next);
      }}
    />
  );
  return (
    <div
      className={`daily-notebook mx-auto px-4 sm:px-6 ${source ? "max-w-[1440px]" : "max-w-6xl"}`}
    >
      <ViewBar
        tools={tools}
        edited={edited}
        onReset={() => setText(loaded.text)}
      >
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          disabled={sourceInvalid}
          aria-describedby={
            sourceInvalid ? "daily-explore-unavailable" : undefined
          }
          onClick={() =>
            open(shownId, exploreChartCopy(sourceResult.settings, ""), true)
          }
        >
          <Rows3 aria-hidden="true" />
          Explore rows
        </Button>
        {sourceInvalid && (
          <span
            id="daily-explore-unavailable"
            role="status"
            className="text-sm text-destructive"
          >
            Fix the source errors to explore rows.
          </span>
        )}
      </ViewBar>
      {queryProblem && (
        <p role="alert" className="text-sm text-destructive">
          Line {queryProblem.line}: {queryProblem.message} Showing the last
          valid data.
        </p>
      )}
      {aside && (
        <ExploreAside
          data={aside.data}
          fieldTypes={typesOf(aside.queryId)}
          settings={aside.settings}
          version={aside.version}
          rowsOpen={aside.rowsOpen}
          onChange={(settings) => {
            latest.current = settings;
          }}
          onClose={() => setAside(undefined)}
        />
      )}
      {source ? (
        <div className="daily-source">
          <section aria-label="Notebook text" className="daily-source-text">
            <header>
              <span className="font-mono">{entry.entry}</span>
              <CopyText text={text} />
            </header>
            <NotebookSourceEditor
              value={text}
              onChange={setText}
              language="notebook"
              label={`${entry.entry} text`}
            />
          </section>
          <div className="min-w-0">{notebook}</div>
        </div>
      ) : (
        notebook
      )}
    </div>
  );
}

function WorkspaceContent({
  entry,
  loaded,
  attempt,
  tools,
}: {
  entry: DailyEntry;
  loaded: LoadedEntry;
  attempt: number;
  tools: HTMLElement | null;
}) {
  const { ref, height } = useFittedHeight();
  // Source shows the dashboard text over the charts. Edits redraw them and
  // change this copy only; a line that doesn't compile keeps the last
  // charts that did and names the problem.
  const [params] = useSearchParams();
  const source = params.get("view") === "source";
  const [text, setText] = useState(loaded.text);
  const [settings, setSettings] = useState(loaded.settings);
  const [problem, setProblem] = useState("");
  const edit = (next: string) => {
    setText(next);
    const result = compileViews(next, { rows: loaded.rows });
    const [first] = result.diagnostics;
    setProblem(first ? `Line ${first.line}: ${first.message}` : "");
    const error = result.diagnostics.some((item) => item.severity === "error");
    if (!error && result.views[0]) setSettings(result.views[0].settings);
  };
  const guide =
    entry.kind === "dashboard" ? "How to explore it" : "Design notes";
  const wide = useWide();
  const notes = loaded.companion && (
    <section aria-label={guide} className="daily-guide daily-notebook">
      {entry.kind === "composition" && <h2>{guide}</h2>}
      <ExplorEdaNotebook
        text={loaded.companion}
        data={loaded.rows}
        name={guide}
      />
    </section>
  );
  const remake = Boolean(entry.original);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const host = ref.current!;
    const observer = new ResizeObserver(() => setWidth(host.clientWidth));
    setWidth(host.clientWidth);
    observer.observe(host);
    return () => observer.disconnect();
  }, [ref]);
  // A finding's row count filters the workspace to the rows it read, and
  // pressing it again clears that. The workspace reports its filters back,
  // so a filter cleared there unmarks the finding too.
  const [picked, setPicked] = useState({ index: -1 });
  const [filtered, setFiltered] = useState("");
  const shown = loaded.findings.findIndex(
    (finding) => finding.ids && rowsKey(finding.ids) === filtered
  );
  const heights = settings.charts
    .map((chart) => artboardRows(chart, width, settings.gridSettings))
    .join();
  // Grid markers guide someone moving charts; a reader sees only the charts.
  const saved = useMemo(
    () => ({
      ...settings,
      gridSettings: {
        ...settings.gridSettings,
        showBackgroundMarkers: false,
      },
      charts: settings.charts.map((chart, index) => ({
        ...chart,
        layout: { ...chart.layout, h: Number(heights.split(",")[index]) },
      })),
      workspaceFilters: [
        ...(settings.workspaceFilters ?? []),
        ...(picked.index >= 0
          ? [
              {
                type: "value" as const,
                field: "__ID",
                values: loaded.findings[picked.index]!.ids ?? [],
              },
            ]
          : []),
      ],
    }),
    [settings, loaded.findings, heights, picked]
  );
  const brief = (
    <div className="daily-brief mx-auto max-w-6xl px-4 sm:px-6">
      <Findings
        loaded={loaded}
        shown={shown}
        onShow={(index) => {
          const next = index === shown ? -1 : index;
          setPicked({ index: next });
          // A restore from saved settings doesn't report back, so mark
          // the filter here.
          setFiltered(next < 0 ? "" : rowsKey(loaded.findings[next]!.ids));
        }}
      />
      {wide && notes}
    </div>
  );
  return (
    <>
      <ViewBar
        tools={tools}
        edited={text !== loaded.text}
        onReset={() => {
          setText(loaded.text);
          setSettings(loaded.settings);
          setProblem("");
        }}
      />
      {/* What the data shows, beside how to check it: a dashboard's steps to
          try or a composition's design notes. Narrow screens read them after
          the charts, so the charts come first. */}
      {source ? (
        <section
          aria-label={`${kindLabels[entry.kind]} text`}
          className="daily-source-text daily-workspace-source mx-auto mb-4 max-w-[1440px] px-4 sm:px-6"
        >
          <header>
            <span className="font-mono">{entry.entry}</span>
            {problem && (
              <span role="status" className="min-w-0 flex-1 text-destructive">
                {problem}
              </span>
            )}
            <CopyText text={text} />
          </header>
          <NotebookSourceEditor
            value={text}
            onChange={edit}
            language="eda"
            label={`${entry.entry} text`}
          />
        </section>
      ) : (
        !remake && brief
      )}
      <div className="daily-artboard-scroll mx-auto max-w-[1440px] px-4 sm:px-6">
        <div
          ref={ref}
          className="daily-workspace"
          style={{
            ...workspaceHeights(settings),
            ...(height && { height }),
          }}
          aria-label={`${kindLabels[entry.kind]} workspace`}
        >
          {width > 0 && (
            <ExplorEda
              key={`${entry.id}-${attempt}`}
              data={loaded.rows}
              fieldTypes={loaded.fieldTypes}
              savedData={saved}
              onStateChange={(state) =>
                setFiltered(
                  rowsKey(
                    state.workspaceFilters?.flatMap((filter) =>
                      filter.type === "value" && filter.field === "__ID"
                        ? filter.values
                        : []
                    )
                  )
                )
              }
            />
          )}
        </div>
      </div>
      {/* A remake is its picture, so its findings and notes follow it. */}
      {remake && !source && <div className="mt-8">{brief}</div>}
      {!wide && !source && notes && (
        <div className="mx-auto mt-8 max-w-6xl px-4 sm:px-6">{notes}</div>
      )}
    </>
  );
}

function DayLink({
  entry,
  direction,
  remake,
}: {
  entry?: DailyEntry;
  direction: "older" | "newer";
  remake: boolean;
}) {
  const label =
    (direction === "older" ? "Previous" : "Next") + (remake ? "" : " day");
  if (!entry)
    return (
      <span
        role="link"
        aria-disabled="true"
        className="inline-flex items-center gap-1 text-muted-foreground/50"
      >
        {direction === "older" && (
          <ChevronLeft className="size-4" aria-hidden="true" />
        )}
        {label}
        {direction === "newer" && (
          <ChevronRight className="size-4" aria-hidden="true" />
        )}
      </span>
    );
  return (
    <Link
      to={dailyPath(entry)}
      aria-label={`${label}: ${entry.title}`}
      className="inline-flex items-center gap-1 rounded-sm text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {direction === "older" && (
        <ChevronLeft className="size-4" aria-hidden="true" />
      )}
      {label}
      {direction === "newer" && (
        <ChevronRight className="size-4" aria-hidden="true" />
      )}
    </Link>
  );
}

/**
 * A series read as one book: its parts are tabs, and the current part's
 * page is the open sheet. Each part keeps its own day and address.
 */
function SeriesTabs({ entry, all }: { entry: DailyEntry; all: DailyEntry[] }) {
  if (!entry.series) return null;
  // Every part counts, so "part 1 of 3" holds before the others' days; a
  // part whose day has not come is named but not linked.
  const today = todayKey();
  const parts = all
    .filter((item) => item.series?.id === entry.series!.id)
    .sort((a, b) => a.series!.part - b.series!.part);
  return (
    <nav aria-label={entry.series.title} className="daily-book mt-5">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          {entry.series.title}
        </span>
        {" · "}part {entry.series.part} of {parts.length}
      </p>
      <ol className="daily-book-tabs">
        {parts.map((part) => {
          const label = part.series!.label ?? `Part ${part.series!.part}`;
          const index = (
            <span className="daily-book-index" aria-hidden="true">
              {part.series!.part}
            </span>
          );
          return (
            <li key={part.id}>
              {part.published > today && part.id !== entry.id ? (
                <span
                  className="daily-book-tab daily-book-tab-later"
                  aria-label={partName(
                    part.series!.part,
                    part.series!.label,
                    `${formatDay(part.published)}: ${part.title}`
                  )}
                >
                  {index}
                  {label}
                </span>
              ) : (
                <Link
                  to={dailyPath(part)}
                  aria-current={part.id === entry.id ? "page" : undefined}
                  aria-label={partName(
                    part.series!.part,
                    part.series!.label,
                    part.title
                  )}
                  className="daily-book-tab"
                >
                  {index}
                  {label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Left and right arrows step to the previous and next day, unless a control,
 * chart, or text field has focus and may use the arrows itself.
 */
function useDayKeys(older?: DailyEntry, newer?: DailyEntry) {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        (event.target instanceof HTMLElement &&
          event.target !== document.body &&
          !event.target.matches("a"))
      )
        return;
      const to =
        event.key === "ArrowLeft"
          ? older
          : event.key === "ArrowRight"
            ? newer
            : undefined;
      if (!to) return;
      event.preventDefault();
      navigate(dailyPath(to));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, older, newer]);
}

export default function DailyEntryPage() {
  const { slug } = useParams();
  const { data, error } = useDailyCatalog();
  const entry = data?.entries.find((item) => item.slug === slug);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [slug]);
  // A remake's neighbors are the other remakes; a daily piece's, its days.
  const remake = Boolean(entry?.original);
  const published = data
    ? (remake ? remakeEntries : publishedEntries)(data.entries)
    : [];
  const index = entry
    ? published.findIndex((item) => item.id === entry.id)
    : -1;
  const newer = index > 0 ? published[index - 1] : undefined;
  const older = !entry
    ? undefined
    : index >= 0
      ? published[index + 1]
      : published[0];
  useDayKeys(older, newer);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  if (!data)
    return (
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SiteNav current="daily" />
        <main>
          <p className="min-h-[70vh] py-10" role={error ? "alert" : "status"}>
            {error || "Loading the collection…"}
          </p>
        </main>
      </div>
    );
  if (!entry)
    return (
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SiteNav current="daily" />
        <main>
          <h1 className="mt-10 text-2xl font-semibold">Piece not found</h1>
          <Link className="mt-4 inline-block text-site-accent" to="/daily">
            Browse the archive
          </Link>
        </main>
      </div>
    );
  const related = remake
    ? published.filter((item) => item.id !== entry.id).slice(0, 4)
    : entry.related
        .map((id) => published.find((item) => item.id === id))
        .filter((item): item is DailyEntry => Boolean(item))
        .slice(0, 4);
  const source = data.datasets.find((dataset) => dataset.id === entry.family);
  const tables = data.tables[entry.family] ?? [];
  const scheduled = entry.published > todayKey();

  return (
    <div className="daily-page pb-16">
      <DailyMeta heading={entry.title} description={entry.summary} />
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SiteNav current={remake ? "remakes" : "daily"} />
        <header className="pb-6 pt-8">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-sm">
            <p className="text-muted-foreground">
              <Link
                to={remake ? "/remakes" : "/daily"}
                className={siteLinkClass}
              >
                {remake ? "Remakes" : "Daily data viz"}
              </Link>
              {!remake && (
                <>
                  {" / "}
                  <time dateTime={entry.published}>
                    {formatDay(entry.published, true)}
                  </time>
                </>
              )}
              {!remake && scheduled && " · scheduled, not yet listed"}
            </p>
            <nav
              aria-label={remake ? "Remakes" : "Days"}
              className="flex gap-5"
            >
              <DayLink entry={older} direction="older" remake={remake} />
              <DayLink entry={newer} direction="newer" remake={remake} />
            </nav>
          </div>
          <h1 className="mt-4 max-w-4xl text-3xl font-bold leading-tight tracking-tight text-site-ink text-balance sm:text-4xl">
            {entry.title}
          </h1>
          {entry.original && (
            <OriginalCredit original={entry.original} className="mt-3" />
          )}
          <p className="mt-3 max-w-3xl text-lg leading-relaxed text-muted-foreground">
            {entry.summary}
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="text-sm text-muted-foreground">
              {kindLabel(entry)} · {entry.industry} · {entry.analysis} ·{" "}
              <a href="#data" className={siteLinkClass}>
                {source?.title ?? entry.family}
              </a>
            </p>
            {/* Read and Source, and a notebook's Explore rows, land here,
                on the line the piece's facts already take. */}
            <div ref={setTools} className="daily-tools" />
          </div>
          <SeriesTabs entry={entry} all={data.entries} />
        </header>
      </div>
      <main>
        <EntryContent key={entry.id} entry={entry} tools={tools} />
        <footer className="mx-auto mt-12 max-w-6xl space-y-12 px-4 sm:px-6">
          {source && (
            <section
              id="data"
              aria-labelledby="data-heading"
              className="scroll-mt-8 border-t border-border pt-6"
            >
              <h2
                id="data-heading"
                className="text-lg font-semibold text-site-ink"
              >
                Data
              </h2>
              <div className="mt-3 grid gap-x-10 gap-y-4 text-sm leading-relaxed md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <div>
                  <p>
                    <a href={source.url} className={siteLinkClass}>
                      {source.title}
                    </a>
                    <span className="text-muted-foreground">
                      {" "}
                      · {source.publisher}
                    </span>
                  </p>
                  <p className="mt-1 text-muted-foreground">{source.notes}</p>
                  <p className="mt-1 text-muted-foreground">
                    {source.version} ·{" "}
                    <a href={source.license_url} className={siteLinkClass}>
                      {source.license}
                    </a>
                  </p>
                </div>
                <ul className="space-y-1">
                  {tables.map((table) => (
                    <li key={table.id}>
                      <a
                        href={assetPath(table.path)}
                        download
                        className={cn(
                          "inline-flex items-center gap-1.5",
                          siteLinkClass
                        )}
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        {table.path.split("/").pop()}
                      </a>{" "}
                      <span className="tabular-nums text-muted-foreground">
                        {table.rows.toLocaleString()} rows
                      </span>
                    </li>
                  ))}
                  <li>
                    <a
                      href={assetPath(entry.entryPath)}
                      download
                      className={cn(
                        "inline-flex items-center gap-1.5",
                        siteLinkClass
                      )}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      {entry.entry}
                    </a>{" "}
                    <Link
                      to="?view=source"
                      onClick={() => window.scrollTo(0, 0)}
                      className="text-muted-foreground underline-offset-2 transition-colors duration-150 hover:text-foreground hover:underline"
                    >
                      view source
                    </Link>
                  </li>
                </ul>
              </div>
            </section>
          )}
          {related.length > 0 && (
            <section aria-labelledby="related-heading">
              <h2
                id="related-heading"
                className="text-lg font-semibold text-site-ink"
              >
                {remake ? "More remakes" : "More on this data"}
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-x-5 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
                {related.map((item) => (
                  <DailyCard key={item.id} entry={item} showQuestion={false} />
                ))}
              </div>
            </section>
          )}
          <nav
            aria-label={remake ? "More remakes" : "More days"}
            className="flex justify-between gap-6 border-t border-border pt-6 text-sm"
          >
            <DayLink entry={older} direction="older" remake={remake} />
            <DayLink entry={newer} direction="newer" remake={remake} />
          </nav>
        </footer>
      </main>
    </div>
  );
}
