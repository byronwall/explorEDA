import {
  MarkMenuItems,
  offeredMark,
  type OfferedMark,
} from "./charts/MarkMenu";
import { CalculatedFieldBadge } from "./calculations/CalculatedFieldBadge";
import { isActiveFilter } from "./ActiveFilterStatus";
import {
  LOCAL_FILTER_STRIP_HEIGHT,
  LocalFilterStrip,
} from "./LocalFilterStrip";
import { ChartDataPreview } from "./ChartDataPreview";
import {
  ActionTooltip,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { useDataLayer } from "@/providers/DataLayerProvider";
import { ChartSettings } from "@/types/ChartTypes";
import {
  Copy,
  FilterX,
  GripVertical,
  ArrowLeftRight,
  Maximize2,
  Minimize2,
  Scaling,
  Search,
  Settings2,
  PanelRightOpen,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { ChartRenderer } from "./charts/ChartRenderer";
import { hasScaleTo, ScaleToChipSlot } from "./charts/ScaleTo";
import { planPanelBody } from "./charts/panelBody";
import {
  AxisTypographyProvider,
  toAxisTypography,
  useThemeTypography,
} from "./charts/chartTypography";
import { getWorkspaceTheme } from "@/lib/themes";
import { ChartReadoutProvider } from "./charts/ChartReadout";
import { ChartColorLegend } from "./charts/ColorLegend/ChartColorLegend";
import { hasRoleLabels } from "./charts/roles/chartRoles";
import { RolePickerPopover } from "./charts/roles/RolePickerPopover";
import { MatrixPairsAction } from "./charts/ScatterMatrix/MatrixPairsAction";
import { DropdownMenuItem } from "./ui/dropdown-menu";
import { ChartTraceControl } from "./charts/ChartTraceControl";
import {
  ChartTraceScope,
  useChartTrace,
  useChartTraceApi,
  useTraceSource,
} from "./charts/trace/ChartTraceScope";
import { ChartTracePanel } from "./charts/trace/ChartTracePanel";
import type { TraceSource } from "./charts/trace/traceTypes";
import { FacetContainer } from "./charts/FacetRelated/FacetContainer";
import { FacetBarSlotContext } from "./charts/FacetRelated/facetBarSlot";
import { useAxisFieldActions } from "./charts/AxisFieldActions";
import {
  axisEditTarget,
  useAxisEditing,
} from "./charts/InPlace/useAxisEditing";
import {
  TITLE_EDIT_DESCRIPTION,
  useTitleEditing,
} from "./charts/InPlace/useTitleEditing";
import { ChartSettingsContent } from "./ChartSettingsContent";
import { Button } from "./ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "./ui/popover";
import { useAlertStore } from "@/stores/alertStore";
import {
  ChartImageContextMenu,
  ChartImageMenu,
} from "./charts/export/ChartImageMenu";
import { ChartImageContext } from "./charts/export/chartImageContext";
import { useChartImageExport } from "./charts/export/useChartImageExport";
import {
  SettingsPopoverContext,
  useChartDetailsStore,
} from "./chartDetailsStore";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getChartFields,
  getChartSummary,
  getChartTitle,
} from "./charts/chartAccessibility";

interface PlotChartPanelProps {
  settings: ChartSettings;
  /** Omitted where charts come from text, such as a notebook. */
  onDelete?: () => void;
  onDuplicate?: () => void;
  /** Opens a copy of the chart somewhere to explore it, such as beside a notebook. */
  onExplore?: () => void;
  width: number;
  height: number;
}

const CATEGORY_LABELED_CHART_TYPES = new Set(["row", "boxplot", "donut"]);

const TRACE_COPY = {
  row: {
    heading: "Category trace",
    emptyText:
      "Alt-click a bar, including Other categories, to inspect its members and source rows.",
    ariaLabel: "Row chart trace inspector",
  },
  boxplot: {
    heading: "Distribution trace",
    emptyText: "Alt-click a box to inspect its statistics and source rows.",
    ariaLabel: "Distribution trace inspector",
  },
  map: {
    heading: "Map trace",
    emptyText:
      "Alt-click a point or region to see its source records and projection. Alt-click outside the regions to trace joins. You can also find a source row below.",
    ariaLabel: "Map trace inspector",
  },
  line: {
    heading: "Time series trace",
    emptyText:
      "Alt-click a point to inspect its period's calculation and source rows.",
    ariaLabel: "Time series trace inspector",
  },
  donut: {
    heading: "Donut trace",
    emptyText:
      "Alt-click a slice to see its share of the whole and its source rows.",
    ariaLabel: "Donut trace inspector",
  },
  funnel: {
    heading: "Funnel trace",
    emptyText:
      "Alt-click a step to see how it was counted, who dropped off, and the events that counted.",
    ariaLabel: "Funnel trace inspector",
  },
  "joint-missingness": {
    heading: "Missing pattern trace",
    emptyText:
      "Alt-click a pattern to see its rows and the raw value behind each missing cell.",
    ariaLabel: "Missing pattern trace inspector",
  },
  timeline: {
    heading: "Timeline trace",
    emptyText:
      "Alt-click a bar to see its start, end, and whether it overlaps the selected window.",
    ariaLabel: "Timeline trace inspector",
  },
  retention: {
    heading: "Retention trace",
    emptyText:
      "Alt-click a cell to see its cohort, how its rate was counted, and the events that counted.",
    ariaLabel: "Retention trace inspector",
  },
  waterfall: {
    heading: "Waterfall trace",
    emptyText:
      "Alt-click a bar to see how its value was calculated and the rows in each state.",
    ariaLabel: "Waterfall trace inspector",
  },
  "metric-card": {
    heading: "Metric trace",
    emptyText:
      "Alt-click the card to see its calculation and source rows. You can also find a source row below.",
    ariaLabel: "Metric card trace inspector",
  },
  scatter: {
    heading: "Scatter trace",
    emptyText:
      "Alt-click a point, axis object, or color label to trace it. Normal clicks keep chart interactions. You can also find a source row below.",
    ariaLabel: "Scatter trace inspector",
  },
  bar: {
    heading: "Bar trace",
    emptyText:
      "Alt-click a bar, axis object, or zero baseline to trace it. Normal clicks keep chart interactions. You can also find a source row below.",
    ariaLabel: "Bar trace inspector",
  },
  sankey: {
    heading: "Flow trace",
    emptyText:
      "Alt-click a node or link to trace it. Normal clicks keep selecting. You can also find a source row below.",
    ariaLabel: "Sankey trace inspector",
  },
  hierarchy: {
    heading: "Hierarchy trace",
    emptyText:
      "Alt-click a box to see its total, its share, and its source rows. Normal clicks keep selecting. You can also find a source row below.",
    ariaLabel: "Hierarchy trace inspector",
  },
  "scatter-matrix": {
    heading: "Matrix trace",
    emptyText:
      "Alt-click a point to follow its row through every field, or Alt-click a cell to see what it draws. Normal clicks keep selecting. You can also find a source row below.",
    ariaLabel: "Scatter matrix trace inspector",
  },
  "parallel-coordinates": {
    heading: "Line trace",
    emptyText:
      "Click a line, or Alt-click an axis name, to trace it. Dragging along an axis still selects. You can also find a source row below.",
    ariaLabel: "Parallel coordinates trace inspector",
  },
  calendar: {
    heading: "Day trace",
    emptyText:
      "Alt-click a day to trace it. Normal clicks keep selecting days. You can also find a source row below.",
    ariaLabel: "Calendar trace inspector",
  },
  heatmap: {
    heading: "Cell trace",
    emptyText:
      "Alt-click a cell to trace it. Normal clicks keep selecting cells. You can also find a source row below.",
    ariaLabel: "Heatmap trace inspector",
  },
  composition: {
    heading: "Composition trace",
    emptyText:
      "In view mode, Alt-click a mark, label, guide, or annotation to see its template, subset, override, and source rows. You can also browse repeats below.",
    ariaLabel: "Composition trace inspector",
  },
  ecdf: {
    heading: "Step trace",
    emptyText:
      "Alt-click a curve to trace the share at that value. Normal clicks keep selecting. You can also find a source row below.",
    ariaLabel: "ECDF trace inspector",
  },
} as const;

function isTraceable(type: string): type is keyof typeof TRACE_COPY {
  return type in TRACE_COPY;
}

export function ChartTraceInspector({
  type,
}: {
  type: keyof typeof TRACE_COPY;
}) {
  const trace = useChartTrace();
  const api = useChartTraceApi();
  if (!trace || !api) return null;
  return (
    <ChartTraceControl
      selection={trace.selection}
      onClear={api.clear}
      {...TRACE_COPY[type]}
    >
      <ChartTracePanel />
    </ChartTraceControl>
  );
}

type TitleEditProps = ReturnType<typeof useTitleEditing>["titleProps"];

/** Hover help on a chart title: its full text and how to rename it. */
function TitleHint({
  text,
  children,
}: {
  text: string;
  children: React.ReactElement;
}) {
  return (
    <TooltipProvider delayDuration={600}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side="top" align="start" className="max-w-xs">
          <span className="block font-medium">{text}</span>
          <span className="block text-muted-foreground">
            Double-click to rename
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function TraceTitle({
  id,
  text,
  settings,
  editProps,
  titleRef,
}: {
  id: string;
  text: string;
  settings: ChartSettings;
  editProps: TitleEditProps;
  titleRef: React.Ref<HTMLHeadingElement>;
}) {
  const api = useChartTraceApi();
  const owner = useId();
  const source = useMemo(
    (): TraceSource => ({
      role: "title",
      revision: text,
      resolve: (kind) =>
        kind === "title"
          ? {
              kind: "title",
              id: "title",
              revision: text,
              text,
              source: settings.title.trim() ? "chart-setting" : "field-label",
              field: settings.title.trim()
                ? undefined
                : settings.type === "scatter"
                  ? settings.yField
                  : settings.field,
            }
          : undefined,
    }),
    [settings, text]
  );
  useTraceSource(owner, source);
  const inspect = () => api?.inspect(owner, "title", "title");
  return (
    <TitleHint text={text}>
      <h3
        ref={titleRef}
        id={id}
        className="eda-panel-title min-w-0 truncate text-sm font-semibold"
        tabIndex={0}
        aria-description={`${TITLE_EDIT_DESCRIPTION}. Alt-click or Alt-Enter to trace it`}
        {...editProps}
        onMouseDownCapture={(event) => {
          if (event.altKey) event.stopPropagation();
        }}
        onMouseUpCapture={(event) => {
          if (event.altKey) {
            event.stopPropagation();
            inspect();
          }
        }}
        onKeyDown={(event) => {
          if (event.altKey && event.key === "Enter") {
            event.preventDefault();
            inspect();
          } else editProps.onKeyDown(event);
        }}
      >
        {text}
      </h3>
    </TitleHint>
  );
}

/** Layers that own Escape before the details view does. Tooltips do not. */
const NESTED_LAYERS =
  "[data-radix-popper-content-wrapper], [role='listbox'], [role='menu'], [role='alertdialog'], [role='dialog']";

function hasNestedLayer(details: HTMLElement | null) {
  return Array.from(document.querySelectorAll(NESTED_LAYERS)).some(
    (layer) =>
      !layer.matches("[role='alertdialog'][data-state='closed']") &&
      !layer.querySelector("[data-slot='tooltip-content']") &&
      !layer.contains(details) &&
      !details?.contains(layer)
  );
}

function useViewport(active: boolean) {
  const [size, setSize] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    if (!active) return;
    const update = () =>
      setSize({ width: window.innerWidth, height: window.innerHeight });
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [active]);
  return size;
}

/**
 * Sizes the details view: the chart beside its controls, or above them when
 * the viewport is too narrow for both.
 */
function detailsLayout(viewport: { width: number; height: number }) {
  const width = viewport.width - 24;
  const height = viewport.height - 24;
  if (viewport.width < 900) {
    const chartHeight = Math.round(Math.min(420, Math.max(200, height * 0.42)));
    return {
      stacked: true,
      chart: { width, height: chartHeight },
      side: { width, height: height - chartHeight - 8 },
    };
  }
  const sideWidth = Math.round(Math.min(420, Math.max(344, width * 0.3)));
  return {
    stacked: false,
    chart: { width: width - sideWidth - 8, height },
    side: { width: sideWidth, height },
  };
}

/** Tracks an element's rendered height; undefined until it is measured. */
function useMeasuredHeight() {
  const [element, ref] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    if (!element) return setHeight(undefined);
    const measure = () =>
      setHeight(Math.ceil(element.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { ref, height };
}

/** Whether a line-clamped element hides some of its text. */
function useClipped(
  ref: React.RefObject<HTMLElement | null>,
  active: boolean,
  text: string
) {
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return setClipped(false);
    // Tall glyphs overflow by a pixel or two; a hidden line adds a full line.
    const measure = () => {
      const line = parseFloat(getComputedStyle(element).lineHeight) || 16;
      setClipped(element.scrollHeight > element.clientHeight + line / 2);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, active, text]);
  return clipped;
}

/** Room the legend leaves for the facet pager on its line. */
const FACET_SLOT_WIDTH = 150;

export function PlotChartPanel({
  settings,
  onDelete,
  onDuplicate,
  onExplore,
  width,
  height,
}: PlotChartPanelProps) {
  const [expanded, setExpandedState] = useState(false);
  const [detailsTab, setDetailsTab] = useState("settings");
  const [dataOpen, setDataOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const details = detailsLayout(useViewport(expanded));
  const axisEditing = useAxisEditing(settings, panelRef);
  // Charts with role labels change an axis's field from its menu too.
  const [axisPicker, setAxisPicker] = useState<{
    role: "x" | "y";
    at: { x: number; y: number };
    side: "top" | "bottom";
    container: HTMLElement | null;
  }>();
  const axisMenuItems = (element: Element) => {
    const axis = axisEditTarget(element)?.axis;
    return (
      <>
        {hasRoleLabels(settings) && (axis === "x" || axis === "y") && (
          <DropdownMenuItem
            onSelect={() => {
              const box = element.getBoundingClientRect();
              // The X title sits at the chart's foot, so its picker opens
              // upward over the plot.
              setAxisPicker({
                role: axis,
                at: {
                  x: box.left,
                  y: axis === "x" ? box.top - 4 : box.bottom + 4,
                },
                side: axis === "x" ? "top" : "bottom",
                container: element.closest<HTMLElement>("[role='dialog']"),
              });
            }}
          >
            <ArrowLeftRight
              aria-hidden="true"
              className={axis === "y" ? "rotate-90" : undefined}
            />
            Change {axis.toUpperCase()} field…
          </DropdownMenuItem>
        )}
        {axisEditing.menuItems(element)}
      </>
    );
  };
  const axisFieldActions = useAxisFieldActions(axisMenuItems);
  const settingsRef = useRef<HTMLButtonElement>(null);
  const settingsAnchor = useRef<HTMLElement | null>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const [settingsSide, setSettingsSide] = useState<
    "left" | "right" | "top" | "bottom"
  >("right");
  const [settingsHeight, setSettingsHeight] = useState(460);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The details view opens on its settings and replaces the grid popovers.
  const setExpanded = (open: boolean) => {
    if (open) {
      setSettingsOpen(false);
      setDataOpen(false);
      setDetailsTab("settings");
    }
    setExpandedState(open);
  };
  // A chart body, such as a blank composition, can ask for its details view.
  const detailsRequested = useChartDetailsStore(
    (state) => state.requested === settings.id
  );
  const clearDetailsRequest = useChartDetailsStore((state) => state.clear);
  useEffect(() => {
    if (!detailsRequested) return;
    clearDetailsRequest();
    setSettingsOpen(false);
    setDataOpen(false);
    setDetailsTab("settings");
    setExpandedState(true);
  }, [detailsRequested, clearDetailsRequest]);
  const placeSettings = useCallback((open: boolean) => {
    setSettingsOpen(open);
    if (!open || !panelRef.current) return;
    settingsAnchor.current = panelRef.current;
    const rect = panelRef.current.getBoundingClientRect();
    if (window.innerWidth - rect.right >= 300) {
      setSettingsSide("right");
      setSettingsHeight(window.innerHeight - 32);
    } else if (rect.left >= 300) {
      setSettingsSide("left");
      setSettingsHeight(window.innerHeight - 32);
    } else {
      const above = rect.top;
      const below = window.innerHeight - rect.bottom;
      if (Math.max(above, below) >= 260) {
        setSettingsSide(above > below ? "top" : "bottom");
        setSettingsHeight(Math.max(above, below) - 20);
      } else {
        // A full-screen chart leaves no outside space. Keep a usable corner editor.
        settingsAnchor.current = settingsRef.current;
        setSettingsSide("bottom");
        setSettingsHeight(Math.min(420, window.innerHeight - 48));
      }
    }
  }, []);
  useEffect(() => {
    if (!settingsOpen) return;
    const reposition = () => placeSettings(true);
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [settingsOpen, placeSettings]);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(
    null
  );
  const [facetBarSlot, setFacetBarSlot] = useState<HTMLDivElement | null>(null);
  const [facetBar, setFacetBar] = useState<HTMLDivElement | null>(null);
  const [facetBarMeasured, setFacetBarMeasured] = useState<number>();
  // The legend line wraps the pager below it on narrow panels.
  useEffect(() => {
    if (!facetBar) return setFacetBarMeasured(undefined);
    const measure = () =>
      setFacetBarMeasured(Math.ceil(facetBar.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(facetBar);
    return () => observer.disconnect();
  }, [facetBar]);
  const [readoutTarget, setReadoutTarget] = useState<HTMLDivElement | null>(
    null
  );
  const theme = getWorkspaceTheme(useDataLayer((state) => state.theme));
  const header = useMeasuredHeight();
  const { typography: themeTypography, fonts } = useThemeTypography(
    panelRef,
    `${theme.id}:${expanded}`
  );
  const axisTypography = useMemo(
    () => toAxisTypography(themeTypography, fonts),
    [themeTypography, fonts]
  );
  const styleOverrides = settings.style;
  const headerStyle = {
    ...(styleOverrides?.titleSize
      ? { "--eda-headline-size": `${styleOverrides.titleSize}px` }
      : {}),
    ...(styleOverrides?.titleWeight
      ? { "--eda-headline-weight": styleOverrides.titleWeight }
      : {}),
    ...(styleOverrides?.subtitleSize
      ? { "--eda-subtitle-size": `${styleOverrides.subtitleSize}px` }
      : {}),
  } as React.CSSProperties;
  const note = useMeasuredHeight();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const clearFilter = useDataLayer((state) => state.clearFilter);
  const updateChart = useDataLayer((state) => state.updateChart);
  const getFieldLabel = useDataLayer((state) => state.getFieldLabel);
  const fieldSettings = useDataLayer((state) => state.fieldSettings);
  void fieldSettings;
  const showAlert = useAlertStore((state) => state.showAlert);
  const titleId = useId();
  const descriptionId = useId();
  const chartTitle = getChartTitle(settings, getFieldLabel);
  const titleClipped = useClipped(
    titleRef,
    theme.headline === "block",
    chartTitle
  );
  const chartSummary = getChartSummary(settings, getFieldLabel);
  const titleEditing = useTitleEditing(settings, chartTitle);
  const aggregateId =
    "aggregateId" in settings ? settings.aggregateId : undefined;
  const aggregate = useDataLayer((state) =>
    aggregateId ? state.getAggregate(aggregateId) : undefined
  );
  const isTableLike = ["data-table", "pivot", "summary"].includes(
    settings.type
  );
  const dataFields = aggregate
    ? Array.from(
        new Set(
          [
            aggregate.groupField,
            aggregate.measureField,
            aggregate.entityField,
            ...(settings.type === "bar" ? [settings.seriesField] : []),
          ].filter((field): field is string => Boolean(field))
        )
      )
    : getChartFields(settings);
  const calculations = useDataLayer((state) => state.calculations);
  const calculatedFields = ["data-table", "summary"].includes(settings.type)
    ? []
    : dataFields.filter((field) =>
        calculations.some((calc) => calc.resultColumnName === field)
      );
  const localFilters = settings.localFilters ?? [];
  const fieldStripHeight =
    (settings.type !== "scatter" && calculatedFields.length ? 28 : 0) +
    (localFilters.length ? LOCAL_FILTER_STRIP_HEIGHT : 0);
  // Row charts, box plots, and donuts color marks by their own labeled
  // category, so a legend repeats them.
  // Charts with role labels keep the line even without a color field, so
  // their Color role stays in reach.
  const roleLabels = hasRoleLabels(settings);
  const autoLegendHeight =
    roleLabels ||
    (settings.colorField &&
      settings.colorScaleId &&
      !(settings.type === "scatter" && settings.display === "density") &&
      !CATEGORY_LABELED_CHART_TYPES.has(settings.type))
      ? 36
      : 0;
  const faceted = Boolean(
    settings.facet?.enabled &&
      (!aggregate || (settings.type === "bar" && settings.seriesField))
  );
  // Faceted charts keep one line for the legend and the facet pager.
  const facetBarHeight = faceted
    ? (facetBarMeasured ?? Math.max(autoLegendHeight, 24))
    : 0;

  const canViewData =
    !isTableLike && (dataFields.length > 0 || settings.type === "metric-card");
  const subtitle = settings.subtitle?.trim();
  const noteText = settings.note?.trim();
  const bodyHeight = (legendHeight: number) =>
    planPanelBody({
      panelHeight,
      headerHeight: header.height,
      noteHeight: noteText ? note.height : 0,
      stripHeight: fieldStripHeight,
      legendHeight,
      expanded,
    });
  const tableSearch =
    settings.type === "data-table" ? settings.globalSearch : "";
  const hasFilter = settings.filters.some(isActiveFilter);

  const imageExport = useChartImageExport(
    panelRef,
    settings.id,
    settings.type,
    chartTitle
  );
  // A right-click that no axis, title, table, or composition menu answers
  // offers the mark's values and the chart's image. Shift keeps the browser's
  // own menu in reach.
  const [imageMenu, setImageMenu] = useState<{
    x: number;
    y: number;
    offer?: OfferedMark;
  }>();
  const onPanelContextMenu = (event: React.MouseEvent) => {
    axisFieldActions.handlers.onContextMenu(event);
    if (event.defaultPrevented || event.shiftKey) {
      return;
    }
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        "input, textarea, select, [contenteditable='true'], .eda-panel-actions"
      )
    ) {
      return;
    }
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    const fromKeyboard = event.clientX === 0 && event.clientY === 0;
    setImageMenu({
      x: fromKeyboard ? box.left + 16 : event.clientX,
      y: fromKeyboard ? box.top + 32 : event.clientY,
      offer: offeredMark(event),
    });
  };

  const handleDelete = async () => {
    const confirmed = await showAlert(
      "Delete chart?",
      `“${chartTitle}” will be removed from the workspace.`,
      { confirmLabel: "Delete", destructive: true }
    );
    if (confirmed) {
      onDelete?.();
    }
  };

  // Escape closes the top layer. With none open, it clears the pick of the
  // chart that has focus. Layers are read before they close themselves, and a
  // tooltip is not one, though it also takes the key. A closed menu or a
  // redrawn mark drops focus on the page, so the chart that had it keeps it.
  const hadFocus = useRef(false);
  useEffect(() => {
    const readFocus = ({ target }: Event) => {
      if (!(target instanceof Element)) return;
      if (panelRef.current?.contains(target)) hadFocus.current = true;
      else if (!target.closest(NESTED_LAYERS)) hadFocus.current = false;
    };
    let layered = false;
    const readLayers = (event: KeyboardEvent) => {
      if (event.key === "Escape") layered = hasNestedLayer(panelRef.current);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.key !== "Escape" ||
        event.repeat ||
        layered ||
        !hasFilter ||
        !(target instanceof Element) ||
        !(target === document.body
          ? hadFocus.current
          : panelRef.current?.contains(target)) ||
        target.closest(
          "input, textarea, select, [role='combobox'], [contenteditable='true']"
        )
      )
        return;
      event.preventDefault();
      clearFilter(settings);
    };
    document.addEventListener("pointerdown", readFocus, true);
    document.addEventListener("focusin", readFocus);
    window.addEventListener("keydown", readLayers, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", readFocus, true);
      document.removeEventListener("focusin", readFocus);
      window.removeEventListener("keydown", readLayers, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.shiftKey && event.key.toLowerCase() !== "e") ||
        document.querySelector("[role='menu']") ||
        Array.from(document.querySelectorAll("[role='dialog']")).some(
          (dialog) => !dialog.contains(panelRef.current)
        )
      )
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input, textarea, select, [role='combobox']"))
      )
        return;
      const hoveredPanel = document.querySelector(
        ".eda-panel[data-shortcut-hovered]"
      );
      const focusedChart = panelRef.current?.closest("[data-chart-id]");
      if (
        hoveredPanel
          ? hoveredPanel !== panelRef.current
          : !focusedChart?.contains(document.activeElement) &&
            !panelRef.current?.contains(document.activeElement)
      )
        return;

      const key = event.key.toLowerCase();
      if (!["s", "d", "x", "v", "c", "e"].includes(key)) return;
      if (key === "v" && !canViewData) return;
      // Duplicating would move focus to the copy behind the details view.
      if (key === "d" && expanded) return;
      event.preventDefault();
      if (key === "e") {
        // Shift+E downloads; E copies, which needs this key press as its gesture.
        if (event.shiftKey) imageExport.download();
        else imageExport.copy();
      } else if (key === "s") {
        if (expanded) setDetailsTab("settings");
        else settingsRef.current?.click();
      } else if (key === "d") onDuplicate?.();
      else if (key === "x") {
        if (onDelete) void handleDelete();
      } else if (key === "v") {
        if (expanded) setDetailsTab("data");
        else setDataOpen(true);
      } else clearFilter(settings);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  // shrink the panel by 8px on each side to account for the border
  const panelWidth = expanded ? details.chart.width + 12 : width;
  const panelHeight = expanded ? details.chart.height + 12 : height;
  const widthWithPadding = panelWidth - 12;
  const heightWithPadding = panelHeight - 12;

  const panel = (
    <div
      ref={panelRef}
      className={`eda-panel relative bg-card border rounded-lg flex min-w-0 flex-col overflow-hidden outline-none ${expanded ? "eda-panel-expanded" : ""}`}
      data-eda-theme={theme.id}
      data-headline={theme.headline}
      data-chart-panel={settings.id}
      // Ring the chart while its settings are open so the editor has a clear owner.
      data-settings-open={(settingsOpen && !expanded) || undefined}
      onPointerEnter={(event) =>
        event.currentTarget.setAttribute("data-shortcut-hovered", "")
      }
      onPointerLeave={(event) => {
        event.currentTarget.removeAttribute("data-shortcut-hovered");
        axisEditing.clearHint();
      }}
      style={{
        width: widthWithPadding,
        height: heightWithPadding,
        margin: expanded ? 0 : 6,
      }}
      role="region"
      // A click anywhere on the chart gives it focus, so Escape reaches it.
      tabIndex={-1}
      {...axisFieldActions.handlers}
      {...axisEditing.handlers}
      onContextMenu={onPanelContextMenu}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      <div
        ref={header.ref}
        style={headerStyle}
        className="eda-panel-header relative flex min-h-8 items-center justify-between gap-1 select-none py-0.5 pr-1 pl-2.5"
        // The title takes the whole header while it is edited.
        data-title-editing={titleEditing.editing || undefined}
      >
        <div className="eda-panel-heading drag-handle flex min-w-0 flex-[1_1_35%] cursor-move items-center gap-2">
          <GripVertical
            className="eda-drag absolute top-1/2 left-0 h-3 w-2.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
            data-export="omit"
          />
          {titleEditing.editor ? (
            <h3
              id={titleId}
              className="eda-panel-title min-w-0 flex-1 text-sm font-semibold"
            >
              {titleEditing.editor}
            </h3>
          ) : isTraceable(settings.type) &&
            (settings.type !== "line" || settings.time) ? (
            <TraceTitle
              id={titleId}
              text={chartTitle}
              settings={settings}
              editProps={titleEditing.titleProps}
              titleRef={titleRef}
            />
          ) : (
            <TitleHint text={chartTitle}>
              <h3
                ref={titleRef}
                id={titleId}
                className="eda-panel-title min-w-0 truncate text-sm font-semibold"
                tabIndex={0}
                aria-description={TITLE_EDIT_DESCRIPTION}
                {...titleEditing.titleProps}
              >
                {chartTitle}
              </h3>
            </TitleHint>
          )}
          {titleEditing.overlay}
          {titleClipped && !titleEditing.editing && (
            <ActionTooltip content="Title clipped: widen or heighten the chart, or shorten the title">
              <span
                className="eda-clip-marker"
                data-export="omit"
                role="img"
                tabIndex={0}
                aria-label="Title clipped"
              >
                <Scaling className="h-3 w-3" aria-hidden="true" />
              </span>
            </ActionTooltip>
          )}
        </div>
        {subtitle && (
          <p className="eda-panel-subtitle drag-handle">{subtitle}</p>
        )}
        {/* Values under the pointer, the filter state, and the actions sit
            in one tray over the end of the title line. It never takes room
            from the title, so nothing moves when a filter or hover adds to it. */}
        <div className="eda-panel-tray">
          <div className="eda-panel-status" data-export="omit">
            <div
              ref={setReadoutTarget}
              className="eda-panel-readout"
              role="status"
            >
              {/* How to edit the axis under the pointer, in place of a reading. */}
              {axisEditing.hint && (
                <span className="eda-readout-item">{axisEditing.hint}</span>
              )}
            </div>
            {tableSearch && (
              <div
                className="eda-chart-search"
                role="group"
                aria-label={`Active table search in ${chartTitle}`}
              >
                <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{tableSearch}</span>
                <ActionTooltip content="Clear this table’s search">
                  <button
                    type="button"
                    aria-label={`Clear search “${tableSearch}” in ${chartTitle}`}
                    onClick={() =>
                      updateChart(settings.id, { globalSearch: "" })
                    }
                  >
                    <X className="h-3 w-3" />
                  </button>
                </ActionTooltip>
              </div>
            )}
            {!faceted && hasScaleTo(settings) && (
              <ScaleToChipSlot settings={settings} />
            )}
            {hasFilter && (
              <ActionTooltip content="Clear this chart’s filters">
                <Button
                  variant="ghost"
                  size="icon"
                  className="eda-chart-filter is-active"
                  aria-label={`Clear filters for ${chartTitle}`}
                  onClick={() => clearFilter(settings)}
                >
                  <FilterX className="h-4 w-4" />
                </Button>
              </ActionTooltip>
            )}
          </div>
          <div
            className="eda-panel-actions flex shrink-0 items-center gap-0"
            data-export="omit"
          >
            {isTableLike && <div ref={setToolbarTarget} />}
            {isTraceable(settings.type) &&
              (settings.type !== "line" || settings.time) && (
                <ChartTraceInspector type={settings.type} />
              )}
            {/* Pairs compares methods, so it shows once a matrix shows both. */}
            {settings.type === "scatter-matrix" &&
              settings.correlation === "both" && (
                <MatrixPairsAction
                  settings={settings}
                  chartTitle={chartTitle}
                />
              )}
            {!expanded && canViewData && (
              <Popover open={dataOpen} onOpenChange={setDataOpen}>
                <ActionTooltip content="View data: preview the rows behind this chart (V)">
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`View data for ${chartTitle}`}
                    >
                      <Table2 className="h-4 w-4" />
                    </Button>
                  </PopoverTrigger>
                </ActionTooltip>
                <PopoverContent
                  aria-label={`Data for ${chartTitle}`}
                  className="w-[min(36rem,calc(100vw-1.5rem))]"
                  align="end"
                >
                  <ChartDataPreview settings={settings} />
                </PopoverContent>
              </Popover>
            )}
            <ChartImageMenu chartTitle={chartTitle} {...imageExport} />
            {!expanded && onExplore && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Explore a copy of ${chartTitle}`}
                tooltip="Explore a copy: change it, add charts, and see its rows, without changing this one"
                onClick={onExplore}
              >
                <PanelRightOpen className="h-4 w-4" />
              </Button>
            )}
            {!expanded && onDuplicate && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Duplicate ${chartTitle}`}
                tooltip="Duplicate chart (D)"
                onClick={onDuplicate}
              >
                <Copy className="h-4 w-4" />
              </Button>
            )}
            <ActionTooltip
              content={
                expanded
                  ? "Close details (Esc)"
                  : "Open details: the chart beside its settings and data"
              }
            >
              <Button
                ref={expandRef}
                variant="ghost"
                size="icon"
                aria-label={`${expanded ? "Close" : "Open"} details for ${chartTitle}`}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </Button>
            </ActionTooltip>
            {!expanded && (
              <Popover open={settingsOpen} onOpenChange={placeSettings}>
                <PopoverAnchor
                  virtualRef={settingsAnchor as React.RefObject<HTMLElement>}
                />
                <ActionTooltip content="Chart settings (S)">
                  <PopoverTrigger asChild>
                    <Button
                      ref={settingsRef}
                      variant="ghost"
                      size="icon"
                      aria-label={`Configure ${chartTitle}`}
                    >
                      <Settings2 className="h-4 w-4" />
                    </Button>
                  </PopoverTrigger>
                </ActionTooltip>
                <PopoverContent
                  aria-label={`Settings for ${chartTitle}`}
                  className="eda-settings-popover w-[min(21.5rem,calc(100vw-1rem))]"
                  style={
                    {
                      maxHeight: settingsHeight,
                      "--eda-settings-height": `${settingsHeight - 18}px`,
                      overflow: "hidden",
                    } as React.CSSProperties
                  }
                  side={settingsSide}
                  sideOffset={
                    settingsSide === "right" || settingsSide === "left"
                      ? -44
                      : 4
                  }
                  align="start"
                  collisionPadding={12}
                  // Stay on screen even when the chart starts low in a tall
                  // page, as a notebook's charts do; partial would hang below.
                  sticky="always"
                >
                  <SettingsPopoverContext.Provider value={true}>
                    <ChartSettingsContent settings={settings} />
                  </SettingsPopoverContext.Provider>
                </PopoverContent>
              </Popover>
            )}
            {onDelete && (
              <Button
                variant="ghost"
                size="icon"
                className="eda-panel-delete"
                aria-label={`Delete ${chartTitle}`}
                tooltip="Delete chart (X)"
                onClick={() => void handleDelete()}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
      </div>
      {settings.type !== "scatter" && calculatedFields.length > 0 && (
        <div
          className="eda-calc-chart-fields"
          aria-label="Calculated chart fields"
        >
          {calculatedFields.map((field) => (
            <CalculatedFieldBadge key={field} field={field} showName />
          ))}
        </div>
      )}
      {localFilters.length > 0 && <LocalFilterStrip filters={localFilters} />}
      <p id={descriptionId} className="sr-only">
        {chartSummary}
      </p>
      {axisFieldActions.overlay}
      {axisPicker && (
        <RolePickerPopover
          settings={settings}
          role={axisPicker.role}
          at={axisPicker.at}
          side={axisPicker.side}
          container={axisPicker.container}
          onClose={() => setAxisPicker(undefined)}
        />
      )}
      {axisEditing.overlay}
      <AxisTypographyProvider value={axisTypography}>
        <ChartReadoutProvider value={readoutTarget}>
          <div className="eda-chart-content flex min-h-0 flex-1 flex-col">
            {faceted ? (
              // The facet pager shares the legend's line instead of its own row.
              <div ref={setFacetBar} className="eda-facet-bar">
                {autoLegendHeight > 0 && (
                  <ChartColorLegend
                    settings={settings}
                    width={Math.max(1, panelWidth - 24 - FACET_SLOT_WIDTH)}
                    editable={roleLabels}
                  />
                )}
                <div ref={setFacetBarSlot} className="eda-facet-bar-slot" />
              </div>
            ) : (
              autoLegendHeight > 0 && (
                <ChartColorLegend
                  settings={settings}
                  width={Math.max(1, panelWidth - 24)}
                  editable={roleLabels}
                />
              )
            )}
            {faceted ? (
              <FacetBarSlotContext.Provider value={facetBarSlot}>
                <FacetContainer
                  settings={settings}
                  width={Math.max(1, panelWidth - 24)}
                  height={bodyHeight(facetBarHeight)}
                />
              </FacetBarSlotContext.Provider>
            ) : (
              <ChartRenderer
                settings={settings}
                toolbarTarget={isTableLike ? toolbarTarget : undefined}
                width={Math.max(1, panelWidth - 24)}
                height={bodyHeight(autoLegendHeight)}
              />
            )}
          </div>
        </ChartReadoutProvider>
      </AxisTypographyProvider>
      {noteText && (
        <p ref={note.ref} className="eda-panel-note">
          {noteText}
        </p>
      )}
      {imageMenu && (
        <ChartImageContextMenu
          chartTitle={chartTitle}
          at={imageMenu}
          onClose={() => setImageMenu(undefined)}
          {...imageExport}
        >
          {imageMenu.offer && (
            <MarkMenuItems settings={settings} offer={imageMenu.offer} />
          )}
        </ChartImageContextMenu>
      )}
    </div>
  );
  // Escape closes a nested editor first, and a tooltip must not swallow it.
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !hasNestedLayer(detailsRef.current) &&
        // An in-place editor takes Escape to put its old value back, and a
        // popover mounted inside the details view closes first.
        !(
          event.target instanceof Element &&
          event.target.closest(
            "[data-inplace-editor], [data-slot='popover-content']"
          )
        )
      ) {
        // One press closes one layer, so the chart keeps its pick.
        event.preventDefault();
        event.stopPropagation();
        setExpandedState(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [expanded]);

  return (
    <ChartImageContext.Provider value={imageExport}>
      <ChartTraceScope>
        <Dialog open={expanded} onOpenChange={setExpanded}>
          {expanded ? (
            <DialogContent
              ref={detailsRef}
              showCloseButton={false}
              className="eda-details max-w-none w-auto border-0 bg-transparent p-0 shadow-none"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                detailsRef.current
                  ?.querySelector<HTMLElement>(
                    ".eda-details-tabs [role='tab'][data-state='active']"
                  )
                  ?.focus({ preventScroll: true });
              }}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                requestAnimationFrame(() => expandRef.current?.focus());
              }}
            >
              <DialogTitle className="sr-only">{chartTitle}</DialogTitle>
              <DialogDescription className="sr-only">
                {chartSummary}
              </DialogDescription>
              <div
                className="eda-details-body"
                data-stacked={details.stacked || undefined}
              >
                {panel}
                <aside
                  className="eda-details-side"
                  aria-label={`Controls for ${chartTitle}`}
                  style={details.side}
                >
                  <Tabs
                    value={canViewData ? detailsTab : "settings"}
                    onValueChange={setDetailsTab}
                    className="eda-details-tabs"
                  >
                    <TabsList className="w-full">
                      <TabsTrigger value="settings" className="flex-1">
                        Settings
                      </TabsTrigger>
                      {canViewData && (
                        <TabsTrigger value="data" className="flex-1">
                          Chart data
                        </TabsTrigger>
                      )}
                    </TabsList>
                    <TabsContent value="settings">
                      <ChartSettingsContent settings={settings} />
                    </TabsContent>
                    {canViewData && (
                      <TabsContent value="data">
                        <ChartDataPreview settings={settings} fill />
                      </TabsContent>
                    )}
                  </Tabs>
                </aside>
              </div>
            </DialogContent>
          ) : (
            panel
          )}
        </Dialog>
      </ChartTraceScope>
    </ChartImageContext.Provider>
  );
}
