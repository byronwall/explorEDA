import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Database, GitBranch } from "lucide-react";
import { toast } from "sonner";
import {
  ExplorEda,
  type ExplorEdaHandle,
  type ExplorEdaSidePanel,
  type ExplorEdaStateChange,
  type SavedDataStructure,
} from "./ExplorEda";
import type {
  AnalysisProject,
  AnalysisScalar,
  AnalysisSourceRow,
  AnalysisView,
} from "@/types/AnalysisProject";
import {
  useAnalysisEvaluation,
  type AnalysisWorker,
} from "@/lib/analysis/useAnalysisEvaluation";
import { ProjectSchemaPanel } from "./project/ProjectSchemaPanel";
import { ProjectQueryPanel } from "./project/ProjectQueryPanel";
import { AnalysisChartContextProvider } from "./AnalysisChartContext";
import {
  decodeAnalysisRowKeys,
  encodeAnalysisRowKeys,
  hasUnkeyedRange,
  unresolvedAnalysisRowKeys,
} from "./project/analysisRowKeys";
import {
  incompatibleSettingsFields,
  startOverSettings,
} from "./project/settingsCompatibility";
import { queryInput, withDeclared } from "./project/queryInput";
import { lookupField, relatedTables } from "./project/relatedFields";
import { followRelationship } from "./project/stepEditing";
import { projectSchemaGraph } from "@/lib/schema/schemaGraph";
import type { FieldSettings } from "@/lib/fieldSettings";
import type { LinkProposal } from "@/lib/project/linkProposals";

/** `ExplorEda`'s handle, plus a way to show the Schema diagram. */
export interface ExplorEdaProjectHandle extends ExplorEdaHandle {
  /**
   * Opens the Schema diagram on the whole project. With `sourceId`, that
   * table is selected; with `viewId`, that view lights up what it reads.
   * Always set on an `ExplorEdaProject` handle; optional so an
   * `ExplorEdaHandle` ref fits.
   */
  openSchema?: (focus?: { sourceId?: string; viewId?: string }) => void;
  /**
   * The query inputs and settings on screen, both from the last query
   * result that finished. While a changed input still runs, the view's
   * `bindings` hold the new value and the charts still show the old one,
   * so a host that saves what is on screen reads both from here. Before
   * any result has finished, these are the view's own.
   */
  getShown?: () => {
    bindings?: Record<string, AnalysisScalar>;
    settings: SavedDataStructure;
  };
}

export interface ExplorEdaProjectChange {
  project: AnalysisProject;
  view: AnalysisView;
}

export interface ExplorEdaProjectProps {
  project: AnalysisProject;
  /** Source rows by source ID. Pass a new array when a table changes. */
  tables: Record<string, readonly AnalysisSourceRow[]>;
  view: AnalysisView;
  /**
   * Every saved view of the project, so the Schema diagram can show what
   * each one reads. Without it, the diagram shows only the current view.
   */
  views?: AnalysisView[];
  /**
   * Shows Add source in the Schema diagram. The host picks a file and adds
   * it, for example with `addSourceFromRows` from `exploreda/analysis`.
   */
  onAddSource?: () => void;
  /**
   * Links drafted for the project, such as from `proposeLinks`. The Schema
   * diagram draws them dashed, to accept; accepting one reports a project
   * change with the relationship added.
   */
  linkProposals?: LinkProposal[];
  /** Hides a drafted link. Without it, the diagram offers no Dismiss. */
  onDismissLinkProposal?: (id: string) => void;
  /** Open the Schema diagram with this source selected, such as one just added. */
  schemaFocus?: string;
  sidePanels?: ExplorEdaSidePanel[];
  /** Starting charts for a view of a query that has no settings yet. */
  queryPresets?: Record<string, SavedDataStructure>;
  /** A definition or view change: query, inputs, inspection, relationships. */
  onProjectChange: (change: ExplorEdaProjectChange) => void;
  /** Chart and filter edits for the view, like `ExplorEda`'s callback. */
  onStateChange?: (
    settings: SavedDataStructure,
    change: ExplorEdaStateChange
  ) => void;
  /** Open a new view, with the project it needs when it adds a query. */
  onOpenView?: (
    view: AnalysisView,
    name: string,
    project?: AnalysisProject
  ) => void;
  readOnly?: boolean;
  /**
   * Keeps the view on its query. The Query panel names the query and offers
   * no other, for a host that shows one query only, such as a source's own.
   */
  fixedQuery?: boolean;
  /**
   * Runs queries in a worker so large projects keep input responsive. Pass
   * `createAnalysisWorker` from `exploreda/analysis`; without it, queries run
   * on the main thread.
   */
  createWorker?: () => AnalysisWorker;
  /** Host content that leads the toolbar line, like `ExplorEda`'s prop. */
  toolbarStart?: ReactNode;
  /** Host actions that end the toolbar line, like `ExplorEda`'s prop. */
  toolbarEnd?: ReactNode;
}

/**
 * A chart workspace over one query of a multi-table project. Each view picks
 * a query; its result rows are what the charts see. Schema and Query panels
 * edit the project and report every change through `onProjectChange`.
 */
export const ExplorEdaProject = forwardRef<
  ExplorEdaProjectHandle,
  ExplorEdaProjectProps
>(function ExplorEdaProject(
  {
    project,
    tables,
    view,
    views,
    onAddSource,
    linkProposals,
    onDismissLinkProposal,
    schemaFocus,
    sidePanels = [],
    queryPresets,
    onProjectChange,
    onStateChange,
    onOpenView,
    readOnly = false,
    fixedQuery = false,
    createWorker,
    toolbarStart,
    toolbarEnd,
  },
  ref
) {
  const chartRef = useRef<ExplorEdaHandle>(null);
  const [openPanel, setOpenPanel] = useState<"schema" | "query">();
  const [diagramOpen, setDiagramOpen] = useState(Boolean(schemaFocus));
  const [diagramFocus, setDiagramFocus] = useState(
    schemaFocus ? `table:${schemaFocus}` : undefined
  );
  const openDiagram = (focus?: { sourceId?: string; viewId?: string }) => {
    setDiagramFocus(
      focus?.viewId
        ? `view:${focus.viewId}`
        : focus?.sourceId
          ? `table:${focus.sourceId}`
          : undefined
    );
    setOpenPanel(undefined);
    setDiagramOpen(true);
  };

  const [schemaWide, setSchemaWide] = useState(false);
  const [queryWide, setQueryWide] = useState(false);
  const [focusRowKeys, setFocusRowKeys] = useState<string[]>();
  // A read-only preview can still move through steps and rows; those
  // changes stay here instead of reaching the host.
  const [previewView, setPreviewView] = useState(view);
  useEffect(() => setPreviewView(view), [view]);
  const shownView = readOnly ? previewView : view;

  const query = project.queries.find((item) => item.id === shownView.queryId);
  const { evaluation, status, error, appliedBindings } = useAnalysisEvaluation(
    project,
    tables,
    shownView.queryId,
    shownView.bindings ?? EMPTY_BINDINGS,
    createWorker
  );
  useEffect(() => setFocusRowKeys(undefined), [evaluation]);

  const { data, fieldNames, fieldTypes, declared } = useMemo(
    () => queryInput(evaluation),
    [evaluation]
  );
  const idsByKey = useMemo(
    () => new Map(evaluation.rows.map((row, index) => [row.key, index])),
    [evaluation]
  );
  const keysById = useMemo(
    () => new Map(evaluation.rows.map((row, index) => [index, row.key])),
    [evaluation]
  );

  const settings = shownView.settings ?? queryPresets?.[shownView.queryId];
  const schemaViews = useMemo(
    () => [
      {
        id: shownView.id,
        name: shownView.name,
        queryId: shownView.queryId,
        settings,
        current: true,
        othersHidden: !views,
      },
      // Other views, with the starting charts a view without settings gets.
      ...(views ?? [])
        .filter((item) => item.id !== shownView.id)
        .map((item) => ({
          id: item.id,
          name: item.name,
          queryId: item.queryId,
          settings: item.settings ?? queryPresets?.[item.queryId],
        })),
    ],
    [
      shownView.id,
      shownView.name,
      shownView.queryId,
      settings,
      views,
      queryPresets,
    ]
  );
  // A link accepted here is a relationship before the host drafts again.
  const suggestions = useMemo(
    () =>
      linkProposals?.filter(
        (item) =>
          !project.relationships.some(
            (relationship) => relationship.id === item.id
          )
      ),
    [linkProposals, project.relationships]
  );
  const schemaGraph = useMemo(
    () => projectSchemaGraph(project, tables, schemaViews),
    [project, tables, schemaViews]
  );
  const incompatibleFields = useMemo(
    () => incompatibleSettingsFields(settings, new Set(fieldNames)),
    [settings, fieldNames]
  );
  const settingsCompatible = incompatibleFields.length === 0;
  // A query with starting charts shows those after starting over. Otherwise
  // the view keeps its definitions, and can start over only where they run.
  const hasPreset = Boolean(queryPresets?.[shownView.queryId]);
  const startedOver = useMemo(
    () =>
      hasPreset || !settings || settingsCompatible
        ? undefined
        : startOverSettings(settings, new Set(fieldNames), data),
    [hasPreset, settings, settingsCompatible, fieldNames, data]
  );
  const canStartOver = hasPreset || startedOver !== undefined;
  /**
   * Settings to report: what differs from the declared fields, and what the
   * view already said itself.
   */
  const reported = (next: SavedDataStructure) => {
    const encoded = encodeAnalysisRowKeys(next, keysById);
    if (!encoded.fieldSettings) {
      return encoded;
    }
    const fieldSettings: NonNullable<SavedDataStructure["fieldSettings"]> = {};
    for (const [id, saved] of Object.entries(encoded.fieldSettings)) {
      const own = Object.fromEntries(
        Object.entries(saved ?? {}).filter(
          ([key, value]) =>
            declared[id]?.[key] !== value ||
            settings?.fieldSettings?.[id]?.[key as keyof FieldSettings] !==
              undefined
        )
      );
      if (Object.keys(own).length) {
        fieldSettings[id] = own;
      }
    }
    return { ...encoded, fieldSettings };
  };
  const renderedSettings = useMemo(() => {
    if (!settings) {
      return undefined;
    }
    const decoded = decodeAnalysisRowKeys(settings, idsByKey);
    return {
      ...decoded,
      fieldSettings: withDeclared(declared, decoded.fieldSettings),
    };
  }, [settings, idsByKey, declared]);
  // The workspace, which shows the message, waits for the first result.
  const ready = !(
    status === "pending" && evaluation.revision === "unavailable"
  );
  const unkeyedRange =
    settingsCompatible && hasUnkeyedRange(settings, evaluation.rows.length);
  useEffect(() => {
    if (!ready || !unkeyedRange) return;
    // The toaster mounts a render after the workspace, and drops a message
    // sent before that. Not cancelled: a chart that fills in its defaults
    // saves the view, without the range, before the timer runs.
    setTimeout(() =>
      toast(
        "A row sequence selection was cleared. This view did not save which rows it picked.",
        { id: "row-sequence-cleared" }
      )
    );
  }, [ready, unkeyedRange, shownView.id]);
  // Two charts can select the same row.
  const missing = new Set(unresolvedAnalysisRowKeys(renderedSettings)).size;
  useEffect(() => {
    if (!ready || !missing) return;
    setTimeout(() =>
      toast(
        missing === 1
          ? "1 selected row is not in this result."
          : `${missing} selected rows are not in this result.`,
        { id: "rows-missing" }
      )
    );
  }, [ready, missing, shownView.id]);

  useImperativeHandle(
    ref,
    () => {
      const getSettings = () => {
        if (settings && !settingsCompatible) {
          return settings;
        }
        if (!chartRef.current) {
          if (settings) {
            return settings;
          }
          throw new Error("Workspace settings are not ready.");
        }
        return reported(chartRef.current.getSettings());
      };
      return {
        getSettings,
        getShown: () => ({
          // A view without inputs runs with none, and has none to report.
          bindings:
            appliedBindings === EMPTY_BINDINGS
              ? undefined
              : (appliedBindings ?? shownView.bindings),
          settings: getSettings(),
        }),
        openSchema: openDiagram,
        exportChartPng: (chartId, options) =>
          chartRef.current
            ? chartRef.current.exportChartPng(chartId, options)
            : Promise.reject(new Error("Chart is not rendered.")),
      };
    },
    // reported reads keysById and declared, listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      keysById,
      declared,
      settings,
      settingsCompatible,
      appliedBindings,
      shownView.bindings,
    ]
  );

  const update = (nextProject: AnalysisProject, nextView: AnalysisView) => {
    if (readOnly) {
      setPreviewView(nextView);
    } else {
      onProjectChange({ project: nextProject, view: nextView });
    }
  };
  const panel = (id: "schema" | "query") => ({
    open: openPanel === id,
    onOpenChange: (open: boolean) => setOpenPanel(open ? id : undefined),
  });

  const schemaPanel: ExplorEdaSidePanel = {
    id: "analysis-schema",
    label: "Schema",
    tooltip:
      "Schema: the project's tables, their fields, and the links between them",
    icon: <Database />,
    ...panel("schema"),
    wide: schemaWide,
    onWideChange: setSchemaWide,
    children: (
      <ProjectSchemaPanel
        project={project}
        queryId={shownView.queryId}
        tables={tables}
        readOnly={readOnly}
        onProjectChange={(next) => update(next, shownView)}
        onOpenView={readOnly ? undefined : onOpenView}
        onOpenDiagram={() => openDiagram()}
      />
    ),
  };
  const queryPanel: ExplorEdaSidePanel = {
    id: "analysis-query",
    label: "Query",
    tooltip: "Query: this view's steps, row counts, inputs, and source records",
    icon: <GitBranch />,
    ...panel("query"),
    wide: queryWide,
    onWideChange: setQueryWide,
    children: (
      <ProjectQueryPanel
        project={project}
        view={shownView}
        tables={tables}
        evaluation={evaluation}
        pending={status === "pending"}
        incompatibleFields={incompatibleFields}
        unresolvedRowKeys={unresolvedAnalysisRowKeys(shownView.settings).length}
        focusRowKeys={focusRowKeys}
        readOnly={readOnly}
        fixedQuery={fixedQuery}
        onChange={update}
        onClearFocus={() => setFocusRowKeys(undefined)}
        onResetSettings={
          canStartOver
            ? () => update(project, { ...shownView, settings: startedOver })
            : undefined
        }
        onOpenView={readOnly ? undefined : onOpenView}
        onOpenDiagram={() => openDiagram()}
        suggestions={readOnly ? undefined : suggestions}
      />
    ),
  };

  // Lookups a field picker asked for, resolved once the query has run.
  const pendingFields = useRef(new Map<string, (id?: string) => void>());
  useEffect(() => {
    for (const [id, resolve] of pendingFields.current) {
      const ready = evaluation.fields.some((field) => field.id === id);
      if (!ready && status !== "error") continue;
      pendingFields.current.delete(id);
      resolve(ready ? id : undefined);
    }
  }, [evaluation, status]);

  const related = useMemo(() => {
    if (readOnly || !query) return undefined;
    return {
      ...relatedTables(project, query, evaluation.fields),
      addField: (relationshipId: string, fieldId: string) => {
        const result = lookupField(project, query, relationshipId, fieldId);
        if (!result) return Promise.resolve(undefined);
        return new Promise<string | undefined>((resolve) => {
          pendingFields.current.set(result.fieldId, resolve);
          update(result.project, shownView);
        });
      },
      openExpanded: onOpenView
        ? (relationshipId: string) => {
            const relationship = project.relationships.find(
              (item) => item.id === relationshipId
            );
            if (!relationship) return;
            const result = followRelationship({
              project,
              query,
              relationship,
              mode: "expand",
            });
            if (result.kind === "open")
              onOpenView(result.view, result.name, result.project);
          }
        : undefined,
    };
    // `update` reads only props listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, project, query, evaluation.fields, shownView, onOpenView]);

  const chartContext = useMemo(
    () => ({
      related,
      fields: evaluation.fields,
      sources: project.sources,
      steps: query?.steps ?? [],
      resultRows: evaluation.rows,
      onOpenQueryFlow: (rowKeys: string[]) => {
        setFocusRowKeys(rowKeys);
        setOpenPanel("query");
        if (shownView.inspection?.stepId) {
          update(project, {
            ...shownView,
            inspection: { ...shownView.inspection, stepId: undefined },
          });
        }
      },
    }),
    // `update` and `shownView` only matter when a trace opens the flow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [evaluation, project, query, shownView, related]
  );

  return (
    <AnalysisChartContextProvider value={chartContext}>
      <ProjectScope
        glyph={query?.glyph}
        name={query?.name ?? "Missing query"}
        frame={query?.frameLabel}
        status={status}
        error={error}
        appliedBindings={appliedBindings}
        project={project}
      />
      {!ready ? (
        // Nothing has finished yet. Charts wait rather than draw an empty
        // result that saved settings would not match. Host controls stay.
        <>
          {(toolbarStart || toolbarEnd) && (
            <div className="flex items-center justify-between gap-2">
              {toolbarStart}
              {toolbarEnd}
            </div>
          )}
          <p className="px-1 py-8 text-center text-sm text-muted-foreground">
            Running the query…
          </p>
        </>
      ) : (
        <ExplorEda
          ref={chartRef}
          key={`${shownView.id}:${shownView.queryId}`}
          data={data}
          fieldNames={fieldNames}
          fieldTypes={fieldTypes}
          savedData={settingsCompatible ? renderedSettings : undefined}
          onStateChange={
            readOnly || !settingsCompatible
              ? undefined
              : (next, change) => onStateChange?.(reported(next), change)
          }
          sidePanels={[...sidePanels, schemaPanel, queryPanel]}
          schema={{
            graph: schemaGraph,
            editing: readOnly
              ? undefined
              : {
                  project,
                  tables,
                  onChange: (next) => update(next, shownView),
                  views: schemaViews,
                  onOpenView,
                  suggestions,
                  onDismissSuggestion: onDismissLinkProposal,
                },
            viewId: shownView.id,
            onAddSource,
            focusNodeId: diagramFocus,
            open: diagramOpen,
            onOpenChange: setDiagramOpen,
          }}
          readOnly={readOnly}
          toolbarStart={toolbarStart}
          toolbarEnd={toolbarEnd}
        />
      )}
    </AnalysisChartContextProvider>
  );
});

const EMPTY_BINDINGS: Record<string, never> = {};

/**
 * One line for the whole view: which query feeds every chart and what a row
 * means. The status bar counts the rows.
 */
function ProjectScope({
  glyph,
  name,
  frame,
  status,
  error,
  appliedBindings,
  project,
}: {
  glyph?: string;
  name: string;
  frame?: string;
  status: "pending" | "ready" | "error";
  error?: string;
  appliedBindings?: Record<string, unknown>;
  project: AnalysisProject;
}) {
  const inputs = (project.parameters ?? [])
    .filter((parameter) => appliedBindings?.[parameter.id] != null)
    .map(
      (parameter) =>
        `${parameter.name} ${String(appliedBindings![parameter.id])}`
    );
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5 px-1 pb-1.5 text-xs text-muted-foreground">
      <span className="truncate">
        <span aria-hidden="true" className="mr-1">
          {glyph}
        </span>
        <span className="font-medium text-foreground">{name}</span>
      </span>
      {frame && <span className="truncate">Rows are {frame}</span>}
      {inputs.length > 0 && (
        <span className="truncate">{inputs.join(", ")}</span>
      )}
      {status === "pending" && (
        <span role="status" aria-live="polite">
          Updating…
        </span>
      )}
      {status === "error" && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}
