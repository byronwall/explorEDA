import type { Filter } from "@/types/FilterTypes";

/**
 * A composition is a report graphic built on a fixed-size artboard from
 * primitives: text, repeated chart units, and annotations. The definition is
 * plain data, so it saves with the chart and resolves the same way for
 * viewing and output.
 */
export interface CompositionDefinition {
  artboard: CompositionArtboard;
  elements: CompositionElement[];
  /** Named scales that chart units reference, shared across their repeats. */
  scales: CompositionScale[];
  /** Values computed from the data for labels, text, and guides. */
  calculations: CompositionCalculation[];
  /** Saved exceptions for single repeats, kept apart from their template. */
  overrides: InstanceOverride[];
}

/**
 * Visual changes to one repeat of a chart unit. It is keyed by the subset
 * value, not by position, so reordering keeps it on the same repeat. Data
 * bindings, calculations, and scales always come from the template.
 */
export interface InstanceOverride {
  unitId: string;
  instanceKey: string;
  /** A nudge from the automatic layout, in artboard pixels. */
  dx: number;
  dy: number;
  /** Replaces the high end of a color ramp, or the fill of other marks. */
  accent?: string;
  /** Fades the repeat's marks, from 0.1 to 1. */
  opacity?: number;
  /** Bold the repeat's label. */
  emphasize?: boolean;
}

export function findOverride(
  definition: CompositionDefinition,
  unitId: string,
  instanceKey: string
) {
  return definition.overrides.find(
    (item) => item.unitId === unitId && item.instanceKey === instanceKey
  );
}

/** True when an override changes nothing, so it can be dropped. */
export function isEmptyOverride(override: InstanceOverride) {
  return (
    !override.dx &&
    !override.dy &&
    override.accent === undefined &&
    override.opacity === undefined &&
    !override.emphasize
  );
}

export interface CompositionArtboard {
  width: number;
  height: number;
  /** The paper color. Report graphics keep it in either app theme. */
  background: string;
  /** The type family for the whole graphic: a named stack or a CSS family. */
  font?: string;
}

/** How a line of text is set, beyond its size, weight, and color. */
export interface TextStyle {
  /** A named stack or a CSS family; the artboard's unless set. */
  font?: string;
  italic?: boolean;
  /** Extra space between letters, in artboard pixels. */
  tracking?: number;
  /** Text sits from its x, around it, or before it. Page text aligns in its width. */
  align?: TextAlign;
}

export type TextAlign = "start" | "middle" | "end";

/**
 * Picks rows by one field's values, such as the stations in a table that
 * also holds trips. It chooses what draws; it is not a filter, so a shared
 * scale still spans every row.
 */
export interface RowTest {
  field: string;
  /** Kept values, separated by commas. */
  values: string;
}

export type CompositionElement =
  | TextElement
  | UnitElement
  | GuideElement
  | AnnotationElement
  | LegendElement;

/**
 * A key for a mark's categories: the colors of a point mark's color field,
 * a stack's categories, or a summary's change ramp ends. Entries sit in a
 * row or a column from the element's position.
 */
export interface LegendElement extends ElementBase {
  kind: "legend";
  unitId: string;
  markId: string;
  /** A value scale to key instead of a mark's categories: its ramp with the drawn extent's ends. */
  scaleId?: string;
  direction: "row" | "column";
  fontSize: number;
  color: string;
  /**
   * A row wraps to the next line past this width; the artboard's edge unless
   * set. A value scale's swatches share this width between them.
   */
  width?: number;
  /**
   * Text for a value scale's key, in order: one per swatch for classes and
   * placed stops, or spread evenly along a ramp. An empty entry leaves its
   * place bare.
   */
  labels?: string[];
  /**
   * A key of chosen marks instead of categories or a ramp: each entry draws
   * a mark's glyph, such as a band's fill or a muted path, beside its label.
   */
  items?: LegendItem[];
}

/** One entry of a key legend: a mark's glyph and what it stands for. */
export interface LegendItem {
  markId: string;
  label: string;
  /**
   * The part of the mark to show: its own color, its muted series, a
   * summary's quartile band or median, or a strip's missing cell.
   */
  part?: LegendPart;
}

export type LegendPart = "main" | "muted" | "band" | "median" | "missing";

interface ElementBase {
  id: string;
  /** The layer name the inspector lists. */
  name: string;
  /** Top-left corner on the artboard, in artboard pixels. */
  x: number;
  y: number;
}

export type TextRole = "title" | "subtitle" | "note";

export interface TextElement extends ElementBase, TextStyle {
  kind: "text";
  role: TextRole;
  text: string;
  /** Lines wrap at this width. */
  width: number;
  fontSize: number;
  fontWeight: 400 | 600 | 700;
  color: string;
}

export type TimeInterval = "day" | "week" | "month" | "year";

/**
 * Places a field along a frame. A date field bins by its interval; any other
 * field gets one band per distinct value.
 */
export interface PositionScale {
  id: string;
  kind: "position";
  name: string;
  field: string;
  interval?: TimeInterval;
  /** Shared: every repeat uses one domain. Per unit: each fits its own rows. */
  domain: ScaleDomain;
}

/** Maps a mark's aggregated value to color, size, or height. */
export interface ValueScale {
  id: string;
  kind: "value";
  name: string;
  domain: ScaleDomain;
  transform: "linear" | "sqrt" | "log";
  /**
   * The color ramp, low to high. Two colors blend end to end; more colors
   * blend through each stop, evenly spaced unless `stops` places them.
   */
  colors: string[];
  /** Where each color sits along the ramp, from 0 to 1, in the same order. */
  stops?: number[];
  /**
   * A middle color makes the scale diverge around zero: negative values run
   * from this color toward the low end, positive values toward the high
   * end, each by their share of the largest absolute value.
   */
  center?: string;
  /**
   * A fixed end for the ramp, in the value's units: magnitudes past it take
   * the end color, so one extreme value does not wash out the rest.
   */
  max?: number;
  /**
   * A fixed start for the ramp, in the value's units: values at or below it
   * take the first color. Zero, or a shaded field's lowest value, unless set.
   */
  min?: number;
  /**
   * Class edges in the value's units, ascending. Each value takes the flat
   * color of its class; an edge belongs to the class above it. `colors`
   * holds one more entry than this.
   */
  breaks?: number[];
  /**
   * Fit this extent to the rows the filters leave. Absent, it reads every
   * row, so filtering keeps lengths and colors on one scale.
   */
  fit?: "filtered";
}

/**
 * Maps a numeric field along a frame's width or height. Point and path marks
 * bind one numeric scale to x and one to y, so a circle and a path vertex for
 * the same row always land on the same spot.
 */
export interface NumericScale {
  id: string;
  kind: "numeric";
  name: string;
  field: string;
  /** Shared: every repeat uses one extent. Per unit: each fits its own rows. */
  domain: ScaleDomain;
  /** Extend the extent to include zero. */
  zero: boolean;
  /** Round the extent out to tidy tick values. */
  nice: boolean;
  /** Fixed limits replace the data's extent when set. */
  min?: number;
  max?: number;
  /** Log spacing for values that span orders of magnitude; linear unless set. */
  transform?: "linear" | "log";
  /** Which ticks to label: tidy steps, only the two ends, or none. */
  ticks?: NumericTicks;
  /** Run the other way: x from right to left, or y from the top down. */
  reverse?: boolean;
}

export type NumericTicks = "auto" | "ends" | "none";

export type CompositionScale = PositionScale | ValueScale | NumericScale;
export type ScaleDomain = "shared" | "instance";

export type MarkShape = "rect" | "circle";
export type MarkEncoding = "color" | "size" | "height";
export type MarkAggregation = "count" | "sum" | "average";

/**
 * Draws one glyph per position bin in each repeated unit, from the rows of
 * that unit and bin. The definition is edited once for every repeat.
 */
export interface StripMark {
  type: "strip";
  id: string;
  name: string;
  shape: MarkShape;
  positionScaleId: string;
  valueScaleId: string;
  aggregation: MarkAggregation;
  measureField?: string;
  encoding: MarkEncoding;
  /** Fill when the encoding is size or height. */
  fill: string;
  /** Space between neighboring glyphs, in artboard pixels. */
  inset: number;
  /**
   * Draw a cell in this color for a bin whose rows have no value, such as a
   * year a state did not report. A bin with no rows at all stays blank, so
   * "not reported" and "no record" read differently.
   */
  missing?: string;
  /** Write each cell's value inside it, in ink that reads on its color, as in a heat table. */
  valueLabels?: boolean;
  /** Text for a missing cell when values are written, such as NA. */
  missingLabel?: string;
}

/**
 * Draws one circle per row at numeric x and y. Points share their scales with
 * a path in the same frame, so the path runs through its points.
 */
export interface PointMark {
  type: "point";
  id: string;
  name: string;
  /** The inset the mark draws in; the main frame when unset. */
  frameId?: string;
  /** The rows this mark draws; all of the unit's unless set. */
  where?: RowTest;
  xScaleId: string;
  /** Without a y scale, points sit on the frame's middle line: a dot row. */
  yScaleId?: string;
  /** Orders the rows for `first`/`last` picks and every-nth labels; row order otherwise. */
  orderField?: string;
  radius: number;
  fill: string;
  /** Label each point with this field's value. */
  labelField?: string;
  /** Label every nth point in order; 1 labels all, 0 labels none. */
  labelEvery: number;
  /** Label only the points whose label matches one of these comma-separated values. */
  labelValues?: string;
  /** Size each point's area by this field, up to `radius` for the largest. */
  sizeField?: string;
  /** The smallest radius a sized point draws at, so tiny values stay visible; 1 unless set. */
  minRadius?: number;
  /** Which rows draw: every row, or only the first, last, lowest, or highest. */
  show?: PointShow;
  /** Pick `show` within each value of this field, such as the last point of every country. */
  seriesField?: string;
  /** Series in focus take the fill; the rest take the muted fill. */
  focus?: MarkFocus;
  mutedFill?: string;
  /** The rows the mark draws from: the repeat's own, or every row in the graphic. */
  population?: MarkPopulation;
  /** Fill each point by this field's value, through `colors` in label order across the graphic. */
  colorField?: string;
  /** One color per category of `colorField`, cycling when there are more. */
  colors?: string[];
  /** Fill each point by this numeric field's value, through `valueScaleId`. */
  valueField?: string;
  valueScaleId?: string;
  /**
   * Plot each row's rank among the rows at the same x, by the y field,
   * instead of its value: largest first or smallest first. Rank 1 sits at
   * the top of the frame.
   */
  rank?: RankOrder;
  /**
   * On a dot row, push points off the middle line so none overlap, each
   * as close to the line as it can get: a beeswarm.
   */
  spread?: "swarm";
  /**
   * A cell fills the space one step of each scale takes, so points on a
   * regular grid join into a heatmap. Dots unless set.
   */
  shape?: "circle" | "cell";
  opacity?: number;
  /** A thin line from each point to this edge of the frame, in its color. */
  drop?: AxisSide;
  /** How wide the drop lines draw; 1 unless set. */
  dropWidth?: number;
  labelSize?: number;
  labelItalic?: boolean;
  /** Degrees to turn the labels about their points. */
  labelRotate?: number;
  labelColor?: string;
  /** Pixels to move each label right and down from its usual place. */
  labelDx?: number;
  labelDy?: number;
  /** Outline labels in the paper color where they cross marks; on unless set. */
  labelHalo?: boolean;
  /**
   * Draw every point into one image instead of a shape each, for tens of
   * thousands of rows. Hovering and tracing still find each row.
   */
  raster?: boolean;
  /** On a raster, overlapping points add their light, as on a night map. */
  blend?: "add";
  /** On a raster, a soft halo this many pixels past each point's edge. */
  glow?: number;
}

export type RankOrder = "desc" | "asc";

export type PointShow = "all" | "first" | "last" | "min" | "max";

/**
 * Connects a repeat's rows in the order of one field, such as year, into one
 * path. A row with a missing x, y, or order value breaks the path there.
 */
export interface PathMark {
  type: "path";
  id: string;
  name: string;
  /** The inset the mark draws in; the main frame when unset. */
  frameId?: string;
  /** The rows this mark draws; all of the unit's unless set. */
  where?: RowTest;
  xScaleId: string;
  /** Without a y scale, the path runs along the frame's middle line. */
  yScaleId?: string;
  orderField: string;
  stroke: string;
  strokeWidth: number;
  /** One path per value of this field within the repeat, such as a country. */
  seriesField?: string;
  /**
   * Which series draw in the stroke color; the rest take the muted color
   * and sit underneath. Repeat: the series whose value equals the repeat's
   * key. Values: a comma-separated list.
   */
  focus?: MarkFocus;
  mutedStroke?: string;
  /**
   * The rows the mark draws from: the repeat's own, or every row in the
   * graphic, so each panel can show the whole field behind its own series.
   */
  population?: MarkPopulation;
  /** Name the path at its start, its end, or both, with its series or the repeat. */
  labels?: PathLabels;
  /** Add the y value at that end to each label. */
  labelValue?: boolean;
  /** Stroke each path by this field's value, through `colors` in label order across the graphic. */
  colorField?: string;
  /** One color per category of `colorField`, cycling when there are more. */
  colors?: string[];
  /**
   * Stroke each path by a numeric field's value on its first row, through a
   * value scale, such as a job's share of women from mostly men to mostly women.
   */
  valueField?: string;
  valueScaleId?: string;
  /** Join the points with a smooth curve rather than straight runs. */
  curve?: MarkCurve;
  /** Plot ranks at each x by the y field instead of values, as a bump chart. */
  rank?: RankOrder;
  /**
   * Join each series back to its start as one filled shape, such as a
   * country's border. A color or value field then fills the shape.
   */
  close?: boolean;
  /** What fills a closed path; none unless set. */
  fill?: string;
  /**
   * Draw each stretch as wide as this field says at its start: the largest
   * value takes `strokeWidth`, and the rest keep proportion.
   */
  widthField?: string;
  /** The narrowest a stretch with a value draws; 0 unless set. */
  minWidth?: number;
  /** Read the color at every row, so it changes along the path. */
  colorPer?: "row";
  opacity?: number;
}

export type PathLabels = "none" | "start" | "end" | "both";

/**
 * One bar per row from a start field to an end field along x: a term, a
 * project phase, a stay. Spans fill the frame's height, so a unit repeated
 * as rows reads as a timeline with one lane per repeat.
 */
export interface SpanMark {
  type: "span";
  id: string;
  name: string;
  /** The inset the mark draws in; the main frame when unset. */
  frameId?: string;
  /** The rows this mark draws; all of the unit's unless set. */
  where?: RowTest;
  xScaleId: string;
  /** Spans fill the frame's height and ignore y; the field exists so the mark fits the x–y family. */
  yScaleId?: string;
  startField: string;
  endField: string;
  /** A row without an end runs to the frame's right edge; otherwise it is left out. */
  openEnd: boolean;
  fill: string;
  /** Fill each span by this field's value, through `colors` in label order across the graphic. */
  colorField?: string;
  colors?: string[];
  /** Write this field's value inside spans at least `labelMinWidth` wide. */
  labelField?: string;
  labelMinWidth: number;
  /** Space above and below each span, in artboard pixels. */
  inset: number;
}

export type MarkPopulation = "repeat" | "composition";

export type MarkFocus = { kind: "repeat" } | { kind: "values"; values: string };

/** The muted color for series outside a mark's focus. */
export const MUTED_MARK = "#c9ccd1";

/** True when a series value is in the mark's focus; every series without one. */
export function isFocused(
  focus: MarkFocus | undefined,
  series: string | undefined,
  repeatKey: string
) {
  if (!focus) return true;
  if (series === undefined) return true;
  if (focus.kind === "repeat") return series === repeatKey;
  return focus.values
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
    .includes(series.trim().toLowerCase());
}

/**
 * Fills the area between two fields along x, in the order of one field: a
 * supplied interval such as a forecast's 10th to 90th percentile. Several
 * bands layer in drawing order, so the widest goes first. A row with a
 * missing bound breaks the band there.
 */
export interface BandMark {
  type: "band";
  id: string;
  name: string;
  /** The inset the mark draws in; the main frame when unset. */
  frameId?: string;
  /** The rows this mark draws; all of the unit's unless set. */
  where?: RowTest;
  xScaleId: string;
  yScaleId: string;
  orderField: string;
  lowerField: string;
  upperField: string;
  fill: string;
  /** From 0.05 to 1. */
  opacity: number;
}

/**
 * Summarizes a measure for each group in a repeat: the quartiles as a band
 * joined across the groups, and the median as a marked path. The groups sit
 * side by side across the frame, in label order, so the first is the prior
 * cohort and the last the latest. Each repeat's change in median from the
 * first group to the last colors its markers through a value scale.
 */
export interface SummaryMark {
  type: "summary";
  id: string;
  name: string;
  /** The cohort field, such as a year; one group per value. */
  groupField: string;
  /** The numeric field summarized in each group. */
  measureField: string;
  /** A numeric scale for the measure; it spans the quartiles drawn. */
  yScaleId: string;
  /** Colors the median markers by the repeat's change in median; a diverging scale fits. */
  valueScaleId?: string;
  /** The quartile band's fill. */
  fill: string;
  opacity: number;
  /** Which parts draw: the quartile band, the line joining the medians, the median dots. All unless set. */
  parts?: SummaryParts;
}

export interface SummaryParts {
  band: boolean;
  line: boolean;
  points: boolean;
}

/**
 * Stacks the categories of a repeat into one column, from the bottom up.
 * Each segment's share is its count or sum over the repeat's total across
 * every category, so the denominator is explicit: filtering the population
 * recomputes it, while selecting a category only fades the others.
 */
export interface StackMark {
  type: "stack";
  /**
   * Fit this extent to the rows the filters leave. Absent, it reads every
   * row, so filtering keeps lengths and colors on one scale.
   */
  fit?: "filtered";
  id: string;
  name: string;
  categoryField: string;
  aggregation: "count" | "sum";
  measureField?: string;
  /** Every column spans the frame as 100%; otherwise heights follow each repeat's total against the largest. */
  normalize: boolean;
  /** Category order from the bottom: by label, largest total first, or as they first appear in the rows. */
  order: "label" | "total" | "first";
  /** One color per category in that order, cycling when there are more categories. */
  colors: string[];
  /** Label segments at least this tall (or wide, across), in artboard pixels. */
  labelMinHeight: number;
  /** What a segment's label says: its category and share, or the share alone. */
  labelContent?: "both" | "share";
  /** Stack upward in a column, or left to right across a bar. */
  direction?: "up" | "across";
  /** Join each category's edge from one repeat to the next with a thin line. */
  connect?: boolean;
  /** A hand-colored look: uneven edges and grain, as in a painted chart. */
  texture?: "hand";
  /** Space between segments. */
  inset: number;
  /**
   * A numeric x scale spreads the stack across the frame: rows group by
   * their x value, categories stack at each x, and each category draws as
   * one area across x instead of a segment in a single column.
   */
  xScaleId?: string;
  /**
   * Where a spread stack rests when heights follow totals: on zero, centered
   * on the frame's middle, or on the wiggle baseline that keeps the layers'
   * slopes smallest, as a streamgraph.
   */
  baseline?: StackBaseline;
  /** Join the layers' edges with smooth curves rather than straight runs. */
  curve?: MarkCurve;
}

export type StackBaseline = "zero" | "center" | "wiggle";
export type MarkCurve = "linear" | "smooth";

/**
 * One bar per repeat, or per category of a field, whose length along x is an
 * aggregate of the repeat's rows: a bar chart when the unit repeats as rows.
 * Lengths share one axis across repeats, from zero to the longest bar or to
 * a fixed length. One category can draw leftward from the baseline, as the
 * two sexes of a population pyramid.
 */
export interface BarMark {
  type: "bar";
  /**
   * Fit this extent to the rows the filters leave. Absent, it reads every
   * row, so filtering keeps lengths and colors on one scale.
   */
  fit?: "filtered";
  id: string;
  name: string;
  aggregation: MarkAggregation;
  measureField?: string;
  /** One bar per value of this field within the repeat, in an order shared across repeats. */
  categoryField?: string;
  /** The category drawn leftward from the baseline, mirroring the rest. */
  mirror?: string;
  /** Category order: by label, or largest total first across the whole graphic. */
  order: "label" | "total";
  /** One color per category in that order, cycling when there are more. */
  colors: string[];
  /** The length of the axis in the measure; the longest drawn bar, rounded out, when unset. */
  max?: number;
  /** Space between a repeat's bars, in artboard pixels. */
  inset: number;
  /** Label a bar's value at its end when the bar is at least this long, in pixels; 0 never. */
  labelMinWidth: number;
}

/**
 * A grid of cells for a repeat's rows: one cell per row, one per `each`
 * rows, or a hundred cells of shares. Cells fill row by row from one
 * corner, grouped by a category field in an order shared across repeats,
 * so each category reads as a block and the blocks compare across repeats.
 */
export interface WaffleMark {
  type: "waffle";
  id: string;
  name: string;
  categoryField: string;
  /** Rows per cell; 1 draws every row as its own cell. */
  each: number;
  /** Draw a hundred cells of shares instead of counted cells. */
  normalize: boolean;
  /** Cells per row across the frame; the cell size follows from the frame's width. */
  columns: number;
  /** Space between cells, in artboard pixels. */
  gap: number;
  /** Fill from the top left downward, or the bottom left upward. */
  from: "top" | "bottom";
  /** Category order: by label, or largest total first across the whole graphic. */
  order: "label" | "total";
  /** One color per category in that order, cycling when there are more. */
  colors: string[];
  /**
   * A numeric scale that bins the rows by their whole value along x, with
   * one small waffle per bin standing on the baseline: a unit histogram,
   * such as countries counted by yield gap.
   */
  xScaleId?: string;
}

/**
 * A horizon chart layer: a measure across x in each repeat, read from a
 * baseline and cut into bands of equal height that stack over one another,
 * so a short frame holds a wide range. Values below the baseline mirror
 * upward in a second color, deeper bands in deeper tints.
 */
export interface HorizonMark {
  type: "horizon";
  /**
   * Fit this extent to the rows the filters leave. Absent, it reads every
   * row, so filtering keeps lengths and colors on one scale.
   */
  fit?: "filtered";
  id: string;
  name: string;
  xScaleId: string;
  /** The measure drawn across x. */
  field: string;
  /** Orders the rows along x; usually the x scale's own field. */
  orderField: string;
  /** What the measure is read from: zero, the repeat's first value, or its mean. */
  baseline: "zero" | "first" | "mean";
  /** Draw the change from the baseline as a share of it, such as a price's growth. */
  relative: boolean;
  /** Bands stacked over one another; each takes the frame's full height. */
  bands: number;
  /** The band height follows the largest magnitude across every repeat, or each repeat's own. */
  domain: ScaleDomain;
  /** The deepest tint above the baseline, and below it. */
  positive: string;
  negative: string;
}

/**
 * The distribution of a numeric field in each repeat, as a smoothed density
 * curve along x filled down to the frame's baseline. Densities share one
 * height so repeats compare, or each fills its own frame. Rows that overlap
 * through a negative repeat gap make a ridgeline.
 */
export interface DensityMark {
  type: "density";
  /**
   * Fit this extent to the rows the filters leave. Absent, it reads every
   * row, so filtering keeps lengths and colors on one scale.
   */
  fit?: "filtered";
  id: string;
  name: string;
  /** The numeric scale along x; its field is the one summarized. */
  xScaleId: string;
  /** Kernel width in the field's units; the data's spread over 12 when unset. */
  bandwidth?: number;
  /** Shared: the tallest density across repeats fills the frame. Per unit: each repeat's peak does. */
  height: ScaleDomain;
  fill: string;
  opacity: number;
  stroke?: string;
  /**
   * A value scale that shades the fill along x by the field's value, such
   * as cold to warm: low to high across the x scale, or around zero when the
   * scale diverges. The plain fill when unset.
   */
  colorScaleId?: string;
}

/**
 * A waterfall in each repeat: a bridge from one state's total to another's,
 * one signed step per category, or a running total over ordered steps. It
 * computes its bars as the Waterfall chart does, so both draw the same
 * numbers, and its value axis is shared across repeats.
 */
export interface WaterfallMark {
  type: "waterfall";
  id: string;
  name: string;
  mode: "bridge" | "accumulate";
  aggregation: "sum" | "count";
  measureField?: string;
  /** One step per category of this field. */
  stepField: string;
  /** Groups steps and closes each group with a subtotal checkpoint. */
  parentField?: string;
  /** The start and end states; a running total uses only their labels. */
  states: { label: string; measureField?: string; filters: Filter[] }[];
  /** A running total's starting value. */
  startValue?: number;
  /** Rising steps, falling steps, and the totals. */
  up: string;
  down: string;
  total: string;
  /** Room for step names at the frame's left, in pixels; 0 hides them. */
  labelWidth: number;
}

/**
 * A donut in each repeat: each category's share of the repeat's live rows,
 * with the smaller categories pooled into Other. Categories keep one order
 * and color across repeats.
 */
export interface DonutMark {
  type: "donut";
  id: string;
  name: string;
  categoryField: string;
  aggregation: "count" | "sum";
  measureField?: string;
  /** Named slices before the rest pool into Other; six when unset. */
  topN?: number;
  /** Color order: by label, or largest total first across the whole graphic. */
  order: "label" | "total";
  colors: string[];
  /** The hole's radius as a share of the ring's, from 0 to 0.9. */
  hole: number;
  /** Write the repeat's total in the hole. */
  showTotal: boolean;
}

export type MarkDefinition =
  | StripMark
  | PointMark
  | PathMark
  | BandMark
  | SpanMark
  | SummaryMark
  | StackMark
  | WaffleMark
  | BarMark
  | HorizonMark
  | DensityMark
  | WaterfallMark
  | DonutMark;

/** A categorical palette for stacks, distinct and readable on paper. */
export const STACK_COLORS = [
  "#4e79a7",
  "#f28e2b",
  "#e15759",
  "#76b7b2",
  "#59a14f",
  "#edc948",
  "#b07aa1",
  "#ff9da7",
  "#9c755f",
  "#bab0ac",
  "#1f77b4",
  "#8c564b",
  "#17becf",
  "#bcbd22",
  "#7f7f7f",
];
export type MarkType = MarkDefinition["type"];

/** The scales a mark reads, by ID. */
export function markScaleIds(mark: MarkDefinition): string[] {
  if (mark.type === "strip") return [mark.positionScaleId, mark.valueScaleId];
  if (mark.type === "summary")
    return mark.valueScaleId
      ? [mark.yScaleId, mark.valueScaleId]
      : [mark.yScaleId];
  if (mark.type === "stack") return mark.xScaleId ? [mark.xScaleId] : [];
  if (mark.type === "density")
    return mark.colorScaleId
      ? [mark.xScaleId, mark.colorScaleId]
      : [mark.xScaleId];
  if (mark.type === "horizon") return [mark.xScaleId];
  if (mark.type === "waffle") return mark.xScaleId ? [mark.xScaleId] : [];
  if (mark.type === "bar") return [];
  if (mark.type === "waterfall" || mark.type === "donut") return [];
  if (mark.type === "band") return [mark.xScaleId, mark.yScaleId];
  const shade =
    (mark.type === "point" || mark.type === "path") && mark.valueScaleId
      ? [mark.valueScaleId]
      : [];
  return mark.yScaleId
    ? [mark.xScaleId, mark.yScaleId, ...shade]
    : [mark.xScaleId, ...shade];
}

/**
 * Marks that draw in an x–y frame: they name numeric scales, can sit in an
 * inset, and can be converted among one another. Every other mark type is
 * either strip-based or builds its own axis.
 */
export function isXyMark(
  mark: MarkDefinition
): mark is PointMark | PathMark | BandMark | SpanMark {
  return (
    mark.type === "point" ||
    mark.type === "path" ||
    mark.type === "band" ||
    mark.type === "span"
  );
}

/** True when a mark's colors stand for the values of a category field, so a legend can list them. */
export function markHasCategories(mark: MarkDefinition): boolean {
  switch (mark.type) {
    case "stack":
    case "waffle":
    case "donut":
      return true;
    case "bar":
      return Boolean(mark.categoryField);
    case "point":
    case "path":
    case "span":
      return Boolean(mark.colorField);
    default:
      return false;
  }
}

/** The fields a mark reads, beyond its scales. */
export function markFields(mark: MarkDefinition): string[] {
  const fields = drawnFields(mark);
  return isXyMark(mark) && mark.where ? [...fields, mark.where.field] : fields;
}

function drawnFields(mark: MarkDefinition): string[] {
  switch (mark.type) {
    case "strip":
      return mark.measureField ? [mark.measureField] : [];
    case "point":
      return [
        mark.orderField,
        mark.labelField,
        mark.colorField,
        mark.seriesField,
        mark.sizeField,
        mark.valueField,
      ].filter((field): field is string => Boolean(field));
    case "path":
      return [
        mark.orderField,
        mark.colorField,
        mark.valueField,
        mark.widthField,
      ].filter((field): field is string => Boolean(field));
    case "band":
      return [mark.orderField, mark.lowerField, mark.upperField];
    case "span":
      return [
        mark.startField,
        mark.endField,
        mark.colorField,
        mark.labelField,
      ].filter((field): field is string => Boolean(field));
    case "summary":
      return [mark.groupField, mark.measureField];
    case "stack":
      return mark.measureField
        ? [mark.categoryField, mark.measureField]
        : [mark.categoryField];
    case "waffle":
      return [mark.categoryField];
    case "bar":
      return [mark.measureField, mark.categoryField].filter(
        (field): field is string => Boolean(field)
      );
    case "horizon":
      return [mark.field, mark.orderField];
    case "density":
      return [];
    case "waterfall":
      return [
        mark.stepField,
        mark.parentField,
        mark.aggregation === "sum" ? mark.measureField : undefined,
        ...mark.states.map((state) => state.measureField),
        ...mark.states.flatMap((state) =>
          state.filters.map((filter) => filter.field)
        ),
      ].filter((field): field is string => Boolean(field));
    case "donut":
      return mark.measureField && mark.aggregation === "sum"
        ? [mark.categoryField, mark.measureField]
        : [mark.categoryField];
  }
}

export type RepeatArrangement = "rows" | "columns" | "grid" | "tiles";

/** Splits rows into subsets and draws the unit once for each. */
export interface RepeatRule {
  /** No field draws one unit for all rows. */
  field?: string;
  arrangement: RepeatArrangement;
  /** Units per row in a grid. */
  columns: number;
  /**
   * For tiles: a field holding each subset's cell as "row,column", counted
   * from the top left, such as a state's place on a tile map. A subset
   * without an address goes below the grid.
   */
  tileField?: string;
  gap: number;
  /** Most rows first, A–Z by label, or by a per-repeat calculation's value. */
  order: RepeatOrder;
  /** The calculation whose value orders the repeats, for the value order. */
  orderCalcId?: string;
  /** Ascending unless set. */
  direction?: "asc" | "desc";
  /** Most units to draw, in order. */
  limit: number;
  /** Comma-separated subset values not to repeat, such as a national total drawn as a comparison. */
  skip?: string;
  /**
   * A per-repeat calculation that sizes each repeat along the arrangement:
   * row heights, or column widths, in proportion to its value, keeping the
   * unit's total extent. Grids and tiles keep one size.
   */
  weightCalcId?: string;
}

export type RepeatOrder = "count" | "label" | "value";

/**
 * A display window on a frame: only rows whose field falls between the
 * bounds draw there, and a numeric scale on that field spans the bounds.
 * It is not a filter: calculations and other frames still see every row.
 */
export interface FrameWindow {
  field: string;
  /** Bounds as the field's text, such as a date; an open end spans the data. */
  min?: string;
  max?: string;
}

/**
 * A smaller frame inside a repeat, placed from the main frame's top-left
 * corner, with its own window: an overview beside a recent-window detail.
 * Marks name the inset they draw in; scales are referenced as usual.
 */
export interface InsetFrame {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  window?: FrameWindow;
  /** Draw tick labels inside the inset. */
  axis: boolean;
  /** Paper behind the inset, so it reads over the main frame's marks. */
  background?: string;
  /** Draw a thin border around the inset; on unless set to false. */
  outline?: boolean;
}

export type AxisSide = "top" | "bottom" | "left" | "right";

/**
 * One axis beside a frame: a scale, the side it sits on, and what its ticks
 * say. Several can name one scale, such as a temperature axis over a color
 * index. A shared scale's axis draws once along the outer repeats; a
 * per-repeat scale's axis draws on each.
 */
export interface AxisLine {
  id: string;
  /** A numeric scale, or a position scale on the top or bottom. */
  scaleId: string;
  side: AxisSide;
  title?: string;
  /**
   * Tidy steps unless set. `data` puts one tick at each value of the scale's
   * field, such as a station's distance along its line.
   */
  ticks?: "auto" | "none" | "data";
  /** Ticks at these places, in the scale's units. */
  values?: number[];
  /** Text for each tick, in order; a missing one shows its value. */
  labels?: string[];
  /**
   * The space between ticks in the scale's units; on a date scale also
   * minutes, hours, or days, such as "15m". On a position scale, every nth bin.
   */
  step?: number | string;
  /** The field that names `data` ticks. */
  labelField?: string;
  /** Name only the ticks with these labels, separated by commas. */
  labelValues?: string;
  /** The rows `data` ticks read. */
  where?: RowTest;
  /** Degrees to turn the labels. */
  rotate?: number;
  /** Rules across the frame at every tick, under the marks. */
  grid?: boolean;
  gridColor?: string;
  color?: string;
  fontSize?: number;
  /** Pixels away from the frame; negative moves the axis inside it. */
  offset?: number;
  /** The length of the tick marks; none unless set. */
  tick?: number;
}

export const PROJECTIONS = [
  "mercator",
  "equirectangular",
  "equalEarth",
  "albers",
  "stereographic",
  "orthographic",
] as const;

/**
 * Makes a frame a map: its marks' x and y are longitude and latitude, and
 * the box their scales span fits the frame.
 */
export interface FrameProjection {
  type: (typeof PROJECTIONS)[number];
  /** Degrees to turn the globe: longitude, latitude, and roll. */
  rotate?: number[];
  /** Draw meridians and parallels every so many degrees. */
  graticule?: number;
  graticuleColor?: string;
}

/** A chart template: a frame, its marks, and the rule that repeats it. */
export interface UnitElement extends ElementBase {
  kind: "unit";
  frame: { width: number; height: number };
  /** The rows this unit repeats over and draws; every row unless set. */
  where?: RowTest;
  /** A display window on the main frame. */
  window?: FrameWindow;
  /** Smaller frames inside each repeat, drawn after the main frame's marks. */
  insets?: InsetFrame[];
  /** Each repeat's subset name, beside a row or above a column. */
  label: {
    show: boolean;
    width: number;
    fontSize: number;
    /** The names' color and weight, and the side of their column they sit on. */
    color?: string;
    fontWeight?: number;
    align?: "start" | "end";
    /** A calculation shown beside each repeat's name. */
    valueCalcId?: string;
    /** Name every nth repeat in order, such as every fifth year; every one unless set. */
    every?: number;
    /**
     * Writes the calculation's magnitude with a sign's own text and color,
     * such as +14R in red and +6D in blue for a difference between parties.
     */
    valueSigns?: { positive: ValueSign; negative: ValueSign };
    /** Shows the calculation in a column after the frame, tinted, under a header. */
    valueColumn?: { width: number; header?: string; fill?: string };
  };
  /** Draw position labels under the units. */
  axis: boolean;
  /** Draw the main frame as a map. */
  projection?: FrameProjection;
  /** Placed axes. Any of these replaces the automatic axis and its grid. */
  axes?: AxisLine[];
  /** A line around each frame, and its fill. */
  outline?: string;
  background?: string;
  /** Titles naming what each numeric axis measures, under x and beside y. */
  axisTitles?: { x?: string; y?: string };
  marks: MarkDefinition[];
  repeat: RepeatRule;
}

/** How a signed calculation reads on one side of zero. */
export interface ValueSign {
  prefix: string;
  suffix: string;
  color: string;
}

export type CalcAggregation =
  | "count"
  | "sum"
  | "average"
  | "min"
  | "max"
  | "first"
  | "last"
  | "change"
  | "difference";

/**
 * One value from the data. Population and filter policy are separate
 * choices: a value can cover each repeat or the whole graphic, and it can
 * follow the active filters or ignore them.
 */
export interface CompositionCalculation {
  id: string;
  name: string;
  aggregation: CalcAggregation;
  field?: string;
  /**
   * Orders the rows for first, last, change, and difference: the field's
   * value in the first row, in the last row, the change from first to last
   * as a share of the first, or the plain difference last minus first. Row
   * order when unset.
   */
  orderField?: string;
  /** Each repeat's own rows, or every row in the composition. */
  population: "repeat" | "composition";
  filters: "follow" | "ignore";
}

export type GuideValue =
  | { kind: "constant"; value: string }
  | { kind: "calc"; calcId: string };

/**
 * A rule across a chart unit's frames at one position, such as a date. The
 * element's x and y offset its label from the top of the rule.
 */
export interface GuideElement extends ElementBase {
  kind: "guide";
  unitId: string;
  value: GuideValue;
  label: string;
  color: string;
  /** A vertical rule at an x value, or a horizontal rule at a numeric y value. */
  axis?: "x" | "y";
  /** Tint the frame on one side of the rule, such as a projection period. */
  shade?: "none" | "after" | "before";
  /** Comma-separated repeat values the rule draws in; every repeat unless set. */
  repeats?: string;
}

/** The repeats a guide draws in: those its `repeats` list names, or all. */
export function guideRepeats<T extends { key: string }>(
  guide: Pick<GuideElement, "repeats">,
  instances: T[]
): T[] {
  const wanted = (guide.repeats ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (!wanted.length) return instances;
  return instances.filter((instance) =>
    wanted.includes(instance.key.trim().toLowerCase())
  );
}

/** Where an annotation attaches. */
export type AnnotationAnchor =
  /** A fixed point on the page: the element's x and y. */
  | { kind: "page" }
  /** A point in one repeat's frame, as fractions of its width and height. */
  | {
      kind: "frame";
      unitId: string;
      instanceKey: string;
      fx: number;
      fy: number;
    }
  /** A glyph chosen from the data, which the annotation follows as data change. */
  | {
      kind: "data";
      unitId: string;
      instanceKey: string;
      markId: string;
      pick: AnchorPick;
      /** The glyph whose label equals this, for the `at` pick, such as a year. */
      at?: string;
    };

export type AnchorPick = "max" | "min" | "first" | "last" | "at";

/**
 * Text attached to the page, a frame, or a data mark. For frame and data
 * anchors, x and y are a visual offset from the anchor point, so a nudge
 * keeps the attachment.
 */
export interface AnnotationElement extends ElementBase, TextStyle {
  kind: "annotation";
  text: string;
  anchor: AnnotationAnchor;
  fontSize: number;
  /** Semibold unless set. */
  fontWeight?: 400 | 600 | 700;
  color: string;
  /** Draw a line from the anchor point to the text. */
  leader: boolean;
}

export const COMPOSITION_FONT =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/**
 * Type families by the words a definition uses. System fonts only: an
 * exported PNG draws the artboard as an image, which cannot load web fonts.
 */
export const FONT_STACKS: Record<string, string> = {
  sans: COMPOSITION_FONT,
  serif: 'Georgia, "Times New Roman", Times, serif',
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  condensed:
    '"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", "Liberation Sans Narrow", sans-serif',
  script:
    '"Snell Roundhand", "Apple Chancery", "Segoe Script", "URW Chancery L", cursive',
};

/** The CSS family for a font word; any other text is a CSS family already. */
export function fontFamily(font: string | undefined) {
  return font ? (FONT_STACKS[font] ?? font) : COMPOSITION_FONT;
}

export const INK = "#1f2328";
export const MUTED_INK = "#5f6368";
export const PAPER = "#ffffff";
/** Default inks for text over a dark artboard. */
export const LIGHT_INK = "#e8eaed";
export const LIGHT_MUTED_INK = "#a4abb3";

export function createEmptyComposition(): CompositionDefinition {
  return {
    artboard: { width: 960, height: 600, background: PAPER },
    elements: [],
    scales: [],
    calculations: [],
    overrides: [],
  };
}

/** Fills fields that compositions saved by earlier versions lack. */
export function normalizeComposition(
  definition: CompositionDefinition
): CompositionDefinition {
  // Marks saved before point and path marks existed are strips.
  const untyped = definition.elements.some(
    (element) =>
      element.kind === "unit" &&
      element.marks.some((mark) => !(mark as Partial<MarkDefinition>).type)
  );
  if (
    definition.scales &&
    definition.calculations &&
    definition.overrides &&
    !untyped
  )
    return definition;
  return {
    ...definition,
    elements: untyped
      ? definition.elements.map((element) =>
          element.kind === "unit"
            ? {
                ...element,
                marks: element.marks.map((mark) =>
                  (mark as Partial<MarkDefinition>).type
                    ? mark
                    : ({ ...mark, type: "strip" } as StripMark)
                ),
              }
            : element
        )
      : definition.elements,
    scales: definition.scales ?? [],
    calculations: definition.calculations ?? [],
    overrides: definition.overrides ?? [],
  };
}

const TEXT_DEFAULTS: Record<
  TextRole,
  Pick<TextElement, "name" | "text" | "fontSize" | "fontWeight" | "color">
> = {
  title: {
    name: "Title",
    text: "Title",
    fontSize: 24,
    fontWeight: 700,
    color: INK,
  },
  subtitle: {
    name: "Subtitle",
    text: "Subtitle",
    fontSize: 13,
    fontWeight: 400,
    color: MUTED_INK,
  },
  note: {
    name: "Note",
    text: "Source: ",
    fontSize: 10,
    fontWeight: 400,
    color: MUTED_INK,
  },
};

/**
 * A new text element sits below the text already on the page, so adding a
 * title then a subtitle stacks them without manual placement.
 */
export function createTextElement(
  definition: CompositionDefinition,
  role: TextRole
): TextElement {
  const margin = 32;
  const texts = definition.elements.filter(
    (element): element is TextElement => element.kind === "text"
  );
  const bottom = texts.reduce(
    (max, element) =>
      Math.max(max, element.y + Math.round(element.fontSize * 1.3)),
    margin - 8
  );
  const y =
    role === "note"
      ? definition.artboard.height - margin
      : texts.length
        ? bottom + 8
        : margin;
  const defaults = TEXT_DEFAULTS[role];
  return {
    id: newElementId(definition, role),
    kind: "text",
    role,
    ...defaults,
    name: uniqueName(definition, defaults.name),
    x: margin,
    y,
    width: definition.artboard.width - margin * 2,
  };
}

export function newElementId(
  definition: CompositionDefinition,
  prefix: string
) {
  const ids = new Set(definition.elements.map((element) => element.id));
  let index = 1;
  while (ids.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

function uniqueName(definition: CompositionDefinition, base: string) {
  const names = new Set(definition.elements.map((element) => element.name));
  if (!names.has(base)) return base;
  let index = 2;
  while (names.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

export function newScaleId(definition: CompositionDefinition, prefix: string) {
  const ids = new Set(definition.scales.map((scale) => scale.id));
  let index = 1;
  while (ids.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

export interface FieldChoice {
  name: string;
  dataType: "numeric" | "categorical" | "datetime" | "boolean";
  uniqueCount: number;
}

/**
 * A new chart unit draws one strip of squares: the first date field by month,
 * or else the first category, colored by row count. It sits below existing
 * elements and reuses scales already on the page for the same field.
 */
export function createUnitElement(
  definition: CompositionDefinition,
  fields: FieldChoice[]
): { definition: CompositionDefinition; element: UnitElement } | undefined {
  const date = fields.find((field) => field.dataType === "datetime");
  const category = fields.find(
    (field) => field.dataType !== "datetime" && field.uniqueCount <= 60
  );
  const positionField = date ?? category;
  if (!positionField) return undefined;
  const scales = [...definition.scales];
  let position = scales.find(
    (scale): scale is PositionScale =>
      scale.kind === "position" && scale.field === positionField.name
  );
  if (!position) {
    position = {
      id: newScaleId({ ...definition, scales }, "x"),
      kind: "position",
      name: date ? `${positionField.name} by month` : positionField.name,
      field: positionField.name,
      interval: date ? "month" : undefined,
      domain: "shared",
    };
    scales.push(position);
  }
  let value = scales.find(
    (scale): scale is ValueScale => scale.kind === "value"
  );
  if (!value) {
    value = {
      id: newScaleId({ ...definition, scales }, "value"),
      kind: "value",
      name: "Rows",
      domain: "shared",
      // A few busy months would otherwise wash out every typical month.
      transform: "log",
      colors: ["#f4e9df", "#a3241d"],
    };
    scales.push(value);
  }
  const margin = 32;
  const bottom = definition.elements.reduce(
    (max, element) =>
      element.kind === "text" && element.role !== "note"
        ? Math.max(max, element.y + Math.round(element.fontSize * 1.3))
        : element.kind === "unit"
          ? Math.max(max, element.y + element.frame.height)
          : max,
    margin
  );
  const labelWidth = 140;
  const element: UnitElement = {
    id: newElementId(definition, "unit"),
    kind: "unit",
    name: uniqueName(definition, "Chart unit"),
    x: margin,
    // Room above the first repeat for callouts.
    y: bottom + 32,
    frame: {
      width: definition.artboard.width - margin * 2 - labelWidth,
      height: 18,
    },
    label: { show: true, width: labelWidth, fontSize: 12 },
    axis: true,
    marks: [
      {
        type: "strip",
        id: "mark-1",
        name: "Squares",
        shape: "rect",
        positionScaleId: position.id,
        valueScaleId: value.id,
        aggregation: "count",
        encoding: "color",
        fill: "#3b6ea8",
        inset: 1,
      },
    ],
    repeat: {
      arrangement: "rows",
      columns: 3,
      gap: 6,
      order: "count",
      limit: 24,
    },
  };
  return { definition: { ...definition, scales }, element };
}

export function newMarkId(unit: Pick<UnitElement, "marks">) {
  const ids = new Set(unit.marks.map((mark) => mark.id));
  let index = 1;
  while (ids.has(`mark-${index}`)) index += 1;
  return `mark-${index}`;
}

/** Finds the numeric scale on a field, or adds one, and returns both. */
export function ensureNumericScale(
  definition: CompositionDefinition,
  field: string
): { definition: CompositionDefinition; scale: NumericScale } {
  const existing = definition.scales.find(
    (scale): scale is NumericScale =>
      scale.kind === "numeric" && scale.field === field
  );
  if (existing) return { definition, scale: existing };
  const scale: NumericScale = {
    id: newScaleId(definition, "n"),
    kind: "numeric",
    name: field,
    field,
    domain: "shared",
    zero: false,
    nice: true,
  };
  return {
    definition: { ...definition, scales: [...definition.scales, scale] },
    scale,
  };
}

/**
 * A new x–y unit draws a path through the rows in the order of one numeric
 * field, with a point on every row: a connected scatterplot. It takes the
 * first numeric field as the order and x, and the next as y.
 */
export function createXyUnitElement(
  definition: CompositionDefinition,
  fields: FieldChoice[]
): { definition: CompositionDefinition; element: UnitElement } | undefined {
  const numeric = fields.filter((field) => field.dataType === "numeric");
  // A sequence field such as year orders the path; the other two are x and y.
  const order =
    numeric.find((field) =>
      /year|date|time|index|order|seq/i.test(field.name)
    ) ?? numeric[0];
  const rest = numeric.filter((field) => field !== order);
  const xField = rest[0] ?? order;
  const yField = rest[1] ?? rest[0] ?? order;
  if (!order || !xField || !yField || numeric.length < 2) return undefined;
  const withX = ensureNumericScale(definition, xField.name);
  const withY = ensureNumericScale(withX.definition, yField.name);
  const margin = 32;
  const bottom = definition.elements.reduce(
    (max, element) =>
      element.kind === "text" && element.role !== "note"
        ? Math.max(max, element.y + Math.round(element.fontSize * 1.3))
        : element.kind === "unit"
          ? Math.max(max, element.y + element.frame.height)
          : max,
    margin
  );
  // Room on the left for y-axis labels and below for x-axis labels.
  const axisGutter = 56;
  const element: UnitElement = {
    id: newElementId(definition, "unit"),
    kind: "unit",
    name: uniqueName(definition, "X–Y unit"),
    x: margin + axisGutter,
    y: bottom + 24,
    frame: {
      width: definition.artboard.width - margin * 2 - axisGutter,
      height: Math.max(
        120,
        definition.artboard.height - bottom - 24 - margin - 40
      ),
    },
    label: { show: false, width: 0, fontSize: 12 },
    axis: true,
    marks: [
      {
        type: "path",
        id: "mark-1",
        name: "Path",
        xScaleId: withX.scale.id,
        yScaleId: withY.scale.id,
        orderField: order.name,
        stroke: INK,
        strokeWidth: 1.5,
      },
      {
        type: "point",
        id: "mark-2",
        name: "Points",
        xScaleId: withX.scale.id,
        yScaleId: withY.scale.id,
        orderField: order.name,
        radius: 3.5,
        fill: INK,
        labelField: order.name,
        labelEvery: 0,
      },
    ],
    repeat: {
      arrangement: "rows",
      columns: 3,
      gap: 6,
      order: "count",
      limit: 24,
    },
  };
  return { definition: withY.definition, element };
}

export function newInsetId(unit: UnitElement) {
  const ids = new Set((unit.insets ?? []).map((inset) => inset.id));
  let index = 1;
  while (ids.has(`inset-${index}`)) index += 1;
  return `inset-${index}`;
}

/** A new inset sits in the main frame's top-right corner at a third of its size. */
export function createInset(unit: UnitElement): InsetFrame {
  const width = Math.round(unit.frame.width * 0.36);
  const height = Math.round(unit.frame.height * 0.36);
  return {
    id: newInsetId(unit),
    name: `Inset ${(unit.insets?.length ?? 0) + 1}`,
    x: unit.frame.width - width - 8,
    y: 8,
    width,
    height,
    axis: false,
    background: PAPER,
  };
}

export function newCalculationId(definition: CompositionDefinition) {
  const ids = new Set(definition.calculations.map((calc) => calc.id));
  let index = 1;
  while (ids.has(`calc-${index}`)) index += 1;
  return `calc-${index}`;
}

export function createGuideElement(
  definition: CompositionDefinition,
  unit: UnitElement
): GuideElement {
  return {
    id: newElementId(definition, "guide"),
    kind: "guide",
    name: uniqueName(definition, "Guide"),
    x: 0,
    y: 0,
    unitId: unit.id,
    value: { kind: "constant", value: "" },
    label: "",
    color: "#1f2328",
  };
}

export function createLegendElement(
  definition: CompositionDefinition,
  unit: UnitElement
): LegendElement {
  const mark =
    unit.marks.find(
      (item) =>
        item.type === "stack" || (item.type === "point" && item.colorField)
    ) ?? unit.marks[0];
  return {
    id: newElementId(definition, "legend"),
    kind: "legend",
    name: uniqueName(definition, "Legend"),
    x: unit.x,
    y: Math.max(8, unit.y - 28),
    unitId: unit.id,
    markId: mark?.id ?? "",
    direction: "row",
    fontSize: 11,
    color: INK,
  };
}

export function createAnnotationElement(
  definition: CompositionDefinition,
  unit: UnitElement | undefined,
  instanceKey: string | undefined
): AnnotationElement {
  // A path has no glyphs to follow, so prefer a strip or point mark.
  const mark =
    unit?.marks.find((item) => item.type !== "path") ?? unit?.marks[0];
  const base = {
    id: newElementId(definition, "note"),
    kind: "annotation" as const,
    name: uniqueName(definition, "Annotation"),
    fontSize: 12,
    color: INK,
    leader: true,
  };
  if (unit && mark && instanceKey !== undefined)
    return {
      ...base,
      text:
        mark.type === "point"
          ? "Highest point: {label} ({x}, {y})"
          : "Busiest month: {label} ({value})",
      x: 14,
      y: -20,
      anchor: {
        kind: "data",
        unitId: unit.id,
        instanceKey,
        markId: mark.id,
        pick: "max",
      },
    };
  return {
    ...base,
    text: "Annotation",
    x: definition.artboard.width / 2,
    y: definition.artboard.height / 2,
    leader: false,
    anchor: { kind: "page" },
  };
}
