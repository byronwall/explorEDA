import { timestampOf } from "@/lib/valueParsing";
import { numericPixel, readNumber } from "./axes";
import { rasterItem } from "./raster";
import {
  evaluateCalc,
  fillCalcTokens,
  formatCalcValue,
  type CalcResult,
} from "./calculations";
import {
  guideRepeats,
  type AnnotationElement,
  type CompositionDefinition,
  type CompositionElement,
  type GuideElement,
  type LegendElement,
  type LegendPart,
  type MarkDefinition,
  type TextElement,
  type TextStyle,
  type UnitElement,
  type ValueScale,
  fontFamily,
  INK,
  MUTED_MARK,
} from "./compositionTypes";
import {
  markCategories,
  markRows,
  rampColor,
  periodKey,
  shadeColor,
  valueColorSigned,
  periodStart,
  resolveUnit,
  type BandDatum,
  type CompositionData,
  type GlyphDatum,
  type PathDatum,
  type ResolvedInstance,
  type ResolvedUnit,
} from "./resolveUnit";
import { pushAll } from "../../../lib/extent";

/** Measures one line of text at a size and weight, in pixels. */
export type MeasureText = (
  text: string,
  fontSize: number,
  fontWeight: number,
  style?: Pick<TextStyle, "font" | "italic" | "tracking">
) => number;

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface NodeBase {
  /** Unique within the scene. */
  key: string;
  /** The element whose definition drew this node. */
  elementId: string;
  /** The repeat that drew this node, for chart units. */
  instanceKey?: string;
  opacity?: number;
  /** Clip the node to this box, such as a frame with fixed scale limits. */
  clip?: Bounds;
  /** Draw beneath every other node, such as a guide's shaded region. */
  under?: boolean;
}

export interface TextNode extends NodeBase {
  type: "text";
  x: number;
  /** Baseline of each line. */
  lines: { text: string; y: number }[];
  fontSize: number;
  fontWeight: number;
  fill: string;
  anchor: "start" | "middle" | "end";
  /** A paper-colored outline that keeps text legible over marks. */
  halo?: string;
  /** A CSS family, when it differs from the artboard's. */
  fontFamily?: string;
  italic?: boolean;
  /** Extra space between letters, in artboard pixels. */
  tracking?: number;
  /** Degrees to turn the text about its first line's anchor, such as -90 for a y-axis title. */
  rotate?: number;
  /** The point a label names. */
  glyph?: GlyphDatum;
}

export interface RectNode extends NodeBase {
  type: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  /** An outline, such as an inset's border. */
  stroke?: string;
  /** A hand-colored look: uneven edges and grain. */
  texture?: "hand";
  glyph?: GlyphDatum;
}

export interface CircleNode extends NodeBase {
  type: "circle";
  cx: number;
  cy: number;
  r: number;
  fill: string;
  /** An outline instead of a fill, such as an anchor ring. */
  stroke?: string;
  glyph?: GlyphDatum;
}

export interface LineNode extends NodeBase {
  type: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth: number;
  dash?: string;
  /** A wider, solid line beneath in this color, so the line reads over dense marks. */
  casing?: string;
  /** The point a drop line stands for. */
  glyph?: GlyphDatum;
}

/** The datum a node draws, when it draws one. */
export function nodeGlyph(node: SceneNode | undefined) {
  return node && "glyph" in node ? node.glyph : undefined;
}

/** One slice of a ring, such as a donut's share of its repeat. Angles run clockwise from the top, in radians. */
export interface ArcNode extends NodeBase {
  type: "arc";
  cx: number;
  cy: number;
  innerRadius: number;
  outerRadius: number;
  startAngle: number;
  endAngle: number;
  fill: string;
  /** A thin outline between slices, in the paper color. */
  stroke?: string;
  glyph?: GlyphDatum;
}

/** One path through ordered points, drawn as connected runs. */
export interface PathNode extends NodeBase {
  type: "path";
  /** Connected runs of vertices; a gap in the data starts a new run. */
  segments: { x: number; y: number; rowId: number }[][];
  stroke: string;
  strokeWidth: number;
  /** Smooth curves through the vertices instead of straight runs. */
  curve?: "smooth";
  /** Join each run back to its start. */
  close?: boolean;
  fill?: string;
  /** Ready path data that draws instead of the runs, such as a map line or a band of varying width. */
  d?: string;
  path: PathDatum;
}

/** Drawing with no data behind it, such as a map's graticule. */
export interface ShapeNode extends NodeBase {
  type: "shape";
  d: string;
  stroke: string;
  strokeWidth: number;
  dash?: string;
}

/** Many points drawn as one image. Items keep their rows, so each can still be found. */
export interface RasterNode extends NodeBase {
  type: "raster";
  /** The frame the points sit in. */
  frame: Bounds;
  count: number;
  /** Each item's center in artboard pixels, its radius, and its color in `palette`. */
  x: Float32Array;
  y: Float32Array;
  size: Float32Array;
  color: Uint32Array;
  rowIds: Int32Array;
  palette: string[];
  maxSize: number;
  /** The size of every item when they are cells rather than dots. */
  cell?: { width: number; height: number };
  itemOpacity: number;
  blend?: "add";
  glow: number;
  /** What one item stands for, built when it is needed. */
  glyphOf: (rowId: number) => GlyphDatum;
}

/** The area between two bounds along ordered points, drawn as connected runs. */
export interface AreaNode extends NodeBase {
  type: "area";
  segments: { x: number; y0: number; y1: number; rowId: number }[][];
  fill: string;
  fillOpacity: number;
  /** An outline along the upper edge, such as a ridge's crest. */
  stroke?: string;
  /** Smooth curves along both edges instead of straight runs. */
  curve?: "smooth";
  /** A horizontal gradient that replaces the fill, from x1 to x2 in artboard pixels. */
  gradient?: {
    x1: number;
    x2: number;
    stops: { offset: number; color: string }[];
  };
  band: BandDatum;
}

export type SceneNode =
  | TextNode
  | RectNode
  | CircleNode
  | LineNode
  | PathNode
  | AreaNode
  | ArcNode
  | ShapeNode
  | RasterNode;

/** Why a guide or annotation sits where it does. */
export interface ResolvedAnchor {
  kind: "page" | "frame" | "data" | "guide";
  /** The anchor point before any offset. */
  point: { x: number; y: number };
  /** The values a guide was placed at, one per repeat or one for all. */
  values?: CalcResult[];
  /** The glyph a data anchor follows. */
  glyph?: GlyphDatum;
  /** Set when the anchor's target is not drawn, such as a filtered-out repeat. */
  missing?: string;
}

/** One element as drawn, with the box that selects and moves it. */
export interface ResolvedElement {
  id: string;
  kind: CompositionElement["kind"];
  name: string;
  bounds: Bounds;
  /** Each repeat of a chart unit. */
  instances?: ResolvedInstance[];
  anchor?: ResolvedAnchor;
}

export interface CompositionScene {
  width: number;
  height: number;
  background: string;
  /** The CSS family text draws in unless a node sets its own. */
  fontFamily: string;
  nodes: SceneNode[];
  elements: ResolvedElement[];
}

export const NO_DATA: CompositionData = {
  allIds: [],
  liveIds: [],
  column: () => ({}),
};

/**
 * Resolves a definition into the nodes the artboard draws. Viewing, editing,
 * and PNG output all draw this one scene.
 */
export function resolveComposition(
  definition: CompositionDefinition,
  measure: MeasureText,
  data: CompositionData = NO_DATA
): CompositionScene {
  // Text without a family of its own measures in the artboard's.
  const font = definition.artboard.font;
  const measureText: MeasureText = font
    ? (text, fontSize, fontWeight, style) =>
        measure(text, fontSize, fontWeight, {
          ...style,
          font: style?.font ?? font,
        })
    : measure;
  // Units resolve first, so guides and annotations can find their frames.
  const units = new Map<string, ResolvedUnit>();
  for (const element of definition.elements)
    if (element.kind === "unit")
      units.set(element.id, resolveUnit(definition, element, data));

  const nodes: SceneNode[] = [];
  const elements: ResolvedElement[] = [];
  for (const element of definition.elements) {
    switch (element.kind) {
      case "text": {
        const node = resolveText(element, measureText, definition, data);
        nodes.push(node);
        elements.push({
          id: element.id,
          kind: element.kind,
          name: element.name,
          bounds: textBounds(element, node),
        });
        break;
      }
      case "unit": {
        const unit = units.get(element.id)!;
        pushAll(nodes, unit.nodes);
        elements.push({
          id: element.id,
          kind: element.kind,
          name: element.name,
          bounds: unit.bounds,
          instances: unit.instances,
        });
        break;
      }
      case "guide": {
        const guide = resolveGuide(
          element,
          definition,
          data,
          units,
          measureText
        );
        nodes.push(...guide.nodes);
        elements.push({
          id: element.id,
          kind: element.kind,
          name: element.name,
          bounds: guide.bounds,
          anchor: guide.anchor,
        });
        break;
      }
      case "legend": {
        const legend = resolveLegend(
          element,
          definition,
          data,
          measureText,
          units
        );
        nodes.push(...legend.nodes);
        elements.push({
          id: element.id,
          kind: element.kind,
          name: element.name,
          bounds: legend.bounds,
        });
        break;
      }
      case "annotation": {
        const note = resolveAnnotation(
          element,
          units,
          measureText,
          definition,
          data
        );
        nodes.push(...note.nodes);
        elements.push({
          id: element.id,
          kind: element.kind,
          name: element.name,
          bounds: note.bounds,
          anchor: note.anchor,
        });
        break;
      }
    }
  }
  return {
    width: definition.artboard.width,
    height: definition.artboard.height,
    background: definition.artboard.background,
    fontFamily: fontFamily(font),
    // Shaded regions go beneath the marks they sit behind, whatever the
    // element order, so a projection tint never covers a band or a click.
    nodes: [
      ...nodes.filter((node) => node.under),
      ...nodes.filter((node) => !node.under),
    ],
    elements,
  };
}

export function lineHeight(fontSize: number) {
  return Math.round(fontSize * 1.25);
}

/** A text node's type settings, from an element's style. */
function typeOf(style: TextStyle) {
  return {
    fontFamily: style.font ? fontFamily(style.font) : undefined,
    italic: style.italic || undefined,
    tracking: style.tracking || undefined,
    anchor: style.align ?? ("start" as const),
  };
}

function resolveText(
  element: TextElement,
  measureText: MeasureText,
  definition: CompositionDefinition,
  data: CompositionData
): TextNode {
  const lines = wrapText(
    fillCalcTokens(element.text, definition, data),
    element.width,
    element.fontSize,
    element.fontWeight,
    measureText,
    element
  );
  // Aligned text sits in the element's width, so a centered title centers in it.
  const across = { start: 0, middle: 0.5, end: 1 }[element.align ?? "start"];
  const step = lineHeight(element.fontSize);
  return {
    type: "text",
    key: element.id,
    elementId: element.id,
    x: element.x + across * element.width,
    lines: lines.map((text, index) => ({
      text,
      // The first baseline sits one ascent below the element's top.
      y: element.y + Math.round(element.fontSize * 0.95) + index * step,
    })),
    fontSize: element.fontSize,
    fontWeight: element.fontWeight,
    fill: element.color,
    ...typeOf(element),
  };
}

function textBounds(element: TextElement, node: TextNode): Bounds {
  return {
    x: element.x,
    y: element.y,
    width: element.width,
    height: Math.max(1, node.lines.length) * lineHeight(element.fontSize),
  };
}

/** Breaks text at spaces so each line fits the width. Newlines always break. */
export function wrapText(
  text: string,
  width: number,
  fontSize: number,
  fontWeight: number,
  measureText: MeasureText,
  style?: TextStyle
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && measureText(candidate, fontSize, fontWeight, style) > width) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * The x of a value on a repeat's position scale, at the middle of its bin, or
 * along its numeric x scale.
 */
export function positionX(
  instance: ResolvedInstance,
  value: { number?: number; text?: string }
): number | undefined {
  const position = instance.position;
  if (!position && instance.xy) {
    const number =
      value.number ??
      (value.text?.trim() ? readNumber(value.text.trim()) : undefined);
    if (number === undefined || !Number.isFinite(number)) return undefined;
    const [min, max] = instance.xy.x.domain;
    if (number < min || number > max) return undefined;
    return numericPixel(instance.xy.x, number);
  }
  if (!position || !position.bins.length) return undefined;
  let key: string | undefined;
  if (position.scale.interval) {
    const time = timestampOf(value.number) ?? timestampOf(value.text);
    if (time === undefined) return undefined;
    key = periodKey(periodStart(time, position.scale.interval));
  } else {
    key =
      value.text ??
      (value.number === undefined ? undefined : String(value.number));
  }
  const index = position.bins.findIndex((bin) => bin.key === key);
  if (index < 0) return undefined;
  const band = instance.frame.width / position.bins.length;
  return instance.frame.x + (index + 0.5) * band;
}

/**
 * A key for a mark's categories: a swatch and a label per category, in a
 * row or a column from the element's position. It reads the same category
 * order and colors the mark draws with.
 */
function resolveLegend(
  legend: LegendElement,
  definition: CompositionDefinition,
  data: CompositionData,
  measureText: MeasureText,
  units: Map<string, ResolvedUnit>
) {
  const unit = definition.elements.find(
    (element): element is UnitElement =>
      element.kind === "unit" && element.id === legend.unitId
  );
  const scale = legend.scaleId
    ? definition.scales.find(
        (item): item is ValueScale =>
          item.kind === "value" && item.id === legend.scaleId
      )
    : undefined;
  if (scale)
    return resolveRampLegend(
      legend,
      scale,
      definition,
      units,
      measureText,
      data
    );
  if (legend.items?.length)
    return resolveKeyLegend(legend, unit, definition, measureText);
  const mark = unit?.marks.find((item) => item.id === legend.markId);
  const entries =
    unit && mark ? markCategories(mark, markRows(unit, mark, data)) : [];
  const nodes: SceneNode[] = [];
  const swatch = Math.round(legend.fontSize * 0.9);
  const gap = 6;
  const step = Math.round(legend.fontSize * 1.5);
  let x = legend.x;
  let y = legend.y;
  let width = 0;
  // A row wraps before it runs off the artboard, or past the set width.
  const maxWidth =
    legend.width ?? Math.max(80, definition.artboard.width - legend.x - 16);
  entries.forEach((entry, index) => {
    const entryWidth =
      swatch + 4 + measureText(entry.key, legend.fontSize, 400) + gap * 2;
    if (
      legend.direction === "row" &&
      x > legend.x &&
      x + entryWidth - gap * 2 > legend.x + maxWidth
    ) {
      x = legend.x;
      y += step;
    }
    nodes.push({
      type: "rect",
      key: `${legend.id}:${index}:swatch`,
      elementId: legend.id,
      x,
      y: y + (step - swatch) / 2,
      width: swatch,
      height: swatch,
      fill: entry.color,
    });
    nodes.push({
      type: "text",
      key: `${legend.id}:${index}:label`,
      elementId: legend.id,
      x: x + swatch + 4,
      lines: [{ text: entry.key, y: y + step / 2 + legend.fontSize * 0.35 }],
      fontSize: legend.fontSize,
      fontWeight: 400,
      fill: legend.color,
      anchor: "start",
    });
    if (legend.direction === "row") {
      x += entryWidth;
      width = Math.max(width, x - legend.x);
    } else {
      y += step;
      width = Math.max(width, entryWidth);
    }
  });
  if (!entries.length)
    return {
      nodes,
      bounds: { x: legend.x, y: legend.y, width: 80, height: step },
    };
  return {
    nodes,
    bounds: {
      x: legend.x,
      y: legend.y,
      width,
      height:
        legend.direction === "row"
          ? y - legend.y + step
          : entries.length * step,
    },
  };
}

/**
 * A key of chosen marks: each entry draws the mark's own glyph, such as a
 * band's fill, a path's stroke, a muted series, or a summary's median, with
 * its label. A band reads as it is drawn: over the bands before it.
 */
function resolveKeyLegend(
  legend: LegendElement,
  unit: UnitElement | undefined,
  definition: CompositionDefinition,
  measureText: MeasureText
) {
  const nodes: SceneNode[] = [];
  const swatch = Math.round(legend.fontSize * 0.9);
  const glyphWidth = Math.round(legend.fontSize * 1.8);
  const gap = 8;
  const step = Math.round(legend.fontSize * 1.5);
  const maxWidth =
    legend.width ?? Math.max(80, definition.artboard.width - legend.x - 16);
  let x = legend.x;
  let y = legend.y;
  let width = 0;
  (legend.items ?? []).forEach((item, index) => {
    const mark = unit?.marks.find((entry) => entry.id === item.markId);
    const entryWidth =
      glyphWidth + 5 + measureText(item.label, legend.fontSize, 400) + gap * 2;
    if (
      legend.direction === "row" &&
      x > legend.x &&
      x + entryWidth - gap * 2 > legend.x + maxWidth
    ) {
      x = legend.x;
      y += step;
    }
    const middle = y + step / 2;
    const key = `${legend.id}:${index}`;
    if (mark)
      nodes.push(
        ...keyGlyph(mark, item.part, unit!, {
          key,
          elementId: legend.id,
          x,
          middle,
          width: glyphWidth,
          swatch,
        })
      );
    nodes.push({
      type: "text",
      key: `${key}:label`,
      elementId: legend.id,
      x: x + glyphWidth + 5,
      lines: [{ text: item.label, y: middle + legend.fontSize * 0.35 }],
      fontSize: legend.fontSize,
      fontWeight: 400,
      fill: legend.color,
      anchor: "start",
    });
    if (legend.direction === "row") {
      x += entryWidth;
      width = Math.max(width, x - legend.x);
    } else {
      y += step;
      width = Math.max(width, entryWidth);
    }
  });
  const rows =
    legend.direction === "row"
      ? (y - legend.y) / step + 1
      : (legend.items?.length ?? 1);
  return {
    nodes,
    bounds: {
      x: legend.x,
      y: legend.y,
      width: Math.max(width, 40),
      height: Math.max(1, rows) * step,
    },
  };
}

/** The glyph a key legend draws for one part of a mark. */
function keyGlyph(
  mark: MarkDefinition,
  part: LegendPart | undefined,
  unit: UnitElement,
  slot: {
    key: string;
    elementId: string;
    x: number;
    middle: number;
    width: number;
    swatch: number;
  }
): SceneNode[] {
  const base = { key: `${slot.key}:glyph`, elementId: slot.elementId };
  const rect = (fill: string, opacity?: number): RectNode => ({
    ...base,
    type: "rect",
    x: slot.x,
    y: slot.middle - slot.swatch / 2,
    width: slot.width,
    height: slot.swatch,
    fill,
    opacity,
  });
  const line = (stroke: string, strokeWidth: number): LineNode => ({
    ...base,
    type: "line",
    x1: slot.x,
    x2: slot.x + slot.width,
    y1: slot.middle,
    y2: slot.middle,
    stroke,
    strokeWidth,
  });
  const dot = (fill: string, r: number): CircleNode => ({
    ...base,
    key: `${slot.key}:dot`,
    type: "circle",
    cx: slot.x + slot.width / 2,
    cy: slot.middle,
    r: Math.min(r, slot.swatch / 2 + 1),
    fill,
  });
  switch (mark.type) {
    case "band": {
      // Nested bands draw widest first, so a band shows through the ones
      // under it in the same fill.
      let clear = 1;
      for (const other of unit.marks) {
        if (other.type === "band" && other.fill === mark.fill)
          clear *= 1 - other.opacity;
        if (other.id === mark.id) break;
      }
      return [rect(mark.fill, 1 - clear)];
    }
    case "path":
      // A filled shape and a band of varying width key as a swatch.
      if (mark.close || mark.widthField)
        return [
          rect(
            part === "muted"
              ? (mark.mutedStroke ?? MUTED_MARK)
              : ((mark.close ? mark.fill : undefined) ?? mark.stroke),
            mark.opacity
          ),
        ];
      return [
        part === "muted"
          ? line(mark.mutedStroke ?? MUTED_MARK, mark.strokeWidth)
          : line(mark.stroke, Math.max(1.5, mark.strokeWidth)),
      ];
    case "point":
      return [
        dot(
          part === "muted" ? (mark.mutedFill ?? MUTED_MARK) : mark.fill,
          mark.radius
        ),
      ];
    case "summary":
      return part === "median"
        ? [line(INK, 1.5), dot(INK, 4)]
        : [rect(mark.fill, mark.opacity)];
    case "strip":
      return [
        rect(part === "missing" ? (mark.missing ?? MUTED_MARK) : mark.fill),
      ];
    case "density":
      return [rect(mark.fill, mark.opacity)];
    case "span":
      return [rect(mark.fill)];
    case "horizon":
      return [rect(part === "muted" ? mark.negative : mark.positive)];
    case "stack":
    case "waffle":
    case "bar":
    case "donut":
      return [rect(mark.colors[0] ?? INK)];
    case "waterfall":
      return [rect(part === "muted" ? mark.down : mark.up)];
  }
}

/**
 * A key for a value scale: swatches along its ramp from the lowest drawn
 * value to the highest, labeled at the ends. A diverging scale runs from
 * minus the largest magnitude through its center to plus, labeled at zero.
 */
function resolveRampLegend(
  legend: LegendElement,
  scale: ValueScale,
  definition: CompositionDefinition,
  units: Map<string, ResolvedUnit>,
  measureText: MeasureText,
  data: CompositionData
) {
  // The drawn extent: every strip glyph of a mark on this scale, or every
  // change in median that colors a summary's markers.
  let max = 0;
  let min = Infinity;
  let changes = false;
  // A density shaded by this scale keys its x axis's extent.
  let shaded: [number, number] | undefined;
  for (const element of definition.elements) {
    if (element.kind !== "unit") continue;
    // A path or point shaded by a field keys that field's extent.
    for (const mark of element.marks) {
      if (
        (mark.type !== "path" && mark.type !== "point") ||
        mark.valueScaleId !== scale.id ||
        !mark.valueField
      )
        continue;
      const column = data.column(mark.valueField);
      let low = Infinity;
      let high = -Infinity;
      for (const id of data.allIds) {
        const value = readNumber(column[id]);
        if (value === undefined) continue;
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
      if (Number.isFinite(low)) shaded = [low, high];
    }
    if (
      element.marks.some(
        (mark) => mark.type === "density" && mark.colorScaleId === scale.id
      )
    ) {
      const domain = units.get(element.id)?.instances[0]?.xy?.x.domain;
      if (domain) shaded = domain;
    }
    const markIds = new Set(
      element.marks
        .filter(
          (mark) =>
            (mark.type === "strip" || mark.type === "summary") &&
            mark.valueScaleId === scale.id
        )
        .map((mark) => mark.id)
    );
    if (!markIds.size) continue;
    for (const node of units.get(element.id)?.nodes ?? []) {
      if ((node.type !== "rect" && node.type !== "circle") || !node.glyph)
        continue;
      if (!markIds.has(node.glyph.markId) || node.glyph.missing) continue;
      const summary = node.glyph.summary;
      if (summary) {
        if (summary.change === undefined) continue;
        changes = true;
      }
      const value = summary ? summary.change! : node.glyph.value;
      max = Math.max(max, Math.abs(value), node.glyph.scaleMax ?? 0);
      min = Math.min(min, value);
    }
  }
  if (min === Infinity) min = 0;
  // A fixed end keys the ramp to it; values past it share the end color.
  if (scale.max !== undefined) {
    max = scale.max;
    min = Math.max(min, scale.center !== undefined ? -scale.max : min);
  }
  if (shaded && max === 0) {
    min = shaded[0];
    max =
      scale.center !== undefined
        ? Math.max(Math.abs(shaded[0]), Math.abs(shaded[1]))
        : shaded[1];
  }
  // A set low end keys the ramp from it, whatever the lowest drawn value.
  if (scale.min !== undefined && scale.center === undefined) {
    min = scale.min;
    if (shaded) shaded = [scale.min, shaded[1]];
  }
  const format = (value: number) =>
    changes ? `${Math.round(value * 100)}%` : formatCalcValue(value, "number");
  const diverging = scale.center !== undefined;
  if (scale.breaks)
    return resolveClassLegend(legend, scale, format, measureText);
  if (scale.stops && !diverging && legend.direction === "row")
    return resolveStopsLegend(legend, scale, max, format, measureText);
  const steps = diverging ? 9 : 7;
  const swatch = Math.round(legend.fontSize * 0.9);
  const step = Math.round(legend.fontSize * 1.5);
  const nodes: SceneNode[] = [];
  const row = legend.direction === "row";
  // A row's swatches share the key's width when it has one.
  const across =
    row && legend.width ? Math.max(1, legend.width / steps - 1) : swatch;
  for (let index = 0; index < steps; index += 1) {
    const share = steps > 1 ? index / (steps - 1) : 0;
    const value = diverging
      ? -max + share * 2 * max
      : min + share * (max - min);
    const fill = shaded
      ? shadeColor(scale, value, shaded)
      : diverging
        ? valueColorSigned(scale, value, max)
        : rampColor(scale, value, max);
    nodes.push({
      type: "rect",
      key: `${legend.id}:${index}:swatch`,
      elementId: legend.id,
      x: row ? legend.x + index * (across + 1) : legend.x,
      y: row ? legend.y + (step - swatch) / 2 : legend.y + index * (swatch + 1),
      width: across,
      height: swatch,
      fill,
    });
  }
  const rampLength = steps * ((row ? across : swatch) + 1) - 1;
  const low = diverging ? `−${format(max)}` : format(min);
  const high = diverging ? `+${format(max)}` : format(max);
  type Label = {
    text: string;
    x: number;
    y: number;
    anchor: "start" | "middle" | "end";
  };
  const own = legend.labels;
  const labels: Label[] = own
    ? own.flatMap((text, index): Label[] => {
        const share = own.length > 1 ? index / (own.length - 1) : 0;
        if (!text.trim()) return [];
        return [
          row
            ? {
                text,
                x: legend.x + share * rampLength,
                y: legend.y + step + legend.fontSize,
                anchor:
                  index === 0
                    ? "start"
                    : index === own.length - 1
                      ? "end"
                      : "middle",
              }
            : {
                text,
                x: legend.x + swatch + 4,
                y:
                  legend.y +
                  legend.fontSize * 0.9 +
                  share * (rampLength - legend.fontSize * 0.9),
                anchor: "start",
              },
        ];
      })
    : row
      ? [
          {
            text: low,
            x: legend.x,
            y: legend.y + step + legend.fontSize,
            anchor: "start",
          },
          {
            text: high,
            x: legend.x + rampLength,
            y: legend.y + step + legend.fontSize,
            anchor: "end",
          },
        ]
      : [
          {
            text: low,
            x: legend.x + swatch + 4,
            y: legend.y + legend.fontSize * 0.9,
            anchor: "start",
          },
          {
            text: high,
            x: legend.x + swatch + 4,
            y: legend.y + rampLength,
            anchor: "start",
          },
        ];
  if (diverging && !own)
    labels.push(
      row
        ? {
            text: "0",
            x: legend.x + rampLength / 2,
            y: legend.y + step + legend.fontSize,
            anchor: "middle",
          }
        : {
            text: "0",
            x: legend.x + swatch + 4,
            y: legend.y + rampLength / 2 + legend.fontSize * 0.35,
            anchor: "start",
          }
    );
  nodes.push({
    type: "text",
    key: `${legend.id}:title`,
    elementId: legend.id,
    x: legend.x,
    lines: [{ text: scale.name, y: legend.y - 4 }],
    fontSize: legend.fontSize,
    fontWeight: 600,
    fill: legend.color,
    anchor: "start",
  });
  labels.forEach((label, index) =>
    nodes.push({
      type: "text",
      key: `${legend.id}:${index}:label`,
      elementId: legend.id,
      x: label.x,
      lines: [{ text: label.text, y: label.y }],
      fontSize: legend.fontSize,
      fontWeight: 400,
      fill: legend.color,
      anchor: label.anchor,
    })
  );
  const labelWidth = Math.max(
    0,
    ...labels.map((label) => measureText(label.text, legend.fontSize, 400))
  );
  return {
    nodes,
    bounds: row
      ? {
          x: legend.x,
          y: legend.y - legend.fontSize - 4,
          width: Math.max(rampLength, labelWidth * 2),
          height: step + legend.fontSize * 2 + 8,
        }
      : {
          x: legend.x,
          y: legend.y - legend.fontSize - 4,
          width: swatch + 8 + labelWidth,
          height: rampLength + legend.fontSize + 8,
        },
  };
}

/**
 * A key for a scale of classes: one flat swatch per class, low to high. Each
 * names its class by its edges, or by the legend's own labels. In a row the
 * text sits under its swatch, and default labels that would collide are left out.
 */
function resolveClassLegend(
  legend: LegendElement,
  scale: ValueScale,
  format: (value: number) => string,
  measureText: MeasureText
) {
  const breaks = scale.breaks!;
  const row = legend.direction === "row";
  const size = Math.round(legend.fontSize * 1.1);
  const across =
    row && legend.width
      ? Math.max(1, legend.width / scale.colors.length - 1)
      : Math.round(legend.fontSize * 1.8);
  const nodes: SceneNode[] = [];
  const top = legend.y + 4;
  const last = scale.colors.length - 1;
  let right = legend.x;
  let labelRight = -Infinity;
  scale.colors.forEach((fill, index) => {
    const x = row ? legend.x + index * (across + 1) : legend.x;
    const y = row ? top : top + index * (size + 3);
    nodes.push({
      type: "rect",
      key: `${legend.id}:${index}:swatch`,
      elementId: legend.id,
      x,
      y,
      width: across,
      height: size,
      fill,
    });
    right = Math.max(right, x + across);
    const text = legend.labels
      ? (legend.labels[index] ?? "")
      : index === 0
        ? `< ${format(breaks[0]!)}`
        : index === last
          ? `≥ ${format(breaks[last - 1]!)}`
          : row
            ? format(breaks[index - 1]!)
            : `${format(breaks[index - 1]!)}–${format(breaks[index]!)}`;
    if (!text.trim()) return;
    const width = measureText(text, legend.fontSize, 400);
    const left = row ? x + across / 2 - width / 2 : x + across + 5;
    if (row && !legend.labels && left < labelRight + 4) return;
    nodes.push({
      type: "text",
      key: `${legend.id}:${index}:label`,
      elementId: legend.id,
      x: row ? x + across / 2 : left,
      lines: [
        {
          text,
          y: row
            ? y + size + legend.fontSize + 2
            : y + size / 2 + legend.fontSize * 0.35,
        },
      ],
      fontSize: legend.fontSize,
      fontWeight: 400,
      fill: legend.color,
      anchor: row ? "middle" : "start",
    });
    labelRight = left + width;
    right = Math.max(right, labelRight);
  });
  nodes.push({
    type: "text",
    key: `${legend.id}:title`,
    elementId: legend.id,
    x: legend.x,
    lines: [{ text: scale.name, y: legend.y - 4 }],
    fontSize: legend.fontSize,
    fontWeight: 600,
    fill: legend.color,
    anchor: "start",
  });
  const length = row
    ? size + legend.fontSize + 6
    : scale.colors.length * (size + 3);
  return {
    nodes,
    bounds: {
      x: legend.x,
      y: legend.y - legend.fontSize - 4,
      width: right - legend.x,
      height: legend.fontSize + 8 + length,
    },
  };
}

/** A stop's value to two significant digits, so the key reads 30, not 29.7. */
function roundStop(value: number) {
  if (value === 0) return 0;
  const magnitude = 10 ** (Math.floor(Math.log10(Math.abs(value))) - 1);
  return Math.round(value / magnitude) * magnitude;
}

/**
 * A key for a ramp with placed stops: one swatch per color band, each as
 * wide as the share of the ramp it covers, labeled with the value where it
 * starts. Labels that would collide are left out.
 */
function resolveStopsLegend(
  legend: LegendElement,
  scale: ValueScale,
  max: number,
  format: (value: number) => string,
  measureText: MeasureText
) {
  const stops = scale.stops!;
  const height = Math.round(legend.fontSize * 0.9);
  // Narrow bands still get a readable swatch.
  const unit = Math.max(6, Math.round(legend.fontSize * 1.6));
  const nodes: SceneNode[] = [];
  const inverse = (share: number) =>
    scale.transform === "sqrt"
      ? (share * Math.sqrt(max)) ** 2
      : scale.transform === "log"
        ? Math.expm1(share * Math.log1p(max))
        : share * max;
  let x = legend.x;
  let labelRight = -Infinity;
  const top = legend.y + 4;
  stops.forEach((stop, index) => {
    const color = scale.colors[index]!;
    if (index > 0 && scale.colors[index - 1] === color) return;
    nodes.push({
      type: "rect",
      key: `${legend.id}:${index}:swatch`,
      elementId: legend.id,
      x,
      y: top,
      width: unit,
      height,
      fill: color,
    });
    const text = legend.labels
      ? (legend.labels[index] ?? "")
      : format(roundStop(inverse(stop)));
    const width = measureText(text, legend.fontSize, 400);
    if (text.trim() && x >= labelRight + 4) {
      nodes.push({
        type: "text",
        key: `${legend.id}:${index}:label`,
        elementId: legend.id,
        x,
        lines: [{ text, y: top + height + legend.fontSize + 2 }],
        fontSize: legend.fontSize,
        fontWeight: 400,
        fill: legend.color,
        anchor: "start",
      });
      labelRight = x + width;
    }
    x += unit + 1;
  });
  nodes.push({
    type: "text",
    key: `${legend.id}:title`,
    elementId: legend.id,
    x: legend.x,
    lines: [{ text: scale.name, y: legend.y - 4 }],
    fontSize: legend.fontSize,
    fontWeight: 600,
    fill: legend.color,
    anchor: "start",
  });
  return {
    nodes,
    bounds: {
      x: legend.x,
      y: legend.y - legend.fontSize - 4,
      width: Math.max(x - legend.x, labelRight - legend.x),
      height: height + legend.fontSize * 2 + 10,
    },
  };
}

/** The y of a numeric value on a repeat's y scale, for horizontal guides. */
export function positionY(
  instance: ResolvedInstance,
  value: { number?: number; text?: string }
): number | undefined {
  if (!instance.xy) return undefined;
  const number =
    value.number ??
    (value.text?.trim() ? Number(value.text.trim()) : undefined);
  if (number === undefined || !Number.isFinite(number)) return undefined;
  const [min, max] = instance.xy.y.domain;
  if (number < min || number > max) return undefined;
  return numericPixel(instance.xy.y, number);
}

const emptyBounds = (x: number, y: number): Bounds => ({
  x,
  y,
  width: 24,
  height: 16,
});

function resolveGuide(
  guide: GuideElement,
  definition: CompositionDefinition,
  data: CompositionData,
  units: Map<string, ResolvedUnit>,
  measureText: MeasureText
) {
  const nodes: SceneNode[] = [];
  const unit = units.get(guide.unitId);
  const value = guide.value;
  const calc =
    value.kind === "calc"
      ? definition.calculations.find((item) => item.id === value.calcId)
      : undefined;
  const instances = unit ? guideRepeats(guide, unit.instances) : [];
  if (!unit || !instances.length)
    return {
      nodes,
      bounds: emptyBounds(guide.x, guide.y),
      anchor: {
        kind: "guide" as const,
        point: { x: guide.x, y: guide.y },
        missing: !unit
          ? "The guide's chart unit is not on the page."
          : "None of the guide's repeats is drawn.",
      },
    };
  const paper = definition.artboard.background;
  // A paper-colored casing under the rule keeps it legible over dense marks.
  const rule = (
    key: string,
    instanceKey: string | undefined,
    ends: { x1: number; y1: number; x2: number; y2: number }
  ) => {
    nodes.push({
      type: "line",
      key,
      elementId: guide.id,
      instanceKey,
      ...ends,
      stroke: guide.color,
      strokeWidth: 1.5,
      dash: "5 3",
      casing: paper,
    });
  };
  const perRepeat = calc?.population === "repeat";
  const values: CalcResult[] = [];
  // A rule per repeat when each repeat has its own value; otherwise one rule.
  const groups = perRepeat
    ? instances.map((instance) => [instance])
    : [instances];
  let label: { x: number; y: number; text: string } | undefined;
  const horizontal = guide.axis === "y";
  const mapped = instances.some((instance) => instance.geo);
  groups.forEach((group, index) => {
    const first = group[0]!;
    let input: { number?: number; text?: string } | undefined;
    let text = guide.label;
    if (value.kind === "constant") {
      input = { text: value.value };
    } else if (calc) {
      const result = evaluateCalc(calc, data, perRepeat ? first : undefined);
      values.push(result);
      if (result.value !== undefined)
        input =
          result.kind === "date"
            ? { number: result.value }
            : { text: String(result.value) };
      text = text.replace(/\{value\}/g, result.text);
    }
    if (!input) return;
    if (mapped) {
      // On a map a rule is one parallel or meridian.
      const place = input.number ?? Number(input.text);
      if (!Number.isFinite(place)) return;
      group.forEach((item, part) => {
        if (!item.geo || !item.xy) return;
        nodes.push({
          type: "shape",
          key: `${guide.id}:${index}:${part}`,
          elementId: guide.id,
          instanceKey: perRepeat ? first.key : undefined,
          d: item.geo.guide(horizontal ? "y" : "x", place),
          stroke: guide.color,
          strokeWidth: 1.5,
          dash: "5 3",
          clip: item.frame,
        });
        const other = item.xy[horizontal ? "x" : "y"].domain;
        const middle = (other[0] + other[1]) / 2;
        const at = horizontal
          ? item.geo.place(middle, place)
          : item.geo.place(place, middle);
        if (text && at && !label)
          label = { x: at[0] + 4 + guide.x, y: at[1] - 5 + guide.y, text };
      });
      return;
    }
    if (horizontal) {
      // A horizontal rule per frame, at the value on that frame's own y
      // scale, with the shade above or below it.
      group.forEach((item, part) => {
        const y = positionY(item, input);
        if (y === undefined) return;
        if (guide.shade && guide.shade !== "none") {
          const above = guide.shade === "after";
          nodes.push({
            type: "rect",
            key: `${guide.id}:${index}:${part}:shade`,
            elementId: guide.id,
            instanceKey: perRepeat ? first.key : undefined,
            x: item.frame.x,
            y: above ? item.frame.y : y,
            width: item.frame.width,
            height: above
              ? y - item.frame.y
              : item.frame.y + item.frame.height - y,
            fill: guide.color,
            opacity: 0.08,
            under: true,
          });
        }
        rule(
          `${guide.id}:${index}:${part}`,
          perRepeat ? first.key : undefined,
          {
            x1: item.frame.x - 3,
            x2: item.frame.x + item.frame.width + 3,
            y1: y,
            y2: y,
          }
        );
        if (text && !label)
          label = {
            x: item.frame.x + 4 + guide.x,
            y: y - 5 + guide.y,
            text,
          };
      });
      return;
    }
    const x = positionX(first, input);
    if (x === undefined) return;
    if (guide.shade && guide.shade !== "none")
      group.forEach((item, part) => {
        const after = guide.shade === "after";
        nodes.push({
          type: "rect",
          key: `${guide.id}:${index}:${part}:shade`,
          elementId: guide.id,
          instanceKey: perRepeat ? first.key : undefined,
          x: after ? x + (item.frame.x - first.frame.x) : item.frame.x,
          y: item.frame.y,
          width: after
            ? item.frame.x +
              item.frame.width -
              (x + (item.frame.x - first.frame.x))
            : x + (item.frame.x - first.frame.x) - item.frame.x,
          height: item.frame.height,
          fill: guide.color,
          opacity: 0.08,
          under: true,
        });
      });
    // Repeats stacked in one column share a rule that runs through the gaps.
    const segments = group.every((item) => item.frame.x === first.frame.x)
      ? [
          {
            top: Math.min(...group.map((item) => item.frame.y)),
            bottom: Math.max(
              ...group.map((item) => item.frame.y + item.frame.height)
            ),
            offset: 0,
          },
        ]
      : group.map((item) => ({
          top: item.frame.y,
          bottom: item.frame.y + item.frame.height,
          offset: item.frame.x - first.frame.x,
        }));
    segments.forEach((segment, part) => {
      rule(`${guide.id}:${index}:${part}`, perRepeat ? first.key : undefined, {
        x1: x + segment.offset,
        x2: x + segment.offset,
        y1: segment.top - 3,
        y2: segment.bottom + 3,
      });
    });
    // The label sits under the rule, below any position labels.
    if (text && !label)
      label = {
        x: x + 4 + guide.x,
        y: segments[segments.length - 1]!.bottom + 30 + guide.y,
        text,
      };
  });
  if (label)
    nodes.push({
      type: "text",
      key: `${guide.id}:label`,
      elementId: guide.id,
      x: label.x,
      lines: [{ text: label.text, y: label.y }],
      fontSize: 11,
      fontWeight: 600,
      fill: guide.color,
      anchor: "start",
      halo: paper,
    });
  if (mapped && nodes.length) {
    const frames = instances.map((instance) => instance.frame);
    const x = Math.min(...frames.map((frame) => frame.x));
    const y = Math.min(...frames.map((frame) => frame.y));
    return {
      nodes,
      bounds: {
        x,
        y,
        width: Math.max(...frames.map((frame) => frame.x + frame.width)) - x,
        height: Math.max(...frames.map((frame) => frame.y + frame.height)) - y,
      },
      anchor: { kind: "guide" as const, point: { x, y }, values },
    };
  }
  const lines = nodes.filter((node): node is LineNode => node.type === "line");
  if (!lines.length)
    return {
      nodes,
      bounds: emptyBounds(unit.bounds.x, unit.bounds.y),
      anchor: {
        kind: "guide" as const,
        point: { x: unit.bounds.x, y: unit.bounds.y },
        values,
        missing: horizontal
          ? "The guide's value falls outside the unit's y scale."
          : "The guide's value falls outside the unit's position scale.",
      },
    };
  const left = Math.min(
    ...lines.flatMap((line) => [line.x1, line.x2]),
    label?.x ?? Infinity
  );
  const right = Math.max(
    ...lines.flatMap((line) => [line.x1, line.x2]),
    label ? label.x + measureText(label.text, 11, 600) : -Infinity
  );
  const top = Math.min(
    ...lines.flatMap((line) => [line.y1, line.y2]),
    label ? label.y - 11 : Infinity
  );
  const bottom = Math.max(
    ...lines.flatMap((line) => [line.y1, line.y2]),
    label ? label.y + 3 : -Infinity
  );
  return {
    nodes,
    bounds: {
      x: left - 3,
      y: top,
      width: Math.max(6, right - left + 6),
      height: bottom - top,
    },
    anchor: {
      kind: "guide" as const,
      point: { x: lines[0]!.x1, y: lines[0]!.y1 },
      values,
    },
  };
}

/** True when a glyph's label, or its order value, equals the `at` text. */
function matchesAt(glyph: GlyphDatum, at: string | undefined) {
  const wanted = at?.trim().toLowerCase();
  if (!wanted) return false;
  return (
    glyph.bin.label.trim().toLowerCase() === wanted ||
    glyph.bin.key.trim().toLowerCase() === wanted
  );
}

/** Replaces `{label}`, `{value}`, `{x}`, and `{y}` with a glyph's values. */
export function fillGlyphTokens(text: string, glyph: GlyphDatum) {
  return text
    .replace(/\{value\}/g, formatCalcValue(glyph.value, "number"))
    .replace(/\{label\}/g, glyph.bin.label)
    .replace(
      /\{x\}/g,
      glyph.point ? formatCalcValue(glyph.point.x, "number") : "{x}"
    )
    .replace(
      /\{y\}/g,
      glyph.point ? formatCalcValue(glyph.point.y, "number") : "{y}"
    );
}

function glyphCenter(node: RectNode | CircleNode) {
  return node.type === "rect"
    ? { x: node.x + node.width / 2, y: node.y + node.height / 2 }
    : { x: node.cx, y: node.cy };
}

function resolveAnnotation(
  note: AnnotationElement,
  units: Map<string, ResolvedUnit>,
  measureText: MeasureText,
  definition: CompositionDefinition,
  data: CompositionData
) {
  const paper = definition.artboard.background;
  const nodes: SceneNode[] = [];
  const anchor = note.anchor;
  let point: { x: number; y: number } | undefined;
  let glyph: GlyphDatum | undefined;
  let missing: string | undefined;
  // Calculation tokens such as {Total} fill as they do in page text.
  let text = fillCalcTokens(note.text, definition, data);
  if (anchor.kind === "page") {
    point = { x: note.x, y: note.y };
  } else {
    const unit = units.get(anchor.unitId);
    const instance = unit?.instances.find(
      (item) => item.key === anchor.instanceKey
    );
    if (!unit || !instance) {
      missing = "The repeat this annotation attaches to is not drawn.";
    } else if (anchor.kind === "frame") {
      point = {
        x: instance.frame.x + anchor.fx * instance.frame.width,
        y: instance.frame.y + anchor.fy * instance.frame.height,
      };
    } else {
      let picked: RectNode | CircleNode | undefined;
      const drawn = unit.nodes.flatMap((node) =>
        node.type === "raster" &&
        node.instanceKey === anchor.instanceKey &&
        node.key.split(":")[2] === anchor.markId
          ? Array.from({ length: node.count }, (_, item) =>
              rasterItem(node, item)
            )
          : [node]
      );
      for (const node of drawn) {
        if (node.type !== "rect" && node.type !== "circle") continue;
        if (
          node.glyph?.instanceKey !== anchor.instanceKey ||
          node.glyph.markId !== anchor.markId
        )
          continue;
        const value = node.glyph.value;
        if (anchor.pick === "at") {
          if (matchesAt(node.glyph, anchor.at)) picked = node;
          continue;
        }
        if (
          !picked ||
          (anchor.pick === "max" && value > picked.glyph!.value) ||
          (anchor.pick === "min" && value < picked.glyph!.value) ||
          anchor.pick === "last"
        )
          picked = node;
      }
      if (!picked)
        missing =
          anchor.pick === "at"
            ? `No glyph in this repeat is labeled ${anchor.at ?? "(empty)"}.`
            : "No glyph in this repeat passes the filters.";
      else {
        point = glyphCenter(picked);
        glyph = picked.glyph!;
        text = fillGlyphTokens(text, glyph);
      }
    }
  }
  if (!point)
    return {
      nodes,
      bounds: emptyBounds(note.x, note.y),
      anchor: { kind: anchor.kind, point: { x: note.x, y: note.y }, missing },
    };
  // Page text sits at its position; attached text sits at an offset from the anchor.
  const textX = anchor.kind === "page" ? point.x : point.x + note.x;
  const top =
    anchor.kind === "page" ? point.y : point.y + note.y - note.fontSize / 2;
  const lines = text.split("\n");
  const step = lineHeight(note.fontSize);
  const weight = note.fontWeight ?? 600;
  const width = Math.max(
    8,
    ...lines.map((line) => measureText(line, note.fontSize, weight, note))
  );
  // Centered or right-set text keeps its x and grows to the other sides.
  const boxX =
    textX - { start: 0, middle: 0.5, end: 1 }[note.align ?? "start"] * width;
  if (anchor.kind !== "page") {
    // Ring the anchor so the attachment reads even after a large nudge.
    nodes.push({
      type: "circle",
      key: `${note.id}:ring`,
      elementId: note.id,
      cx: point.x,
      cy: point.y,
      r: 5,
      fill: "none",
      stroke: note.color,
    });
    if (note.leader) {
      const toLeft = boxX + width / 2 < point.x;
      nodes.push({
        type: "line",
        key: `${note.id}:leader`,
        elementId: note.id,
        x1: point.x + (toLeft ? -5 : 5),
        y1: point.y,
        x2: toLeft ? boxX + width + 3 : boxX - 3,
        y2: top + step / 2,
        stroke: note.color,
        strokeWidth: 1,
      });
    }
  }
  nodes.push({
    type: "text",
    key: note.id,
    elementId: note.id,
    x: textX,
    lines: lines.map((line, index) => ({
      text: line,
      y: top + Math.round(note.fontSize * 0.95) + index * step,
    })),
    fontSize: note.fontSize,
    fontWeight: weight,
    fill: note.color,
    ...typeOf(note),
    halo: paper,
  });
  return {
    nodes,
    bounds: { x: boxX, y: top, width, height: lines.length * step },
    anchor: { kind: anchor.kind, point, glyph },
  };
}
