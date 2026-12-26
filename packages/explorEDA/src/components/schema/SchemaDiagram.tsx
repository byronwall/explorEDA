import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Database,
  Filter,
  KeyRound,
  Link2,
  Minus,
  Plus,
  Scan,
  Sigma,
  Split,
  Unlink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { typeIcons, typeLabels } from "@/components/FieldMetadata";
import type {
  SchemaEdge,
  SchemaEndpoint,
  SchemaGraph,
  SchemaNode,
  SchemaRow,
} from "@/lib/schema/schemaGraph";
import { fieldRowId, tableNodeId } from "@/lib/schema/schemaGraph";
import {
  layoutSchemaGraph,
  routeSchemaEdges,
  rowOffset,
  SCHEMA_SIZES,
  type SchemaEdgePath,
  type SchemaLayout,
} from "@/lib/schema/schemaLayout";
import { SchemaInspector, type SchemaChartLinks } from "./SchemaInspector";
import {
  saveLayers,
  savedLayers,
  SchemaCoverage,
  SchemaLayersMenu,
  type SchemaLayerState,
} from "./SchemaLayers";
import { traceField } from "@/lib/schema/schemaTrace";
import {
  compactViews,
  condenseProject,
  UNUSED_LIST,
} from "@/lib/schema/schemaCompact";
import {
  proposalRelationship,
  type LinkProposal,
} from "@/lib/project/linkProposals";
import type { SchemaEditing, SchemaSelection } from "./schemaEditing";

const MIN_SCALE = 0.35;
const MAX_SCALE = 2;
/** Movement that turns a press into a pan or a link rather than a click. */
const DRAG_THRESHOLD = 4;
const INSPECTOR_WIDTH = 296;
/** Below this width the details dock along the bottom of the diagram. */
const DOCKED_WIDTH = 560;

interface View {
  x: number;
  y: number;
  scale: number;
}

const clampScale = (scale: number) =>
  Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/**
 * Full size, from the top. The layout already fits the viewport's width, so
 * every label reads without zooming; a diagram taller than the viewport
 * scrolls down. A narrower one sits in the middle.
 */
function fitView(layout: { width: number }, width: number): View {
  return { x: Math.max(0, (width - layout.width) / 2), y: 0, scale: 1 };
}

const rowCenter = (
  layout: SchemaLayout,
  graph: SchemaGraph,
  end: SchemaEndpoint
) => {
  const box = layout.boxes[end.nodeId];
  const offset = rowOffset(
    graph.nodes.find((item) => item.id === end.nodeId),
    end.rowId
  );
  if (!box || offset === undefined) return undefined;
  return { box, y: box.y + offset };
};

/** A line into a view's field rows: drawn only for the selection. */
const intoViewDetail = (edge: SchemaEdge) =>
  edge.kind === "usage" ||
  (edge.kind === "calculation" && edge.to.nodeId.startsWith("view:"));

/** Whether a selection still names something in the graph. */
function selectionExists(graph: SchemaGraph, selection: SchemaSelection) {
  const hasRow = (end: SchemaEndpoint) =>
    graph.nodes
      .find((node) => node.id === end.nodeId)
      ?.rows.some((row) => row.id === end.rowId) ?? false;
  switch (selection.kind) {
    case "table":
      return graph.nodes.some((node) => node.id === selection.nodeId);
    case "field":
      return hasRow(selection);
    case "relationship":
      return graph.edges.some((edge) => edge.id === selection.edgeId);
    case "proposal":
      return hasRow(selection.from) && hasRow(selection.to);
    case "suggestion":
      return true;
  }
}

/** The rows a suggested link joins. */
const suggestionEnds = (suggestion: LinkProposal): SchemaEndpoint[] => [
  {
    nodeId: tableNodeId(suggestion.from.sourceId),
    rowId: fieldRowId(suggestion.from.fieldId),
  },
  {
    nodeId: tableNodeId(suggestion.to.sourceId),
    rowId: fieldRowId(suggestion.to.fieldId),
  },
];

type Press = {
  pointerId: number;
  startX: number;
  startY: number;
  view: View;
  moved: boolean;
  /** A press on a field row that can be dragged onto another field. */
  linkFrom?: SchemaEndpoint;
};

/**
 * The tables, fields, and relationships of a workspace as cards and lines.
 * Select a card, field, or line to see and edit it beside the diagram. Drag
 * a field onto another table's field to relate them. Drag the background or
 * scroll to pan; pinch, Control-scroll, or the zoom buttons zoom.
 */
export function SchemaDiagram({
  graph: fullGraph,
  width,
  height,
  toolbarTarget,
  editing,
  charts,
  onAddSource,
  focusNodeId,
}: {
  graph: SchemaGraph;
  width: number;
  height: number;
  /** Where the zoom controls render, such as the drawer's header. */
  toolbarTarget?: HTMLElement | null;
  /** What may be edited. Without it, the diagram only shows and selects. */
  editing?: SchemaEditing;
  /** Lets a field's uses jump to this workspace's charts. */
  charts?: SchemaChartLinks;
  /** Add a table; the host picks the file and supplies the rows. */
  onAddSource?: () => void;
  /** A card to select when the diagram opens, such as a table just added. */
  focusNodeId?: string;
}) {
  // Views fold to their charts until the user opens one. Tables no view
  // reads fold into one list until the user opens one, or adds or focuses it.
  const [expandedViews, setExpandedViews] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [openTables, setOpenTables] = useState<ReadonlySet<string>>(
    () => new Set(focusNodeId ? [focusNodeId] : [])
  );
  // The details read every table; only the drawing folds the unused ones.
  const detailGraph = useMemo(
    () => compactViews(fullGraph, expandedViews, { foldCurrent: true }),
    [fullGraph, expandedViews]
  );
  // Tables a suggested link touches stay drawn, so each link can be
  // reviewed on its own.
  const suggestionTables = useMemo(
    () =>
      (editing?.project?.suggestions ?? []).flatMap((suggestion) => [
        tableNodeId(suggestion.from.sourceId),
        tableNodeId(suggestion.to.sourceId),
      ]),
    [editing?.project?.suggestions]
  );
  const [layers, setLayers] = useState(savedLayers);
  const changeLayers = useCallback((next: SchemaLayerState) => {
    setLayers(next);
    saveLayers(next);
  }, []);
  const condensed = useMemo(
    () =>
      condenseProject(
        detailGraph,
        new Set([...openTables, ...suggestionTables]),
        { relationships: layers.relationships }
      ),
    [detailGraph, openTables, suggestionTables, layers.relationships]
  );
  // Hidden layers leave the drawing; the details still read every table.
  const graph = useMemo((): SchemaGraph => {
    const hidden = (edge: SchemaEdge) =>
      (!layers.lines && edge.kind === "reads") ||
      (!layers.relationships && edge.kind === "relationship") ||
      (!layers.unused &&
        (edge.from.nodeId === UNUSED_LIST || edge.to.nodeId === UNUSED_LIST));
    return {
      nodes: condensed.nodes.filter(
        (node) => layers.unused || node.id !== UNUSED_LIST
      ),
      edges: condensed.edges.filter((edge) => !hidden(edge)),
    };
  }, [condensed, layers]);
  const toggleTable = useCallback((nodeId: string) => {
    setOpenTables((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) {
        next.delete(nodeId);
        // Folding a selected table drops the selection, which would open it
        // again.
        setSelection((selected) =>
          selected &&
          (selected.kind === "table" || selected.kind === "field") &&
          selected.nodeId === nodeId
            ? undefined
            : selected
        );
      } else next.add(nodeId);
      return next;
    });
  }, []);
  const toggleView = useCallback((nodeId: string) => {
    setExpandedViews((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, []);

  // Lay out for the drawer's shape, in coarse steps so a resize that barely
  // changes the shape keeps the arrangement.
  const shapeWidth = Math.round(width / 40) * 40;
  const shapeHeight = Math.round(height / 40) * 40;
  const layout = useMemo(
    () => layoutSchemaGraph(graph, { width: shapeWidth, height: shapeHeight }),
    [graph, shapeWidth, shapeHeight]
  );

  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const fit = useCallback(
    () => setView(fitView(layout, width)),
    [layout, width]
  );
  // Fit when the drawer opens, its shape changes, or the project's cards
  // come or go. Opening a folded view or table, or an edit that renames or
  // relates, keeps the user's view.
  const fitKey = `${shapeWidth}x${shapeHeight}:${fullGraph.nodes
    .map((node) => node.id)
    .join(",")}`;
  const fittedKey = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!width || fittedKey.current === fitKey) return;
    fittedKey.current = fitKey;
    fit();
  }, [fit, fitKey, width]);

  // Opening or folding a card can change the drawing's width; keep it
  // centered when it fits, and inside the viewport when it does not.
  useEffect(() => {
    setView((current) => {
      const drawn = layout.width * current.scale;
      const x =
        drawn <= width
          ? (width - drawn) / 2
          : Math.min(0, Math.max(width - drawn, current.x));
      return x === current.x ? current : { ...current, x };
    });
  }, [layout.width, width]);

  const zoomAt = useCallback(
    (factor: number, originX = width / 2, originY = height / 2) => {
      setView((current) => {
        const scale = clampScale(current.scale * factor);
        const ratio = scale / current.scale;
        return {
          scale,
          x: originX - (originX - current.x) * ratio,
          y: originY - (originY - current.y) * ratio,
        };
      });
    },
    [width, height]
  );

  const viewportRef = useRef<HTMLDivElement>(null);
  // Wheel listeners must not be passive to keep the page from scrolling.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(".eda-schema-inspector")
      ) {
        return;
      }
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = viewport.getBoundingClientRect();
        zoomAt(
          Math.exp(-event.deltaY * 0.01),
          event.clientX - rect.left,
          event.clientY - rect.top
        );
        return;
      }
      setView((current) => ({
        ...current,
        x: current.x - event.deltaX,
        y: current.y - event.deltaY,
      }));
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const [selection, setSelection] = useState<SchemaSelection | undefined>(() =>
    focusNodeId && fullGraph.nodes.some((node) => node.id === focusNodeId)
      ? { kind: "table", nodeId: focusNodeId }
      : undefined
  );
  // Each focus request, such as "Show what it reads" for another view while
  // the diagram is open, selects that card and brings it into view.
  const handledFocus = useRef<string>(undefined);
  const [scrollTo, setScrollTo] = useState<string>();
  useEffect(() => {
    if (!focusNodeId || handledFocus.current === focusNodeId) return;
    if (!fullGraph.nodes.some((node) => node.id === focusNodeId)) return;
    handledFocus.current = focusNodeId;
    setOpenTables((current) => new Set([...current, focusNodeId]));
    setSelection({ kind: "table", nodeId: focusNodeId });
    setScrollTo(focusNodeId);
  }, [focusNodeId, fullGraph]);
  useEffect(() => {
    const box = scrollTo ? layout.boxes[scrollTo] : undefined;
    if (!box || !height) return;
    setScrollTo(undefined);
    setView((current) => {
      const top = current.y + box.y * current.scale;
      if (top >= 0 && top + SCHEMA_SIZES.header * 2 <= height) return current;
      return { ...current, y: SCHEMA_SIZES.margin - box.y * current.scale };
    });
  }, [scrollTo, layout, height]);

  // A table added while the diagram is open is selected, ready to relate.
  const knownTables = useRef(
    new Set(
      fullGraph.nodes
        .filter((node) => node.kind === "table")
        .map((node) => node.id)
    )
  );
  useEffect(() => {
    const added = fullGraph.nodes.find(
      (node) => node.kind === "table" && !knownTables.current.has(node.id)
    );
    fullGraph.nodes
      .filter((node) => node.kind === "table")
      .forEach((node) => knownTables.current.add(node.id));
    if (added) {
      setOpenTables((current) => new Set([...current, added.id]));
      setSelection({ kind: "table", nodeId: added.id });
    }
  }, [fullGraph]);
  // An edit can remove what was selected, such as a removed relationship.
  // Suggested links belong to the relationships layer.
  const suggestions = useMemo(
    () => (layers.relationships ? (editing?.project?.suggestions ?? []) : []),
    [editing?.project?.suggestions, layers.relationships]
  );
  // Choosing a relationship, as from a field's details, shows that layer
  // for now without changing the viewer's saved choice.
  useEffect(() => {
    if (
      !layers.relationships &&
      (selection?.kind === "relationship" ||
        selection?.kind === "suggestion" ||
        selection?.kind === "proposal")
    ) {
      setLayers((current) => ({ ...current, relationships: true }));
    }
  }, [selection, layers.relationships]);
  useEffect(() => {
    if (
      selection &&
      (!selectionExists(detailGraph, selection) ||
        (selection.kind === "suggestion" &&
          !suggestions.some((item) => item.id === selection.id)))
    )
      setSelection(undefined);
  }, [detailGraph, selection, suggestions]);

  // A swap of the details can remove the focused control. Keep focus in the
  // diagram so Escape still clears the selection instead of closing it all.
  useEffect(() => {
    const viewport = viewportRef.current;
    const active = document.activeElement;
    if (
      !viewport ||
      (active && active !== document.body && active.isConnected)
    ) {
      return;
    }
    const inspector = viewport.querySelector<HTMLElement>(
      ".eda-schema-inspector"
    );
    (inspector ?? viewport).focus({ preventScroll: true });
  }, [selection, graph]);

  const canRelate = Boolean(editing?.project);
  const press = useRef<Press>(undefined);
  const [panning, setPanning] = useState(false);
  const [ghost, setGhost] = useState<{
    from: SchemaEndpoint;
    x: number;
    y: number;
    target?: SchemaEndpoint;
  }>();

  const endpointAt = (clientX: number, clientY: number) => {
    const element = document.elementFromPoint(clientX, clientY);
    const row = element?.closest<HTMLElement>("[data-schema-row]");
    const card = row?.closest<HTMLElement>("[data-schema-node]");
    if (!row || !card) return undefined;
    return { nodeId: card.dataset.schemaNode!, rowId: row.dataset.schemaRow! };
  };
  const worldPoint = (clientX: number, clientY: number) => {
    const rect = viewportRef.current!.getBoundingClientRect();
    return {
      x: (clientX - rect.left - view.x) / view.scale,
      y: (clientY - rect.top - view.y) / view.scale,
    };
  };

  /** What a click on an element of the diagram selects. */
  const selectionAt = (target: Element): SchemaSelection | undefined => {
    const edge = target.closest<SVGElement>("[data-schema-edge]");
    if (edge) return { kind: "relationship", edgeId: edge.dataset.schemaEdge! };
    const suggested = target.closest<SVGElement>("[data-schema-suggestion]");
    if (suggested)
      return { kind: "suggestion", id: suggested.dataset.schemaSuggestion! };
    const card = target.closest<HTMLElement>("[data-schema-node]");
    if (!card || card.dataset.schemaNode === UNUSED_LIST) return undefined;
    const row = target.closest<HTMLElement>("[data-schema-row]");
    const nodeId = card.dataset.schemaNode!;
    return row
      ? { kind: "field", nodeId, rowId: row.dataset.schemaRow! }
      : { kind: "table", nodeId };
  };

  const nodesById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph]
  );

  // A selection the drawing folds away, such as a table from a link in the
  // details or a query that only reads a table, opens on the canvas.
  useEffect(() => {
    if (!selection) return;
    const named =
      selection.kind === "table" || selection.kind === "field"
        ? [selection.nodeId]
        : selection.kind === "relationship"
          ? (() => {
              const edge = detailGraph.edges.find(
                (item) => item.id === selection.edgeId
              );
              return edge ? [edge.from.nodeId, edge.to.nodeId] : [];
            })()
          : selection.kind === "proposal"
            ? [selection.from.nodeId, selection.to.nodeId]
            : [];
    const hidden = named.filter((id) => !nodesById.has(id));
    if (hidden.length)
      setOpenTables((current) => new Set([...current, ...hidden]));
  }, [selection, detailGraph, nodesById]);

  // Rows and lines tied to the selection, so the eye follows it.
  const emphasis = useMemo(() => {
    const rows = new Set<string>();
    const edges = new Set<string>();
    const key = (end: SchemaEndpoint) => `${end.nodeId}\u0000${end.rowId}`;
    const lit = new Set<string>();
    if (selection?.kind === "relationship") {
      const edge = graph.edges.find((item) => item.id === selection.edgeId);
      if (edge) {
        edges.add(edge.id);
        rows.add(key(edge.from));
        rows.add(key(edge.to));
      }
    } else if (selection?.kind === "field") {
      // The whole lineage: where the field comes from and all that reads it.
      const trace = traceField(graph, selection);
      rows.add(key(selection));
      trace.upstream.forEach((end) => rows.add(key(end)));
      trace.downstream.forEach((end) => rows.add(key(end)));
      for (const edge of graph.edges) {
        if (!trace.edges.has(edge.id)) continue;
        edges.add(edge.id);
        rows.add(key(edge.from));
        rows.add(key(edge.to));
      }
    } else if (
      selection?.kind === "table" &&
      nodesById.get(selection.nodeId)?.kind === "view"
    ) {
      // A view lights up what it reads: its tables, the fields it uses, and
      // its query; the rest fades.
      const view = nodesById.get(selection.nodeId)!;
      const reads = new Set([view.id, `query:${view.queryId}`]);
      reads.forEach((id) => nodesById.has(id) && lit.add(id));
      // The tables a view reads light up even with their lines hidden.
      for (const edge of condensed.edges) {
        if (edge.kind === "reads" && edge.to.nodeId === view.id) {
          edges.add(edge.id);
          lit.add(edge.from.nodeId);
        }
      }
      for (const edge of graph.edges) {
        if (!reads.has(edge.to.nodeId)) continue;
        if (edge.kind === "reads") continue;
        if (edge.kind !== "usage") continue;
        // Each field the view reads, and everything upstream of it: query
        // steps, calculations, and the table fields they read.
        rows.add(key(edge.from));
        lit.add(edge.from.nodeId);
        const trace = traceField(graph, edge.from);
        for (const end of trace.upstream) {
          rows.add(key(end));
          lit.add(end.nodeId);
        }
        for (const id of trace.edges) {
          const line = graph.edges.find((item) => item.id === id);
          if (line && line.kind !== "usage") edges.add(id);
        }
      }
    } else if (selection?.kind === "table") {
      for (const edge of graph.edges) {
        if (
          edge.from.nodeId === selection.nodeId ||
          edge.to.nodeId === selection.nodeId
        ) {
          edges.add(edge.id);
        }
      }
    } else if (selection?.kind === "proposal") {
      rows.add(key(selection.from));
      rows.add(key(selection.to));
    } else if (selection?.kind === "suggestion") {
      const suggestion = suggestions.find((item) => item.id === selection.id);
      if (suggestion)
        suggestionEnds(suggestion).forEach((end) => rows.add(key(end)));
    }
    // Cards outside a field's lineage, or a lit view's reads, fade.
    const nodes =
      selection?.kind === "field"
        ? new Set([...rows].map((row) => row.split("\u0000")[0]!))
        : lit.size
          ? lit
          : undefined;
    return { rows, edges, key, nodes };
  }, [graph, condensed, nodesById, selection, suggestions]);

  // Every drawn line is routed in one pass, so none runs through a card. A
  // view's field lines show only for the selection, so they route apart.
  const routing = useMemo(() => {
    const suggested = suggestions.map(
      (suggestion): SchemaEdge => ({
        id: `suggestion:${suggestion.id}`,
        kind: "relationship",
        from: suggestionEnds(suggestion)[0]!,
        to: suggestionEnds(suggestion)[1]!,
      })
    );
    // Lines into a view other than the one per table show only for the
    // selection, so the default drawing keeps one line per table and view.
    return routeSchemaEdges(graph, layout, [
      ...graph.edges.filter((edge) => !intoViewDetail(edge)),
      ...suggested,
    ]);
  }, [graph, layout, suggestions]);
  const usageRouting = useMemo(
    () =>
      routeSchemaEdges(
        graph,
        layout,
        graph.edges.filter(
          (edge) => intoViewDetail(edge) && emphasis.edges.has(edge.id)
        )
      ),
    [graph, layout, emphasis]
  );
  const paths = useMemo(
    () => [
      ...routing.paths.filter(
        (path) => !path.edge.id.startsWith("suggestion:")
      ),
      ...usageRouting.paths,
    ],
    [routing, usageRouting]
  );
  const suggestionPaths = useMemo(
    () =>
      routing.paths.flatMap((path) => {
        const suggestion = suggestions.find(
          (item) => `suggestion:${item.id}` === path.edge.id
        );
        return suggestion ? [{ suggestion, path }] : [];
      }),
    [routing, suggestions]
  );
  // A card says how many of its lines could not be drawn without crossing
  // another card.
  const hiddenLines = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of [...routing.blocked, ...usageRouting.blocked]) {
      for (const nodeId of new Set([edge.from.nodeId, edge.to.nodeId])) {
        counts.set(nodeId, (counts.get(nodeId) ?? 0) + 1);
      }
    }
    return counts;
  }, [routing, usageRouting]);
  const acceptAll = () => {
    const project = editing?.project;
    if (!project) return;
    project.onChange({
      ...project.project,
      relationships: [
        ...project.project.relationships,
        ...suggestions.map((item) =>
          proposalRelationship(project.project, item)
        ),
      ],
    });
    setSelection(undefined);
  };

  const tableCount = graph.nodes.filter((node) => node.kind === "table").length;
  const relationshipCount = graph.edges.filter(
    (edge) => edge.kind === "relationship"
  ).length;

  // Keep the selected element where the user can see it and its details.
  const selectionAnchor = useMemo(() => {
    if (!selection) return undefined;
    const toScreen = (x: number, y: number) => ({
      x: view.x + x * view.scale,
      y: view.y + y * view.scale,
    });
    if (
      selection.kind === "relationship" ||
      selection.kind === "proposal" ||
      selection.kind === "suggestion"
    ) {
      const suggestion =
        selection.kind === "suggestion"
          ? suggestions.find((item) => item.id === selection.id)
          : undefined;
      const ends =
        selection.kind === "proposal"
          ? [selection.from, selection.to]
          : selection.kind === "suggestion"
            ? suggestion
              ? suggestionEnds(suggestion)
              : []
            : (() => {
                const edge = graph.edges.find(
                  (item) => item.id === selection.edgeId
                );
                return edge ? [edge.from, edge.to] : [];
              })();
      const points = ends
        .map((end) => rowCenter(layout, graph, end))
        .filter((point): point is NonNullable<typeof point> => Boolean(point));
      if (!points.length) return undefined;
      const right = Math.max(
        ...points.map((point) => point.box.x + point.box.width)
      );
      const left = Math.min(...points.map((point) => point.box.x));
      const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
      return { left: toScreen(left, y), right: toScreen(right, y) };
    }
    const box = layout.boxes[selection.nodeId];
    if (!box) return undefined;
    const y =
      selection.kind === "field"
        ? (rowCenter(layout, graph, selection)?.y ?? box.y)
        : box.y + SCHEMA_SIZES.header / 2;
    return {
      left: toScreen(box.x, y),
      right: toScreen(box.x + box.width, y),
    };
  }, [graph, layout, selection, view, suggestions]);

  const inspectorStyle = useMemo((): CSSProperties | undefined => {
    if (!selectionAnchor) return undefined;
    if (width < DOCKED_WIDTH) return { left: 8, right: 8, bottom: 8 };
    // Try beside, then below and above the selection; take the spot that
    // covers the least of the cards, so the details hide as little as they can.
    const gap = 14;
    const estimate = Math.min(340, height - 16);
    const { left: anchorLeft, right: anchorRight } = selectionAnchor;
    const middle = (anchorLeft.x + anchorRight.x) / 2;
    const candidates = [
      { x: anchorRight.x + gap, y: anchorRight.y - 28 },
      { x: anchorLeft.x - gap - INSPECTOR_WIDTH, y: anchorLeft.y - 28 },
      { x: middle - INSPECTOR_WIDTH / 2, y: anchorRight.y + 24 },
      { x: middle - INSPECTOR_WIDTH / 2, y: anchorRight.y - 24 - estimate },
    ].map((candidate) => ({
      x: Math.min(Math.max(8, candidate.x), width - INSPECTOR_WIDTH - 8),
      y: Math.min(Math.max(8, candidate.y), Math.max(8, height - estimate - 8)),
    }));
    const covered = (spot: { x: number; y: number }) => {
      let area = 0;
      for (const box of Object.values(layout.boxes)) {
        const left = view.x + box.x * view.scale;
        const top = view.y + box.y * view.scale;
        const overlapX =
          Math.min(left + box.width * view.scale, spot.x + INSPECTOR_WIDTH) -
          Math.max(left, spot.x);
        const overlapY =
          Math.min(top + box.height * view.scale, spot.y + estimate) -
          Math.max(top, spot.y);
        if (overlapX > 0 && overlapY > 0) area += overlapX * overlapY;
      }
      // The selection itself must stay in view.
      const hidesAnchor =
        spot.x < anchorRight.x &&
        spot.x + INSPECTOR_WIDTH > anchorLeft.x &&
        spot.y < anchorRight.y + 14 &&
        spot.y + estimate > anchorRight.y - 14;
      return area + (hidesAnchor ? 1e9 : 0);
    };
    const spot = candidates.reduce((best, candidate) =>
      covered(candidate) < covered(best) ? candidate : best
    );
    return {
      left: spot.x,
      top: spot.y,
      width: INSPECTOR_WIDTH,
      maxHeight: height - spot.y - 8,
    };
  }, [selectionAnchor, width, height, layout, view]);

  // Docked along the bottom, the details can hide the selection; bring it
  // into the space above them.
  useEffect(() => {
    if (!selection || width >= DOCKED_WIDTH || !selectionAnchor) return;
    const visibleBottom = height * 0.42;
    const y = selectionAnchor.right.y;
    if (y >= 24 && y <= visibleBottom) return;
    setView((current) => ({
      ...current,
      y: current.y + (visibleBottom / 2 - y),
    }));
    // Only a new selection moves the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  const focusCard = (nodeId: string) =>
    viewportRef.current
      ?.querySelector<HTMLElement>(`[data-schema-node="${CSS.escape(nodeId)}"]`)
      ?.focus({ preventScroll: true });

  const onCardKeyDown = (
    event: ReactKeyboardEvent<HTMLElement>,
    node: SchemaNode
  ) => {
    const rowElement = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-schema-row]"
    );
    const rowIndex = rowElement
      ? node.rows.findIndex((row) => row.id === rowElement.dataset.schemaRow)
      : -1;
    const focusRow = (index: number) =>
      event.currentTarget
        .querySelector<HTMLElement>(
          `[data-schema-row="${CSS.escape(node.rows[index]!.id)}"]`
        )
        ?.focus({ preventScroll: true });
    if (event.key === "ArrowDown" && node.rows.length) {
      event.preventDefault();
      focusRow(Math.min(node.rows.length - 1, rowIndex + 1));
    } else if (event.key === "ArrowUp" && node.rows.length) {
      event.preventDefault();
      if (rowIndex <= 0) event.currentTarget.focus({ preventScroll: true });
      else focusRow(rowIndex - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (node.kind === "list") {
        if (rowIndex >= 0) toggleTable(node.rows[rowIndex]!.id);
        return;
      }
      if (rowIndex >= 0 && node.rows[rowIndex]!.kind === "more") {
        toggleTable(node.id);
        return;
      }
      setSelection(
        rowIndex >= 0
          ? { kind: "field", nodeId: node.id, rowId: node.rows[rowIndex]!.id }
          : { kind: "table", nodeId: node.id }
      );
    }
  };

  const controls = (
    <div className="eda-schema-controls" role="group" aria-label="Zoom">
      {suggestions.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="eda-schema-text-button"
          aria-label={`Accept ${suggestions.length} suggested ${suggestions.length === 1 ? "link" : "links"}`}
          tooltip="Add every dashed, suggested link as a relationship. Select one line to see its matches first."
          onClick={acceptAll}
        >
          <Link2 aria-hidden="true" />
          Accept {suggestions.length}{" "}
          {suggestions.length === 1 ? "link" : "links"}
        </Button>
      )}
      {condensed.nodes.some((node) => node.kind === "view") && (
        <>
          <SchemaLayersMenu
            layers={layers}
            counts={{
              lines: condensed.edges.filter((edge) => edge.kind === "reads")
                .length,
              relationships: condensed.edges.filter(
                (edge) => edge.kind === "relationship"
              ).length,
              unused:
                condensed.nodes.find((node) => node.id === UNUSED_LIST)?.rows
                  .length ?? 0,
            }}
            onChange={changeLayers}
          />
          <SchemaCoverage
            drawn={condensed}
            detail={detailGraph}
            litViewId={
              selection?.kind === "table" &&
              nodesById.get(selection.nodeId)?.kind === "view"
                ? selection.nodeId
                : undefined
            }
            onLight={(viewId) => {
              setSelection({ kind: "table", nodeId: viewId });
              setScrollTo(viewId);
            }}
          />
        </>
      )}
      {onAddSource && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="eda-schema-add-source eda-schema-text-button"
          tooltip="Add a table from a file; relate it to these tables next"
          onClick={onAddSource}
        >
          <Plus aria-hidden="true" />
          <span className="eda-schema-button-label">Add source</span>
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Zoom out"
        tooltip="Zoom out (or Control-scroll)"
        onClick={() => zoomAt(1 / 1.25)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <span className="eda-schema-zoom" aria-live="polite">
        {Math.round(view.scale * 100)}%
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Zoom in"
        tooltip="Zoom in (or Control-scroll)"
        onClick={() => zoomAt(1.25)}
      >
        <Plus aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Fit the diagram"
        tooltip="Back to full size, from the top"
        onClick={fit}
      >
        <Scan aria-hidden="true" />
      </Button>
    </div>
  );

  const ghostStart = ghost ? rowCenter(layout, graph, ghost.from) : undefined;

  return (
    <>
      {toolbarTarget ? createPortal(controls, toolbarTarget) : controls}
      <div
        ref={viewportRef}
        className="eda-schema-viewport"
        style={{ width, height }}
        role="group"
        tabIndex={-1}
        aria-roledescription="diagram"
        aria-label={`${tableCount} ${tableCount === 1 ? "table" : "tables"}, ${relationshipCount} ${relationshipCount === 1 ? "relationship" : "relationships"}${suggestions.length ? `, ${suggestions.length} suggested` : ""}`}
        data-panning={panning || undefined}
        data-linking={ghost ? "" : undefined}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !selection || event.defaultPrevented)
            return;
          event.preventDefault();
          const nodeId =
            selection.kind === "table" || selection.kind === "field"
              ? selection.nodeId
              : undefined;
          setSelection(undefined);
          if (nodeId) focusCard(nodeId);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const target = event.target as Element;
          const row = target.closest<HTMLElement>("[data-schema-row]");
          const card = row?.closest<HTMLElement>("[data-schema-node]");
          const node = card
            ? nodesById.get(card.dataset.schemaNode!)
            : undefined;
          press.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            view,
            moved: false,
            linkFrom:
              canRelate && row && node?.sourceId
                ? { nodeId: node.id, rowId: row.dataset.schemaRow! }
                : undefined,
          };
        }}
        onPointerMove={(event) => {
          const current = press.current;
          if (!current || current.pointerId !== event.pointerId) return;
          const dx = event.clientX - current.startX;
          const dy = event.clientY - current.startY;
          if (!current.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          if (!current.moved) {
            current.moved = true;
            event.currentTarget.setPointerCapture?.(event.pointerId);
            if (!current.linkFrom) setPanning(true);
          }
          if (current.linkFrom) {
            const point = worldPoint(event.clientX, event.clientY);
            const over = endpointAt(event.clientX, event.clientY);
            setGhost({
              from: current.linkFrom,
              ...point,
              target:
                over &&
                over.nodeId !== current.linkFrom.nodeId &&
                nodesById.get(over.nodeId)?.sourceId
                  ? over
                  : undefined,
            });
            return;
          }
          setView({
            ...current.view,
            x: current.view.x + dx,
            y: current.view.y + dy,
          });
        }}
        onPointerUp={(event) => {
          const current = press.current;
          press.current = undefined;
          setPanning(false);
          if (!current || current.pointerId !== event.pointerId) return;
          if (current.moved && current.linkFrom) {
            const target = ghost?.target;
            setGhost(undefined);
            if (target) {
              setSelection({
                kind: "proposal",
                from: current.linkFrom,
                to: target,
              });
            }
            return;
          }
          if (current.moved) return;
          const listed = (event.target as Element).closest<HTMLElement>(
            `[data-schema-node="${UNUSED_LIST}"] [data-schema-row]`
          );
          if (listed) {
            toggleTable(listed.dataset.schemaRow!);
            return;
          }
          // A table's reader, when it has one, lights that view up.
          const reader = (event.target as Element).closest<HTMLElement>(
            "[data-readers]"
          );
          const readerNode = reader
            ? nodesById.get(
                reader.closest<HTMLElement>("[data-schema-node]")!.dataset
                  .schemaNode!
              )
            : undefined;
          if (readerNode?.readerIds?.length === 1) {
            setSelection({ kind: "table", nodeId: readerNode.readerIds[0]! });
            return;
          }
          // A short card's "more fields" row opens the whole table.
          const more = (event.target as Element).closest<HTMLElement>(
            '[data-kind="more"]'
          );
          if (more) {
            toggleTable(
              more.closest<HTMLElement>("[data-schema-node]")!.dataset
                .schemaNode!
            );
            return;
          }
          setSelection(selectionAt(event.target as Element));
        }}
        onPointerCancel={() => {
          press.current = undefined;
          setPanning(false);
          setGhost(undefined);
        }}
      >
        <TooltipProvider>
          <div
            className="eda-schema-world"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            }}
          >
            <svg
              className="eda-schema-edges"
              width={layout.width}
              height={layout.height}
              aria-hidden="true"
            >
              {paths.map((path) => (
                <SchemaEdgeLine
                  key={path.edge.id}
                  path={path}
                  selected={
                    selection?.kind === "relationship" &&
                    selection.edgeId === path.edge.id
                  }
                  emphasized={emphasis.edges.has(path.edge.id)}
                  dimmed={
                    Boolean(selection) && !emphasis.edges.has(path.edge.id)
                  }
                />
              ))}
              {suggestionPaths.map(({ suggestion, path }) => (
                <SuggestedLine
                  key={suggestion.id}
                  suggestion={suggestion}
                  path={path}
                  selected={
                    selection?.kind === "suggestion" &&
                    selection.id === suggestion.id
                  }
                  dimmed={
                    Boolean(selection) &&
                    !(
                      selection?.kind === "suggestion" &&
                      selection.id === suggestion.id
                    )
                  }
                />
              ))}
              {ghost && ghostStart && (
                <path
                  className="eda-schema-edge"
                  data-kind="ghost"
                  d={`M ${ghostStart.box.x + ghostStart.box.width} ${ghostStart.y} L ${ghost.x} ${ghost.y}`}
                />
              )}
              {selection?.kind === "proposal" && (
                <ProposalLine
                  graph={graph}
                  layout={layout}
                  selection={selection}
                />
              )}
            </svg>
            {graph.nodes.map((node) => {
              const box = layout.boxes[node.id];
              if (!box) return null;
              return (
                <SchemaCard
                  key={node.id}
                  node={node}
                  style={{
                    left: box.x,
                    top: box.y,
                    width: box.width,
                    height: box.height,
                  }}
                  linkedRows={linkedRows(graph.edges, node.id)}
                  selected={
                    selection?.kind === "table" && selection.nodeId === node.id
                  }
                  dimmed={Boolean(
                    emphasis.nodes && !emphasis.nodes.has(node.id)
                  )}
                  selectedRow={
                    selection?.kind === "field" && selection.nodeId === node.id
                      ? selection.rowId
                      : undefined
                  }
                  isEmphasized={(rowId) =>
                    emphasis.rows.has(emphasis.key({ nodeId: node.id, rowId }))
                  }
                  dropTarget={
                    ghost?.target?.nodeId === node.id
                      ? ghost.target.rowId
                      : undefined
                  }
                  relatable={canRelate && Boolean(node.sourceId)}
                  hiddenLines={hiddenLines.get(node.id) ?? 0}
                  onKeyDown={(event) => onCardKeyDown(event, node)}
                />
              );
            })}
          </div>
        </TooltipProvider>
        {selection && inspectorStyle && (
          <SchemaInspector
            graph={detailGraph}
            selection={selection}
            editing={editing}
            charts={charts}
            onToggleView={toggleView}
            style={inspectorStyle}
            onSelect={setSelection}
            onClose={() => setSelection(undefined)}
          />
        )}
      </div>
    </>
  );
}

/** Rows of a card that a relationship touches, so they show where lines land. */
function linkedRows(edges: SchemaEdge[], nodeId: string) {
  const rows = new Set<string>();
  for (const edge of edges) {
    if (edge.kind !== "relationship") continue;
    for (const end of [edge.from, edge.to]) {
      if (end.nodeId === nodeId) rows.add(end.rowId);
    }
  }
  return rows;
}

function SchemaCard({
  node,
  style,
  linkedRows,
  selected,
  dimmed,
  selectedRow,
  isEmphasized,
  dropTarget,
  relatable,
  hiddenLines,
  onKeyDown,
}: {
  node: SchemaNode;
  style: CSSProperties;
  linkedRows: Set<string>;
  selected: boolean;
  dimmed: boolean;
  selectedRow?: string;
  isEmphasized: (rowId: string) => boolean;
  dropTarget?: string;
  relatable: boolean;
  hiddenLines: number;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
}) {
  return (
    <section
      className="eda-schema-card"
      data-kind={node.kind}
      data-schema-node={node.id}
      data-selected={selected || undefined}
      data-dimmed={dimmed || undefined}
      style={style}
      tabIndex={0}
      // A table and a query can share a title, so the kind tells them apart.
      aria-label={[node.title, node.kind !== "table" && node.kind, node.detail]
        .filter(Boolean)
        .join(", ")}
      onKeyDown={onKeyDown}
    >
      <header
        className="eda-schema-card-header"
        style={{ height: SCHEMA_SIZES.header }}
      >
        {node.glyph && (
          <span className="eda-schema-glyph" aria-hidden="true">
            {node.glyph}
          </span>
        )}
        <h3>{node.title}</h3>
        {hiddenLines > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Unlink
                className="eda-schema-hidden-lines"
                role="img"
                aria-label={
                  hiddenLines === 1
                    ? "1 line is not drawn: it would cross another card"
                    : `${hiddenLines} lines are not drawn: they would cross other cards`
                }
              />
            </TooltipTrigger>
            <TooltipContent>
              {hiddenLines === 1
                ? "1 line is not drawn: it would cross another card"
                : `${hiddenLines} lines are not drawn: they would cross other cards`}
            </TooltipContent>
          </Tooltip>
        )}
        {node.detail &&
          (node.readers?.length ? (
            // Who reads the table: the full names on hover; with one reader,
            // a click lights that view.
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="eda-schema-detail" data-readers="">
                  {node.detail}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                Read by {node.readers.join(", ")}
                {node.readers.length === 1 ? " · click to light it up" : ""}
              </TooltipContent>
            </Tooltip>
          ) : (
            <span className="eda-schema-detail">{node.detail}</span>
          ))}
      </header>
      <ul
        className="eda-schema-rows"
        role="listbox"
        aria-label={`${node.title} fields`}
      >
        {node.rows.map((row) => (
          <SchemaRowItem
            key={row.id}
            row={row}
            linked={linkedRows.has(row.id)}
            selected={selectedRow === row.id}
            emphasized={isEmphasized(row.id)}
            dropTarget={dropTarget === row.id}
            relatable={relatable}
          />
        ))}
        {node.rows.length === 0 && (
          <li className="eda-schema-row eda-schema-empty">No fields</li>
        )}
      </ul>
    </section>
  );
}

const STEP_ICONS = {
  source: Database,
  lookup: Link2,
  expand: Split,
  calculate: Sigma,
  filter: Filter,
  aggregate: Sigma,
  append: Database,
} as const;

function SchemaRowItem({
  row,
  linked,
  selected,
  emphasized,
  dropTarget,
  relatable,
}: {
  row: SchemaRow;
  linked: boolean;
  selected: boolean;
  emphasized: boolean;
  dropTarget: boolean;
  relatable: boolean;
}) {
  if (row.kind === "more") {
    return (
      <li
        className="eda-schema-row"
        data-kind="more"
        data-schema-row={row.id}
        style={{ height: SCHEMA_SIZES.row }}
      >
        <span className="eda-schema-type" aria-hidden="true" />
        <span className="eda-schema-label">{row.label}</span>
      </li>
    );
  }
  if (row.kind === "heading") {
    return (
      <li
        className="eda-schema-row"
        data-kind="heading"
        role="presentation"
        style={{ height: SCHEMA_SIZES.row }}
      >
        <span className="eda-schema-label">{row.label}</span>
      </li>
    );
  }
  const Icon =
    row.kind === "table"
      ? row.open
        ? ChevronDown
        : ChevronRight
      : row.kind === "step" && row.step
        ? STEP_ICONS[row.step]
        : row.dataType
          ? typeIcons[row.dataType]
          : undefined;
  const type = row.dataType ? typeLabels[row.dataType] : undefined;
  // What the row shows leads its name, so a voice command can say it.
  const facts = [
    row.detail,
    row.kind === "step"
      ? "step"
      : row.kind === "use" || row.kind === "table"
        ? undefined
        : type,
    row.kind === "table" ? (row.open ? "open" : "folded") : undefined,
    row.key ? "key" : undefined,
    row.calculation ? `calculated: ${row.calculation.expression}` : undefined,
    row.status === "missing" ? "missing from its query" : undefined,
    row.status === "error" ? (row.calculation?.error ?? "error") : undefined,
  ].filter(Boolean);
  return (
    <li
      className="eda-schema-row"
      style={{ height: SCHEMA_SIZES.row }}
      tabIndex={-1}
      data-kind={row.kind ?? "field"}
      data-schema-row={row.id}
      data-linked={linked || undefined}
      data-selected={selected || undefined}
      data-emphasized={emphasized || undefined}
      data-drop-target={dropTarget || undefined}
      data-relatable={relatable || undefined}
      data-status={row.status}
      data-used={row.used || undefined}
      data-calculated={row.calculation ? "" : undefined}
      aria-label={[row.label, ...facts].join(", ")}
      aria-selected={selected}
      role="option"
    >
      <span className="eda-schema-type" aria-hidden="true">
        {row.mark ? (
          <span className="eda-schema-calc-mark">{row.mark}</span>
        ) : Icon ? (
          <Icon />
        ) : null}
      </span>
      <span className="eda-schema-label">{row.label}</span>{" "}
      {row.detail && (
        <span className="eda-schema-row-detail">{row.detail}</span>
      )}
      {row.status && (
        <AlertTriangle className="eda-schema-status" aria-hidden="true" />
      )}
      {row.key && <KeyRound className="eda-schema-key" aria-hidden="true" />}
    </li>
  );
}

/** A crow's foot on the many side, a bar on the one side. */
function cardinalityMarks(
  end: { x: number; y: number; side: -1 | 1 },
  many: boolean
) {
  const out = end.side;
  if (many) {
    const tip = end.x + out * 12;
    return `M ${tip} ${end.y} L ${end.x} ${end.y - 6} M ${tip} ${end.y} L ${end.x} ${end.y} M ${tip} ${end.y} L ${end.x} ${end.y + 6}`;
  }
  const bar = end.x + out * 8;
  return `M ${bar} ${end.y - 6} L ${bar} ${end.y + 6}`;
}

function SchemaEdgeLine({
  path,
  selected,
  emphasized,
  dimmed,
}: {
  path: SchemaEdgePath;
  selected: boolean;
  emphasized: boolean;
  dimmed: boolean;
}) {
  const { edge } = path;
  if (edge.kind !== "relationship") {
    return (
      <path
        className="eda-schema-edge"
        data-kind={edge.kind}
        data-emphasized={emphasized || undefined}
        data-dimmed={dimmed || undefined}
        d={path.d}
      />
    );
  }
  const cardinality = edge.cardinality ?? "many-to-one";
  const fromMany =
    cardinality === "many-to-one" || cardinality === "many-to-many";
  const toMany =
    cardinality === "one-to-many" || cardinality === "many-to-many";
  return (
    <g
      className="eda-schema-edge-group"
      data-selected={selected || undefined}
      data-emphasized={emphasized || undefined}
      data-dimmed={dimmed || undefined}
    >
      <path className="eda-schema-edge" data-kind="relationship" d={path.d} />
      <path
        className="eda-schema-edge-mark"
        d={`${cardinalityMarks(path.start, fromMany)} ${cardinalityMarks(path.end, toMany)}`}
      />
      {/* A wide, invisible stroke that takes clicks on the line. */}
      <path
        className="eda-schema-edge-hit"
        data-schema-edge={edge.id}
        d={path.d}
      />
    </g>
  );
}

/** A drafted link: dashed, with the share of rows that match. */
function SuggestedLine({
  suggestion,
  path,
  selected,
  dimmed,
}: {
  suggestion: LinkProposal;
  path: SchemaEdgePath;
  selected: boolean;
  dimmed: boolean;
}) {
  const share = suggestion.total
    ? Math.floor((suggestion.matched / suggestion.total) * 100)
    : 0;
  return (
    <g
      className="eda-schema-edge-group"
      data-suggested=""
      data-selected={selected || undefined}
      data-dimmed={dimmed || undefined}
    >
      <path className="eda-schema-edge" data-kind="suggested" d={path.d} />
      <text
        className="eda-schema-edge-share"
        x={(path.start.x + path.end.x) / 2}
        y={(path.start.y + path.end.y) / 2 - 5}
        textAnchor="middle"
      >
        {share}% match
      </text>
      <path
        className="eda-schema-edge-hit"
        data-schema-suggestion={suggestion.id}
        d={path.d}
      />
    </g>
  );
}

/** The pending link between the two fields of a proposal. */
function ProposalLine({
  graph,
  layout,
  selection,
}: {
  graph: SchemaGraph;
  layout: SchemaLayout;
  selection: Extract<SchemaSelection, { kind: "proposal" }>;
}) {
  const path = useMemo(
    () =>
      routeSchemaEdges(graph, layout, [
        {
          id: "proposal",
          kind: "relationship",
          from: selection.from,
          to: selection.to,
        },
      ]).paths[0],
    [graph, layout, selection.from, selection.to]
  );
  if (!path) return null;
  return <path className="eda-schema-edge" data-kind="ghost" d={path.d} />;
}
