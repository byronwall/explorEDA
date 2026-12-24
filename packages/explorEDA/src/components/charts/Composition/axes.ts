import { scaleLinear, scaleLog, scaleTime } from "d3-scale";
import { finiteNumber, timestampOf } from "@/lib/valueParsing";
import type { datum } from "@/types/ChartTypes";
import {
  MUTED_INK,
  type NumericScale,
  type UnitElement,
} from "./compositionTypes";
import type { Bounds, SceneNode, TextNode } from "./resolveComposition";

/** A numeric scale as one repeat uses it: its domain and pixel range. */
export interface NumericAxis {
  scale: NumericScale;
  domain: [number, number];
  range: [number, number];
  /** The field holds dates, read as timestamps; ticks format as dates. */
  dates?: boolean;
}

/** A numeric scale's reading of a value: a number, or a date as its timestamp. */
export function readNumber(value: datum): number | undefined {
  return finiteNumber(value) ?? timestampOf(value);
}

/** True when a column's first readable value is a date rather than a number. */
export function isDateColumn(column: Record<number, datum>, ids: number[]) {
  for (const id of ids) {
    const value = column[id];
    if (value === null || value === undefined || value === "") continue;
    if (finiteNumber(value) !== undefined) return false;
    return timestampOf(value) !== undefined;
  }
  return false;
}

/** The stand-in y scale of a dot row: every point at the middle line. */
export const MIDDLE_SCALE: NumericScale = {
  id: "middle-line",
  kind: "numeric",
  name: "Middle",
  field: "",
  domain: "shared",
  zero: false,
  nice: false,
};

/** The stand-in y scale of a density: no ticks, the frame's height is the peak. */
export const DENSITY_SCALE: NumericScale = {
  id: "density-height",
  kind: "numeric",
  name: "Density",
  field: "",
  domain: "shared",
  zero: true,
  nice: false,
};

/** The stand-in x scale of bars: lengths from zero, or about zero when one mirrors. */
export const BAR_SCALE: NumericScale = {
  id: "bar-length",
  kind: "numeric",
  name: "Length",
  field: "length",
  domain: "shared",
  zero: true,
  nice: false,
};

/** Stand-in scales for a stacked area's y axis: shares, or totals. */
export const SHARE_SCALE: NumericScale = {
  id: "stack-share",
  kind: "numeric",
  name: "Share",
  field: "share",
  domain: "shared",
  zero: true,
  nice: false,
};

export const TOTAL_SCALE: NumericScale = {
  id: "stack-total",
  kind: "numeric",
  name: "Total",
  field: "total",
  domain: "shared",
  zero: true,
  nice: false,
};

/** A mark's stand-in y scale for ranks; the mark's id rides in the scale's. */
export function rankScale(markId: string, by: NumericScale): NumericScale {
  return {
    ...MIDDLE_SCALE,
    id: `rank:${markId}`,
    name: by.name,
    field: by.field,
  };
}

export function isRankScale(scale: NumericScale) {
  return scale.id.startsWith("rank:");
}

export function rankedMarkId(scale: NumericScale) {
  return scale.id.slice("rank:".length);
}

export const GRID = "#e6e8eb";

export const compactFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function numericAxis(
  scale: NumericScale,
  domain: [number, number],
  range: [number, number],
  dates = false
): NumericAxis {
  // A reversed scale runs the other way, such as magnitudes that fall as they rise.
  return {
    scale,
    domain,
    range: scale.reverse ? [range[1], range[0]] : range,
    dates,
  };
}

/** Maps a value along a numeric axis, in artboard pixels. */
export function numericPixel(axis: NumericAxis, value: number) {
  const [d0, d1] = axis.domain;
  const [r0, r1] = axis.range;
  if (axis.scale.transform === "log") {
    // Values under a log span pin to its low end along with those at or below zero.
    if (value < d0) return r0;
    // Log spacing needs positive bounds; a value at or below zero pins to the low end.
    const lo = Math.log(Math.max(d0, Number.MIN_VALUE));
    const hi = Math.log(Math.max(d1, Number.MIN_VALUE));
    if (value <= 0 || hi === lo) return r0;
    return r0 + ((Math.log(value) - lo) / (hi - lo)) * (r1 - r0);
  }
  return r0 + ((value - d0) / (d1 - d0)) * (r1 - r0);
}

/** Faint horizontal rules at the y ticks, under the marks. */
export function numericGridNodes(
  unit: UnitElement,
  instanceKey: string,
  xy: { x: NumericAxis; y: NumericAxis },
  frame: Bounds,
  stroke = GRID
): SceneNode[] {
  if (xy.y.scale.id === MIDDLE_SCALE.id || xy.y.scale.id === DENSITY_SCALE.id)
    return [];
  return tickValues(xy.y, frame.height, 36).map((value) => {
    const y = numericPixel(xy.y, value);
    return {
      type: "line",
      key: `${unit.id}:${instanceKey}:grid:${value}`,
      elementId: unit.id,
      x1: frame.x,
      x2: frame.x + frame.width,
      y1: y,
      y2: y,
      stroke,
      strokeWidth: 1,
    };
  });
}

/** Tick values along a numeric axis, about one per `spacing` pixels. */
export function tickValues(axis: NumericAxis, length: number, spacing: number) {
  if (axis.scale.ticks === "none") return [];
  // Ranks tick at whole numbers, thinned to about one per `spacing`.
  if (isRankScale(axis.scale)) {
    const deepest = Math.round(Math.max(...axis.domain) - 0.5);
    const step = Math.max(
      1,
      Math.ceil(deepest / Math.max(1, length / spacing))
    );
    const ticks: number[] = [];
    for (let rank = 1; rank <= deepest; rank += step) ticks.push(rank);
    return ticks;
  }
  if (axis.scale.ticks === "ends")
    return axis.domain[0] === axis.domain[1]
      ? [axis.domain[0]]
      : [axis.domain[0], axis.domain[1]];
  const count = Math.max(2, Math.floor(length / spacing));
  if (axis.dates)
    return scaleTime()
      .domain(axis.domain.map((value) => new Date(value)))
      .ticks(count)
      .map((date) => date.getTime());
  if (axis.scale.transform === "log") {
    // Across more than a decade and a half keep the 1, 2, 5 steps; across
    // more than three decades keep only the powers of ten.
    const decades = Math.log10(
      Math.max(axis.domain[1], 1) / Math.max(axis.domain[0], Number.MIN_VALUE)
    );
    const keep = decades > 3 ? [1] : decades > 1.5 ? [1, 2, 5] : undefined;
    return scaleLog()
      .domain(axis.domain)
      .ticks(count)
      .filter((value) => {
        if (!keep) return true;
        const mantissa = value / 10 ** Math.floor(Math.log10(value));
        return keep.includes(Math.round(mantissa * 100) / 100);
      });
  }
  return scaleLinear().domain(axis.domain).ticks(count);
}

export const yearFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  timeZone: "UTC",
});

export const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const timeFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

/** A date tick: the year across years, the month within a few, the day, or the time within two days. */
export function formatDateTick(axis: NumericAxis, value: number) {
  const span = axis.domain[1] - axis.domain[0];
  const year = 365.25 * 86_400_000;
  if (span <= 2 * 86_400_000) return timeFormat.format(new Date(value));
  if (span > 4 * year) return yearFormat.format(new Date(value));
  if (span > 90 * 86_400_000) return monthFormat.format(new Date(value));
  return dayFormat.format(new Date(value));
}

export const tickFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

export const smallTickFormat = new Intl.NumberFormat("en-US", {
  maximumSignificantDigits: 2,
});

export const plainTickFormat = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
  useGrouping: false,
});

/** Years read as "2016", not "2,016"; other numbers keep their separators. */
export function formatTick(axis: NumericAxis, value: number) {
  if (axis.scale.id === SHARE_SCALE.id) return `${Math.round(value * 100)}%`;
  if (axis.scale.id === BAR_SCALE.id)
    return compactFormat.format(Math.abs(value));
  // A log span can reach well below one; those ticks keep their leading digit.
  if (axis.scale.transform === "log" && value > 0 && value < 1)
    return smallTickFormat.format(value);
  if (axis.dates) return formatDateTick(axis, value);
  return /year|\byr\b/i.test(axis.scale.field) || /year/i.test(axis.scale.name)
    ? plainTickFormat.format(value)
    : tickFormat.format(value);
}

/** Tick labels under and beside a numeric frame. */
export function numericAxisNodes(
  unit: UnitElement,
  instanceKey: string,
  xy: { x: NumericAxis; y: NumericAxis },
  frame: Bounds,
  fontSize = 10,
  fill = MUTED_INK
): SceneNode[] {
  const label = (
    text: string,
    x: number,
    y: number,
    anchor: "start" | "middle" | "end",
    key: string
  ): TextNode => ({
    type: "text",
    key: `${unit.id}:${instanceKey}:axis:${key}`,
    elementId: unit.id,
    x,
    lines: [{ text, y }],
    fontSize,
    fontWeight: 400,
    fill,
    anchor,
  });
  const nodes = tickValues(xy.x, frame.width, 72).map((value) => {
    const x = numericPixel(xy.x, value);
    // Ticks on the frame's ends align inward so they stay inside the artboard.
    const anchor =
      x <= frame.x + 0.5
        ? "start"
        : x >= frame.x + frame.width - 0.5
          ? "end"
          : "middle";
    return label(
      formatTick(xy.x, value),
      x,
      frame.y + frame.height + 14,
      anchor,
      `x:${value}`
    );
  });
  const titles = unit.axisTitles;
  if (titles?.x?.trim())
    nodes.push({
      ...label(
        titles.x.trim(),
        frame.x + frame.width / 2,
        frame.y + frame.height + 32,
        "middle",
        "title:x"
      ),
      fontSize: fontSize + 1,
      fontWeight: 600,
    });
  // A dot row has no y to label, and a density's height is relative.
  if (xy.y.scale.id === MIDDLE_SCALE.id || xy.y.scale.id === DENSITY_SCALE.id)
    return nodes;
  let widest = 0;
  for (const value of tickValues(xy.y, frame.height, 36)) {
    const text = formatTick(xy.y, value);
    widest = Math.max(widest, text.length);
    nodes.push(
      label(
        text,
        frame.x - 6,
        numericPixel(xy.y, value) + 3.5,
        "end",
        `y:${value}`
      )
    );
  }
  if (titles?.y?.trim()) {
    // Clear of the widest tick label, turned to read bottom to top.
    nodes.push({
      ...label(
        titles.y.trim(),
        frame.x - 14 - widest * fontSize * 0.6,
        frame.y + frame.height / 2,
        "middle",
        "title:y"
      ),
      fontSize: fontSize + 1,
      fontWeight: 600,
      rotate: -90,
    });
  }
  return nodes;
}
