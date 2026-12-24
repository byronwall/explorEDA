import { quantileSorted } from "d3-array";
import { scaleLinear } from "d3-scale";
import { finiteNumber, timestampOf } from "@/lib/valueParsing";
import type { datum } from "@/types/ChartTypes";
import {
  findOverride,
  isFocused,
  MUTED_INK,
  PAPER,
  MUTED_MARK,
  INK,
  type CompositionDefinition,
  type BandMark,
  type DensityMark,
  type DonutMark,
  type WaterfallMark,
  type FrameWindow,
  type InsetFrame,
  type InstanceOverride,
  type MarkDefinition,
  type NumericScale,
  type PathMark,
  STACK_COLORS,
  isXyMark,
  LIGHT_INK,
  LIGHT_MUTED_INK,
  type AxisLine,
  type CompositionScale,
  type RowTest,
  type PointMark,
  type PositionScale,
  type StackMark,
  type WaffleMark,
  type BarMark,
  type SpanMark,
  type HorizonMark,
  type MarkAggregation,
  type RankOrder,
  type StripMark,
  type SummaryMark,
  type TimeInterval,
  type UnitElement,
  type ValueScale,
} from "./compositionTypes";
import type {
  AreaNode,
  Bounds,
  CircleNode,
  PathNode,
  RectNode,
  SceneNode,
  TextNode,
} from "./resolveComposition";
import {
  BAR_SCALE,
  compactFormat,
  DENSITY_SCALE,
  formatTick,
  GRID,
  isDateColumn,
  isRankScale,
  MIDDLE_SCALE,
  numericAxis,
  numericAxisNodes,
  numericGridNodes,
  numericPixel,
  rankedMarkId,
  rankScale,
  readNumber,
  SHARE_SCALE,
  tickFormat,
  TOTAL_SCALE,
  type NumericAxis,
} from "./axes";
import {
  axisLineNodes,
  axisLineTicks,
  axisTitleNode,
  gridLineNodes,
  type AxisInk,
  type AxisLineScale,
} from "./axisLines";
import { geoFrame, type GeoFrame } from "./projection";
import { ribbonPath } from "./ribbon";
import { evaluateCalc, formatCalcValue, type CalcResult } from "./calculations";
import { dodgePositions } from "./labelDodge";
import { swarmOffsets } from "./swarm";
import { MISSING, orderedRows } from "./ordering";
import {
  donutNodes,
  donutOrder,
  waterfallDomain,
  waterfallNodes,
  waterfallPlan,
} from "./partsMarks";
import { minMax, pushAll } from "../../../lib/extent";

/** The rows a composition draws from. */
export interface CompositionData {
  /** Every row in the composition's population. Units and domains come from these. */
  allIds: number[];
  /** Rows that pass the active filters. Marks draw these. */
  liveIds: number[];
  column: (field: string) => Record<number, datum>;
  /** Repeats selected in viewing; the others fade. */
  selection?: { field: string; keys: Set<string> };
  /** The largest repeat total per stack mark, set while a unit resolves. */
  stackMaxTotal?: Map<string, number>;
  /** Each ranked mark's ranks per repeat, keyed `markId|repeatKey`, and the deepest rank per mark. */
  ranks?: Map<string, Record<number, number>>;
  rankMax?: Map<string, number>;
}

/** The rows a test keeps, matched by their value as text. */
function whereTest(where: RowTest, data: Pick<CompositionData, "column">) {
  const column = data.column(where.field);
  const kept = new Set(
    where.values
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  );
  return (id: number) => kept.has(categoryKey(column[id]));
}

/** The data cut to the rows a test keeps; the same data without one. */
export function rowsWhere(
  data: CompositionData,
  where: RowTest | undefined
): CompositionData {
  if (!where) return data;
  const test = whereTest(where, data);
  return {
    ...data,
    allIds: data.allIds.filter(test),
    liveIds: data.liveIds.filter(test),
  };
}

/**
 * The rows one mark of a unit can draw, across every repeat. Legends read
 * categories and extents from the same rows as the mark, so the two agree.
 */
export function markRows(
  unit: UnitElement,
  mark: MarkDefinition,
  data: CompositionData
): CompositionData {
  return rowsWhere(
    rowsWhere(data, unit.where),
    isXyMark(mark) ? mark.where : undefined
  );
}

export interface PositionBin {
  key: string;
  label: string;
}

export interface ResolvedInstance {
  /** The subset value as text. Stable across reorders and filters. */
  key: string;
  label: string;
  index: number;
  bounds: Bounds;
  frame: Bounds;
  /** Rows in the subset, and those that pass the filters. */
  rowCount: number;
  liveCount: number;
  allIds: number[];
  liveIds: number[];
  /** Bins of the first strip mark's position scale, for guides and anchors. */
  position?: { scale: PositionScale; bins: PositionBin[] };
  /** Numeric x and y of the first point or path mark, for guides and anchors. */
  xy?: { x: NumericAxis; y: NumericAxis };
  /** The map the frame draws, when the unit has a projection. */
  geo?: GeoFrame;
  /** The value shown beside the label, when the unit has one. */
  labelValue?: CalcResult;
  override?: InstanceOverride;
  /** Where automatic layout put the repeat, before its override. */
  layoutOrigin: { x: number; y: number };
}

/** What one glyph stands for, kept so inspection can list its rows. */
export interface GlyphDatum {
  instanceKey: string;
  markId: string;
  /** The position bin of a strip glyph, or the order value of a point. */
  bin: PositionBin;
  /** The aggregated value of a strip glyph, or the y value of a point. */
  value: number;
  /** The magnitude that takes the ramp's end color, for strip marks. */
  scaleMax?: number;
  rowIds: number[];
  /** The bin has rows but none has a value; the glyph is a missing cell. */
  missing?: boolean;
  /** Numeric coordinates, for point marks. */
  point?: {
    x: number;
    y: number;
    xField: string;
    yField: string;
    /** The series the point belongs to, when the mark splits by a field. */
    series?: string;
    /** The color field's value, when the mark colors by one. */
    category?: string;
    /** The value that shades the point, when the mark shades by one. */
    shade?: { field: string; value: number };
  };
  /** The segment's share of its repeat's total, for stack marks; the glyph's value is that share. */
  stack?: {
    count: number;
    total: number;
    /** Cumulative bounds as shares of the total, from the bottom. */
    lower: number;
    upper: number;
    categoryField: string;
    aggregation: "count" | "sum";
    measureField?: string;
    /** Every category in the denominator, with its count. */
    contributors: { category: string; count: number }[];
  };
  /** The ends of a span; the glyph's value is its length in the x field's units. */
  span?: {
    startField: string;
    endField: string;
    start: number;
    end?: number;
    /** The row has no end, so the span runs to the frame's edge. */
    open: boolean;
    category?: string;
  };
  /** The aggregate behind a bar; the glyph's value is its signed length in the measure. */
  bar?: {
    aggregation: MarkAggregation;
    measureField?: string;
    categoryField?: string;
    category?: string;
    /** Drawn leftward from the baseline. */
    mirrored: boolean;
  };
  /** The cell's place in a waffle; the glyph's value is the rows the cell stands for. */
  waffle?: {
    /** This cell's number within its category, from one. */
    cell: number;
    /** Cells drawn for the category in this repeat. */
    cells: number;
    /** Rows of the category in this repeat, and all rows of the repeat. */
    count: number;
    total: number;
    /** Rows per cell, or the share of the total per cell when normalized. */
    each: number;
    normalize: boolean;
    categoryField: string;
  };
  /** A waterfall bar; the glyph's value is a step's change or a total's running total. */
  waterfall?: {
    kind: "start" | "step" | "subtotal" | "end";
    mode: "bridge" | "accumulate";
    stepField: string;
    /** Each state's value behind a bridge's bar. */
    states?: { label: string; value: number }[];
  };
  /** A donut slice; the glyph's value is its amount. */
  donut?: {
    share: number;
    total: number;
    categoryField: string;
    aggregation: "count" | "sum";
    measureField?: string;
    /** The categories an Other slice pools. */
    members?: string[];
  };
  /** The group's quartiles, for summary marks; the glyph's value is the median. */
  summary?: SummaryStats & {
    groupField: string;
    measureField: string;
    /** The repeat's change in median from its first group to its last. */
    change?: number;
    changeText: string;
  };
}

/** Unweighted quartiles of one group's measure. */
export interface SummaryStats {
  q1: number;
  median: number;
  q3: number;
  count: number;
}

/** What one path stands for: its rows in order, and the ones it skipped. */
export interface PathDatum {
  instanceKey: string;
  markId: string;
  orderField: string;
  /** Rows in path order, including the ones a missing value skipped. */
  rowIds: number[];
  /** Rows left out because a coordinate or order value was missing. */
  skipped: number[];
  /** Connected runs; a skipped row starts a new one. */
  segments: number;
  /** The series this path belongs to, when the mark splits by a field. */
  series?: string;
  /** Whether the path is in the mark's focus, or muted behind it. */
  focused?: boolean;
  /** The value of the mark's color field on the path's first row. */
  category?: string;
}

/** What one band stands for: its bounds, rows in order, and gaps. */
export interface BandDatum {
  instanceKey: string;
  markId: string;
  orderField: string;
  lowerField: string;
  upperField: string;
  rowIds: number[];
  skipped: number[];
  segments: number;
  /** For a stacked area: the category and its share at each x. */
  stack?: {
    category: string;
    categoryField: string;
    aggregation: "count" | "sum";
    measureField?: string;
    /** Every category in the denominators, in stacking order. */
    categories: string[];
    points: { x: number; count: number; total: number; share: number }[];
  };
}

export interface ResolvedUnit {
  nodes: SceneNode[];
  bounds: Bounds;
  instances: ResolvedInstance[];
}

/** Rows of one repeat. */
interface Subset {
  key: string;
  label: string;
  allIds: number[];
  liveIds: number[];
}

type ResolvedStrip = {
  type: "strip";
  mark: StripMark;
  position: PositionScale;
  value: ValueScale;
};
type ResolvedXy = {
  type: "xy";
  mark: PointMark | PathMark | BandMark | SpanMark;
  x: NumericScale;
  y: NumericScale;

  /** The scale whose field the rows rank by, when the mark plots ranks. */
  rankBy?: NumericScale;
};
type ResolvedSummary = {
  type: "summary";
  mark: SummaryMark;
  y: NumericScale;
  value?: ValueScale;
};
type ResolvedStack = { type: "stack"; mark: StackMark; x?: NumericScale };
type ResolvedWaffle = { type: "waffle"; mark: WaffleMark };
type ResolvedBar = { type: "bar"; mark: BarMark };
type ResolvedHorizon = { type: "horizon"; mark: HorizonMark; x: NumericScale };
type ResolvedDensity = { type: "density"; mark: DensityMark; x: NumericScale };
type ResolvedWaterfall = { type: "waterfall"; mark: WaterfallMark };
type ResolvedDonut = { type: "donut"; mark: DonutMark };
type ResolvedMark =
  | ResolvedStrip
  | ResolvedXy
  | ResolvedSummary
  | ResolvedStack
  | ResolvedWaffle
  | ResolvedBar
  | ResolvedHorizon
  | ResolvedDensity
  | ResolvedWaterfall
  | ResolvedDonut;

/** One group of a summary mark in one repeat. */
interface SummaryGroup {
  key: string;
  rowIds: number[];
  stats?: SummaryStats;
}

export function resolveUnit(
  definition: CompositionDefinition,
  unit: UnitElement,
  graphic: CompositionData
): ResolvedUnit {
  const ink = inksOn(definition.artboard.background);
  // Placed axes replace the automatic one.
  // A map has no straight axes; its graticule and rules stand in.
  const axisLines = unit.projection ? [] : (unit.axes ?? []);
  const autoAxis = unit.axis && !axisLines.length && !unit.projection;
  // The unit draws its own rows. Shared scales and whole-graphic measures
  // still read every row, so units over one graphic stay aligned.
  const subsets = repeatSubsets(unit, graphic, definition);
  let data = rowsWhere(graphic, unit.where);
  const scale = (id: string) =>
    definition.scales.find((item) => item.id === id);
  const marks: ResolvedMark[] = [];
  for (const mark of unit.marks) {
    if (mark.type === "strip") {
      const position = scale(mark.positionScaleId);
      const value = scale(mark.valueScaleId);
      if (position?.kind === "position" && value?.kind === "value")
        marks.push({ type: "strip", mark, position, value });
    } else if (mark.type === "stack") {
      const x = mark.xScaleId ? scale(mark.xScaleId) : undefined;
      marks.push({
        type: "stack",
        mark,
        x: x?.kind === "numeric" ? x : undefined,
      });
    } else if (mark.type === "waffle") {
      marks.push({ type: "waffle", mark });
    } else if (mark.type === "bar") {
      marks.push({ type: "bar", mark });
    } else if (mark.type === "waterfall") {
      marks.push({ type: "waterfall", mark });
    } else if (mark.type === "donut") {
      marks.push({ type: "donut", mark });
    } else if (mark.type === "horizon") {
      const x = scale(mark.xScaleId);
      if (x?.kind === "numeric") marks.push({ type: "horizon", mark, x });
    } else if (mark.type === "density") {
      const x = scale(mark.xScaleId);
      if (x?.kind === "numeric") marks.push({ type: "density", mark, x });
    } else if (mark.type === "summary") {
      const y = scale(mark.yScaleId);
      const value = scale(mark.valueScaleId ?? "");
      if (y?.kind === "numeric")
        marks.push({
          type: "summary",
          mark,
          y,
          value: value?.kind === "value" ? value : undefined,
        });
    } else {
      const x = scale(mark.xScaleId);
      // A point or path without a y scale sits on the frame's middle line.
      const named = scale(mark.yScaleId ?? "");
      const ranked =
        (mark.type === "point" || mark.type === "path") &&
        mark.rank &&
        named?.kind === "numeric";
      const y = ranked
        ? rankScale(mark.id, named as NumericScale)
        : mark.type !== "band" && mark.yScaleId === undefined
          ? MIDDLE_SCALE
          : named;
      if (x?.kind === "numeric" && y?.kind === "numeric")
        marks.push({
          type: "xy",
          mark,
          x,
          y,
          rankBy: ranked ? (named as NumericScale) : undefined,
        });
    }
  }
  const strips = marks.filter(
    (item): item is ResolvedStrip => item.type === "strip"
  );
  const xys = marks.filter((item): item is ResolvedXy => item.type === "xy");
  const summaries = marks.filter(
    (item): item is ResolvedSummary => item.type === "summary"
  );
  const stacks = marks.filter(
    (item): item is ResolvedStack => item.type === "stack"
  );
  const waffles = marks.filter(
    (item): item is ResolvedWaffle => item.type === "waffle"
  );
  const bars = marks.filter((item): item is ResolvedBar => item.type === "bar");
  const waterfalls = marks.filter(
    (item): item is ResolvedWaterfall => item.type === "waterfall"
  );
  const donuts = marks.filter(
    (item): item is ResolvedDonut => item.type === "donut"
  );
  // Each waterfall's bars per repeat, and one value axis across repeats.
  const waterfallPlans = waterfalls.map(({ mark }) =>
    subsets.map((subset) =>
      waterfallPlan(mark, windowed(subset, unit.window, data), data)
    )
  );
  const waterfallDomains = waterfallPlans.map(waterfallDomain);
  // Donut categories keep one color order across repeats.
  const donutOrders = donuts.map(({ mark }) => donutOrder(mark, data));
  const horizons = marks.filter(
    (item): item is ResolvedHorizon => item.type === "horizon"
  );
  // Horizon series per repeat, and the largest magnitude per mark.
  const horizonSeries = subsets.map((subset) =>
    horizons.map(({ mark, x }) => horizonValues(mark, x, subset, data))
  );
  // Peaks read every row unless the mark fits the filtered rows, so bands
  // keep their thresholds while filtering.
  const horizonPeaks = subsets.map((subset, index) =>
    horizons.map(({ mark, x }, markIndex) =>
      Math.max(
        horizonSeries[index]![markIndex]!.peak,
        mark.fit ? 0 : horizonValues(mark, x, everyRow(subset), data).peak
      )
    )
  );
  const horizonMax = new Map<string, number>();
  horizonPeaks.forEach((perMark) =>
    perMark.forEach((peak, markIndex) => {
      const id = horizons[markIndex]!.mark.id;
      horizonMax.set(id, Math.max(horizonMax.get(id) ?? 0, peak));
    })
  );
  // Bars share one category order and one length axis across every repeat.
  const barred = bars.map(({ mark }) =>
    mark.categoryField
      ? stackCategories(
          {
            categoryField: mark.categoryField,
            aggregation: mark.aggregation === "sum" ? "sum" : "count",
            measureField: mark.measureField,
            order: mark.order,
          },
          data
        )
      : []
  );
  const barAxes = bars.map(({ mark }, markIndex) => {
    let longest = 0;
    for (const live of subsets)
      for (const subset of mark.fit ? [live] : [live, everyRow(live)])
        for (const bar of barValues(
          mark,
          windowed(subset, unit.window, data),
          barred[markIndex]!,
          data
        ))
          longest = Math.max(longest, Math.abs(bar.value));
    const max =
      mark.max ?? scaleLinear().domain([0, longest]).nice().domain()[1] ?? 1;
    return { mark, domain: [mark.mirror ? -max : 0, max] as [number, number] };
  });
  // A binned waffle's whole values along x, shared across repeats.
  const wafflesBinned = waffles.map(({ mark }) => {
    const x = mark.xScaleId ? scale(mark.xScaleId) : undefined;
    if (x?.kind !== "numeric") return undefined;
    const column = data.column(x.field);
    let min = Infinity;
    let max = -Infinity;
    for (const id of data.allIds) {
      const value = readNumber(column[id]);
      if (value === undefined) continue;
      min = Math.min(min, Math.round(value));
      max = Math.max(max, Math.round(value));
    }
    if (x.min !== undefined) min = Math.round(x.min);
    if (x.max !== undefined) max = Math.round(x.max);
    if (!Number.isFinite(min) || max < min) return undefined;
    return {
      field: x.field,
      bins: Array.from({ length: max - min + 1 }, (_, index) => min + index),
    };
  });
  // Stacks and waffles share one category order and color across every repeat.
  const stacked = stacks.map(({ mark }) => stackCategories(mark, data));
  const waffled = waffles.map(({ mark }) =>
    stackCategories({ ...mark, aggregation: "count" }, data)
  );
  if (stacks.length) {
    const maxTotals = new Map<string, number>();
    for (const { mark } of stacks) {
      const column = data.column(mark.categoryField);
      const measure = mark.measureField
        ? data.column(mark.measureField)
        : undefined;
      const xColumn = mark.xScaleId
        ? data.column(
            (
              definition.scales.find((item) => item.id === mark.xScaleId) as
                | NumericScale
                | undefined
            )?.field ?? ""
          )
        : undefined;
      const categories = stackCategories(mark, data);
      for (const subset of subsets.flatMap((live) =>
        mark.fit ? [live] : [live, everyRow(live)]
      )) {
        // Across x, the largest total at any x, or the whole extent of a
        // wiggling stream; otherwise the repeat's total.
        if (xColumn && mark.baseline === "wiggle" && !mark.normalize) {
          const columns = stackColumns(
            mark,
            subset.liveIds,
            categories,
            xColumn,
            column,
            measure
          );
          const offsets = streamOffsets(columns, categories);
          const extent = Math.max(
            0,
            ...columns.map((item, index) => offsets[index]! + item.total)
          );
          maxTotals.set(mark.id, Math.max(maxTotals.get(mark.id) ?? 0, extent));
          continue;
        }
        const groups = xColumn
          ? groupByCategory(xColumn, subset.liveIds)
          : new Map([["all", subset.liveIds]]);
        for (const ids of groups.values()) {
          let total = 0;
          for (const rowIds of groupByCategory(column, ids).values())
            total += stackValue(mark, rowIds, measure);
          maxTotals.set(mark.id, Math.max(maxTotals.get(mark.id) ?? 0, total));
        }
      }
    }
    data = { ...data, stackMaxTotal: maxTotals };
  }

  // Ranked marks: each row's place among the rows at its x, per repeat.
  const rankedMarks = xys.filter((item) => item.rankBy);
  if (rankedMarks.length) {
    const ranks = new Map<string, Record<number, number>>();
    const rankMax = new Map<string, number>();
    for (const { mark, x, rankBy } of rankedMarks) {
      const xColumn = data.column(x.field);
      const yColumn = data.column(rankBy!.field);
      const order = ("rank" in mark ? mark.rank : undefined) ?? "desc";
      for (const subset of subsets) {
        const rows =
          "population" in mark && mark.population === "composition"
            ? data.liveIds
            : subset.liveIds;
        const ids = mark.where
          ? rows.filter(whereTest(mark.where, data))
          : rows;
        const record = rankRows(ids, xColumn, yColumn, order);
        ranks.set(`${mark.id}|${subset.key}`, record);
        const deepest = Math.max(0, minMax(Object.values(record))[1]);
        rankMax.set(mark.id, Math.max(rankMax.get(mark.id) ?? 1, deepest));
      }
    }
    data = { ...data, ranks, rankMax };
  }

  // Summaries first: their quartiles set the y domain and the change colors.
  const summarized = subsets.map((subset) =>
    summaries.map(({ mark }) => summarizeGroups(mark, subset, data))
  );
  const changeOf = (groups: SummaryGroup[]) => {
    const first = groups.find((group) => group.stats)?.stats;
    const last = [...groups].reverse().find((group) => group.stats)?.stats;
    if (!first || !last || first === last || first.median === 0)
      return undefined;
    return (last.median - first.median) / first.median;
  };
  const sharedChange = new Map<string, number>();
  summarized.forEach((perMark) =>
    perMark.forEach((groups, markIndex) => {
      const value = summaries[markIndex]!.value;
      const change = changeOf(groups);
      if (value && change !== undefined)
        sharedChange.set(
          value.id,
          Math.max(sharedChange.get(value.id) ?? 0, Math.abs(change))
        );
    })
  );

  // Shared position domains span every row; per-unit domains span the subset.
  const sharedBins = new Map<string, PositionBin[]>();
  const binsFor = (scale: PositionScale, subset: Subset) => {
    if (scale.domain === "instance")
      return positionBins(scale, data.column(scale.field), subset.allIds);
    let bins = sharedBins.get(scale.id);
    if (!bins) {
      bins = positionBins(scale, data.column(scale.field), graphic.allIds);
      sharedBins.set(scale.id, bins);
    }
    return bins;
  };
  // A numeric scale spans every field drawn on it: its own, plus the bounds
  // of any band bound to it, so a fan's widest interval stays in the frame.
  const scaleFields = new Map<string, string[]>();
  for (const item of xys) {
    if (item.mark.type === "band") {
      const fields = scaleFields.get(item.y.id) ?? [item.y.field];
      fields.push(item.mark.lowerField, item.mark.upperField);
      scaleFields.set(item.y.id, fields);
    } else if (item.mark.type === "span") {
      // A span's x spans both its ends.
      const fields = scaleFields.get(item.x.id) ?? [item.x.field];
      fields.push(item.mark.startField, item.mark.endField);
      scaleFields.set(item.x.id, fields);
    }
  }
  const columnsOf = (scale: NumericScale) =>
    (scaleFields.get(scale.id) ?? [scale.field]).map((field) =>
      data.column(field)
    );
  const dateScales = new Set<string>();
  for (const scale of definition.scales)
    if (
      scale.kind === "numeric" &&
      isDateColumn(data.column(scale.field), graphic.allIds)
    )
      dateScales.add(scale.id);
  const axisFor = (
    scale: NumericScale,
    subset: Subset,
    range: [number, number],
    window?: FrameWindow
  ) =>
    numericAxis(
      scale,
      domainFor(scale, subset, window),
      range,
      dateScales.has(scale.id)
    );
  // A scale bound to a summary spans the quartiles drawn, not the raw rows.
  const quartileExtent = (scale: NumericScale, subsetIndex?: number) => {
    const values: number[] = [];
    summarized.forEach((perMark, index) => {
      if (subsetIndex !== undefined && index !== subsetIndex) return;
      perMark.forEach((groups, markIndex) => {
        if (summaries[markIndex]!.y.id !== scale.id) return;
        for (const group of groups)
          if (group.stats) values.push(group.stats.q1, group.stats.q3);
      });
    });
    return values;
  };
  const sharedDomains = new Map<string, [number, number]>();
  const windowedDomains = new Map<string, [number, number]>();
  const domainFor = (
    scale: NumericScale,
    subset: Subset,
    window?: FrameWindow
  ): [number, number] => {
    if (scale.id === MIDDLE_SCALE.id) return [0, 1] as [number, number];
    // Ranks run from one at the top to the deepest rank at the bottom.
    if (isRankScale(scale))
      return [(data.rankMax?.get(rankedMarkId(scale)) ?? 1) + 0.5, 0.5] as [
        number,
        number,
      ];
    if (window) {
      // A windowed frame spans its window on the window's field, and the
      // rows inside the window on every other field.
      const inside = windowTest(window, data);
      const ids = (
        scale.domain === "instance" ? subset.allIds : graphic.allIds
      ).filter(inside);
      const key = `${scale.id}|${scale.domain === "instance" ? subset.key : ""}|${window.field}|${window.min ?? ""}|${window.max ?? ""}`;
      let domain = windowedDomains.get(key);
      if (!domain) {
        domain = numericDomain(scale, columnsOf(scale), ids);
        if (scale.field === window.field) {
          const min = window.min?.trim() ? readNumber(window.min) : undefined;
          const max = window.max?.trim() ? readNumber(window.max) : undefined;
          if (min !== undefined) domain[0] = min;
          if (max !== undefined) domain[1] = max;
          if (domain[0] >= domain[1]) domain[1] = domain[0] + 1;
        }
        windowedDomains.set(key, domain);
      }
      return domain;
    }
    const bound = summaries.some((item) => item.y.id === scale.id);
    if (scale.domain === "instance")
      return bound
        ? numericDomainOf(scale, quartileExtent(scale, subsets.indexOf(subset)))
        : numericDomain(scale, columnsOf(scale), subset.allIds);
    let domain = sharedDomains.get(scale.id);
    if (!domain) {
      domain = bound
        ? numericDomainOf(scale, quartileExtent(scale))
        : numericDomain(scale, columnsOf(scale), graphic.allIds);
      sharedDomains.set(scale.id, domain);
    }
    return domain;
  };

  const densities = marks.filter(
    (item): item is ResolvedDensity => item.type === "density"
  );
  // Densities first: each repeat's curve on the shared grid, and the tallest.
  const densityCurves = subsets.map((subset) =>
    densities.map(({ mark, x }) =>
      densityCurve(mark, x, subset, data, domainFor(x, subset))
    )
  );
  const densityPeaks = subsets.map((subset, index) =>
    densities.map(({ mark, x }, markIndex) =>
      Math.max(
        densityCurves[index]![markIndex]!.peak,
        mark.fit
          ? 0
          : densityCurve(mark, x, everyRow(subset), data, domainFor(x, subset))
              .peak
      )
    )
  );
  const densityMax = new Map<string, number>();
  densityPeaks.forEach((perMark) =>
    perMark.forEach((peak, markIndex) => {
      const id = densities[markIndex]!.mark.id;
      densityMax.set(id, Math.max(densityMax.get(id) ?? 0, peak));
    })
  );
  // First pass: aggregate each strip mark per subset and bin.
  const aggregated = subsets.map((subset) =>
    strips.map(({ mark, position }) => {
      const bins = binsFor(position, subset);
      const keyOf = binKeyReader(position, data.column(position.field));
      const groups = new Map<string, number[]>();
      for (const id of subset.liveIds) {
        const key = keyOf(id);
        if (key === undefined) continue;
        const group = groups.get(key);
        if (group) group.push(id);
        else groups.set(key, [id]);
      }
      const measure = mark.measureField
        ? data.column(mark.measureField)
        : undefined;
      const glyphs: GlyphDatum[] = [];
      bins.forEach((bin) => {
        const rowIds = groups.get(bin.key);
        if (!rowIds) return;
        const value = aggregate(mark, rowIds, measure);
        if (value === undefined) {
          // Rows without a value: a missing cell when the mark draws one.
          if (mark.missing)
            glyphs.push({
              instanceKey: subset.key,
              markId: mark.id,
              bin,
              value: 0,
              rowIds,
              missing: true,
            });
          return;
        }
        glyphs.push({
          instanceKey: subset.key,
          markId: mark.id,
          bin,
          value,
          rowIds,
        });
      });
      return { bins, glyphs };
    })
  );

  // Value domains: the largest value across every repeat, or within each,
  // over every row unless the value scale fits the filtered rows.
  const stripPeaks = subsets.map((subset, index) =>
    strips.map(({ mark, position, value }, markIndex) => {
      let peak = 0;
      for (const glyph of aggregated[index]![markIndex]!.glyphs)
        if (!glyph.missing) peak = Math.max(peak, Math.abs(glyph.value));
      if (value.fit) return peak;
      const keyOf = binKeyReader(position, data.column(position.field));
      const shown = new Set(
        aggregated[index]![markIndex]!.bins.map((bin) => bin.key)
      );
      const groups = new Map<string, number[]>();
      for (const id of subset.allIds) {
        const key = keyOf(id);
        if (key === undefined || !shown.has(key)) continue;
        const group = groups.get(key);
        if (group) group.push(id);
        else groups.set(key, [id]);
      }
      const measure = mark.measureField
        ? data.column(mark.measureField)
        : undefined;
      for (const rowIds of groups.values()) {
        const total = aggregate(mark, rowIds, measure);
        if (total !== undefined) peak = Math.max(peak, Math.abs(total));
      }
      return peak;
    })
  );
  const sharedMax = new Map<string, number>();
  stripPeaks.forEach((perMark) =>
    perMark.forEach((peak, markIndex) => {
      const id = strips[markIndex]!.value.id;
      sharedMax.set(id, Math.max(sharedMax.get(id) ?? 0, peak));
    })
  );

  // Each x–y mark's rows across the graphic, for its colors and sizes.
  const rowsOf = new Map(
    xys.map(({ mark }) => [mark.id, rowsWhere(data, mark.where)])
  );

  const nodes: SceneNode[] = [];
  const instances: ResolvedInstance[] = [];
  const labelSize = unit.label.fontSize;
  const labelLeft = unit.repeat.arrangement === "rows" && unit.label.show;
  const labelTop = unit.repeat.arrangement !== "rows" && unit.label.show;
  const labelWidth = labelLeft ? unit.label.width : 0;
  const labelHeight = labelTop ? Math.round(labelSize * 1.6) : 0;
  const axisHeight = autoAxis ? (unit.axisTitles?.x ? 34 : 16) : 0;
  // Rows share one axis under the last row; columns and grids label each frame.
  const axisPerUnit = unit.repeat.arrangement !== "rows";
  const cellWidth = labelWidth + unit.frame.width;
  const cellHeight =
    labelHeight + unit.frame.height + (axisPerUnit ? axisHeight : 0);
  const columns =
    unit.repeat.arrangement === "rows"
      ? 1
      : unit.repeat.arrangement === "columns"
        ? Math.max(1, subsets.length)
        : Math.max(1, unit.repeat.columns);
  // Tiles read each subset's cell from a field; the unaddressed queue below.
  const tiles =
    unit.repeat.arrangement === "tiles"
      ? tileAddresses(subsets, unit.repeat.tileField, data)
      : undefined;

  // Weighted rows or columns size each repeat by a calculation's value,
  // keeping the unit's total extent; the offsets accumulate along the axis.
  const weightCalc =
    unit.repeat.weightCalcId &&
    (unit.repeat.arrangement === "rows" ||
      unit.repeat.arrangement === "columns")
      ? definition.calculations.find(
          (calc) => calc.id === unit.repeat.weightCalcId
        )
      : undefined;
  const weighted = unit.repeat.arrangement === "rows" ? "height" : "width";
  const sizes = weightCalc
    ? (() => {
        const weights = subsets.map((subset) =>
          Math.max(0, evaluateCalc(weightCalc, graphic, subset).value ?? 0)
        );
        const total = weights.reduce((sum, weight) => sum + weight, 0);
        const base = unit.frame[weighted] * subsets.length;
        return weights.map((weight) =>
          total > 0 ? (base * weight) / total : unit.frame[weighted]
        );
      })()
    : undefined;
  const offsets: number[] = [];
  if (sizes) {
    let along = 0;
    sizes.forEach((size, index) => {
      offsets[index] = along;
      along +=
        size +
        (weighted === "height" ? labelHeight : labelWidth) +
        unit.repeat.gap;
    });
  }

  const cells: {
    row: number;
    column: number;
    frame: Bounds;
    subset: Subset;
  }[] = [];
  const lineTicks = new Map<string, ReturnType<typeof axisLineTicks>>();
  /** An axis line's scale as one repeat uses it. */
  const lineScale = (
    line: AxisLine,
    subset: Subset,
    frame: Bounds
  ): AxisLineScale | undefined => {
    const named = scale(line.scaleId);
    if (named?.kind === "position")
      return { kind: "position", bins: binsFor(named, subset) };
    if (named?.kind !== "numeric") return undefined;
    return {
      kind: "numeric",
      axis: axisFor(
        named,
        subset,
        line.side === "top" || line.side === "bottom"
          ? [frame.x, frame.x + frame.width]
          : [frame.y + frame.height, frame.y],
        unit.window
      ),
    };
  };

  subsets.forEach((subset, index) => {
    const cell = tiles?.get(subset.key) ?? {
      row: Math.floor(index / columns),
      column: index % columns,
    };
    const { column, row } = cell;
    const frameWidth =
      sizes && weighted === "width" ? sizes[index]! : unit.frame.width;
    const frameHeight =
      sizes && weighted === "height" ? sizes[index]! : unit.frame.height;
    const layoutX =
      sizes && weighted === "width"
        ? unit.x + offsets[index]!
        : unit.x + column * (cellWidth + unit.repeat.gap);
    const layoutY =
      sizes && weighted === "height"
        ? unit.y + offsets[index]!
        : unit.y + row * (cellHeight + unit.repeat.gap);
    const override = findOverride(definition, unit.id, subset.key);
    const x = layoutX + (override?.dx ?? 0);
    const y = layoutY + (override?.dy ?? 0);
    const selection = data.selection;
    const faded =
      selection !== undefined &&
      selection.field === unit.repeat.field &&
      !selection.keys.has(subset.key);
    const opacity = (override?.opacity ?? 1) * (faded ? 0.25 : 1);
    const firstNode = nodes.length;
    const frame: Bounds = {
      x: x + labelWidth,
      y: y + labelHeight,
      width: frameWidth,
      height: frameHeight,
    };
    const labelCalc = definition.calculations.find(
      (calc) => calc.id === unit.label.valueCalcId
    );
    const labelValue = labelCalc && evaluateCalc(labelCalc, graphic, subset);
    // A ridge rises from its baseline, so its name sits on that line;
    // other rows center their names.
    const labelRowY = (bounds: Bounds) =>
      densities.length
        ? bounds.y + bounds.height - 3
        : bounds.y + bounds.height / 2 + labelSize * 0.35;
    // Rows too dense to name each can name every nth.
    const named =
      unit.label.show && index % Math.max(1, unit.label.every ?? 1) === 0;
    const valueColumn = labelLeft ? unit.label.valueColumn : undefined;
    if (valueColumn) {
      // A tint behind the column runs through the gaps, so the rows join.
      const half = Math.max(0, unit.repeat.gap) / 2;
      const header = index === 0 && valueColumn.header ? labelSize * 2 : 0;
      if (valueColumn.fill)
        nodes.push({
          type: "rect",
          key: `${unit.id}:${subset.key}:value-column`,
          elementId: unit.id,
          instanceKey: subset.key,
          x: frame.x + frame.width + 12,
          y: frame.y - half - header,
          width: valueColumn.width,
          // One pixel more, so neighboring rows leave no seam.
          height: frame.height + half * 2 + header + 1,
          fill: valueColumn.fill,
        });
      if (index === 0 && valueColumn.header)
        nodes.push({
          type: "text",
          key: `${unit.id}:value-header`,
          elementId: unit.id,
          x: frame.x + frame.width + 12 + valueColumn.width / 2,
          lines: [
            { text: valueColumn.header, y: frame.y - half - labelSize * 0.6 },
          ],
          fontSize: labelSize,
          fontWeight: 700,
          fill: INK,
          anchor: "middle",
        });
    }
    if (named && labelValue && labelLeft) {
      const signed = signedLabel(labelValue, unit.label.valueSigns);
      nodes.push({
        type: "text",
        key: `${unit.id}:${subset.key}:value`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: valueColumn
          ? frame.x + frame.width + 12 + valueColumn.width / 2
          : x + labelWidth - 10,
        lines: [
          {
            text: signed.text,
            y: labelRowY(frame),
          },
        ],
        fontSize: labelSize,
        fontWeight: signed.color ? 700 : 400,
        fill: signed.color ?? ink.text,
        anchor: valueColumn ? "middle" : "end",
      });
    }
    // A name against the frame leaves no room for a value between them.
    const endLabel =
      labelLeft && unit.label.align === "end" && (!labelValue || valueColumn);
    if (named && subset.label) {
      nodes.push({
        type: "text",
        key: `${unit.id}:${subset.key}:label`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: endLabel ? x + labelWidth - 8 : x,
        lines: [
          {
            text:
              labelValue && !labelLeft
                ? `${subset.label} · ${signedLabel(labelValue, unit.label.valueSigns).text}`
                : subset.label,
            y: labelLeft ? labelRowY(frame) : y + labelSize,
          },
        ],
        fontSize: labelSize,
        fontWeight: override?.emphasize ? 700 : (unit.label.fontWeight ?? 600),
        fill: override?.accent ?? unit.label.color ?? ink.strong,
        anchor: endLabel ? "end" : "start",
      });
    }

    // Numeric frames: the first x–y mark's scales place guides and axes too.
    const mainInsetIds = new Set((unit.insets ?? []).map((inset) => inset.id));
    const firstXy =
      xys.find(
        (item) => !item.mark.frameId || !mainInsetIds.has(item.mark.frameId)
      ) ?? xys[0];
    const spread = stacks.find((item) => item.x);
    const xy = firstXy
      ? {
          x: axisFor(
            firstXy.x,
            subset,
            [frame.x, frame.x + frame.width],
            unit.window
          ),
          y: axisFor(
            firstXy.y,
            subset,
            [frame.y + frame.height, frame.y],
            unit.window
          ),
        }
      : densities[0] || horizons[0]
        ? {
            x: axisFor(
              (densities[0] ?? horizons[0])!.x,
              subset,
              [frame.x, frame.x + frame.width],
              unit.window
            ),
            y: numericAxis(
              DENSITY_SCALE,
              [0, 1],
              [frame.y + frame.height, frame.y]
            ),
          }
        : barAxes[0]
          ? {
              // Bars share one length axis; their height has no scale.
              x: numericAxis(BAR_SCALE, barAxes[0].domain, [
                frame.x,
                frame.x + frame.width,
              ]),
              y: numericAxis(
                DENSITY_SCALE,
                [0, 1],
                [frame.y + frame.height, frame.y]
              ),
            }
          : spread?.x
            ? {
                x: axisFor(spread.x, subset, [frame.x, frame.x + frame.width]),
                // A stacked area's y is the share of each x's total, or the
                // total. A stream's values float off zero, so it has no y ticks.
                y: numericAxis(
                  spread.mark.normalize
                    ? SHARE_SCALE
                    : spread.mark.baseline && spread.mark.baseline !== "zero"
                      ? { ...TOTAL_SCALE, ticks: "none" }
                      : TOTAL_SCALE,
                  spread.mark.normalize
                    ? [0, 1]
                    : [0, data.stackMaxTotal?.get(spread.mark.id) ?? 1],
                  [frame.y + frame.height, frame.y]
                ),
              }
            : undefined;
    const drawAxis = autoAxis && (axisPerUnit || index === subsets.length - 1);
    // Grid lines sit under the marks.
    if (xy && autoAxis)
      nodes.push(...numericGridNodes(unit, subset.key, xy, frame, ink.grid));
    if (unit.background)
      nodes.push({
        type: "rect",
        key: `${unit.id}:${subset.key}:background`,
        elementId: unit.id,
        instanceKey: subset.key,
        ...frame,
        fill: unit.background,
      });
    const geo =
      unit.projection && xy
        ? geoFrame(unit.projection, xy.x.domain, xy.y.domain, frame)
        : undefined;
    if (geo && unit.projection?.graticule)
      nodes.push({
        type: "shape",
        key: `${unit.id}:${subset.key}:graticule`,
        elementId: unit.id,
        instanceKey: subset.key,
        d: geo.graticule(unit.projection.graticule),
        stroke: unit.projection.graticuleColor ?? ink.grid,
        strokeWidth: 0.75,
        clip: frame,
      });
    cells.push({ row, column, frame, subset });
    for (const line of axisLines) {
      const at = lineScale(line, subset, frame);
      if (!at) continue;
      const kept = line.where && whereTest(line.where, data);
      const ticks = axisLineTicks(
        line,
        at,
        frame,
        kept ? subset.allIds.filter(kept) : subset.allIds,
        data.column
      );
      lineTicks.set(`${line.id}|${subset.key}`, ticks);
      nodes.push(
        ...gridLineNodes(
          line,
          ticks,
          frame,
          {
            key: `${unit.id}:${subset.key}:${line.id}`,
            elementId: unit.id,
            instanceKey: subset.key,
          },
          ink
        )
      );
    }

    aggregated[index]!.forEach(({ bins, glyphs }, markIndex) => {
      const { mark, value } = strips[markIndex]!;
      const instanceMax =
        value.max ??
        (value.domain === "instance"
          ? stripPeaks[index]![markIndex]!
          : (sharedMax.get(value.id) ?? 0));
      // The legend keys the ramp's real end, which can be a value that the
      // filters leave out.
      for (const glyph of glyphs) glyph.scaleMax = instanceMax;
      // An accent recolors this repeat's marks, keeping the template's ramp.
      const accented = override?.accent
        ? {
            mark: { ...mark, fill: override.accent },
            value: {
              ...value,
              // Classes keep their edges, so they need as many colors.
              colors: value.breaks
                ? value.colors.map((_, step, all) =>
                    scaleLinear<string>()
                      .domain([0, all.length - 1])
                      .range([all[0]!, override.accent!])(step)
                  )
                : [value.colors[0]!, override.accent],
              stops: undefined,
            },
          }
        : { mark, value };
      nodes.push(
        ...glyphNodes(
          unit,
          accented.mark,
          accented.value,
          frame,
          bins,
          glyphs,
          instanceMax
        )
      );
    });
    // Each frame draws the marks assigned to it from the rows in its window.
    const drawFrame = (
      frameBounds: Bounds,
      window: FrameWindow | undefined,
      marksHere: ResolvedXy[],
      map?: GeoFrame
    ) => {
      const inside = window ? windowTest(window, data) : undefined;
      for (const item of marksHere) {
        const rows = rowsOf.get(item.mark.id)!;
        const frameData = inside
          ? { ...rows, liveIds: rows.liveIds.filter(inside) }
          : rows;
        const kept = item.mark.where && whereTest(item.mark.where, data);
        const frameSubset =
          inside || kept
            ? {
                ...subset,
                liveIds: subset.liveIds.filter(
                  (id) => (!inside || inside(id)) && (!kept || kept(id))
                ),
              }
            : subset;
        const axes = {
          x: axisFor(
            item.x,
            subset,
            [frameBounds.x, frameBounds.x + frameBounds.width],
            window
          ),
          y: axisFor(
            item.y,
            subset,
            [frameBounds.y + frameBounds.height, frameBounds.y],
            window
          ),
        };
        const accent = override?.accent;
        const shadeScale =
          !accent &&
          (item.mark.type === "point" || item.mark.type === "path") &&
          item.mark.valueField
            ? scale(item.mark.valueScaleId ?? "")
            : undefined;
        const shade =
          shadeScale?.kind === "value" &&
          (item.mark.type === "point" || item.mark.type === "path") &&
          item.mark.valueField
            ? rowShade(shadeScale, item.mark.valueField, graphic)
            : undefined;
        // Bands and spans follow one axis, which a map does not have.
        if (map && item.mark.type !== "path" && item.mark.type !== "point")
          continue;
        const drawn =
          item.mark.type === "band"
            ? bandNodes(
                unit,
                accent ? { ...item.mark, fill: accent } : item.mark,
                frameSubset,
                axes,
                frameBounds,
                frameData
              )
            : item.mark.type === "span"
              ? spanNodes(
                  unit,
                  accent ? { ...item.mark, fill: accent } : item.mark,
                  frameSubset,
                  axes,
                  frameBounds,
                  frameData
                )
              : item.mark.type === "path"
                ? pathNodes(
                    unit,
                    accent ? { ...item.mark, stroke: accent } : item.mark,
                    frameSubset,
                    axes,
                    frameBounds,
                    frameData,
                    ink,
                    shade,
                    map
                  )
                : pointNodes(
                    unit,
                    accent ? { ...item.mark, fill: accent } : item.mark,
                    frameSubset,
                    axes,
                    frameBounds,
                    frameData,
                    ink,
                    shade,
                    map
                  );
        // A windowed frame clips, so a path cut at the window's edge stays inside.
        // One at a time: a mark can draw a node per row, too many to spread.
        for (const node of drawn)
          nodes.push(
            window ? { ...node, clip: node.clip ?? frameBounds } : node
          );
      }
    };
    drawFrame(
      frame,
      unit.window,
      xys.filter(
        (item) => !item.mark.frameId || !mainInsetIds.has(item.mark.frameId)
      ),
      geo
    );
    stacks.forEach(({ mark, x }, markIndex) => {
      const accented = override?.accent
        ? { ...mark, colors: [override.accent] }
        : mark;
      nodes.push(
        ...(x && xy
          ? stackAreaNodes(
              unit,
              accented,
              subset,
              stacked[markIndex]!,
              xy,
              frame,
              data
            )
          : stackNodes(
              unit,
              accented,
              subset,
              stacked[markIndex]!,
              frame,
              data
            ))
      );
    });
    waffles.forEach(({ mark }, markIndex) => {
      const drawn = override?.accent
        ? { ...mark, colors: [override.accent] }
        : mark;
      const rows = windowed(subset, unit.window, data);
      const binned = wafflesBinned[markIndex];
      if (!binned) {
        nodes.push(
          ...waffleNodes(unit, drawn, rows, waffled[markIndex]!, frame, data)
        );
        return;
      }
      // One small waffle per whole value along x, standing on the baseline.
      const column = data.column(binned.field);
      const byBin = new Map<number, number[]>();
      for (const id of rows.liveIds) {
        const value = readNumber(column[id]);
        if (value === undefined) continue;
        const bin = Math.round(value);
        const list = byBin.get(bin);
        if (list) list.push(id);
        else byBin.set(bin, [id]);
      }
      const band = frame.width / binned.bins.length;
      binned.bins.forEach((bin, position) => {
        const ids = byBin.get(bin);
        if (!ids) return;
        nodes.push(
          ...waffleNodes(
            unit,
            drawn,
            { ...rows, liveIds: ids },
            waffled[markIndex]!,
            {
              x: frame.x + position * band + band * 0.1,
              y: frame.y,
              width: band * 0.8,
              height: frame.height,
            },
            data,
            `:${bin}`
          )
        );
      });
      if (drawAxis && unit.axisTitles?.x?.trim())
        nodes.push({
          type: "text",
          key: `${unit.id}:${subset.key}:axis:title:x`,
          elementId: unit.id,
          x: frame.x + frame.width / 2,
          lines: [
            { text: unit.axisTitles.x.trim(), y: frame.y + frame.height + 32 },
          ],
          fontSize: 11,
          fontWeight: 600,
          fill: MUTED_INK,
          anchor: "middle",
        });
      if (drawAxis)
        binned.bins.forEach((bin, position) =>
          nodes.push({
            type: "text",
            key: `${unit.id}:${subset.key}:axis:${mark.id}:${bin}`,
            elementId: unit.id,
            x: frame.x + (position + 0.5) * band,
            lines: [{ text: String(bin), y: frame.y + frame.height + 14 }],
            fontSize: 10,
            fontWeight: 400,
            fill: MUTED_INK,
            anchor: "middle",
          })
        );
    });
    waterfalls.forEach(({ mark }, markIndex) => {
      nodes.push(
        ...waterfallNodes(
          unit,
          override?.accent
            ? { ...mark, up: override.accent, down: override.accent }
            : mark,
          subset,
          waterfallPlans[markIndex]![index]!,
          waterfallDomains[markIndex]!,
          frame,
          definition.artboard.background
        )
      );
    });
    donuts.forEach(({ mark }, markIndex) => {
      nodes.push(
        ...donutNodes(
          unit,
          mark,
          windowed(subset, unit.window, data),
          donutOrders[markIndex]!,
          frame,
          data,
          definition.artboard.background
        )
      );
    });
    bars.forEach(({ mark }, markIndex) => {
      nodes.push(
        ...barNodes(
          unit,
          override?.accent ? { ...mark, colors: [override.accent] } : mark,
          windowed(subset, unit.window, data),
          barred[markIndex]!,
          numericAxis(BAR_SCALE, barAxes[markIndex]!.domain, [
            frame.x,
            frame.x + frame.width,
          ]),
          frame,
          data
        )
      );
    });
    horizonSeries[index]!.forEach((series, markIndex) => {
      const { mark, x } = horizons[markIndex]!;
      const peak =
        mark.domain === "instance"
          ? horizonPeaks[index]![markIndex]!
          : (horizonMax.get(mark.id) ?? series.peak);
      nodes.push(
        ...horizonNodes(
          unit,
          override?.accent
            ? { ...mark, positive: override.accent, negative: override.accent }
            : mark,
          subset,
          series,
          axisFor(x, subset, [frame.x, frame.x + frame.width], unit.window),
          frame,
          peak
        )
      );
    });
    densityCurves[index]!.forEach((curve, markIndex) => {
      const { mark, x } = densities[markIndex]!;
      const axis = axisFor(
        x,
        subset,
        [frame.x, frame.x + frame.width],
        unit.window
      );
      const peak =
        mark.height === "instance"
          ? densityPeaks[index]![markIndex]!
          : (densityMax.get(mark.id) ?? curve.peak);
      const shade = scale(mark.colorScaleId ?? "");
      nodes.push(
        ...densityNodes(
          unit,
          override?.accent ? { ...mark, fill: override.accent } : mark,
          subset,
          curve,
          axis,
          frame,
          peak,
          shade?.kind === "value" && !override?.accent ? shade : undefined
        )
      );
    });
    summarized[index]!.forEach((groups, markIndex) => {
      const { mark, y, value } = summaries[markIndex]!;
      const axis = numericAxis(y, domainFor(y, subset), [
        frame.y + frame.height,
        frame.y,
      ]);
      const change = changeOf(groups);
      const maxChange = value ? (sharedChange.get(value.id) ?? 0) : 0;
      nodes.push(
        ...summaryNodes(
          unit,
          override?.accent ? { ...mark, fill: override.accent } : mark,
          subset,
          groups,
          axis,
          frame,
          value,
          change,
          maxChange
        )
      );
    });
    // Insets sit over the main frame's marks: paper, marks, then an outline.
    for (const inset of unit.insets ?? []) {
      const bounds: Bounds = {
        x: frame.x + inset.x,
        y: frame.y + inset.y,
        width: inset.width,
        height: inset.height,
      };
      nodes.push({
        type: "rect",
        key: `${unit.id}:${subset.key}:${inset.id}:paper`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        fill: inset.background ?? "#ffffff",
        stroke: inset.outline === false ? undefined : "#d4d7dc",
      });
      const insetXy = xys.filter((item) => item.mark.frameId === inset.id);
      if (inset.axis && insetXy[0]) {
        const axisXy = {
          x: axisFor(
            insetXy[0].x,
            subset,
            [bounds.x, bounds.x + bounds.width],
            inset.window
          ),
          y: axisFor(
            insetXy[0].y,
            subset,
            [bounds.y + bounds.height, bounds.y],
            inset.window
          ),
        };
        nodes.push(
          ...numericAxisNodes(
            unit,
            `${subset.key}:${inset.id}`,
            axisXy,
            bounds,
            8
          )
        );
      }
      drawFrame(bounds, inset.window, insetXy);
    }
    if (opacity < 1)
      for (let index = firstNode; index < nodes.length; index += 1)
        nodes[index] = {
          ...nodes[index]!,
          opacity: opacity * (nodes[index]!.opacity ?? 1),
        };
    if (drawAxis) {
      const first = strips[0];
      if (first) {
        const bins = binsFor(first.position, subset);
        nodes.push(
          ...axisNodes(unit, subset.key, first.position, bins, frame, ink.text)
        );
      } else if (xy) {
        nodes.push(
          ...numericAxisNodes(unit, subset.key, xy, frame, 10, ink.text)
        );
      } else if (stacks[0] && stacks[0].mark.normalize) {
        for (const share of [0, 0.25, 0.5, 0.75, 1])
          nodes.push({
            type: "text",
            key: `${unit.id}:${subset.key}:axis:${share}`,
            elementId: unit.id,
            x: frame.x - 5,
            lines: [
              {
                text: `${Math.round(share * 100)}%`,
                y: frame.y + frame.height * (1 - share) + 3.5,
              },
            ],
            fontSize: 9,
            fontWeight: 400,
            fill: MUTED_INK,
            anchor: "end",
          });
      } else if (summaries[0]) {
        // Group names under the frame, and the minute span beside it, so a
        // per-repeat scale still reads.
        const axis = numericAxis(
          summaries[0].y,
          domainFor(summaries[0].y, subset),
          [frame.y + frame.height, frame.y]
        );
        axis.domain.forEach((value, end) =>
          nodes.push({
            type: "text",
            key: `${unit.id}:${subset.key}:axis:y:${end}`,
            elementId: unit.id,
            x: frame.x - 5,
            lines: [
              {
                text: formatTick(axis, value),
                y: numericPixel(axis, value) + 3.5,
              },
            ],
            fontSize: 9,
            fontWeight: 400,
            fill: MUTED_INK,
            anchor: "end",
          })
        );
        const groups = summarized[index]![0]!;
        const band = frame.width / Math.max(1, groups.length);
        groups.forEach((group, position) =>
          nodes.push({
            type: "text",
            key: `${unit.id}:${subset.key}:axis:${group.key}`,
            elementId: unit.id,
            x: frame.x + (position + 0.5) * band,
            lines: [{ text: group.key, y: frame.y + frame.height + 12 }],
            fontSize: 10,
            fontWeight: 400,
            fill: MUTED_INK,
            anchor: "middle",
          })
        );
      }
    }
    instances.push({
      key: subset.key,
      label: subset.label,
      index,
      bounds: {
        x,
        y,
        width: labelWidth + frameWidth,
        height: labelHeight + frameHeight + (drawAxis ? axisHeight : 0),
      },
      frame,
      rowCount: subset.allIds.length,
      liveCount: subset.liveIds.length,
      allIds: subset.allIds,
      liveIds: subset.liveIds,
      position: strips[0] && {
        scale: strips[0].position,
        bins: binsFor(strips[0].position, subset),
      },
      xy,
      geo,
      labelValue,
      override,
      layoutOrigin: { x: layoutX, y: layoutY },
    });
  });

  nodes.push(...unitAxisNodes(unit, axisLines, cells, lineTicks, scale, ink));
  if (unit.outline)
    for (const { frame, subset } of cells)
      nodes.push({
        type: "rect",
        key: `${unit.id}:${subset.key}:outline`,
        elementId: unit.id,
        instanceKey: subset.key,
        ...frame,
        fill: "none",
        stroke: unit.outline,
      });

  // Connected stacks join each category's edge from one repeat to the next.
  for (const { mark, x } of stacks) {
    if (!mark.connect || x) continue;
    nodes.push(...stackConnectors(unit, mark, instances, nodes));
  }

  // Rows that overlap through a negative gap draw top first, so each lower
  // ridge sits in front of the one above it, as a ridgeline reads; their
  // names go over every ridge.
  const isRowLabel = (node: SceneNode) =>
    node.type === "text" &&
    (node.key.endsWith(":label") || node.key.endsWith(":value"));
  const ordered =
    unit.repeat.gap < 0 && instances.length > 1
      ? [
          ...nodes.filter((node) => !isRowLabel(node)),
          ...nodes.filter(isRowLabel),
        ]
      : nodes;
  return { nodes: ordered, bounds: unionBounds(instances, unit), instances };
}

/**
 * The labels of a unit's axis lines. A shared scale means the same thing in
 * every repeat, so its axis draws only where no repeat sits further out on
 * that side, with one title; a per-repeat scale's axis draws on each.
 */
function unitAxisNodes(
  unit: UnitElement,
  lines: AxisLine[],
  cells: { row: number; column: number; frame: Bounds; subset: Subset }[],
  ticks: Map<string, ReturnType<typeof axisLineTicks>>,
  scale: (id: string) => CompositionScale | undefined,
  ink: AxisInk
): SceneNode[] {
  return lines.flatMap((line) => {
    const named = scale(line.scaleId);
    if (!named) return [];
    const shared = named.domain === "shared";
    const outer = cells.filter(
      (cell) =>
        !shared ||
        !cells.some((other) =>
          line.side === "top" || line.side === "bottom"
            ? other.column === cell.column &&
              (line.side === "top"
                ? other.row < cell.row
                : other.row > cell.row)
            : other.row === cell.row &&
              (line.side === "left"
                ? other.column < cell.column
                : other.column > cell.column)
        )
    );
    const nodes: SceneNode[] = [];
    let depth = 0;
    const drawn = outer.map((cell) => {
      const base = {
        key: `${unit.id}:${cell.subset.key}:${line.id}`,
        elementId: unit.id,
        instanceKey: cell.subset.key,
      };
      const part = axisLineNodes(
        line,
        ticks.get(`${line.id}|${cell.subset.key}`) ?? [],
        cell.frame,
        base,
        ink
      );
      pushAll(nodes, part.nodes);
      depth = Math.max(depth, part.depth);
      return { base, frame: cell.frame };
    });
    if (!drawn.length) return nodes;
    if (!shared)
      return [
        ...nodes,
        ...drawn.flatMap(({ base, frame }) =>
          axisTitleNode(line, frame, depth, base, ink)
        ),
      ];
    const left = Math.min(...drawn.map(({ frame }) => frame.x));
    const top = Math.min(...drawn.map(({ frame }) => frame.y));
    const span = {
      x: left,
      y: top,
      width:
        Math.max(...drawn.map(({ frame }) => frame.x + frame.width)) - left,
      height:
        Math.max(...drawn.map(({ frame }) => frame.y + frame.height)) - top,
    };
    return [
      ...nodes,
      ...axisTitleNode(
        line,
        span,
        depth,
        { key: `${unit.id}:${line.id}`, elementId: unit.id },
        ink
      ),
    ];
  });
}

/** A calculation as its sign reads: the magnitude in that sign's text and color. */
function signedLabel(
  value: CalcResult,
  signs: UnitElement["label"]["valueSigns"]
): { text: string; color?: string } {
  if (!signs || value.value === undefined || value.kind === "date")
    return { text: value.text };
  if (value.value === 0) return { text: "0" };
  const sign = value.value > 0 ? signs.positive : signs.negative;
  const magnitude = formatCalcValue(
    Math.abs(value.value),
    value.kind === "signed" ? "number" : value.kind
  );
  return {
    text: `${sign.prefix}${magnitude}${sign.suffix}`,
    color: sign.color,
  };
}

/**
 * Each subset's cell on a tile grid, read as "row,column" from the first row
 * that has one. Subsets without an address fill rows under the grid, so
 * nothing disappears for want of a tile.
 */
function tileAddresses(
  subsets: Subset[],
  field: string | undefined,
  data: CompositionData
): Map<string, { row: number; column: number }> {
  const cells = new Map<string, { row: number; column: number }>();
  const column = field ? data.column(field) : undefined;
  let maxRow = -1;
  let maxColumn = 0;
  const unplaced: Subset[] = [];
  for (const subset of subsets) {
    let placed = false;
    if (column)
      for (const id of subset.allIds) {
        const raw = column[id];
        if (raw === null || raw === undefined || raw === "") continue;
        const parts = String(raw)
          .split(/[,;\s]+/)
          .map(Number);
        if (
          parts.length < 2 ||
          !parts.every(Number.isInteger) ||
          parts.some((part) => part < 0)
        )
          break;
        cells.set(subset.key, { row: parts[0]!, column: parts[1]! });
        maxRow = Math.max(maxRow, parts[0]!);
        maxColumn = Math.max(maxColumn, parts[1]!);
        placed = true;
        break;
      }
    if (!placed) unplaced.push(subset);
  }
  const width = Math.max(1, maxColumn + 1);
  unplaced.forEach((subset, index) => {
    cells.set(subset.key, {
      row: maxRow + 1 + Math.floor(index / width),
      column: index % width,
    });
  });
  return cells;
}

function unionBounds(instances: ResolvedInstance[], unit: UnitElement) {
  if (!instances.length)
    return {
      x: unit.x,
      y: unit.y,
      width: unit.label.width + unit.frame.width,
      height: unit.frame.height,
    };
  const left = Math.min(...instances.map((item) => item.bounds.x));
  const top = Math.min(...instances.map((item) => item.bounds.y));
  const right = Math.max(
    ...instances.map((item) => item.bounds.x + item.bounds.width)
  );
  const bottom = Math.max(
    ...instances.map((item) => item.bounds.y + item.bounds.height)
  );
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A test for rows inside a frame's window, by the window field's value. */
/** The subset's live rows inside the unit's display window, when it has one. */
/** The same subset with every row live, for extents that ignore filters. */
const everyRow = <T extends { allIds: number[]; liveIds: number[] }>(
  subset: T
): T => ({ ...subset, liveIds: subset.allIds });

function windowed(
  subset: Subset,
  window: FrameWindow | undefined,
  data: CompositionData
): Subset {
  if (!window) return subset;
  const inside = windowTest(window, data);
  return { ...subset, liveIds: subset.liveIds.filter(inside) };
}

export function windowTest(window: FrameWindow, data: CompositionData) {
  const column = data.column(window.field);
  const min = window.min?.trim() ? readNumber(window.min) : undefined;
  const max = window.max?.trim() ? readNumber(window.max) : undefined;
  return (id: number) => {
    const value = readNumber(column[id]);
    if (value === undefined) return false;
    if (min !== undefined && value < min) return false;
    if (max !== undefined && value > max) return false;
    return true;
  };
}

/**
 * Splits rows by the repeat field, in the rule's order, up to its limit. The
 * value order needs the definition for its calculation; without it, repeats
 * fall back to label order.
 */
export function repeatSubsets(
  unit: UnitElement,
  graphic: CompositionData,
  definition?: CompositionDefinition
): Subset[] {
  const data = rowsWhere(graphic, unit.where);
  const field = unit.repeat.field;
  if (!field)
    return [
      { key: "all", label: "", allIds: data.allIds, liveIds: data.liveIds },
    ];
  const values = data.column(field);
  const keyOf = (id: number) => {
    const value = values[id];
    return value === null || value === undefined || value === ""
      ? MISSING
      : String(value);
  };
  const groups = new Map<string, Subset>();
  for (const id of data.allIds) {
    const key = keyOf(id);
    let subset = groups.get(key);
    if (!subset) {
      subset = { key, label: key, allIds: [], liveIds: [] };
      groups.set(key, subset);
    }
    subset.allIds.push(id);
  }
  for (const id of data.liveIds) groups.get(keyOf(id))?.liveIds.push(id);
  const skipped = new Set(
    (unit.repeat.skip ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  );
  const subsets = [...groups.values()].filter(
    (subset) => !skipped.has(subset.key)
  );
  const calc =
    unit.repeat.order === "value"
      ? definition?.calculations.find(
          (item) => item.id === unit.repeat.orderCalcId
        )
      : undefined;
  if (calc) {
    // Repeats keep their place while filtering: the order reads every row.
    const values = new Map(
      subsets.map((subset) => [
        subset.key,
        evaluateCalc(calc, graphic, { ...subset, liveIds: subset.allIds })
          .value,
      ])
    );
    const sign = unit.repeat.direction === "desc" ? -1 : 1;
    subsets.sort((a, b) => {
      const va = values.get(a.key);
      const vb = values.get(b.key);
      if (va === undefined)
        return vb === undefined ? compareLabels(a.key, b.key) : 1;
      if (vb === undefined) return -1;
      return sign * (va - vb) || compareLabels(a.key, b.key);
    });
  } else {
    subsets.sort((a, b) =>
      unit.repeat.order === "count"
        ? b.allIds.length - a.allIds.length || compareLabels(a.key, b.key)
        : compareLabels(a.key, b.key)
    );
  }
  return subsets.slice(0, Math.max(1, unit.repeat.limit));
}

const collator = new Intl.Collator("en", { numeric: true });
function compareLabels(a: string, b: string) {
  return collator.compare(a, b);
}

function aggregate(
  mark: Pick<StripMark, "aggregation">,
  rowIds: number[],
  measure: Record<number, datum> | undefined
) {
  if (mark.aggregation === "count" || !measure) return rowIds.length;
  let sum = 0;
  let count = 0;
  for (const id of rowIds) {
    const value = finiteNumber(measure[id]);
    if (value === undefined) continue;
    sum += value;
    count += 1;
  }
  if (!count) return undefined;
  return mark.aggregation === "sum" ? sum : sum / count;
}

// Parsing dates is the slow part, so each column keeps its parsed periods.
const periodCache = new WeakMap<
  Record<number, datum>,
  Map<TimeInterval, Map<number, number>>
>();

export function periodStart(time: number, interval: TimeInterval) {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  switch (interval) {
    case "year":
      return Date.UTC(year, 0, 1);
    case "month":
      return Date.UTC(year, month, 1);
    case "week": {
      const start = Date.UTC(year, month, day);
      // Weeks start on Monday.
      return start - ((date.getUTCDay() + 6) % 7) * 86_400_000;
    }
    case "day":
      return Date.UTC(year, month, day);
  }
}

function nextPeriod(start: number, interval: TimeInterval) {
  const date = new Date(start);
  switch (interval) {
    case "year":
      return Date.UTC(date.getUTCFullYear() + 1, 0, 1);
    case "month":
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    case "week":
      return start + 7 * 86_400_000;
    case "day":
      return start + 86_400_000;
  }
}

function periodsOf(column: Record<number, datum>, interval: TimeInterval) {
  let byInterval = periodCache.get(column);
  if (!byInterval) {
    byInterval = new Map();
    periodCache.set(column, byInterval);
  }
  let periods = byInterval.get(interval);
  if (!periods) {
    periods = new Map();
    for (const [id, value] of Object.entries(column)) {
      const time = timestampOf(value);
      if (time !== undefined)
        periods.set(Number(id), periodStart(time, interval));
    }
    byInterval.set(interval, periods);
  }
  return periods;
}

export const periodKey = (start: number) =>
  new Date(start).toISOString().slice(0, 10);

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function periodLabel(start: number, interval: TimeInterval) {
  const date = new Date(start);
  const year = date.getUTCFullYear();
  if (interval === "year") return String(year);
  if (interval === "month") return `${MONTHS[date.getUTCMonth()]} ${year}`;
  return periodKey(start);
}

/** Reads the bin key of a row for a position scale. */
function binKeyReader(
  scale: PositionScale,
  column: Record<number, datum>
): (id: number) => string | undefined {
  if (scale.interval) {
    const periods = periodsOf(column, scale.interval);
    return (id) => {
      const start = periods.get(id);
      return start === undefined ? undefined : periodKey(start);
    };
  }
  return (id) => {
    const value = column[id];
    return value === null || value === undefined || value === ""
      ? undefined
      : String(value);
  };
}

/**
 * The bins a position scale lays out for these rows: every period from the
 * first to the last, gaps included, or each distinct value in order.
 */
export function positionBins(
  scale: PositionScale,
  column: Record<number, datum>,
  ids: number[]
): PositionBin[] {
  if (scale.interval) {
    const periods = periodsOf(column, scale.interval);
    let min = Infinity;
    let max = -Infinity;
    for (const id of ids) {
      const start = periods.get(id);
      if (start === undefined) continue;
      if (start < min) min = start;
      if (start > max) max = start;
    }
    const bins: PositionBin[] = [];
    // A guard keeps a bad interval choice, such as days over decades, bounded.
    for (
      let start = min;
      start <= max && bins.length < 5000;
      start = nextPeriod(start, scale.interval)
    )
      bins.push({
        key: periodKey(start),
        label: periodLabel(start, scale.interval),
      });
    return bins;
  }
  const values = new Set<string>();
  for (const id of ids) {
    const value = column[id];
    if (value !== null && value !== undefined && value !== "")
      values.add(String(value));
  }
  return [...values]
    .sort(compareLabels)
    .map((value) => ({ key: value, label: value }));
}

/**
 * The extent a numeric scale spans for these rows, after its zero, nice, and
 * fixed-limit settings. A field with no numbers spans 0–1 so marks still
 * have somewhere to go.
 */
export function numericDomain(
  scale: NumericScale,
  columns: Record<number, datum> | Record<number, datum>[],
  ids: number[]
): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  let positive = Infinity;
  for (const column of Array.isArray(columns) ? columns : [columns])
    for (const id of ids) {
      const value = readNumber(column[id]);
      if (value === undefined) continue;
      if (value < min) min = value;
      if (value > max) max = value;
      if (value > 0 && value < positive) positive = value;
    }
  if (min === Infinity) {
    min = 0;
    max = 1;
  }
  if (scale.zero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  if (min === max) {
    // One value: pad so the mark sits in the middle rather than on an edge.
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  if (scale.transform === "log" && min <= 0) {
    // Log spacing ignores values at or below zero; they pin to the low end.
    // The smallest positive value starts the span, or one when it is alone.
    min = positive < max ? positive : Math.min(max, 1);
  }
  if (scale.nice) {
    const nice =
      scale.transform === "log"
        ? [logStep(min, Math.floor), logStep(max, Math.ceil)]
        : scaleLinear().domain([min, max]).nice().domain();
    min = nice[0]!;
    max = nice[1]!;
  }
  if (scale.min !== undefined) min = scale.min;
  if (scale.max !== undefined) max = scale.max;
  if (min >= max) max = min + 1;
  return [min, max];
}

/**
 * Rounds a positive value down or up to a 1, 2, or 5 step of its decade, so a
 * log span over 1–210 ends at 500 rather than leaving half an empty decade.
 */
function logStep(value: number, round: (value: number) => number) {
  const decade = 10 ** Math.floor(Math.log10(value));
  const steps = [1, 2, 5, 10];
  const share = value / decade;
  const step =
    round === Math.floor
      ? steps.filter((step) => step <= share + 1e-9).at(-1)!
      : steps.find((step) => step >= share - 1e-9)!;
  return step * decade;
}

/** The extent of given values, after the scale's zero, nice, and limits. */
export function numericDomainOf(
  scale: NumericScale,
  values: number[]
): [number, number] {
  const column: Record<number, datum> = {};
  values.forEach((value, index) => {
    column[index] = value;
  });
  return numericDomain(
    scale,
    column,
    values.map((_, index) => index)
  );
}

/** Groups a repeat's live rows by the cohort field and summarizes each. */
function summarizeGroups(
  mark: SummaryMark,
  subset: Subset,
  data: CompositionData
): SummaryGroup[] {
  const groupColumn = data.column(mark.groupField);
  const measure = data.column(mark.measureField);
  const byKey = new Map<string, number[]>();
  for (const id of subset.liveIds) {
    const raw = groupColumn[id];
    if (raw === null || raw === undefined || raw === "") continue;
    const key = String(raw);
    const list = byKey.get(key);
    if (list) list.push(id);
    else byKey.set(key, [id]);
  }
  return [...byKey.entries()]
    .sort((a, b) => compareLabels(a[0], b[0]))
    .map(([key, rowIds]) => {
      const values = rowIds
        .map((id) => finiteNumber(measure[id]))
        .filter((value): value is number => value !== undefined)
        .sort((a, b) => a - b);
      return {
        key,
        rowIds,
        stats: values.length
          ? {
              q1: quantileSorted(values, 0.25)!,
              median: quantileSorted(values, 0.5)!,
              q3: quantileSorted(values, 0.75)!,
              count: values.length,
            }
          : undefined,
      };
    });
}

const changeFormat = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 0,
  signDisplay: "exceptZero",
});

/**
 * The quartile band joined across the groups, the medians as a path, and a
 * marker per median. Markers take the change color when a value scale is
 * bound; a repeat whose change is undefined, such as a zero prior median,
 * stays neutral rather than taking a false color.
 */
function summaryNodes(
  unit: UnitElement,
  mark: SummaryMark,
  subset: Subset,
  groups: SummaryGroup[],
  axis: NumericAxis,
  frame: Bounds,
  value: ValueScale | undefined,
  change: number | undefined,
  maxChange: number
): SceneNode[] {
  if (!groups.length) return [];
  const band = frame.width / groups.length;
  const changeText =
    change === undefined ? "undefined" : changeFormat.format(change);
  const marker =
    value && change !== undefined
      ? valueColorSigned(value, change, maxChange)
      : value
        ? (value.center ?? MUTED_INK)
        : mark.fill;
  const nodes: SceneNode[] = [];
  const area: AreaNode["segments"][number] = [];
  const path: PathNode["segments"][number] = [];
  groups.forEach((group, index) => {
    if (!group.stats) return;
    const x = frame.x + (index + 0.5) * band;
    area.push({
      x,
      y0: numericPixel(axis, group.stats.q1),
      y1: numericPixel(axis, group.stats.q3),
      rowId: group.rowIds[0]!,
    });
    path.push({
      x,
      y: numericPixel(axis, group.stats.median),
      rowId: group.rowIds[0]!,
    });
  });
  const rowIds = groups.flatMap((group) => group.rowIds);
  const parts = mark.parts ?? { band: true, line: true, points: true };
  if (area.length && parts.band)
    nodes.push({
      type: "area",
      key: `${unit.id}:${subset.key}:${mark.id}:band`,
      elementId: unit.id,
      instanceKey: subset.key,
      segments: [area],
      fill: mark.fill,
      fillOpacity: mark.opacity,
      band: {
        instanceKey: subset.key,
        markId: mark.id,
        orderField: mark.groupField,
        lowerField: `first quartile of ${mark.measureField}`,
        upperField: `third quartile of ${mark.measureField}`,
        rowIds,
        skipped: [],
        segments: 1,
      },
    });
  if (path.length > 1 && parts.line)
    nodes.push({
      type: "path",
      key: `${unit.id}:${subset.key}:${mark.id}:median`,
      elementId: unit.id,
      instanceKey: subset.key,
      segments: [path],
      stroke: marker,
      strokeWidth: 1.5,
      path: {
        instanceKey: subset.key,
        markId: mark.id,
        orderField: mark.groupField,
        rowIds,
        skipped: [],
        segments: 1,
      },
    });
  groups.forEach((group, index) => {
    if (!group.stats || !parts.points) return;
    nodes.push({
      type: "circle",
      key: `${unit.id}:${subset.key}:${mark.id}:${group.key}`,
      elementId: unit.id,
      instanceKey: subset.key,
      cx: frame.x + (index + 0.5) * band,
      cy: numericPixel(axis, group.stats.median),
      r: 4,
      fill: marker,
      glyph: {
        instanceKey: subset.key,
        markId: mark.id,
        bin: { key: group.key, label: group.key },
        value: group.stats.median,
        rowIds: group.rowIds,
        summary: {
          ...group.stats,
          groupField: mark.groupField,
          measureField: mark.measureField,
          change,
          changeText,
        },
      },
    });
  });
  return nodes;
}

/**
 * A diverging color: negative values run from the center toward the low
 * color, positive toward the high color, by their share of the largest
 * absolute value. Without a center, the scale maps the absolute value.
 */
export function valueColorSigned(
  scale: ValueScale,
  value: number,
  maxAbs: number
) {
  if (!scale.center) return rampColor(scale, value, maxAbs);
  const share = valueShare(scale, Math.abs(value), maxAbs);
  const end =
    value < 0 ? scale.colors[0]! : scale.colors[scale.colors.length - 1]!;
  return scaleLinear<string>()
    .domain([0, 1])
    .range([scale.center, end])
    .clamp(true)(share);
}

/** The categories a stack draws, in its order, with their graphic-wide totals. */
interface StackCategory {
  key: string;
  index: number;
  total: number;
}

function stackValue(
  mark: Pick<StackMark, "aggregation">,
  rowIds: number[],
  measure: Record<number, datum> | undefined
) {
  if (mark.aggregation === "count" || !measure) return rowIds.length;
  let sum = 0;
  for (const id of rowIds) sum += finiteNumber(measure[id]) ?? 0;
  return sum;
}

/** Groups rows by category. */
function groupByCategory(
  column: Record<number, datum>,
  ids: number[]
): Map<string, number[]> {
  const groups = new Map<string, number[]>();
  for (const id of ids) {
    const raw = column[id];
    if (raw === null || raw === undefined || raw === "") continue;
    const key = String(raw);
    const list = groups.get(key);
    if (list) list.push(id);
    else groups.set(key, [id]);
  }
  return groups;
}

/**
 * The category order of a stack, shared by every repeat so colors and
 * positions line up across columns. It reads every row, so filters change
 * shares but never reorder or recolor.
 */
function stackCategories(
  mark: Pick<
    StackMark,
    "categoryField" | "aggregation" | "measureField" | "order"
  >,
  data: CompositionData
): StackCategory[] {
  const column = data.column(mark.categoryField);
  const measure = mark.measureField
    ? data.column(mark.measureField)
    : undefined;
  const groups = groupByCategory(column, data.allIds);
  const categories = [...groups.entries()].map(([key, rowIds]) => ({
    key,
    total: stackValue(mark, rowIds, measure),
  }));
  // "first" keeps the order categories first appear in the rows.
  if (mark.order !== "first")
    categories.sort((a, b) =>
      mark.order === "total"
        ? b.total - a.total || compareLabels(a.key, b.key)
        : compareLabels(a.key, b.key)
    );
  return categories.map((category, index) => ({ ...category, index }));
}

const shareFormat = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

/**
 * One column of stacked segments for a repeat. Shares divide each
 * category's value by the repeat's total across every category it has
 * rows for. An empty repeat draws nothing rather than invented shares.
 */
function stackNodes(
  unit: UnitElement,
  mark: StackMark,
  subset: Subset,
  categories: StackCategory[],
  frame: Bounds,
  data: CompositionData
): SceneNode[] {
  const column = data.column(mark.categoryField);
  const measure = mark.measureField
    ? data.column(mark.measureField)
    : undefined;
  const groups = groupByCategory(column, subset.liveIds);
  const counts = categories
    .map((category) => ({
      category,
      rowIds: groups.get(category.key) ?? [],
      count: stackValue(mark, groups.get(category.key) ?? [], measure),
    }))
    .filter((item) => item.rowIds.length > 0);
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  if (!total) return [];
  const contributors = counts.map((item) => ({
    category: item.category.key,
    count: item.count,
  }));
  // Normalized stacks fill the frame; otherwise length follows the total
  // against the largest total across the repeats.
  const across = mark.direction === "across";
  const extent = across ? frame.width : frame.height;
  const columnHeight = mark.normalize
    ? extent
    : extent * (total / (data.stackMaxTotal?.get(mark.id) ?? total));
  const nodes: SceneNode[] = [];
  let lower = 0;
  for (const item of counts) {
    const share = item.count / total;
    const upper = lower + share;
    const top = frame.y + frame.height - upper * columnHeight;
    const length = Math.max(0, share * columnHeight - mark.inset);
    const height = length;
    const fill = mark.colors[item.category.index % mark.colors.length]!;
    const key = `${unit.id}:${subset.key}:${mark.id}:${item.category.key}`;
    const glyph: GlyphDatum = {
      instanceKey: subset.key,
      markId: mark.id,
      bin: { key: item.category.key, label: item.category.key },
      value: share,
      rowIds: item.rowIds,
      stack: {
        count: item.count,
        total,
        lower,
        upper,
        categoryField: mark.categoryField,
        aggregation: mark.aggregation,
        measureField: mark.measureField,
        contributors,
      },
    };
    // Across, segments run left to right from the frame's left edge.
    const box = across
      ? {
          x: frame.x + lower * columnHeight + mark.inset / 2,
          y: frame.y,
          width: length,
          height: frame.height,
        }
      : { x: frame.x, y: top + mark.inset / 2, width: frame.width, height };
    nodes.push({
      type: "rect",
      key,
      elementId: unit.id,
      instanceKey: subset.key,
      ...box,
      fill,
      texture: mark.texture,
      glyph,
    });
    const labelSize = across
      ? Math.min(13, Math.max(9, Math.round(frame.height * 0.45)))
      : 10;
    const text =
      mark.labelContent === "share"
        ? shareFormat.format(share)
        : `${item.category.key} ${shareFormat.format(share)}`;
    if (length >= mark.labelMinHeight)
      nodes.push({
        type: "text",
        key: `${key}:label`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: across ? box.x + box.width / 2 : frame.x + 5,
        lines: [
          {
            text,
            y: box.y + box.height / 2 + labelSize * 0.35,
          },
        ],
        fontSize: labelSize,
        fontWeight: 600,
        ...inkOn(fill),
        anchor: across ? "middle" : "start",
      });
    lower = upper;
  }
  return nodes;
}

/**
 * Thin lines that join each category's far edge in one repeat to the same
 * edge in the next, as in a chart that tracks shares from row to row. The
 * last category's edge is the total, so it is not joined.
 */
function stackConnectors(
  unit: UnitElement,
  mark: StackMark,
  instances: ResolvedInstance[],
  nodes: SceneNode[]
): SceneNode[] {
  const across = mark.direction === "across";
  const edges = new Map<string, Map<string, RectNode>>();
  for (const node of nodes) {
    if (node.type !== "rect" || node.glyph?.markId !== mark.id) continue;
    const stack = node.glyph.stack;
    if (!stack || stack.upper >= 1 - 1e-9) continue;
    const perRepeat = edges.get(node.glyph.instanceKey) ?? new Map();
    perRepeat.set(node.glyph.bin.key, node);
    edges.set(node.glyph.instanceKey, perRepeat);
  }
  const lines: SceneNode[] = [];
  instances.forEach((instance, index) => {
    const next = instances[index + 1];
    if (!next) return;
    const here = edges.get(instance.key);
    const there = edges.get(next.key);
    if (!here || !there) return;
    for (const [category, from] of here) {
      const to = there.get(category);
      if (!to) continue;
      lines.push({
        type: "line",
        key: `${unit.id}:${instance.key}:${mark.id}:${category}:connector`,
        elementId: unit.id,
        x1: across ? from.x + from.width : from.x + from.width,
        y1: across ? from.y + from.height : from.y,
        x2: across ? to.x + to.width : to.x,
        y2: across ? to.y : to.y,
        stroke: INK,
        strokeWidth: 0.75,
      });
    }
  });
  return lines;
}

/**
 * The cells of one repeat's waffle. Each category takes a whole number of
 * cells: one per row, one per `each` rows rounded, or its share of a
 * hundred by largest remainder. Cells run along rows of `columns` from
 * the chosen corner, category after category in the shared order.
 */
function waffleNodes(
  unit: UnitElement,
  mark: WaffleMark,
  subset: Subset,
  categories: StackCategory[],
  frame: Bounds,
  data: CompositionData,
  keySuffix = ""
): SceneNode[] {
  const groups = groupByCategory(
    data.column(mark.categoryField),
    subset.liveIds
  );
  const present = categories
    .map((category) => ({ category, rowIds: groups.get(category.key) ?? [] }))
    .filter((item) => item.rowIds.length > 0);
  const total = present.reduce((sum, item) => sum + item.rowIds.length, 0);
  if (!total) return [];
  const each = Math.max(1, Math.round(mark.each));
  let cellCounts: number[];
  if (mark.normalize) {
    // Largest remainder keeps the hundred exact.
    const exact = present.map((item) => (item.rowIds.length / total) * 100);
    cellCounts = exact.map(Math.floor);
    let left = 100 - cellCounts.reduce((sum, value) => sum + value, 0);
    const byRemainder = exact
      .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
      .sort((a, b) => b.remainder - a.remainder);
    for (const item of byRemainder) {
      if (left <= 0) break;
      cellCounts[item.index]! += 1;
      left -= 1;
    }
  } else {
    cellCounts = present.map((item) =>
      Math.max(1, Math.round(item.rowIds.length / each))
    );
  }
  const columns = Math.max(1, Math.round(mark.columns));
  const side = Math.max(
    0.5,
    (frame.width - mark.gap * (columns - 1)) / columns
  );
  const step = side + mark.gap;
  const nodes: SceneNode[] = [];
  let index = 0;
  present.forEach((item, categoryIndex) => {
    const cells = cellCounts[categoryIndex]!;
    const fill = mark.colors[item.category.index % mark.colors.length]!;
    const perCell = item.rowIds.length / cells;
    for (let cell = 0; cell < cells; cell += 1) {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const y =
        mark.from === "bottom"
          ? frame.y + frame.height - side - row * step
          : frame.y + row * step;
      const rowIds = item.rowIds.slice(
        Math.floor(cell * perCell),
        Math.max(
          Math.floor(cell * perCell) + 1,
          Math.floor((cell + 1) * perCell)
        )
      );
      nodes.push({
        type: "rect",
        key: `${unit.id}:${subset.key}:${mark.id}:${item.category.key}:${cell}${keySuffix}`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: frame.x + column * step,
        y,
        width: side,
        height: side,
        fill,
        glyph: {
          instanceKey: subset.key,
          markId: mark.id,
          bin: { key: item.category.key, label: item.category.key },
          value: mark.normalize ? perCell : each,
          rowIds,
          waffle: {
            cell: cell + 1,
            cells,
            count: item.rowIds.length,
            total,
            each: mark.normalize ? 1 / 100 : each,
            normalize: mark.normalize,
            categoryField: mark.categoryField,
          },
        },
      });
      index += 1;
    }
  });
  return nodes;
}

interface BarValue {
  category?: string;
  index: number;
  rowIds: number[];
  /** The aggregate, negative when the category mirrors. */
  value: number;
}

/** A repeat's bars: one per present category in the shared order, or one for all its rows. */
function barValues(
  mark: BarMark,
  subset: Subset,
  categories: StackCategory[],
  data: CompositionData
): BarValue[] {
  const measure = mark.measureField
    ? data.column(mark.measureField)
    : undefined;
  const groups = mark.categoryField
    ? groupByCategory(data.column(mark.categoryField), subset.liveIds)
    : new Map([["", subset.liveIds]]);
  const list = mark.categoryField
    ? categories.map((category) => ({
        category: category.key as string | undefined,
        index: category.index,
        rowIds: groups.get(category.key) ?? [],
      }))
    : [{ category: undefined, index: 0, rowIds: subset.liveIds }];
  const bars: BarValue[] = [];
  for (const item of list) {
    if (!item.rowIds.length) continue;
    const value = aggregate(mark, item.rowIds, measure);
    if (value === undefined) continue;
    const mirrored = mark.mirror !== undefined && item.category === mark.mirror;
    bars.push({ ...item, value: mirrored ? -value : value });
  }
  return bars;
}

/**
 * One repeat's bars from the baseline: the mirrored category takes the
 * frame's full height leftward, and the rest share the height rightward.
 */
function barNodes(
  unit: UnitElement,
  mark: BarMark,
  subset: Subset,
  categories: StackCategory[],
  axis: NumericAxis,
  frame: Bounds,
  data: CompositionData
): SceneNode[] {
  const bars = barValues(mark, subset, categories, data);
  if (!bars.length) return [];
  const rightward = bars.filter((bar) => bar.value >= 0);
  const rows = Math.max(1, rightward.length);
  const height = Math.max(1, (frame.height - mark.inset * (rows - 1)) / rows);
  const baseline = numericPixel(axis, 0);
  const nodes: SceneNode[] = [];
  let row = 0;
  for (const bar of bars) {
    const mirrored = bar.value < 0;
    const end = numericPixel(axis, bar.value);
    const y = mirrored ? frame.y : frame.y + row * (height + mark.inset);
    if (!mirrored) row += 1;
    const barHeight = mirrored ? frame.height : height;
    const key = `${unit.id}:${subset.key}:${mark.id}:${bar.category ?? "all"}`;
    const fill = mark.colors[bar.index % mark.colors.length]!;
    nodes.push({
      type: "rect",
      key,
      elementId: unit.id,
      instanceKey: subset.key,
      x: Math.min(baseline, end),
      y,
      width: Math.abs(end - baseline),
      height: barHeight,
      fill,
      glyph: {
        instanceKey: subset.key,
        markId: mark.id,
        bin: {
          key: bar.category ?? subset.key,
          label: bar.category ?? subset.label,
        },
        value: bar.value,
        rowIds: bar.rowIds,
        bar: {
          aggregation: mark.aggregation,
          measureField: mark.measureField,
          categoryField: mark.categoryField,
          category: bar.category,
          mirrored,
        },
      },
    });
    if (
      mark.labelMinWidth > 0 &&
      Math.abs(end - baseline) >= mark.labelMinWidth
    )
      nodes.push({
        type: "text",
        key: `${key}:label`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: mirrored ? end - 4 : end + 4,
        lines: [
          {
            text: compactFormat.format(Math.abs(bar.value)),
            y: y + barHeight / 2 + 3.5,
          },
        ],
        fontSize: 10,
        fontWeight: 400,
        fill: MUTED_INK,
        anchor: mirrored ? "end" : "start",
      });
  }
  // The baseline rule, over the bars.
  nodes.push({
    type: "line",
    key: `${unit.id}:${subset.key}:${mark.id}:baseline`,
    elementId: unit.id,
    x1: baseline,
    x2: baseline,
    y1: frame.y,
    y2: frame.y + frame.height,
    stroke: INK,
    strokeWidth: 1,
  });
  return nodes;
}

interface HorizonSeries {
  /** Points in x order with the measure read from the baseline. */
  points: { x: number; value: number; rowId: number }[];
  base: number;
  peak: number;
  rowIds: number[];
  skipped: number[];
}

/**
 * A repeat's measure along x, read from the chosen baseline: as a
 * difference, or as a share of the baseline when relative.
 */
function horizonValues(
  mark: HorizonMark,
  x: NumericScale,
  subset: Subset,
  data: CompositionData
): HorizonSeries {
  const xs = data.column(x.field);
  const values = data.column(mark.field);
  const rows = orderedRows(subset.liveIds, data.column(mark.orderField));
  const raw: { x: number; value: number; rowId: number }[] = [];
  const skipped: number[] = [];
  for (const row of rows) {
    const px = readNumber(xs[row.id]);
    const value = finiteNumber(values[row.id]);
    if (row.order === undefined || px === undefined || value === undefined) {
      skipped.push(row.id);
      continue;
    }
    raw.push({ x: px, value, rowId: row.id });
  }
  const base =
    mark.baseline === "first"
      ? (raw[0]?.value ?? 0)
      : mark.baseline === "mean" && raw.length
        ? raw.reduce((sum, item) => sum + item.value, 0) / raw.length
        : 0;
  const points = raw.map((item) => ({
    ...item,
    value:
      mark.relative && base !== 0
        ? (item.value - base) / Math.abs(base)
        : item.value - base,
  }));
  const peak = Math.max(
    0,
    minMax(points.map((item) => Math.abs(item.value)))[1]
  );
  return {
    points,
    base,
    peak,
    rowIds: rows.map((row) => row.id),
    skipped,
  };
}

/** Deeper bands take deeper tints of the mark's color, from a third of it up. */
function horizonTint(color: string, band: number, bands: number) {
  return scaleLinear<string>().domain([0, 1]).range(["#ffffff", color])(
    0.35 + (0.65 * (band + 1)) / bands
  );
}

/**
 * One repeat's horizon: `bands` layers, each the part of the measure that
 * falls in its slice of the range, drawn from the frame's bottom at the
 * frame's full height. Values below the baseline draw the same way in the
 * negative color.
 */
function horizonNodes(
  unit: UnitElement,
  mark: HorizonMark,
  subset: Subset,
  series: HorizonSeries,
  axis: NumericAxis,
  frame: Bounds,
  peak: number
): SceneNode[] {
  if (series.points.length < 2 || peak <= 0) return [];
  const bands = Math.max(1, Math.round(mark.bands));
  const step = peak / bands;
  const bottom = frame.y + frame.height;
  const nodes: SceneNode[] = [];
  for (const sign of [1, -1] as const) {
    for (let band = 0; band < bands; band += 1) {
      const low = band * step;
      const run = series.points.map((point) => {
        const magnitude = sign * point.value;
        const within = Math.min(step, Math.max(0, magnitude - low));
        return {
          x: numericPixel(axis, point.x),
          y0: bottom,
          y1: bottom - (within / step) * frame.height,
          rowId: point.rowId,
        };
      });
      if (!run.some((vertex) => vertex.y1 < bottom)) continue;
      const color = sign > 0 ? mark.positive : mark.negative;
      nodes.push({
        type: "area",
        key: `${unit.id}:${subset.key}:${mark.id}:${sign > 0 ? "up" : "down"}:${band}`,
        elementId: unit.id,
        instanceKey: subset.key,
        segments: [run],
        fill: horizonTint(color, band, bands),
        fillOpacity: 1,
        clip: frame,
        band: {
          instanceKey: subset.key,
          markId: mark.id,
          orderField: mark.orderField,
          lowerField: `baseline (${mark.baseline}${mark.relative ? ", as a share" : ""})`,
          upperField: `${mark.field} ${sign > 0 ? "above" : "below"} the baseline, band ${band + 1} of ${bands} (${formatOrder(low)} to ${formatOrder(low + step)})`,
          rowIds: series.rowIds,
          skipped: series.skipped,
          segments: 1,
        },
      });
    }
  }
  return nodes;
}

interface DensityCurve {
  /** Sample positions along the field, shared by every repeat. */
  xs: number[];
  /** Density at each sample. */
  ys: number[];
  peak: number;
  rowIds: number[];
  bandwidth: number;
}

/**
 * A Gaussian kernel density of the repeat's live values on a fixed grid
 * across the scale's domain, so repeats line up. The bandwidth defaults to
 * the domain's span over twelve.
 */
function densityCurve(
  mark: DensityMark,
  scale: NumericScale,
  subset: Subset,
  data: CompositionData,
  domain: [number, number]
): DensityCurve {
  const column = data.column(scale.field);
  const values: number[] = [];
  const rowIds: number[] = [];
  for (const id of subset.liveIds) {
    const value = readNumber(column[id]);
    if (value === undefined) continue;
    values.push(value);
    rowIds.push(id);
  }
  const samples = 96;
  const [lo, hi] = domain;
  const bandwidth = mark.bandwidth ?? Math.max((hi - lo) / 12, 1e-9);
  const xs = Array.from(
    { length: samples },
    (_, index) => lo + ((hi - lo) * index) / (samples - 1)
  );
  const ys = xs.map((x) => {
    if (!values.length) return 0;
    let total = 0;
    for (const value of values) {
      const z = (x - value) / bandwidth;
      total += Math.exp(-0.5 * z * z);
    }
    return total / (values.length * bandwidth * Math.sqrt(2 * Math.PI));
  });
  return { xs, ys, peak: Math.max(0, ...ys), rowIds, bandwidth };
}

/** The density as an area from the baseline, with its crest outlined. */
function densityNodes(
  unit: UnitElement,
  mark: DensityMark,
  subset: Subset,
  curve: DensityCurve,
  axis: NumericAxis,
  frame: Bounds,
  peak: number,
  shade?: ValueScale
): SceneNode[] {
  if (!curve.rowIds.length || peak <= 0) return [];
  const gradient = shade ? densityGradient(shade, axis, frame) : undefined;
  const baseline = frame.y + frame.height;
  const run = curve.xs.map((x, index) => ({
    x: numericPixel(axis, x),
    y0: baseline,
    y1: baseline - (curve.ys[index]! / peak) * frame.height,
    rowId: curve.rowIds[0]!,
  }));
  return [
    {
      type: "area",
      key: `${unit.id}:${subset.key}:${mark.id}`,
      elementId: unit.id,
      instanceKey: subset.key,
      segments: [run],
      fill: mark.fill,
      fillOpacity: mark.opacity,
      stroke: mark.stroke,
      gradient,
      band: {
        instanceKey: subset.key,
        markId: mark.id,
        orderField: axis.scale.field,
        lowerField: "baseline",
        upperField: `density of ${axis.scale.field} (bandwidth ${formatOrder(curve.bandwidth)})`,
        rowIds: curve.rowIds,
        skipped: [],
        segments: 1,
      },
    },
  ];
}

/**
 * The color of an x value on a density's shading scale: its place between
 * the axis ends, or its signed share of the larger end when the scale
 * diverges around zero.
 */
export function shadeColor(
  scale: ValueScale,
  value: number,
  domain: [number, number]
) {
  if (scale.center !== undefined)
    return valueColorSigned(
      scale,
      value,
      Math.max(Math.abs(domain[0]), Math.abs(domain[1]))
    );
  if (scale.breaks) return classColor(scale, value);
  const read = scaleTransform(scale);
  const low = read(domain[0]);
  const span = read(domain[1]) - low;
  return valueColor(scale, span > 0 ? (read(value) - low) / span : 0);
}

/** Colors a row by a numeric field through a value scale. */
interface Shade {
  color: (rowId: number) => string | undefined;
}

/**
 * A row's color from a numeric field on a value scale, across every row in
 * the graphic so the colors match from repeat to repeat: low to high, or
 * around zero when the scale diverges, up to its fixed end when it has one.
 */
function rowShade(
  scale: ValueScale,
  field: string,
  data: CompositionData
): Shade {
  const column = data.column(field);
  let min = Infinity;
  let max = -Infinity;
  for (const id of data.allIds) {
    const value = readNumber(column[id]);
    if (value === undefined) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (scale.max !== undefined) {
    max = scale.max;
    if (scale.center !== undefined) min = -scale.max;
  }
  if (scale.min !== undefined && scale.center === undefined) min = scale.min;
  const domain: [number, number] = Number.isFinite(min) ? [min, max] : [0, 1];
  return {
    color: (rowId) => {
      const value = readNumber(column[rowId]);
      return value === undefined ? undefined : shadeColor(scale, value, domain);
    },
  };
}

/** A gradient across the frame that shades a density by its x values. */
function densityGradient(scale: ValueScale, axis: NumericAxis, frame: Bounds) {
  const steps = 16;
  const stops = Array.from({ length: steps + 1 }, (_, index) => {
    const offset = index / steps;
    const value = axis.domain[0] + offset * (axis.domain[1] - axis.domain[0]);
    return { offset, color: shadeColor(scale, value, axis.domain) };
  });
  return { x1: frame.x, x2: frame.x + frame.width, stops };
}

const orderFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});
const formatOrder = (value: number) => orderFormat.format(value);

/** Reads a row's y for an axis: the middle line, or the field's value. */
function readY(axis: NumericAxis, column: Record<number, datum>, id: number) {
  return axis.scale.id === MIDDLE_SCALE.id ? 0.5 : readNumber(column[id]);
}

/** The y values a mark reads: its ranks when it plots ranks, else the field. */
function yColumn(
  axis: NumericAxis,
  mark: PointMark | PathMark,
  subset: Subset,
  data: CompositionData
): Record<number, datum> {
  if (isRankScale(axis.scale))
    return data.ranks?.get(`${mark.id}|${subset.key}`) ?? {};
  return data.column(axis.scale.field);
}

/**
 * Ranks rows among those sharing an x value by a y field: one for the
 * largest (or smallest) value, ties broken by row order. Rows without a
 * readable x or y get no rank.
 */
export function rankRows(
  ids: number[],
  xColumn: Record<number, datum>,
  yColumn: Record<number, datum>,
  order: RankOrder
): Record<number, number> {
  const byX = new Map<number, { id: number; y: number }[]>();
  for (const id of ids) {
    const x = readNumber(xColumn[id]);
    const y = finiteNumber(yColumn[id]);
    if (x === undefined || y === undefined) continue;
    const list = byX.get(x);
    if (list) list.push({ id, y });
    else byX.set(x, [{ id, y }]);
  }
  const ranks: Record<number, number> = {};
  for (const list of byX.values()) {
    list.sort((a, b) => (order === "asc" ? a.y - b.y : b.y - a.y));
    list.forEach((item, index) => {
      ranks[item.id] = index + 1;
    });
  }
  return ranks;
}

/**
 * A stack spread across x: rows group by their x value, categories stack
 * at each x, and each category draws as one area from x to x in stacking
 * order. An x whose total is zero leaves a gap rather than invented shares.
 */
interface StackColumn {
  x: number;
  total: number;
  counts: Map<string, { count: number; rowIds: number[] }>;
}

/** The rows of a spread stack grouped at each x, in x order, with each category's value. */
function stackColumns(
  mark: Pick<StackMark, "aggregation">,
  ids: number[],
  categories: StackCategory[],
  xColumn: Record<number, datum>,
  categoryColumn: Record<number, datum>,
  measure: Record<number, datum> | undefined
): StackColumn[] {
  const byX = new Map<number, number[]>();
  for (const id of ids) {
    const x = readNumber(xColumn[id]);
    if (x === undefined) continue;
    const list = byX.get(x);
    if (list) list.push(id);
    else byX.set(x, [id]);
  }
  const xs = [...byX.keys()].sort((a, b) => a - b);
  return xs.map((x) => {
    const groups = groupByCategory(categoryColumn, byX.get(x)!);
    const counts = new Map<string, { count: number; rowIds: number[] }>();
    let total = 0;
    for (const category of categories) {
      const rowIds = groups.get(category.key);
      if (!rowIds) continue;
      const count = stackValue(mark, rowIds, measure);
      counts.set(category.key, { count, rowIds });
      total += count;
    }
    return { x, total, counts };
  });
}

/**
 * The wiggle baseline of a streamgraph: at each step the baseline moves so
 * the layers' weighted slopes sum to zero, after Byron and Wattenberg, then
 * the whole stream shifts so its lowest point rests on zero.
 */
export function streamOffsets(
  columns: StackColumn[],
  categories: StackCategory[]
): number[] {
  const height = (column: StackColumn, key: string) =>
    column.counts.get(key)?.count ?? 0;
  const offsets: number[] = [];
  let y = 0;
  for (let j = 0; j < columns.length; j += 1) {
    if (j > 0) {
      const previous = columns[j - 1]!;
      const current = columns[j]!;
      let s1 = 0;
      let s2 = 0;
      categories.forEach((category, i) => {
        const own = height(current, category.key);
        let s3 = (own - height(previous, category.key)) / 2;
        for (let k = 0; k < i; k += 1) {
          const key = categories[k]!.key;
          s3 += height(current, key) - height(previous, key);
        }
        s1 += own;
        s2 += s3 * own;
      });
      if (s1) y -= s2 / s1;
    }
    offsets.push(y);
  }
  const low = Math.min(0, ...offsets);
  return offsets.map((offset) => offset - low);
}

function stackAreaNodes(
  unit: UnitElement,
  mark: StackMark,
  subset: Subset,
  categories: StackCategory[],
  xy: { x: NumericAxis; y: NumericAxis },
  frame: Bounds,
  data: CompositionData
): SceneNode[] {
  const columns = stackColumns(
    mark,
    subset.liveIds,
    categories,
    data.column(xy.x.scale.field),
    data.column(mark.categoryField),
    mark.measureField ? data.column(mark.measureField) : undefined
  );
  // Where each column rests: on zero, centered on the tallest total, or on
  // the wiggle baseline. Normalized stacks always fill from zero.
  const baseline = mark.normalize ? "zero" : (mark.baseline ?? "zero");
  const offsets =
    baseline === "wiggle"
      ? streamOffsets(columns, categories)
      : columns.map((column) =>
          baseline === "center"
            ? ((data.stackMaxTotal?.get(mark.id) ?? column.total) -
                column.total) /
              2
            : 0
        );
  const nodes: SceneNode[] = [];
  const labels: TextNode[] = [];
  const names = categories.map((category) => category.key);
  for (const category of categories) {
    const segments: AreaNode["segments"] = [];
    let run: AreaNode["segments"][number] = [];
    const points: NonNullable<BandDatum["stack"]>["points"] = [];
    const rowIds: number[] = [];
    let best: { x: number; height: number; y: number } | undefined;
    columns.forEach((column, columnIndex) => {
      if (!column.total) {
        if (run.length) segments.push(run);
        run = [];
        return;
      }
      const offset = offsets[columnIndex]!;
      // Cumulative share below this category at this x.
      let below = 0;
      for (const other of categories) {
        if (other.index >= category.index) break;
        below += (column.counts.get(other.key)?.count ?? 0) / column.total;
      }
      const own = column.counts.get(category.key);
      const share = (own?.count ?? 0) / column.total;
      const scale = mark.normalize ? 1 : column.total;
      const y0 = numericPixel(xy.y, offset + below * scale);
      const y1 = numericPixel(xy.y, offset + (below + share) * scale);
      const px = numericPixel(xy.x, column.x);
      run.push({ x: px, y0, y1, rowId: own?.rowIds[0] ?? -1 });
      if (own) {
        pushAll(rowIds, own.rowIds);
        points.push({
          x: column.x,
          count: own.count,
          total: column.total,
          share,
        });
        const height = y0 - y1;
        if (!best || height > best.height)
          best = { x: px, height, y: (y0 + y1) / 2 };
      }
    });
    if (run.length) segments.push(run);
    if (!points.length) continue;
    const fill = mark.colors[category.index % mark.colors.length]!;
    nodes.push({
      type: "area",
      key: `${unit.id}:${subset.key}:${mark.id}:${category.key}`,
      elementId: unit.id,
      instanceKey: subset.key,
      segments,
      fill,
      fillOpacity: 1,
      curve: mark.curve === "smooth" ? "smooth" : undefined,
      band: {
        instanceKey: subset.key,
        markId: mark.id,
        orderField: xy.x.scale.field,
        lowerField: `share below ${category.key}`,
        upperField: category.key,
        rowIds,
        skipped: [],
        segments: segments.length,
        stack: {
          category: category.key,
          categoryField: mark.categoryField,
          aggregation: mark.aggregation,
          measureField: mark.measureField,
          categories: names,
          points,
        },
      },
    });
    // The label sits where the band is thickest, if it has the room.
    if (best && best.height >= mark.labelMinHeight)
      labels.push({
        type: "text",
        key: `${unit.id}:${subset.key}:${mark.id}:${category.key}:label`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: Math.min(Math.max(best.x, frame.x + 4), frame.x + frame.width - 4),
        lines: [{ text: category.key, y: best.y + 3.5 }],
        fontSize: 10,
        fontWeight: 600,
        ...inkOn(fill),
        // Labels near an edge hang inward so they stay inside the frame.
        anchor:
          best.x > frame.x + frame.width * 0.8
            ? "end"
            : best.x < frame.x + frame.width * 0.2
              ? "start"
              : "middle",
      });
  }
  // Labels that hang from the same edge spread apart so none overlap.
  for (const anchor of ["start", "middle", "end"] as const) {
    const group = labels.filter((label) => label.anchor === anchor);
    if (anchor === "middle") {
      nodes.push(...group);
      continue;
    }
    const placed = dodgePositions(
      group.map((label) => label.lines[0]!.y),
      12,
      [frame.y + 8, frame.y + frame.height]
    );
    group.forEach((label, index) =>
      nodes.push({
        ...label,
        lines: [{ ...label.lines[0]!, y: placed[index]! }],
      })
    );
  }
  return nodes;
}

const within = (box: Bounds, [x, y]: readonly [number, number]) =>
  x >= box.x - 0.5 &&
  x <= box.x + box.width + 0.5 &&
  y >= box.y - 0.5 &&
  y <= box.y + box.height + 0.5;

/** True when the axis has a fixed limit, so marks outside it must clip. */
function fixedLimits(axis: NumericAxis) {
  return axis.scale.min !== undefined || axis.scale.max !== undefined;
}

const categoryKey = (value: datum) =>
  value === null || value === undefined || value === ""
    ? MISSING
    : String(value);

/**
 * The categories a mark colors, in label order across every row of the
 * graphic, with their colors: a point mark's color field through its
 * palette, or a stack's categories through its palette. Legends read this.
 */
export function markCategories(
  mark: MarkDefinition,
  data: CompositionData
): { key: string; color: string }[] {
  if (
    (mark.type === "point" || mark.type === "path" || mark.type === "span") &&
    mark.colorField
  ) {
    const column = data.column(mark.colorField);
    const keys = new Set<string>();
    for (const id of data.allIds) {
      const value = column[id];
      if (value === null || value === undefined || value === "") continue;
      keys.add(String(value));
    }
    const palette = mark.colors?.length ? mark.colors : STACK_COLORS;
    return [...keys]
      .sort(compareLabels)
      .map((key, index) => ({ key, color: palette[index % palette.length]! }));
  }
  if (mark.type === "stack")
    return stackCategories(mark, data).map((category) => ({
      key: category.key,
      color: mark.colors[category.index % mark.colors.length]!,
    }));
  if (mark.type === "bar" && mark.categoryField)
    return stackCategories(
      {
        categoryField: mark.categoryField,
        aggregation: mark.aggregation === "sum" ? "sum" : "count",
        measureField: mark.measureField,
        order: mark.order,
      },
      data
    ).map((category) => ({
      key: category.key,
      color: mark.colors[category.index % mark.colors.length]!,
    }));
  if (mark.type === "donut")
    return [...donutOrder(mark, data)]
      .filter(([key]) => key !== "")
      .map(([key, index]) => ({
        key,
        color: mark.colors[index % mark.colors.length]!,
      }));
  if (mark.type === "waffle")
    return stackCategories({ ...mark, aggregation: "count" }, data).map(
      (category) => ({
        key: category.key,
        color: mark.colors[category.index % mark.colors.length]!,
      })
    );
  return [];
}

/** Splits a repeat's rows by a series field; one group when there is none. */
function seriesGroups(
  ids: number[],
  column: Record<number, datum> | undefined
): { series: string | undefined; ids: number[] }[] {
  if (!column) return [{ series: undefined, ids }];
  const groups = new Map<string, number[]>();
  for (const id of ids) {
    const raw = column[id];
    const key =
      raw === null || raw === undefined || raw === "" ? MISSING : String(raw);
    const list = groups.get(key);
    if (list) list.push(id);
    else groups.set(key, [id]);
  }
  return [...groups.entries()]
    .sort((a, b) => compareLabels(a[0], b[0]))
    .map(([series, list]) => ({ series, ids: list }));
}

function pathNodes(
  unit: UnitElement,
  mark: PathMark,
  subset: Subset,
  axes: { x: NumericAxis; y: NumericAxis },
  frame: Bounds,
  data: CompositionData,
  ink: Inks,
  shade?: Shade,
  map?: GeoFrame
): SceneNode[] {
  const xs = data.column(axes.x.scale.field);
  const ys = yColumn(axes.y, mark, subset, data);
  const order = data.column(mark.orderField);
  const clip =
    map || fixedLimits(axes.x) || fixedLimits(axes.y) ? frame : undefined;
  const widthColumn = mark.widthField
    ? data.column(mark.widthField)
    : undefined;
  // The widest value counts every row, so widths hold still while filtering.
  let widest = 0;
  if (widthColumn)
    for (const id of data.allIds)
      widest = Math.max(widest, finiteNumber(widthColumn[id]) ?? 0);
  const widthOf = (id: number) => {
    const value = finiteNumber(widthColumn?.[id]) ?? 0;
    return value > 0 && widest > 0
      ? Math.max(mark.minWidth ?? 0, (mark.strokeWidth * value) / widest)
      : 0;
  };
  const groups = seriesGroups(
    mark.population === "composition" ? data.liveIds : subset.liveIds,
    mark.seriesField ? data.column(mark.seriesField) : undefined
  );
  const colorColumn = mark.colorField
    ? data.column(mark.colorField)
    : undefined;
  const categoryColors = new Map(
    markCategories(mark, data).map((item) => [item.key, item.color])
  );
  const nodes: PathNode[] = [];
  const ends: EndLabel[] = [];
  for (const group of groups) {
    const rows = orderedRows(group.ids, order);
    const segments: PathVertex[][] = [];
    let current: PathVertex[] = [];
    const skipped: number[] = [];
    for (const row of rows) {
      const x = readNumber(xs[row.id]);
      const y = readY(axes.y, ys, row.id);
      if (row.order === undefined || x === undefined || y === undefined) {
        skipped.push(row.id);
        if (current.length) segments.push(current);
        current = [];
        continue;
      }
      const at = map
        ? map.place(x, y)
        : ([numericPixel(axes.x, x), numericPixel(axes.y, y)] as const);
      current.push({
        // A vertex past the map's edge still shapes the line up to the edge.
        x: at?.[0] ?? NaN,
        y: at?.[1] ?? NaN,
        rowId: row.id,
        place: [x, y],
      });
    }
    if (current.length) segments.push(current);
    if (!segments.length) continue;
    const focused = isFocused(mark.focus, group.series, subset.key);
    const first = segments[0]![0]!;
    const category = colorColumn
      ? categoryKey(colorColumn[first.rowId])
      : undefined;
    /** The color a row's field gives, or undefined when it has none. */
    const fieldColor = (rowId: number) =>
      shade?.color(rowId) ??
      (colorColumn
        ? categoryColors.get(categoryKey(colorColumn[rowId]))
        : undefined);
    const muted = mark.mutedStroke ?? MUTED_MARK;
    // Each color's runs draw as one node. A path of one color is one node.
    const pieces = new Map<string, PathVertex[][]>();
    if (mark.colorPer === "row" && focused && !mark.close)
      for (const run of segments)
        for (const [color, piece] of colorRuns(
          run,
          (vertex) => fieldColor(vertex.rowId) ?? mark.stroke
        )) {
          const list = pieces.get(color);
          if (list) list.push(piece);
          else pieces.set(color, [piece]);
        }
    else
      pieces.set(
        !focused ? muted : (fieldColor(first.rowId) ?? mark.stroke),
        segments
      );
    const key =
      group.series === undefined
        ? `${unit.id}:${subset.key}:${mark.id}`
        : `${unit.id}:${subset.key}:${mark.id}:${group.series}`;
    let part = 0;
    for (const [color, runs] of pieces) {
      const ribbon = widthColumn && !mark.close;
      const seen = runs
        .map((run) => run.filter((vertex) => Number.isFinite(vertex.x)))
        .filter((run) => run.length);
      nodes.push({
        type: "path",
        key: part === 0 ? key : `${key}:part-${part}`,
        elementId: unit.id,
        instanceKey: subset.key,
        segments: seen.map((run) =>
          run.map(({ x, y, rowId }) => ({ x, y, rowId }))
        ),
        // A closed path's field colors the shape and leaves its outline.
        stroke: ribbon ? "none" : mark.close && focused ? mark.stroke : color,
        strokeWidth: focused
          ? mark.strokeWidth
          : Math.max(0.75, mark.strokeWidth * 0.75),
        curve: mark.curve === "smooth" && !mark.close ? "smooth" : undefined,
        close: mark.close || undefined,
        fill: ribbon
          ? color
          : mark.close
            ? !focused || fieldColor(first.rowId)
              ? color
              : mark.fill
            : undefined,
        d: ribbon
          ? seen
              .map((run) =>
                ribbonPath(
                  run,
                  run.map((vertex) => widthOf(vertex.rowId))
                )
              )
              .join("")
          : map
            ? mark.close
              ? runs.map((run) => map.ring(run.map((v) => v.place))).join("")
              : map.line(runs.map((run) => run.map((v) => v.place)))
            : undefined,
        opacity: mark.opacity,
        clip,
        path: {
          instanceKey: subset.key,
          markId: mark.id,
          orderField: mark.orderField,
          rowIds:
            pieces.size === 1
              ? rows.map((row) => row.id)
              : [
                  ...new Set(
                    runs.flatMap((run) => run.map((vertex) => vertex.rowId))
                  ),
                ],
          skipped,
          segments: runs.length,
          series: group.series,
          focused,
          category:
            pieces.size > 1 && colorColumn
              ? categoryKey(colorColumn[runs[0]![0]!.rowId])
              : category,
        },
      });
      part += 1;
    }
    // End labels name the series, or the repeat when there is none, or
    // the unit itself when it is not repeated.
    const labels = mark.labels ?? "none";
    if (labels === "none") continue;
    const name = group.series ?? (subset.label || unit.name);
    const value = (vertex: { rowId: number }) => {
      if (!mark.labelValue) return "";
      const y = readY(axes.y, ys, vertex.rowId);
      return y === undefined ? "" : tickFormat.format(y);
    };
    const lastRun = segments[segments.length - 1]!;
    const last = lastRun[lastRun.length - 1]!;
    if ((labels === "start" || labels === "both") && Number.isFinite(first.x))
      ends.push({
        key: `${key}:label:start`,
        side: "start",
        x: first.x - 6,
        y: first.y,
        text: [value(first), name].filter(Boolean).join("  "),
        focused,
      });
    if ((labels === "end" || labels === "both") && Number.isFinite(last.x))
      ends.push({
        key: `${key}:label:end`,
        side: "end",
        x: last.x + 6,
        y: last.y,
        text: [value(last), name].filter(Boolean).join("  "),
        focused,
      });
  }
  // Focused series draw last, so they sit over the muted ones.
  return [
    ...nodes.filter((node) => !node.path.focused),
    ...nodes.filter((node) => node.path.focused),
    ...endLabelNodes(unit, subset, ends, frame, ink),
  ];
}

/** One vertex of a path: its pixels, or NaN off a map's edge, and its values. */
interface PathVertex {
  x: number;
  y: number;
  rowId: number;
  place: [number, number];
}

/**
 * Cuts a run where its color changes. A stretch takes the color of the vertex
 * it starts from, and neighbors share a vertex so the line has no gap.
 */
function colorRuns(
  run: PathVertex[],
  colorOf: (vertex: PathVertex) => string
): [string, PathVertex[]][] {
  const pieces: [string, PathVertex[]][] = [];
  let start = 0;
  let color = colorOf(run[0]!);
  for (let index = 1; index < run.length - 1; index += 1) {
    const next = colorOf(run[index]!);
    if (next === color) continue;
    pieces.push([color, run.slice(start, index + 1)]);
    start = index;
    color = next;
  }
  pieces.push([color, run.slice(start)]);
  return pieces;
}

interface EndLabel {
  key: string;
  side: "start" | "end";
  x: number;
  y: number;
  text: string;
  focused: boolean;
}

/**
 * Lays each side's end labels out so none overlap: they keep their order
 * down the frame and move the least that separates them, overflowing the
 * frame when the stack is taller than it.
 */
function endLabelNodes(
  unit: UnitElement,
  subset: Subset,
  ends: EndLabel[],
  frame: Bounds,
  ink: Inks
): SceneNode[] {
  const fontSize = 10;
  const spacing = Math.round(fontSize * 1.15);
  const nodes: SceneNode[] = [];
  for (const side of ["start", "end"] as const) {
    const labels = ends.filter((label) => label.side === side);
    if (!labels.length) continue;
    const placed = dodgePositions(
      labels.map((label) => label.y),
      spacing,
      [frame.y + fontSize / 2, frame.y + frame.height]
    );
    labels.forEach((label, index) =>
      nodes.push({
        type: "text",
        key: label.key,
        elementId: unit.id,
        instanceKey: subset.key,
        x: label.x,
        lines: [{ text: label.text, y: placed[index]! + fontSize * 0.35 }],
        fontSize,
        fontWeight: 400,
        fill: label.focused ? ink.strong : ink.text,
        anchor: side === "start" ? "end" : "start",
      })
    );
  }
  return nodes;
}

/**
 * One bar per row from its start to its end along x, filling the frame's
 * height. Rows without a readable start are left out; rows without an end
 * run to the frame's edge when the mark allows open ends.
 */
function spanNodes(
  unit: UnitElement,
  mark: SpanMark,
  subset: Subset,
  axes: { x: NumericAxis; y: NumericAxis },
  frame: Bounds,
  data: CompositionData
): SceneNode[] {
  const starts = data.column(mark.startField);
  const ends = data.column(mark.endField);
  const labels = mark.labelField ? data.column(mark.labelField) : undefined;
  const colorColumn = mark.colorField
    ? data.column(mark.colorField)
    : undefined;
  const categoryColors = new Map(
    markCategories(mark, data).map((item) => [item.key, item.color])
  );
  const nodes: SceneNode[] = [];
  const y = frame.y + mark.inset;
  const height = Math.max(1, frame.height - mark.inset * 2);
  for (const id of subset.liveIds) {
    const start = readNumber(starts[id]);
    if (start === undefined) continue;
    const end = readNumber(ends[id]);
    if (end === undefined && !mark.openEnd) continue;
    const x0 = numericPixel(axes.x, start);
    const x1 = end === undefined ? axes.x.range[1] : numericPixel(axes.x, end);
    const left = Math.min(x0, x1);
    const width = Math.max(0.5, Math.abs(x1 - x0));
    const category = colorColumn ? categoryKey(colorColumn[id]) : undefined;
    const fill =
      category !== undefined
        ? (categoryColors.get(category) ?? mark.fill)
        : mark.fill;
    const raw = labels?.[id];
    const label = raw === null || raw === undefined ? "" : String(raw).trim();
    const key = `${unit.id}:${subset.key}:${mark.id}:${id}`;
    nodes.push({
      type: "rect",
      key,
      elementId: unit.id,
      instanceKey: subset.key,
      x: left,
      y,
      width,
      height,
      fill,
      clip: frame,
      glyph: {
        instanceKey: subset.key,
        markId: mark.id,
        bin: { key: label || String(id), label: label || `Row ${id}` },
        value: (end ?? axes.x.domain[1]) - start,
        rowIds: [id],
        span: {
          startField: mark.startField,
          endField: mark.endField,
          start,
          end,
          open: end === undefined,
          category,
        },
      },
    });
    if (label && mark.labelMinWidth > 0 && width >= mark.labelMinWidth)
      nodes.push({
        type: "text",
        key: `${key}:label`,
        elementId: unit.id,
        instanceKey: subset.key,
        x: left + 4,
        lines: [{ text: label, y: y + height / 2 + 3.5 }],
        fontSize: Math.min(10, Math.max(7, height - 4)),
        fontWeight: 500,
        fill: "#ffffff",
        anchor: "start",
        clip: { x: left, y, width: Math.max(0, width - 4), height },
      });
  }
  return nodes;
}

function bandNodes(
  unit: UnitElement,
  mark: BandMark,
  subset: Subset,
  axes: { x: NumericAxis; y: NumericAxis },
  frame: Bounds,
  data: CompositionData
): SceneNode[] {
  const xs = data.column(axes.x.scale.field);
  const lowers = data.column(mark.lowerField);
  const uppers = data.column(mark.upperField);
  const rows = orderedRows(subset.liveIds, data.column(mark.orderField));
  const segments: AreaNode["segments"] = [];
  let current: AreaNode["segments"][number] = [];
  const skipped: number[] = [];
  for (const row of rows) {
    const x = readNumber(xs[row.id]);
    const lower = finiteNumber(lowers[row.id]);
    const upper = finiteNumber(uppers[row.id]);
    if (
      row.order === undefined ||
      x === undefined ||
      lower === undefined ||
      upper === undefined
    ) {
      skipped.push(row.id);
      if (current.length) segments.push(current);
      current = [];
      continue;
    }
    current.push({
      x: numericPixel(axes.x, x),
      y0: numericPixel(axes.y, Math.min(lower, upper)),
      y1: numericPixel(axes.y, Math.max(lower, upper)),
      rowId: row.id,
    });
  }
  if (current.length) segments.push(current);
  if (!segments.length) return [];
  const clip = fixedLimits(axes.x) || fixedLimits(axes.y) ? frame : undefined;
  return [
    {
      type: "area",
      key: `${unit.id}:${subset.key}:${mark.id}`,
      elementId: unit.id,
      instanceKey: subset.key,
      segments,
      fill: mark.fill,
      fillOpacity: mark.opacity,
      clip,
      band: {
        instanceKey: subset.key,
        markId: mark.id,
        orderField: mark.orderField,
        lowerField: mark.lowerField,
        upperField: mark.upperField,
        rowIds: rows.map((row) => row.id),
        skipped,
        segments: segments.length,
      },
    },
  ];
}

function pointNodes(
  unit: UnitElement,
  mark: PointMark,
  subset: Subset,
  axes: { x: NumericAxis; y: NumericAxis },
  frame: Bounds,
  data: CompositionData,
  ink: Inks,
  shade?: Shade,
  map?: GeoFrame
): SceneNode[] {
  const xs = data.column(axes.x.scale.field);
  const ys = yColumn(axes.y, mark, subset, data);
  const labels = mark.labelField ? data.column(mark.labelField) : undefined;
  const order = mark.orderField ? data.column(mark.orderField) : undefined;
  const colorColumn = mark.colorField
    ? data.column(mark.colorField)
    : undefined;
  const sizes = mark.sizeField ? data.column(mark.sizeField) : undefined;
  // The largest size across the graphic takes the full radius; area scales.
  let sizeMax = 0;
  if (sizes)
    for (const id of data.allIds)
      sizeMax = Math.max(sizeMax, finiteNumber(sizes[id]) ?? 0);
  const radiusOf = (id: number) => {
    if (!sizes || sizeMax <= 0) return mark.radius;
    const value = finiteNumber(sizes[id]) ?? 0;
    return Math.max(
      mark.minRadius ?? 1,
      mark.radius * Math.sqrt(Math.max(0, value) / sizeMax)
    );
  };
  const wanted = mark.labelValues
    ? new Set(
        mark.labelValues
          .split(",")
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean)
      )
    : undefined;
  const categoryColors = new Map(
    markCategories(mark, data).map((item) => [item.key, item.color])
  );
  // On a map a dot at the edge stays whole, and one past it is left out.
  const clip =
    (map && mark.raster) || fixedLimits(axes.x) || fixedLimits(axes.y)
      ? frame
      : undefined;
  const middle = axes.y.scale.id === MIDDLE_SCALE.id;
  // A cell takes the space one step of each scale does.
  const cell =
    mark.shape === "cell" && !map && !middle
      ? {
          width: stepPixels(axes.x, xs, data.allIds) ?? mark.radius * 2,
          height: stepPixels(axes.y, ys, data.allIds) ?? mark.radius * 2,
        }
      : undefined;
  const shadeColumn =
    shade && mark.valueField ? data.column(mark.valueField) : undefined;
  const nodes: SceneNode[] = [];
  let drawn = 0;
  // `show` picks within each series, so every country keeps its last point.
  const groups = seriesGroups(
    mark.population === "composition" ? data.liveIds : subset.liveIds,
    mark.seriesField ? data.column(mark.seriesField) : undefined
  );
  const shown = groups.flatMap((group) =>
    pickShown(
      orderedRows(group.ids, order),
      mark.show ?? "all",
      xs,
      ys,
      axes.y.scale.id === MIDDLE_SCALE.id
    ).map((row) => ({ row, series: group.series }))
  );
  // Focused points draw last, over the muted ones.
  shown.sort(
    (a, b) =>
      Number(isFocused(mark.focus, a.series, subset.key)) -
      Number(isFocused(mark.focus, b.series, subset.key))
  );
  const glyphOf = (id: number, label: string, series?: string): GlyphDatum => {
    const x = readNumber(xs[id])!;
    const y = middle ? x : readY(axes.y, ys, id)!;
    const shadeValue = shadeColumn && readNumber(shadeColumn[id]);
    return {
      instanceKey: subset.key,
      markId: mark.id,
      bin: { key: label, label },
      value: y,
      rowIds: [id],
      point: {
        x,
        y,
        xField: axes.x.scale.field,
        yField: middle
          ? axes.x.scale.field
          : isRankScale(axes.y.scale)
            ? `rank by ${mark.rank === "asc" ? "smallest" : "largest"} ${axes.y.scale.name}`
            : axes.y.scale.field,
        series,
        category: colorColumn ? categoryKey(colorColumn[id]) : undefined,
        shade:
          shadeValue === undefined
            ? undefined
            : { field: mark.valueField!, value: shadeValue },
      },
    };
  };
  const layer =
    mark.raster && mark.spread !== "swarm"
      ? rasterLayer(shown.length)
      : undefined;
  for (const { row, series } of shown) {
    const focused = isFocused(mark.focus, series, subset.key);
    const x = readNumber(xs[row.id]);
    const y = readY(axes.y, ys, row.id);
    if (x === undefined || y === undefined) continue;
    const at = map
      ? map.place(x, y)
      : ([numericPixel(axes.x, x), numericPixel(axes.y, y)] as const);
    if (!at || (map && !mark.raster && !within(frame, at))) continue;
    const [cx, cy] = at;
    const r = radiusOf(row.id);
    const key = `${unit.id}:${subset.key}:${mark.id}:${row.id}`;
    const fill = !focused
      ? (mark.mutedFill ?? MUTED_MARK)
      : (shade?.color(row.id) ??
        (colorColumn
          ? (categoryColors.get(categoryKey(colorColumn[row.id])) ?? mark.fill)
          : mark.fill));
    const base = {
      elementId: unit.id,
      instanceKey: subset.key,
      opacity: mark.opacity,
    };
    const across = mark.drop === "left" || mark.drop === "right";
    // A point past the frame's sides has no line; one past an end starts there.
    if (mark.drop && within(frame, across ? [frame.x, cy] : [cx, frame.y]))
      nodes.push({
        ...base,
        type: "line",
        key: `${key}:drop`,
        glyph: glyphOf(row.id, row.label, series),
        x1: Math.max(frame.x, Math.min(frame.x + frame.width, cx)),
        y1: Math.max(frame.y, Math.min(frame.y + frame.height, cy)),
        x2:
          mark.drop === "left"
            ? frame.x
            : mark.drop === "right"
              ? frame.x + frame.width
              : cx,
        y2:
          mark.drop === "top"
            ? frame.y
            : mark.drop === "bottom"
              ? frame.y + frame.height
              : cy,
        stroke: fill,
        strokeWidth: mark.dropWidth ?? 1,
      });
    if (layer) layer.add(cx, cy, r, fill, row.id);
    else if (cell)
      nodes.push({
        ...base,
        type: "rect",
        key,
        // Half a pixel more each way, so neighbors leave no seam.
        x: cx - cell.width / 2 - 0.25,
        y: cy - cell.height / 2 - 0.25,
        width: cell.width + 0.5,
        height: cell.height + 0.5,
        fill,
        clip,
        glyph: glyphOf(row.id, row.label, series),
      });
    // A radius of zero leaves only the label or the drop line.
    else if (r > 0)
      nodes.push({
        ...base,
        type: "circle",
        key,
        cx,
        cy,
        r,
        fill,
        clip,
        glyph: glyphOf(row.id, row.label, series),
      });
    // Labels follow focused points only, so a muted field stays quiet.
    if (
      labels &&
      focused &&
      mark.labelEvery > 0 &&
      drawn % mark.labelEvery === 0
    ) {
      const raw = labels[row.id];
      const text = raw === null || raw === undefined ? "" : String(raw).trim();
      // Listed values label; everything else stays quiet.
      if (text && (!wanted || wanted.has(text.toLowerCase())))
        nodes.push({
          type: "text",
          key: `${key}:label`,
          elementId: unit.id,
          instanceKey: subset.key,
          glyph: glyphOf(row.id, row.label, series),
          x: cx + r + 3 + (mark.labelDx ?? 0),
          lines: [{ text, y: cy - r - 1 + (mark.labelDy ?? 0) }],
          fontSize: mark.labelSize ?? 10,
          fontWeight: 400,
          italic: mark.labelItalic || undefined,
          rotate: mark.labelRotate || undefined,
          fill: mark.labelColor ?? ink.text,
          anchor: "start",
          // A paper outline keeps the label legible where it crosses a path.
          halo: mark.labelHalo === false ? undefined : ink.paper,
        });
    }
    drawn += 1;
  }
  if (layer) {
    const labelOf = (id: number) => orderedRows([id], order)[0]!.label;
    const seriesColumn = mark.seriesField
      ? data.column(mark.seriesField)
      : undefined;
    nodes.unshift({
      type: "raster",
      key: `${unit.id}:${subset.key}:${mark.id}`,
      elementId: unit.id,
      instanceKey: subset.key,
      clip,
      frame,
      ...layer.arrays(),
      cell,
      itemOpacity: mark.opacity ?? 1,
      blend: mark.blend,
      glow: mark.glow ?? 0,
      glyphOf: (id) =>
        glyphOf(
          id,
          labelOf(id),
          seriesColumn ? categoryKey(seriesColumn[id]) : undefined
        ),
    });
  }
  // A swarm pushes each dot off the middle line just far enough to clear
  // its neighbors; its label follows.
  if (mark.spread === "swarm" && axes.y.scale.id === MIDDLE_SCALE.id) {
    const circles = nodes.filter(
      (node): node is CircleNode => node.type === "circle"
    );
    const largest = circles.reduce((most, node) => Math.max(most, node.r), 0);
    const offsets = swarmOffsets(
      circles.map((node) => node.cx),
      circles.map((node) => node.r),
      Math.max(0, frame.height / 2 - largest)
    );
    const shift = new Map(
      circles.map((node, index) => [node.key, offsets[index]!])
    );
    for (const node of nodes) {
      if (node.type === "circle") node.cy += shift.get(node.key) ?? 0;
      else if (node.type === "line") {
        const dy = shift.get(node.key.slice(0, -":drop".length)) ?? 0;
        node.y1 += dy;
        // A line to the side stays level; one to an edge still ends there.
        if (mark.drop === "left" || mark.drop === "right") node.y2 += dy;
      } else if (node.type === "text" && node.key.endsWith(":label")) {
        const dy = shift.get(node.key.slice(0, -":label".length));
        if (dy)
          node.lines = node.lines.map((line) => ({ ...line, y: line.y + dy }));
      }
    }
  }
  return nodes;
}

/** The pixels one step of a scale takes: the usual gap between a field's values. */
function stepPixels(
  axis: NumericAxis,
  column: Record<number, datum>,
  ids: number[]
): number | undefined {
  const values = new Set<number>();
  for (const id of ids) {
    const value = readNumber(column[id]);
    if (value !== undefined) values.add(value);
  }
  const sorted = [...values].sort((a, b) => a - b);
  const gaps = sorted
    .slice(1)
    .map((value, index) =>
      Math.abs(numericPixel(axis, value) - numericPixel(axis, sorted[index]!))
    )
    .sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/** Collects points into the arrays a raster draws from. */
function rasterLayer(capacity: number) {
  const x = new Float32Array(capacity);
  const y = new Float32Array(capacity);
  const size = new Float32Array(capacity);
  const color = new Uint32Array(capacity);
  const rowIds = new Int32Array(capacity);
  const palette: string[] = [];
  const known = new Map<string, number>();
  let count = 0;
  let maxSize = 0;
  return {
    add(cx: number, cy: number, r: number, fill: string, rowId: number) {
      let index = known.get(fill);
      if (index === undefined) {
        const shown = coarseColor(fill);
        index = known.get(shown) ?? palette.push(shown) - 1;
        known.set(shown, index);
        known.set(fill, index);
      }
      x[count] = cx;
      y[count] = cy;
      size[count] = r;
      color[count] = index;
      rowIds[count] = rowId;
      maxSize = Math.max(maxSize, r);
      count += 1;
    },
    /** Only the filled part, since rows with no place take no item. */
    arrays: () => ({
      x: x.subarray(0, count),
      y: y.subarray(0, count),
      size: size.subarray(0, count),
      color: color.subarray(0, count),
      rowIds: rowIds.subarray(0, count),
      palette,
      count,
      maxSize,
    }),
  };
}

/** Rounds a blended color a little, so a smooth ramp needs few distinct ones. */
function coarseColor(color: string) {
  const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
  if (!parts) return color;
  return `rgb(${parts
    .slice(1)
    .map((part) => Math.min(255, Math.round(Number(part) / 3) * 3))
    .join(", ")})`;
}

/**
 * The rows a point mark draws: every row with both coordinates, or only the
 * first or last in order, or the lowest or highest by y. Ties on y keep the
 * earliest row.
 */
function pickShown(
  rows: ReturnType<typeof orderedRows>,
  show: NonNullable<PointMark["show"]>,
  xs: Record<number, datum>,
  ys: Record<number, datum>,
  middle = false
) {
  const drawable = rows.filter(
    (row) =>
      readNumber(xs[row.id]) !== undefined &&
      (middle || readNumber(ys[row.id]) !== undefined)
  );
  if (show === "all" || !drawable.length) return drawable;
  if (show === "first") return [drawable[0]!];
  if (show === "last") return [drawable[drawable.length - 1]!];
  let picked = drawable[0]!;
  for (const row of drawable) {
    // On a dot row, low and high read along x instead.
    const y = (middle ? readNumber(xs[row.id]) : readNumber(ys[row.id]))!;
    const best = (
      middle ? readNumber(xs[picked.id]) : readNumber(ys[picked.id])
    )!;
    if (show === "max" ? y > best : y < best) picked = row;
  }
  return [picked];
}

/** The relative luminance of a hex or rgb() color, from 0 for black to 1 for white. */
function luminance(color: string): number | undefined {
  const text = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)?.[1];
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(text);
  let channels: number[];
  if (hex) {
    const full =
      hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    channels = [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
  } else if (rgb) {
    channels = [rgb[1], rgb[2], rgb[3]].map(Number);
  } else return undefined;
  const [r, g, b] = channels.map((value) => {
    const channel = value / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** The inks a unit's own text and rules draw in. */
interface Inks extends AxisInk {
  strong: string;
  /** What outlines a label where it crosses a mark. */
  paper: string;
}

/** Default inks for text and rules over an artboard: light ones when it is dark. */
export function inksOn(background: string): Inks {
  const light = luminance(background);
  return light !== undefined && light < 0.18
    ? {
        strong: LIGHT_INK,
        text: LIGHT_MUTED_INK,
        grid: "#33383f",
        paper: background,
      }
    : { strong: INK, text: MUTED_INK, grid: GRID, paper: PAPER };
}

/**
 * Text color for a label drawn on a fill: dark ink or white, whichever
 * contrasts more. A fill that is not a hex color keeps ink on a white halo.
 */
export function inkOn(fill: string): { fill: string; halo?: string } {
  const light = luminance(fill);
  if (light === undefined) return { fill: INK, halo: "#ffffff" };
  const ink = luminance(INK)!;
  const onInk = (light + 0.05) / (ink + 0.05);
  const onWhite = 1.05 / (light + 0.05);
  return { fill: onInk >= onWhite ? INK : "#ffffff" };
}

/** A value scale's spacing. Square root and log read values below zero as zero. */
function scaleTransform(scale: ValueScale): (value: number) => number {
  if (scale.transform === "sqrt")
    return (value) => Math.sqrt(Math.max(0, value));
  if (scale.transform === "log")
    return (value) => Math.log1p(Math.max(0, value));
  return (value) => value;
}

/** Maps a value to 0–1 along a value scale, from its low end to this maximum. */
export function valueShare(scale: ValueScale, value: number, max: number) {
  const min = scale.center === undefined ? (scale.min ?? 0) : 0;
  if (max <= min || value <= min) return 0;
  const read = scaleTransform(scale);
  return Math.min(1, (read(value) - read(min)) / (read(max) - read(min)));
}

/** The class a value falls in, from zero; an edge belongs to the class above. */
export function classIndex(breaks: number[], value: number) {
  let index = 0;
  while (index < breaks.length && value >= breaks[index]!) index += 1;
  return index;
}

function classColor(scale: ValueScale, value: number) {
  return scale.colors[classIndex(scale.breaks!, value)]!;
}

/** A value's color on a scale that does not diverge: its class, or its place on the ramp. */
export function rampColor(scale: ValueScale, value: number, max: number) {
  return scale.breaks
    ? classColor(scale, value)
    : valueColor(scale, valueShare(scale, magnitude(scale, value), max));
}

/** How far a value reaches along its scale: its size, or itself from a set low end. */
function magnitude(scale: ValueScale, value: number) {
  return scale.min === undefined ? Math.abs(value) : value;
}

/** Each scale's ramp, built once: a dense mark asks for a color per row. */
const ramps = new WeakMap<ValueScale, (share: number) => string>();

export function valueColor(scale: ValueScale, share: number) {
  const stops =
    scale.stops && scale.stops.length === scale.colors.length
      ? scale.stops
      : scale.colors.map((_, index) =>
          scale.colors.length > 1 ? index / (scale.colors.length - 1) : 0
        );
  // Even the smallest value stays visible against the paper on a plain ramp;
  // a ramp with placed stops or a set low end maps shares exactly.
  const exact = scale.stops || scale.min !== undefined;
  const position = exact ? share : 0.1 + 0.9 * share;
  let ramp = ramps.get(scale);
  if (!ramp) {
    ramp = scaleLinear<string>().domain(stops).range(scale.colors).clamp(true);
    ramps.set(scale, ramp);
  }
  return ramp(position);
}

function glyphNodes(
  unit: UnitElement,
  mark: StripMark,
  scale: ValueScale,
  frame: Bounds,
  bins: PositionBin[],
  glyphs: GlyphDatum[],
  max: number
): SceneNode[] {
  if (!bins.length) return [];
  const band = frame.width / bins.length;
  const index = new Map(bins.map((bin, position) => [bin.key, position]));
  const inset = Math.min(mark.inset, band * 0.5);
  return glyphs.flatMap((glyph): SceneNode[] => {
    const position = index.get(glyph.bin.key);
    if (position === undefined) return [];
    // A diverging scale reads the sign; other scales read the magnitude.
    const share = glyph.missing
      ? 0
      : valueShare(scale, magnitude(scale, glyph.value), max);
    const left = frame.x + position * band;
    const fill = glyph.missing
      ? (mark.missing ?? mark.fill)
      : mark.encoding === "color"
        ? scale.center
          ? valueColorSigned(scale, glyph.value, max)
          : rampColor(scale, glyph.value, max)
        : mark.fill;
    // A missing cell draws as a full, neutral cell whatever the encoding.
    const encoding = glyph.missing ? "color" : mark.encoding;
    const key = `${unit.id}:${glyph.instanceKey}:${mark.id}:${glyph.bin.key}`;
    const base = {
      key,
      elementId: unit.id,
      instanceKey: glyph.instanceKey,
      glyph,
      fill,
    };
    const width = Math.max(0.5, band - inset);
    if (mark.shape === "rect") {
      if (encoding === "height") {
        const height = frame.height * share;
        return [
          {
            ...base,
            type: "rect",
            x: left + inset / 2,
            y: frame.y + frame.height - height,
            width,
            height,
          },
        ];
      }
      if (encoding === "size") {
        const side = Math.min(width, frame.height) * share;
        return [
          {
            ...base,
            type: "rect",
            x: left + band / 2 - side / 2,
            y: frame.y + frame.height / 2 - side / 2,
            width: side,
            height: side,
          },
        ];
      }
      const cell: RectNode = {
        ...base,
        type: "rect",
        x: left + inset / 2,
        y: frame.y,
        width,
        height: frame.height,
      };
      const text = !mark.valueLabels
        ? undefined
        : glyph.missing
          ? mark.missingLabel
          : cellFormat.format(glyph.value);
      if (!text) return [cell];
      const size = Math.max(8, Math.min(14, Math.round(frame.height * 0.45)));
      return [
        cell,
        {
          type: "text",
          key: `${key}:value`,
          elementId: unit.id,
          instanceKey: glyph.instanceKey,
          x: left + band / 2,
          lines: [{ text, y: frame.y + frame.height / 2 + size * 0.35 }],
          fontSize: size,
          fontWeight: 500,
          ...inkOn(fill),
          anchor: "middle",
        },
      ];
    }
    const radius = Math.max(0.5, Math.min(width, frame.height) / 2);
    const cx = left + band / 2;
    if (encoding === "height") {
      const r = Math.max(1.5, Math.min(radius, 4));
      return [
        {
          ...base,
          type: "circle",
          cx,
          cy: frame.y + frame.height - r - (frame.height - 2 * r) * share,
          r,
        },
      ];
    }
    return [
      {
        ...base,
        type: "circle",
        cx,
        cy: frame.y + frame.height / 2,
        r: encoding === "size" ? radius * share : radius,
      },
    ];
  });
}

const cellFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Labels along a frame's bottom, thinned so they do not collide. */
function axisNodes(
  unit: UnitElement,
  instanceKey: string,
  scale: PositionScale,
  bins: PositionBin[],
  frame: Bounds,
  fill: string
): SceneNode[] {
  if (!bins.length) return [];
  const band = frame.width / bins.length;
  const y = frame.y + frame.height + 12;
  const label = (
    text: string,
    x: number,
    key: string,
    anchor: "start" | "middle" = "start"
  ): SceneNode => ({
    type: "text",
    key: `${unit.id}:${instanceKey}:axis:${key}`,
    elementId: unit.id,
    x,
    lines: [{ text, y }],
    fontSize: 10,
    fontWeight: 400,
    fill,
    anchor,
  });
  // Months across years label each January with its year.
  if (scale.interval === "month" && bins.length > 12) {
    return bins.flatMap((bin, index) =>
      bin.label.startsWith("Jan ") || index === 0
        ? [label(bin.label.slice(4), frame.x + index * band, bin.key)]
        : []
    );
  }
  const step = Math.max(1, Math.ceil(56 / band));
  // When every band has room for its label, it centers under its cell;
  // thinned labels mark where their band starts.
  if (step === 1)
    return bins.map((bin, index) =>
      label(bin.label, frame.x + (index + 0.5) * band, bin.key, "middle")
    );
  return bins.flatMap((bin, index) =>
    index % step === 0
      ? [label(bin.label, frame.x + index * band, bin.key)]
      : []
  );
}
