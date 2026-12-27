import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Check, CircleAlert, Pencil } from "lucide-react";
import { toast } from "sonner";
import type { DeclaredFieldType } from "@/lib/declaredFieldTypes";
import type { DslField } from "@/lib/dsl/compile";
import {
  compileNotebook,
  notebookSheets,
  withoutHeading,
  writeBackChart,
  writeBackSettings,
  type NotebookBlockResult,
  type NotebookCompileResult,
  type NotebookSegment,
  type NotebookSheet,
} from "@/lib/notebook";
import type { DslDiagnostic } from "@/lib/dsl";
import { resolveThemeId } from "@/lib/themes";
import {
  DataLayerContext,
  DataLayerProvider,
  useDataLayer,
  type DatumObject,
  type StateChangeSource,
} from "@/providers/DataLayerProvider";
import type { FindingResult } from "@/lib/notebook/findings";
import type { ChartSettings } from "@/types/ChartTypes";
import { restrictToPopulation } from "@/lib/chartPopulation";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import { CalculationEditorProvider } from "../calculations/CalculationEditor";
import { GlobalAlertDialog } from "../GlobalAlertDialog";
import { ChartDraftProvider } from "../plot/ChartDraftContext";
import {
  FACET_GAP,
  FACET_MIN_HEIGHT,
  wrapFacetColumns,
} from "../charts/FacetRelated/facetLayout";
import { GridChartPanel } from "../GridChartPanel";
import { Button } from "../ui/button";
import { Toaster } from "../ui/sonner";
import {
  NotebookFindingsProvider,
  useFindingResults,
} from "./NotebookFindings";
import { NotebookKeepContext, type NotebookKeepValue } from "./NotebookKeep";
import { NotebookProse } from "./NotebookProse";
import { NotebookSourceEditor } from "./NotebookSourceEditor";
import "./notebook.css";

export interface ExplorEdaNotebookProps {
  /** The notebook's text: Markdown with `eda` blocks. */
  text: string;
  /** The rows the notebook's blocks chart, such as a project query's result. */
  data: DatumObject[];
  /**
   * Rows of other queries, by query ID. A block whose `eda query=` names one
   * of them charts those rows instead, and its definitions reach only the
   * blocks that name the same query. Charts of different queries never
   * share a selection or a `filter`. A block that names a query missing here
   * charts nothing; say why in `problems`. Omit `queries` to chart every
   * block from `data`.
   */
  queries?: Record<string, DatumObject[]>;
  /**
   * The fields `data` has, as `readNotebookText` returns them. Pass them so
   * the blocks keep their charts while the data has no rows.
   */
  fields?: readonly DslField[];
  /** The fields of the rows in `queries`, by query ID. */
  queryFields?: Record<string, readonly DslField[]>;
  /**
   * Problems the host found in the text, such as a query it doesn't have.
   * Each shows in the block that holds its line.
   */
  problems?: readonly DslDiagnostic[];
  /** Field types the data's source declares. */
  fieldTypes?: Record<string, DeclaredFieldType>;
  /** The notebook's name when no `dashboard` line gives one. */
  name?: string;
  /** Chart and filter edits, as `ExplorEda` reports them. */
  onStateChange?: (settings: SavedDataStructure) => void;
  /**
   * The notebook's new text after a chart edit made in the app, changed only
   * where the edit says. Without it, chart edits stay on screen and the
   * text never changes.
   */
  onTextChange?: (text: string) => void;
  /**
   * Each block's last text that worked. Pass the same ref when the host
   * remounts the notebook, such as after reloading its file, so a broken
   * block keeps showing its last results.
   */
  lastValid?: MutableRefObject<Record<number, string>>;
  /**
   * `"sections"` sets each `##` section's text beside its charts once the
   * notebook is at least 960 pixels wide, so the headings and findings read
   * down one column. Narrower notebooks, and notebooks that can be edited,
   * keep the single reading column.
   */
  layout?: "column" | "sections";
  /**
   * The sheet to show, by its id, in a notebook with two or more `#`
   * headings. Each heading starts a sheet, read one at a time; the text
   * before the first is the lede above them. Omit it and the notebook keeps
   * its own choice, starting from `defaultSheet` or the first sheet.
   */
  sheet?: string;
  defaultSheet?: string;
  /** Someone chose a sheet, by its id. */
  onSheetChange?: (id: string) => void;
  /**
   * Shows an Explore button on each chart. It reports the chart's id and the
   * notebook's settings as they are now; `exploreChartCopy` turns them into
   * a workspace to open beside the notebook. A chart of one of `queries`
   * also reports that query's ID, so the host can pass its rows.
   */
  onExploreChart?: (
    chartId: string,
    settings: SavedDataStructure,
    queryId?: string
  ) => void;
}

/** The host's problems, by the index of the block that shows them. */
const HostProblems = createContext<ReadonlyMap<number, DslDiagnostic[]>>(
  new Map()
);

/** The host's Explore action for notebook charts, when it offers one. */
const ExploreChart = createContext<
  ExplorEdaNotebookProps["onExploreChart"] | undefined
>(undefined);

/** Below this width, a sections layout falls back to the reading column. */
const SECTIONS_MIN_WIDTH = 960;
/** The text column of a section, and the gap before its charts. */
const NOTES_WIDTH = 300;
const NOTES_GAP = 40;
/** The reading column's widest charts. */
const COLUMN_MAX_WIDTH = 880;

/** A notebook facet panel's height; the layout's minimum plus some air. */
const FACET_PANEL_HEIGHT = FACET_MIN_HEIGHT + 10;
/** The chart panel's frame, header, and the facet bar above the panels. */
const FACET_CHROME = 100;
/** Past this, a facet pages instead of growing. */
const FACET_MAX_HEIGHT = 1100;

/**
 * How tall a wrap facet draws: one row of panels for each row the facet
 * layout makes at this width, so none page until the cap. Undefined for a
 * chart that is not a wrap facet.
 */
function facetHeight(chart: ChartSettings, width: number, rows: DatumObject[]) {
  const facet = chart.facet;
  if (!facet?.enabled || facet.type !== "wrap" || !facet.rowVariable) return;
  // Aggregate charts facet only as series bars, as the chart panel does.
  if (
    "aggregateId" in chart &&
    chart.aggregateId &&
    !(chart.type === "bar" && chart.seriesField)
  )
    return;
  const panels = Math.min(
    new Set(rows.map((row) => row[facet.rowVariable])).size,
    facet.visibleFacetIds?.length ?? Infinity
  );
  // The chart panel insets its body 12 pixels on each side.
  const columns = wrapFacetColumns(width - 24, facet.columnCount);
  const rowCount = Math.max(1, Math.ceil(panels / columns));
  return Math.max(
    380,
    Math.min(
      FACET_MAX_HEIGHT,
      FACET_CHROME + rowCount * (FACET_PANEL_HEIGHT + FACET_GAP) - FACET_GAP
    )
  );
}

/** How tall each kind of chart draws in the reading column. */
function chartHeight(chart: ChartSettings, width: number, categories?: number) {
  switch (chart.type) {
    case "metric-card":
      return 150;
    // A few bars need a short chart; two dozen need a tall one. A top N
    // draws its N bars and one for the rest, however many categories exist.
    // The header, axis, and status line take about 150 pixels, and a
    // `where.` chip one more line.
    case "row": {
      if (categories === undefined) return 380;
      const bars = chart.topN
        ? Math.min(categories, chart.topN + 1)
        : categories;
      return Math.min(
        640,
        150 +
          (chart.localFilters?.length ? 28 : 0) +
          bars * Math.max(chart.minRowHeight, chart.maxRowHeight)
      );
    }
    // A scatter's legends sit above and below its plot, so it grows with
    // the column to keep the plot near 3:2, plus room for a bubble legend.
    case "scatter":
      return (
        Math.round(Math.max(360, Math.min(560, width * 0.62))) +
        (chart.sizeField ? 80 : 0)
      );
    // A heatmap with many rows, such as 24 clock hours or 51 states, needs
    // room for each.
    case "heatmap":
      return categories === undefined
        ? 380
        : Math.max(380, Math.min(1120, 120 + categories * 20));
    // A pivot with one row field takes a row per category, its two header
    // rows, and the total.
    case "pivot":
      return categories === undefined
        ? 420
        : Math.min(420, 140 + (categories + 1) * 28);
    case "data-table":
    case "summary":
      return 420;
    default:
      return 380;
  }
}

/**
 * Compiles the notebook, keeping each block's last text that worked, so a
 * block being edited keeps showing its results until its text works again.
 */
export function useNotebookResult(
  text: string,
  data: DatumObject[],
  name?: string,
  memory?: MutableRefObject<Record<number, string>>,
  scope?: NotebookScope,
  fields?: readonly DslField[]
): NotebookCompileResult {
  const ownMemory = useRef<Record<number, string>>({});
  const lastValid = memory ?? ownMemory;
  const groups = scope?.groups;
  const group = scope?.group ?? "";
  return useMemo(() => {
    const result = compileNotebook(text, {
      rows: data,
      fields,
      name,
      lastValid: lastValid.current,
      groups,
      group,
    });
    // Other queries' blocks keep what they had; they compile on their own.
    const next: Record<number, string> = {};
    for (const block of result.blocks) {
      const own = result.notebook.blocks[block.index]!.text;
      const kept = lastValid.current[block.index];
      if (result.groups[block.index] === group && block.status === "ok") {
        next[block.index] = own;
      } else if (kept !== undefined) {
        next[block.index] = kept;
      }
    }
    lastValid.current = next;
    return result;
  }, [text, data, fields, name, lastValid, groups, group]);
}

/** The names a provider knows while its data has no rows. */
const useFieldNames = (fields?: readonly DslField[]) =>
  useMemo(() => fields?.map((field) => field.name), [fields]);

/** Which blocks a compile covers: those of `group`, out of `groups`. */
export interface NotebookScope {
  groups: readonly string[];
  group?: string;
}

/** How long after a key press or pointer press a change counts as an edit. */
const INPUT_WINDOW = 2000;

/** When someone last pressed a key or pointer, typed, or picked a value. */
function useLastInput() {
  const last = useRef(-Infinity);
  useEffect(() => {
    const mark = () => {
      last.current = performance.now();
    };
    const events = ["pointerdown", "keydown", "input", "change"] as const;
    for (const name of events) {
      document.addEventListener(name, mark, true);
    }
    return () => {
      for (const name of events) {
        document.removeEventListener(name, mark, true);
      }
    };
  }, []);
  return last;
}

function useWidth() {
  const ref = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/**
 * A notebook: prose and the results of its `eda` blocks in one reading
 * column. Every block's definitions apply to the whole notebook, and each
 * chart's clicks and brushes stay with that chart.
 */
/**
 * Chart edits made in the app, written back into the notebook's text. One
 * per query the notebook charts, each with its own blocks and rows.
 */
function useNotebookEdits({
  text,
  result,
  data,
  fields,
  name,
  memory,
  scope,
  onStateChange,
  onTextChange,
}: {
  text: string;
  result: NotebookCompileResult;
  data: DatumObject[];
  fields?: readonly DslField[];
  name?: string;
  memory: MutableRefObject<Record<number, string>>;
  scope?: NotebookScope;
  onStateChange?: (settings: SavedDataStructure) => void;
  onTextChange?: (text: string) => void;
}) {
  // After a splice, the app already shows what the new text says, so the
  // settings stay as they are; restoring them would close open editors.
  const written = useRef<
    { text: string; settings: SavedDataStructure } | undefined
  >(undefined);
  const [revert, setRevert] = useState(0);
  const refusedFor = useRef<string | undefined>(undefined);
  // The settings as the app holds them; an edit is the change from these.
  const applied = useRef<SavedDataStructure | undefined>(undefined);
  const lastInput = useLastInput();
  const savedData = useMemo(() => {
    void revert;
    return written.current?.text === text
      ? written.current.settings
      : structuredClone(result.settings);
  }, [result, text, revert]);
  // A broken block's stand-in text compiles the same way here.
  const options = () => ({
    rows: data,
    fields,
    name,
    lastValid: memory.current,
    groups: scope?.groups,
    group: scope?.group,
  });

  const handleStateChange = (
    settings: SavedDataStructure,
    { source, held }: { source: StateChangeSource; held: boolean }
  ) => {
    onStateChange?.(settings);
    if (!onTextChange) return;
    const previous = applied.current;
    applied.current = settings;
    // Charts also save what they fill in as they draw, such as a series'
    // color. Only a change that follows someone's input is an edit, or one
    // in an editor still open, however long ago they typed.
    const typed =
      (held && source === "person") ||
      performance.now() - lastInput.current <= INPUT_WINDOW;
    if (!previous || !typed) {
      return;
    }
    const { text: next, results } = writeBackSettings(
      text,
      result,
      previous,
      settings,
      options()
    );
    const refused = results.find((item) => item.kind === "unsupported");
    // A refused edit is undone once, so the charts match the text again.
    // If a control makes it again at once, it stays on screen unsaved.
    if (refused && refusedFor.current !== text) {
      refusedFor.current = text;
      toast.error(refused.reason ?? "That change can't be saved as text.");
      written.current = undefined;
      setRevert((count) => count + 1);
    }
    if (next !== text) {
      written.current = results.every((item) => item.kind !== "rewrite")
        ? { text: next, settings: savedData }
        : undefined;
      onTextChange(next);
    }
  };

  const keep: NotebookKeepValue | null = onTextChange
    ? {
        kept: (chartId) =>
          result.settings.charts.find((chart) => chart.id === chartId)
            ?.filters ?? [],
        keep: (chart) => {
          const outcome = writeBackChart(text, result, chart, options());
          if (outcome.kind === "unsupported") {
            toast.error(outcome.reason ?? "That selection can't be kept.");
            return;
          }
          if (outcome.text !== text) {
            // The new text compiles to the selection the charts already show.
            written.current = undefined;
            onTextChange(outcome.text);
          }
        },
      }
    : null;

  return {
    keep,
    provider: {
      savedData,
      onStateChange: handleStateChange,
      onSavedDataApplied: (settings: SavedDataStructure) => {
        applied.current = settings;
        // Charts fill in what they draw once settings arrive; only input
        // that comes after counts as an edit.
        lastInput.current = -Infinity;
      },
    },
  };
}

/** Another query's store, block results, and live findings. */
interface QueryScopeValue {
  store: unknown;
  result: NotebookCompileResult;
  keep: NotebookKeepValue | null;
  findings: ReadonlyMap<string, FindingResult>;
}

/** The notebook's other queries, by ID, for the blocks that chart them. */
const QueryScopes = createContext<ReadonlyMap<string, QueryScopeValue>>(
  new Map()
);

/**
 * Holds one other query's charts: a store over its rows, compiled from the
 * blocks that name it. Its children still see the notebook's own store; a
 * block of this query switches to this one through `QueryScopes`.
 */
function QueryScope({
  group,
  groups,
  rows,
  fields,
  text,
  name,
  memory,
  onTextChange,
  children,
}: {
  group: string;
  groups: readonly string[];
  rows: DatumObject[];
  fields?: readonly DslField[];
  text: string;
  name?: string;
  memory: MutableRefObject<Record<number, string>>;
  onTextChange?: (text: string) => void;
  children: ReactNode;
}) {
  const outer = useContext(DataLayerContext);
  const scope = useMemo(() => ({ groups, group }), [groups, group]);
  const result = useNotebookResult(text, rows, name, memory, scope, fields);
  const edits = useNotebookEdits({
    text,
    result,
    data: rows,
    fields,
    name,
    memory,
    scope,
    onTextChange,
  });
  return (
    <DataLayerProvider
      data={rows}
      fieldNames={useFieldNames(fields)}
      localSelections
      {...edits.provider}
    >
      <QueryScopeBridge
        group={group}
        result={result}
        keep={edits.keep}
        outer={outer}
      >
        {children}
      </QueryScopeBridge>
    </DataLayerProvider>
  );
}

function QueryScopeBridge({
  group,
  result,
  keep,
  outer,
  children,
}: {
  group: string;
  result: NotebookCompileResult;
  keep: NotebookKeepValue | null;
  outer: unknown;
  children: ReactNode;
}) {
  const store = useContext(DataLayerContext);
  const findings = useFindingResults();
  const scopes = useContext(QueryScopes);
  const value = useMemo(
    () => new Map(scopes).set(group, { store, result, keep, findings }),
    [scopes, group, store, result, keep, findings]
  );
  return (
    <QueryScopes.Provider value={value}>
      <DataLayerContext.Provider value={outer}>
        {children}
      </DataLayerContext.Provider>
    </QueryScopes.Provider>
  );
}

/** Findings of every query, for the prose; the notebook's own win a clash. */
function AllFindings({ children }: { children: ReactNode }) {
  const scopes = useContext(QueryScopes);
  const extra = useMemo(
    () => new Map([...scopes.values()].flatMap((item) => [...item.findings])),
    [scopes]
  );
  return (
    <NotebookFindingsProvider extra={extra}>
      {children}
    </NotebookFindingsProvider>
  );
}

/**
 * A notebook: prose and the results of its `eda` blocks in one reading
 * column. A block's definitions apply to every block of its query, and
 * each chart's clicks and brushes stay with that chart.
 */
export function ExplorEdaNotebook({
  text,
  data,
  queries,
  fields,
  queryFields,
  problems,
  fieldTypes,
  name,
  onStateChange,
  onTextChange,
  lastValid,
  layout = "column",
  sheet,
  defaultSheet,
  onSheetChange,
  onExploreChart,
}: ExplorEdaNotebookProps) {
  const ownMemory = useRef<Record<number, string>>({});
  const memory = lastValid ?? ownMemory;
  // A chart panel doesn't re-render for a new callback, so blocks get one
  // that stays the same and calls the host's latest.
  const host = useRef(onExploreChart);
  useEffect(() => {
    host.current = onExploreChart;
  });
  const explore = useCallback<NonNullable<typeof onExploreChart>>(
    (...args) => host.current?.(...args),
    []
  );
  // The same IDs keep the same groups, however often the rows change.
  const queryIds = queries && JSON.stringify(Object.keys(queries));
  const groups = useMemo(
    () => (queryIds ? (JSON.parse(queryIds) as string[]) : undefined),
    [queryIds]
  );
  const scope = useMemo(() => (groups ? { groups } : undefined), [groups]);
  const result = useNotebookResult(text, data, name, memory, scope, fields);
  const edits = useNotebookEdits({
    text,
    result,
    data,
    fields,
    name,
    memory,
    scope,
    onStateChange,
    onTextChange,
  });
  const hostProblems = useMemo(() => {
    const byBlock = new Map<number, DslDiagnostic[]>();
    const { blocks } = result.notebook;
    for (const item of problems ?? []) {
      // A problem with no line of its own shows in the first block.
      const at = blocks.findIndex(
        (block) =>
          item.line >= block.fenceLine &&
          item.line <= (block.closeLine ?? block.endLine)
      );
      const index = Math.max(at, 0);
      byBlock.set(index, [...(byBlock.get(index) ?? []), item]);
    }
    return byBlock;
  }, [problems, result]);
  // Only a query that a block charts needs a store of its own.
  const used = groups?.filter((group) => result.groups.includes(group)) ?? [];

  const column = (
    <AllFindings>
      <NotebookColumn
        result={result}
        layout={layout}
        sheet={sheet}
        defaultSheet={defaultSheet}
        onSheetChange={onSheetChange}
        onSegmentChange={
          onTextChange
            ? (segment, next) =>
                onTextChange(replaceSegment(text, segment, next))
            : undefined
        }
      />
    </AllFindings>
  );

  return (
    <DataLayerProvider
      data={data}
      fieldNames={useFieldNames(fields)}
      fieldTypes={fieldTypes}
      localSelections
      {...edits.provider}
    >
      <CalculationEditorProvider>
        <ChartDraftProvider>
          <HostProblems.Provider value={hostProblems}>
            <ExploreChart.Provider value={onExploreChart && explore}>
              <NotebookKeepContext.Provider value={edits.keep}>
                {used.reduceRight<ReactNode>(
                  (inner, group) => (
                    <QueryScope
                      key={group}
                      group={group}
                      groups={groups!}
                      rows={queries![group]!}
                      fields={queryFields?.[group]}
                      text={text}
                      name={name}
                      memory={memory}
                      onTextChange={onTextChange}
                    >
                      {inner}
                    </QueryScope>
                  ),
                  column
                )}
              </NotebookKeepContext.Provider>
            </ExploreChart.Provider>
          </HostProblems.Provider>
        </ChartDraftProvider>
      </CalculationEditorProvider>
      <GlobalAlertDialog />
      <Toaster />
    </DataLayerProvider>
  );
}

/** The notebook text with one segment's lines replaced. */
function replaceSegment(
  text: string,
  segment: NotebookSegment,
  next: string
): string {
  const lines = text.split(/\r?\n/);
  // An empty block's text goes on the line after its opening fence.
  const end = Math.max(segment.endLine, segment.startLine - 1);
  return [
    ...lines.slice(0, segment.startLine - 1),
    ...next.split("\n"),
    ...lines.slice(end),
  ].join("\n");
}

/** Words that name a section, without its number, for comparing titles. */
function headingKey(text: string) {
  return text
    .replace(/^#+\s*/, "")
    .replace(/^\d+[.)]\s*/, "")
    .trim()
    .toLowerCase();
}

function slug(text: string) {
  return headingKey(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

interface NotebookSection {
  /** The `##` line that opens it; absent for text before the first one. */
  heading?: string;
  notes: string[];
  blocks: NotebookBlockResult[];
}

/**
 * Groups segments by their `##` headings: each section's text, including
 * a finding written after a chart, and the blocks that chart it.
 */
export function notebookSections(
  segments: readonly NotebookSegment[],
  blocks: readonly NotebookBlockResult[]
): NotebookSection[] {
  const sections: NotebookSection[] = [{ notes: [], blocks: [] }];
  const current = () => sections[sections.length - 1]!;
  for (const segment of segments) {
    if (segment.kind !== "prose") {
      current().blocks.push(blocks[segment.index]!);
      continue;
    }
    let fenced = false;
    let lines: string[] = [];
    const flush = () => {
      const text = lines.join("\n").trim();
      if (text) current().notes.push(text);
      lines = [];
    };
    for (const line of segment.text.split(/\r?\n/)) {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
      if (!fenced && /^##\s/.test(line)) {
        flush();
        sections.push({ heading: line, notes: [], blocks: [] });
      }
      lines.push(line);
    }
    flush();
  }
  return sections.filter(
    (section) => section.notes.length || section.blocks.length
  );
}

function NotebookSectionsView({
  segments,
  blocks,
  groups,
  width,
}: {
  segments: readonly NotebookSegment[];
  blocks: readonly NotebookBlockResult[];
  /** Each block's query; see NotebookCompileResult. */
  groups: readonly string[];
  width: number;
}) {
  const figureWidth = width - NOTES_WIDTH - NOTES_GAP;
  const charts = useDataLayer((state) => state.charts);
  const sections = notebookSections(segments, blocks);
  // Small multiples need the notebook's width for their columns, so a
  // section that draws them puts its text above them instead of beside.
  const wrapFacets = new Set(
    charts
      .filter((chart) => chart.facet?.enabled && chart.facet.type === "wrap")
      .map((chart) => chart.id)
  );
  const wide = (section: NotebookSection) =>
    section.blocks.some((block) =>
      block.charts.some(({ id }) => wrapFacets.has(id))
    );
  // A block that only defines fields draws nothing, so a section with no
  // other block is text, such as a lede followed by its field list.
  const draws = (section: NotebookSection) =>
    section.blocks.some(
      (block) => block.charts.length || block.diagnostics.length
    );
  // Text-only sections in a row, such as a takeaway and its limits, share it.
  const rows: NotebookSection[][] = [];
  for (const section of sections) {
    const last = rows[rows.length - 1];
    if (
      section.heading &&
      !draws(section) &&
      last?.[0]?.heading &&
      !draws(last[0]) &&
      last.length < 2
    )
      last.push(section);
    else rows.push([section]);
  }
  return rows.map((row, index) => {
    const [section] = row;
    if (row.length > 1 || !draws(section!))
      return (
        <div
          key={index}
          className={
            section!.heading ? "eda-notebook-closing" : "eda-notebook-intro"
          }
        >
          {row.map((item, at) => (
            <div
              key={at}
              id={item.heading ? slug(item.heading) : undefined}
              className="eda-notebook-segment"
            >
              <NotebookProse text={item.notes.join("\n\n")} />
              {item.blocks.map((block) => (
                <NotebookBlockView
                  key={block.index}
                  block={block}
                  group={groups[block.index] ?? ""}
                  width={width}
                  open={false}
                />
              ))}
            </div>
          ))}
        </div>
      );
    if (wide(section!))
      return (
        <section
          key={index}
          id={section!.heading ? slug(section!.heading) : undefined}
          className="eda-notebook-section"
          data-wide=""
        >
          <div className="eda-notebook-notes eda-notebook-segment">
            <NotebookProse text={section!.notes.join("\n\n")} />
          </div>
          <div className="eda-notebook-figures">
            {section!.blocks.map((block) => (
              <NotebookBlockView
                key={block.index}
                block={block}
                group={groups[block.index] ?? ""}
                width={width}
                open={false}
                heading={section!.heading}
              />
            ))}
          </div>
        </section>
      );
    return (
      <section
        key={index}
        id={section!.heading ? slug(section!.heading) : undefined}
        className="eda-notebook-section"
      >
        <div className="eda-notebook-notes eda-notebook-segment">
          <NotebookProse text={section!.notes.join("\n\n")} />
        </div>
        <div className="eda-notebook-figures">
          {section!.blocks.map((block) => (
            <NotebookBlockView
              key={block.index}
              block={block}
              group={groups[block.index] ?? ""}
              width={figureWidth}
              open={false}
              heading={section!.heading}
            />
          ))}
        </div>
      </section>
    );
  });
}

/** The sheets of a book, as tabs; arrows, Home, and End move between them. */
function SheetTabs({
  sheets,
  active,
  prefix,
  onSelect,
}: {
  sheets: NotebookSheet[];
  active: NotebookSheet;
  prefix: string;
  onSelect: (sheet: NotebookSheet) => void;
}) {
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const last = sheets.length - 1;
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % sheets.length
        : event.key === "ArrowLeft"
          ? (index + last) % sheets.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    onSelect(sheets[next]!);
    tabs.current[next]?.focus();
  };
  return (
    <div className="eda-notebook-sheets" role="tablist" aria-label="Sheets">
      {sheets.map((sheet, index) => (
        <button
          key={sheet.id}
          ref={(element) => {
            tabs.current[index] = element;
          }}
          type="button"
          role="tab"
          id={`${prefix}-tab-${sheet.id}`}
          aria-selected={sheet === active}
          aria-controls={`${prefix}-sheet-${sheet.id}`}
          tabIndex={sheet === active ? 0 : -1}
          className="eda-notebook-sheet-tab"
          onClick={() => onSelect(sheet)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          <span className="eda-notebook-sheet-index" aria-hidden="true">
            {index + 1}
          </span>
          {sheet.title}
        </button>
      ))}
    </div>
  );
}

/** A sheet's segments as a reader sees them: the heading is its tab. */
function withoutSheetHeading(segments: NotebookSegment[]): NotebookSegment[] {
  const [first, ...rest] = segments;
  if (!first || first.kind !== "prose") return segments;
  const text = withoutHeading(first.text);
  return text.trim() ? [{ ...first, text }, ...rest] : rest;
}

function NotebookColumn({
  result,
  layout,
  sheet,
  defaultSheet,
  onSheetChange,
  onSegmentChange,
}: {
  result: NotebookCompileResult;
  layout: "column" | "sections";
  sheet?: string;
  defaultSheet?: string;
  onSheetChange?: (id: string) => void;
  /** Present when the notebook's text can change. */
  onSegmentChange?: (segment: NotebookSegment, text: string) => void;
}) {
  const { ref, width } = useWidth();
  const prefix = useId();
  const { lede, sheets } = useMemo(
    () => notebookSheets(result.notebook),
    [result.notebook]
  );
  const book = sheets.length > 1;
  const [ownSheet, setOwnSheet] = useState(defaultSheet);
  const wanted = sheet ?? ownSheet;
  const active = sheets.find((item) => item.id === wanted) ?? sheets[0]!;
  const select = (next: NotebookSheet) => {
    if (next === active) return;
    if (sheet === undefined) setOwnSheet(next.id);
    onSheetChange?.(next.id);
  };
  // Prose segments go by their order in the file, which typing in them
  // doesn't change, so an open editor stays open while its neighbors change.
  const keys = useMemo(() => {
    const map = new Map<NotebookSegment, string>();
    let prose = 0;
    for (const segment of [...lede, ...sheets.flatMap((item) => item.segments)])
      map.set(
        segment,
        segment.kind === "prose" ? `prose-${prose++}` : `block-${segment.index}`
      );
    return map;
  }, [lede, sheets]);
  const themeId = resolveThemeId(useDataLayer((state) => state.theme));
  const setDarkMode = useDataLayer((state) => state.setDarkMode);
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setEditing((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  // Opening moves into the text; closing returns to the button. A block with
  // only definitions swaps its element as it opens, so look it up afterwards.
  const toggleAndFocus = (key: string) => {
    const open = !editing.has(key);
    flushSync(() => toggle(key));
    const tools = ref.current?.querySelector(`[data-edit="${key}"]`);
    if (!open) {
      tools?.querySelector("button")?.focus({ preventScroll: true });
      return;
    }
    const input = tools?.parentElement?.querySelector("textarea");
    input?.focus({ preventScroll: true });
    // The button follows the page down a tall block; its text opens at the top.
    const editor = input?.parentElement;
    if (editor && editor.getBoundingClientRect().top < 0) {
      editor.scrollIntoView({ block: "start" });
    }
  };
  const onEditorEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (!target.closest(".eda-notebook-source, [data-edit]")) return;
    const key = target
      .closest(".eda-notebook-segment")
      ?.querySelector<HTMLElement>(":scope > [data-edit]")?.dataset.edit;
    if (key && editing.has(key)) {
      event.preventDefault();
      toggleAndFocus(key);
    }
  };
  // Charts color their palettes for the surface they sit on.
  useEffect(() => {
    const update = () =>
      setDarkMode(
        Boolean(ref.current?.closest(".dark")) ||
          document.documentElement.classList.contains("dark")
      );
    update();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, [ref, setDarkMode]);

  const sections =
    layout === "sections" && !onSegmentChange && width >= SECTIONS_MIN_WIDTH;
  const shown =
    book && !onSegmentChange
      ? withoutSheetHeading(active.segments)
      : active.segments;
  const render = (segments: NotebookSegment[]) =>
    sections ? (
      <NotebookSectionsView
        segments={segments}
        blocks={result.blocks}
        groups={result.groups}
        width={width}
      />
    ) : (
      segments.map((segment) => {
        const key = keys.get(segment) ?? `line-${segment.startLine}`;
        const open = editing.has(key);
        const edit = onSegmentChange && (
          <EditToggle
            id={key}
            open={open}
            kind={segment.kind}
            onToggle={() => toggleAndFocus(key)}
          />
        );
        const editor = open && onSegmentChange && (
          <NotebookSourceEditor
            value={segment.text}
            language={segment.kind === "prose" ? "markdown" : "eda"}
            label={
              segment.kind === "prose"
                ? "Markdown text"
                : `Block ${segment.index + 1} text`
            }
            onChange={(next) => onSegmentChange(segment, next)}
          />
        );
        return segment.kind === "prose" ? (
          <div
            key={key}
            className="eda-notebook-segment"
            data-open={open || undefined}
          >
            {edit}
            {editor || <NotebookProse text={segment.text} />}
          </div>
        ) : (
          <NotebookBlockView
            key={key}
            block={result.blocks[segment.index]!}
            group={result.groups[segment.index] ?? ""}
            width={Math.min(width, COLUMN_MAX_WIDTH)}
            edit={edit}
            editor={editor}
            open={open}
          />
        );
      })
    );
  return (
    <div
      className="eda-workspace eda-notebook bg-background text-foreground"
      data-eda-theme={themeId}
      data-sheets={book || undefined}
      data-editable={onSegmentChange ? true : undefined}
    >
      <article
        ref={ref}
        onKeyDown={onSegmentChange && onEditorEscape}
        className="eda-notebook-column"
        data-layout={
          layout === "sections" && !onSegmentChange ? "sections" : undefined
        }
        data-wide={sections || undefined}
      >
        {book && lede.length > 0 && (
          <div className="eda-notebook-lede">{render(lede)}</div>
        )}
        {book && (
          <SheetTabs
            sheets={sheets}
            active={active}
            prefix={prefix}
            onSelect={select}
          />
        )}
        {book ? (
          <div
            key={active.id}
            role="tabpanel"
            id={`${prefix}-sheet-${active.id}`}
            aria-labelledby={`${prefix}-tab-${active.id}`}
            className="eda-notebook-sheet"
            data-sheet={active.id}
          >
            {render(shown)}
          </div>
        ) : (
          render(shown)
        )}
      </article>
    </div>
  );
}

/**
 * Opens or closes a segment's text, from the gutter to its left. The button
 * doesn't move when the text opens.
 */
function EditToggle({
  id,
  open,
  kind,
  onToggle,
}: {
  id: string;
  open: boolean;
  kind: NotebookSegment["kind"];
  onToggle: () => void;
}) {
  const name = kind === "prose" ? "Edit text" : "Edit block";
  return (
    <div className="eda-notebook-segment-tools" data-edit={id}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={open ? "Done" : name}
        tooltip={
          open
            ? "Done: close the editor (Esc). Changes are already saved"
            : kind === "prose"
              ? "Edit text as Markdown"
              : "Edit block: its dashboard text; charts update as you type"
        }
        onClick={onToggle}
      >
        {open ? (
          <Check className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Pencil className="h-4 w-4" aria-hidden="true" />
        )}
      </Button>
    </div>
  );
}

interface BlockViewProps {
  block: NotebookBlockResult;
  /** The query the block belongs to; "" for the notebook's own. */
  group: string;
  width: number;
  edit?: ReactNode;
  editor?: ReactNode;
  open: boolean;
  /** The section's heading; a chart title that repeats it is not shown. */
  heading?: string;
}

/**
 * A block's results. A block of another query draws from that query's
 * store, with its own calculation editor and chart drafts.
 */
function NotebookBlockView(props: BlockViewProps) {
  const scopes = useContext(QueryScopes);
  const scope = props.group ? scopes.get(props.group) : undefined;
  const explore = useContext(ExploreChart);
  if (!scope) return <BlockBody {...props} />;
  return (
    <ExploreChart.Provider
      value={
        explore &&
        ((id, settings) => explore(id, settings, props.group as string))
      }
    >
      <DataLayerContext.Provider value={scope.store}>
        <NotebookKeepContext.Provider value={scope.keep}>
          <CalculationEditorProvider>
            <ChartDraftProvider>
              <BlockBody
                {...props}
                block={scope.result.blocks[props.block.index] ?? props.block}
              />
            </ChartDraftProvider>
          </CalculationEditorProvider>
        </NotebookKeepContext.Provider>
      </DataLayerContext.Provider>
    </ExploreChart.Provider>
  );
}

function BlockBody({
  block,
  width,
  edit,
  editor,
  open,
  heading,
}: BlockViewProps) {
  const charts = useDataLayer((state) => state.charts);
  const rows = useDataLayer((state) => state.data);
  const saveToStructure = useDataLayer((state) => state.saveToStructure);
  const getColumnData = useDataLayer((state) => state.getColumnData);
  const explore = useContext(ExploreChart);
  // Counts the categories a chart draws: a calculated field reads its own
  // column, and a chart's where filter drops rows outside it.
  const distinct = (chart: ChartSettings & { field: string }) => {
    const column = getColumnData(chart.field);
    const ids = restrictToPopulation(
      rows.map((row) => row.__ID),
      { localFilters: chart.localFilters },
      getColumnData
    );
    return new Set(ids.map((id) => column[id])).size;
  };
  const byId = useMemo(
    () => new Map(charts.map((chart) => [chart.id, chart])),
    [charts]
  );
  const hostProblems = useContext(HostProblems).get(block.index);
  const problems = hostProblems
    ? [...hostProblems, ...block.diagnostics]
    : block.diagnostics;
  const empty = !block.charts.length;
  if (empty && !problems.length && !open) {
    const names = [
      ...block.aliases,
      ...block.calculations,
      ...block.findings.map((name) => `@${name}`),
    ];
    return names.length || edit ? (
      <div className="eda-notebook-segment">
        {edit}
        <p className="eda-notebook-defines">
          {names.length ? `Defines ${names.join(", ")}` : "Definitions"}
        </p>
      </div>
    ) : null;
  }
  return (
    <section
      className="eda-notebook-block eda-notebook-segment"
      data-block={block.index}
      data-status={block.status}
      data-open={open || undefined}
      aria-label={`Block ${block.index + 1}`}
    >
      {edit}
      {editor}
      {problems.length > 0 && (
        <BlockProblems block={block} problems={problems} />
      )}
      {width > 0 &&
        block.charts.map(({ id }) => {
          const chart = byId.get(id);
          return chart ? (
            <div
              key={id}
              className="eda-notebook-output"
              data-chart-id={id}
              data-title-repeats={
                (heading &&
                  chart.title &&
                  headingKey(chart.title) === headingKey(heading)) ||
                undefined
              }
              tabIndex={-1}
            >
              <GridChartPanel
                settings={chart}
                onExplore={explore && (() => explore(id, saveToStructure()))}
                width={width}
                height={
                  facetHeight(chart, width, rows) ??
                  chartHeight(
                    chart,
                    width,
                    chart.type === "row"
                      ? distinct(chart)
                      : chart.type === "heatmap"
                        ? Math.min(
                            distinct(chart),
                            chart.maxCategories ?? Infinity
                          )
                        : chart.type === "pivot" && chart.rowFields.length === 1
                          ? distinct({ ...chart, field: chart.rowFields[0]! })
                          : undefined
                  )
                }
              />
            </div>
          ) : null;
        })}
    </section>
  );
}

function BlockProblems({
  block,
  problems,
}: {
  block: NotebookBlockResult;
  problems: NotebookBlockResult["diagnostics"];
}) {
  const errors = problems.some((item) => item.severity === "error");
  return (
    <div
      className="eda-notebook-problems"
      data-severity={errors ? "error" : "warning"}
      role={errors ? "alert" : "status"}
    >
      <p className="eda-notebook-problems-head">
        <CircleAlert className="h-4 w-4" aria-hidden="true" />
        {block.status === "frozen"
          ? "This block's text has a problem. The results below are from its last version that worked."
          : errors
            ? "This block's text has a problem."
            : "This block built with a warning."}
      </p>
      <ul>
        {problems.map((item, index) => (
          <li key={index}>
            <span className="eda-notebook-line">Line {item.line}</span>{" "}
            {item.message}
            {item.suggestion && (
              <span className="eda-notebook-fix"> {item.suggestion}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
