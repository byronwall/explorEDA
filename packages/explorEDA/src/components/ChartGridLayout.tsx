import React, { ReactNode, useEffect, useRef, useState } from "react";
import GridLayout from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import type { Layout } from "react-grid-layout";
import { Plus } from "lucide-react";
import type { ChartLayout, ChartSettings } from "@/types/ChartTypes";
import { useDataLayer } from "@/providers/DataLayerProvider";
import { useCreateCharts } from "@/hooks/useCreateCharts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { GridBackground } from "./GridBackground";
import { ChartTypeMenuItems } from "./plot/ChartCreationButtons";
import { useChartDraft } from "./plot/ChartDraftContext";
import { ChartPlacementLayer } from "./plot/ChartPlacementLayer";
import {
  DEFAULT_CHART_SIZE,
  findEmptyPlacement,
  findStartPlacement,
  flowTwoColumns,
  GridCell,
  NARROW_GRID_WIDTH,
  narrowColumnCount,
  resizeLimits,
} from "./chartGridPlacement";

export type ResizeAxis = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const RESIZE_AXES: ResizeAxis[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
const ADD_CONTROL_DELAY_MS = 500;

interface ChartGridLayoutProps {
  children: ReactNode;
  charts: ChartSettings[];
  containerWidth: number;
  /**
   * A placeholder tile for a fresh workspace. Wide grids give it a free
   * spot, which a chart started from it takes; narrow grids list it last.
   */
  start?: (slot: ChartLayout | undefined) => ReactNode;
}

interface AddTarget {
  cell: GridCell;
  placement: ChartLayout;
}

export function ChartGridLayout({
  children,
  charts,
  containerWidth,
  start,
}: ChartGridLayoutProps) {
  const gridSettings = useDataLayer((s) => s.gridSettings);
  const updateChartLayouts = useDataLayer((s) => s.updateChartLayouts);
  const { createChart } = useCreateCharts();
  const chartDraft = useChartDraft();
  const isNarrow = containerWidth > 0 && containerWidth < NARROW_GRID_WIDTH;
  const narrowColumns = narrowColumnCount(containerWidth);
  const placing = chartDraft?.draft?.phase === "placing";
  const setSkipPlacement = chartDraft?.setSkipPlacement;
  useEffect(() => setSkipPlacement?.(isNarrow), [isNarrow, setSkipPlacement]);
  // While a new chart is being placed, charts in its way are shown where
  // they would move. The store keeps their saved positions until it lands.
  const [proposedMoves, setProposedMoves] = useState<
    Record<string, ChartLayout>
  >({});

  const containerRef = useRef<HTMLDivElement>(null);
  const pendingCell = useRef<string | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  // The chart a drag or resize holds.
  const [heldId, setHeldId] = useState<string | null>(null);
  const [gridRun, setGridRun] = useState(0);
  const [addTarget, setAddTarget] = useState<AddTarget | null>(null);
  const [menuOpen, setMenuOpenState] = useState(false);
  // Opening the menu makes the page inert, which fires pointer leave events
  // before the open state re-renders, so handlers read this ref instead.
  const menuOpenRef = useRef(false);
  const setMenuOpen = (open: boolean) => {
    menuOpenRef.current = open;
    setMenuOpenState(open);
  };
  const [previewVisible, setPreviewVisible] = useState(false);
  const createdChart = useRef(false);
  // Top and left edges stop at neighbors. Right and bottom edges can move
  // neighbors down when there is no free space.
  const [activeResize, setActiveResize] = useState<{
    id: string;
    axis: string;
    maxW?: number;
    maxH?: number;
  } | null>(null);

  // Undo or Delete can remove the held chart. The grid never hears the drag
  // end then, and would ignore every later change, so a new grid takes over.
  if (heldId && !charts.some((chart) => chart.id === heldId)) {
    setHeldId(null);
    setActiveResize(null);
    setGridRun(gridRun + 1);
  }

  const flowed =
    isNarrow && narrowColumns === 2
      ? flowTwoColumns(charts, gridSettings.columnCount)
      : undefined;
  const layout: Layout[] = charts.map((chart, index) => ({
    ...chart.layout,
    ...(placing ? proposedMoves[chart.id] : undefined),
    ...(isNarrow ? (flowed?.get(chart.id) ?? { x: 0, y: index, w: 1 }) : {}),
    ...(activeResize?.id === chart.id
      ? { maxW: activeResize.maxW, maxH: activeResize.maxH }
      : {}),
    i: chart.id,
  }));

  // Wide and two-column grids give the start tile a free spot; a phone-width
  // stack lists it first.
  const startColumns = isNarrow ? narrowColumns : gridSettings.columnCount;
  const startSlot =
    start && !placing && startColumns > 1
      ? findStartPlacement(
          layout,
          startColumns,
          isNarrow ? { w: 1, h: DEFAULT_CHART_SIZE.h } : DEFAULT_CHART_SIZE
        )
      : undefined;
  const contentRows = Math.max(
    0,
    ...layout.map((item) => item.y + item.h),
    startSlot ? startSlot.y + startSlot.h : 0
  );
  // One spare row below the charts gives room to add a chart underneath.
  const gridRows = isNarrow ? contentRows : contentRows + 1;
  const totalHeight = Math.max(
    gridRows * gridSettings.rowHeight + gridSettings.containerPadding * 2,
    400
  );
  const columnWidth =
    (containerWidth - gridSettings.containerPadding * 2) /
    gridSettings.columnCount;
  const startColumnWidth =
    (containerWidth - gridSettings.containerPadding * 2) / startColumns;

  const clearHover = () => {
    // Removing a focused add button would drop focus to the page body.
    if (document.activeElement?.closest("[data-grid-add-control]")) {
      containerRef.current?.focus({ preventScroll: true });
    }
    window.clearTimeout(hoverTimer.current);
    pendingCell.current = null;
    setAddTarget(null);
    setPreviewVisible(false);
  };

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  useEffect(() => {
    if (isNarrow) {
      window.clearTimeout(hoverTimer.current);
      pendingCell.current = null;
      setAddTarget(null);
      setMenuOpen(false);
    }
  }, [isNarrow]);

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (menuOpenRef.current) return;
    if (placing) {
      clearHover();
      return;
    }
    const target = event.target as Element;
    if (target.closest("[data-grid-add-control]")) return;
    if (target.closest("[data-grid-start]")) {
      clearHover();
      return;
    }
    if (
      isNarrow ||
      event.pointerType !== "mouse" ||
      event.buttons !== 0 ||
      heldId ||
      target.closest(".react-grid-item") ||
      !containerRef.current
    ) {
      clearHover();
      return;
    }

    const bounds = containerRef.current.getBoundingClientRect();
    const cell = {
      x: Math.floor(
        (event.clientX - bounds.left - gridSettings.containerPadding) /
          columnWidth
      ),
      y: Math.floor(
        (event.clientY - bounds.top - gridSettings.containerPadding) /
          gridSettings.rowHeight
      ),
    };
    const key = `${cell.x}:${cell.y}`;
    if (key === pendingCell.current) return;

    clearHover();
    if (cell.y >= gridRows) return;
    const occupied = charts.map((chart) => chart.layout);
    if (startSlot) occupied.push(startSlot);
    const placement = findEmptyPlacement(
      cell,
      occupied,
      gridSettings.columnCount
    );
    if (!placement) return;
    pendingCell.current = key;
    hoverTimer.current = window.setTimeout(
      () => setAddTarget({ cell, placement }),
      ADD_CONTROL_DELAY_MS
    );
  };

  const handleCreate = (type: ChartSettings["type"]) => {
    if (!addTarget) return;
    // Recheck against the current charts in case the space filled meanwhile.
    const placement = findEmptyPlacement(
      addTarget.cell,
      charts.map((chart) => chart.layout),
      gridSettings.columnCount
    );
    // The add chart dialog previews the chart before it joins the grid.
    if (chartDraft) chartDraft.openDraft(type, placement ?? undefined);
    else createChart(type, "", placement ?? undefined);
    // The new chart takes focus, so the menu must not return it to the plus.
    createdChart.current = true;
    clearHover();
  };

  const handleLayoutChange = (newLayout: Layout[]) => {
    updateChartLayouts(
      Object.fromEntries(
        newLayout.map(({ i, x, y, w, h }) => [i, { x, y, w, h }])
      )
    );
  };

  const startInteraction = (id: string) => {
    setHeldId(id);
    clearHover();
  };
  const stopInteraction = () => {
    setHeldId(null);
    setActiveResize(null);
  };
  const startResize: GridLayout.ItemCallback = (
    currentLayout,
    item,
    _newItem,
    _placeholder,
    event
  ) => {
    const axis =
      (event.target as Element | null)
        ?.closest("[data-resize-axis]")
        ?.getAttribute("data-resize-axis") ?? "se";
    setActiveResize({
      id: item.i,
      axis,
      ...resizeLimits(
        item,
        axis,
        currentLayout.filter((other) => other.i !== item.i)
      ),
    });
    startInteraction(item.i);
  };

  const toPixels = (cell: { x: number; y: number }) => ({
    left: gridSettings.containerPadding + cell.x * columnWidth,
    top: gridSettings.containerPadding + cell.y * gridSettings.rowHeight,
  });

  return (
    <>
      {/* A phone-width stack lists the start tile first, outside the grid
          that measures the charts. */}
      {start && !placing && startColumns === 1 && (
        <div
          data-grid-start
          className="eda-grid-start eda-grid-start-flow"
          style={{
            // The grid below keeps its own top padding, so the gap between
            // the tile and the first chart matches the gap between charts.
            margin: `${gridSettings.containerPadding}px ${gridSettings.containerPadding}px ${-gridSettings.containerPadding}px`,
          }}
        >
          {start(undefined)}
        </div>
      )}
      <div
        ref={containerRef}
        tabIndex={-1}
        className="relative w-full outline-none"
        style={{ minHeight: totalHeight }}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          if (!menuOpenRef.current) clearHover();
        }}
      >
        <GridBackground
          settings={gridSettings}
          width={containerWidth}
          height={totalHeight}
        />
        {addTarget && previewVisible && (
          <div
            className="eda-grid-add-preview"
            aria-hidden="true"
            style={{
              ...toPixels(addTarget.placement),
              width: addTarget.placement.w * columnWidth,
              height: addTarget.placement.h * gridSettings.rowHeight,
            }}
          />
        )}
        <GridLayout
          key={gridRun}
          className="layout"
          layout={layout}
          cols={isNarrow ? narrowColumns : gridSettings.columnCount}
          rowHeight={gridSettings.rowHeight}
          width={Math.max(containerWidth, 1)}
          margin={[0, 0]}
          containerPadding={[
            gridSettings.containerPadding,
            gridSettings.containerPadding,
          ]}
          // Charts rise to fill empty rows above them, so the grid never
          // leaves gaps at the top.
          compactType="vertical"
          // Top and left resizes keep neighbors in place.
          preventCollision={
            activeResize !== null &&
            !activeResize.axis.includes("s") &&
            !activeResize.axis.includes("e")
          }
          onLayoutChange={isNarrow || placing ? undefined : handleLayoutChange}
          onDragStart={(_layout, item) => startInteraction(item.i)}
          onDragStop={stopInteraction}
          onResizeStart={startResize}
          onResizeStop={stopInteraction}
          draggableHandle=".drag-handle"
          // In-place editors sit inside the title, which is also the drag handle.
          draggableCancel="[data-inplace-editor]"
          isDraggable={!isNarrow}
          isResizable={!isNarrow}
          style={{ position: "relative" }}
          resizeHandles={isNarrow ? [] : RESIZE_AXES}
          // react-resizable calls this with (axis, ref); the published types
          // omit the ref argument.
          resizeHandle={
            ((axis: ResizeAxis, ref: React.Ref<HTMLDivElement>) => (
              <ResizeHandle axis={axis} ref={ref} />
            )) as unknown as React.ReactElement
          }
        >
          {children}
        </GridLayout>
        {start && startSlot && (
          <div
            data-grid-start
            className="eda-grid-start"
            style={{
              left:
                gridSettings.containerPadding + startSlot.x * startColumnWidth,
              top:
                gridSettings.containerPadding +
                startSlot.y * gridSettings.rowHeight,
              width: startSlot.w * startColumnWidth,
              height: startSlot.h * gridSettings.rowHeight,
            }}
          >
            {/* A narrow grid reflows charts, so its spot is not a saved one. */}
            {start(isNarrow ? undefined : startSlot)}
          </div>
        )}
        {placing && (
          <ChartPlacementLayer
            charts={charts}
            columnCount={gridSettings.columnCount}
            columnWidth={columnWidth}
            rowHeight={gridSettings.rowHeight}
            padding={gridSettings.containerPadding}
            onProposal={setProposedMoves}
          />
        )}
        {addTarget && (
          <DropdownMenu
            open={menuOpen}
            onOpenChange={(open) => {
              setMenuOpen(open);
              setPreviewVisible(open);
            }}
          >
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-grid-add-control
                aria-label="Add chart here"
                className="eda-grid-add"
                style={{
                  left: toPixels(addTarget.cell).left + columnWidth / 2,
                  top:
                    toPixels(addTarget.cell).top + gridSettings.rowHeight / 2,
                }}
                onPointerEnter={() => setPreviewVisible(true)}
                onPointerLeave={() => {
                  if (!menuOpenRef.current) setPreviewVisible(false);
                }}
                onFocus={() => setPreviewVisible(true)}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              sideOffset={6}
              onCloseAutoFocus={(event) => {
                if (createdChart.current) event.preventDefault();
                createdChart.current = false;
              }}
            >
              <ChartTypeMenuItems onSelect={handleCreate} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </>
  );
}

const SouthEastArrow = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M5 12L12 5M9 12l3-3"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    />
  </svg>
);

export const ResizeHandle = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { axis: ResizeAxis }
>(({ axis, className, ...props }, ref) => (
  <div
    ref={ref}
    aria-hidden="true"
    data-resize-axis={axis}
    className={`react-resizable-handle eda-resize-handle eda-resize-${axis}${
      axis === "se" ? " handle-se" : ""
    }${className ? ` ${className}` : ""}`}
    {...props}
  >
    {axis === "se" && <SouthEastArrow />}
  </div>
));
ResizeHandle.displayName = "ResizeHandle";
