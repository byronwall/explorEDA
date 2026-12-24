import { scaleUtc } from "d3-scale";
import type { datum } from "@/types/ChartTypes";
import {
  formatTick,
  numericPixel,
  readNumber,
  tickValues,
  type NumericAxis,
} from "./axes";
import type { AxisLine } from "./compositionTypes";
import type { Bounds, SceneNode, TextNode } from "./resolveComposition";

/** The scale an axis line reads in one frame: numbers along it, or named bins. */
export type AxisLineScale =
  | { kind: "numeric"; axis: NumericAxis }
  | { kind: "position"; bins: { key: string; label: string }[] };

interface Tick {
  key: string;
  /** Artboard pixels along the axis. */
  at: number;
  text: string;
}

/** The inks an axis draws with, which suit the artboard's background. */
export interface AxisInk {
  text: string;
  grid: string;
}

const across = (line: AxisLine) =>
  line.side === "top" || line.side === "bottom";

const STEP_UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000 };

/** A step in the scale's units: a number, or minutes, hours, or days on a date scale. */
export function stepSize(step: AxisLine["step"]): number | undefined {
  if (step === undefined) return undefined;
  const match = /^(\d+(?:\.\d+)?)([mhd]?)$/.exec(String(step).trim());
  if (!match) return undefined;
  const unit = match[2] as keyof typeof STEP_UNITS | "";
  const size = Number(match[1]) * (unit ? STEP_UNITS[unit] : 1);
  return size > 0 ? size : undefined;
}

/** Multiples of a step inside a domain; none when they would be too dense to draw. */
function steppedValues([from, to]: [number, number], step: number) {
  const first = Math.ceil(from / step - 1e-9);
  const last = Math.floor(to / step + 1e-9);
  if (last - first > 2000) return [];
  // Rounding clears the error a step such as 0.1 adds up.
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) =>
    Number(((first + index) * step).toPrecision(12))
  );
}

/** The labels to write, or undefined to write every one. */
function wantedLabels(line: AxisLine) {
  if (line.labelValues === undefined) return undefined;
  return new Set(
    line.labelValues
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  );
}

function numericTicks(
  line: AxisLine,
  axis: NumericAxis,
  rows: number[],
  column: (field: string) => Record<number, datum>,
  length: number
): Tick[] {
  const inside = (value: number) =>
    value >= axis.domain[0] && value <= axis.domain[1];
  const tick = (value: number, text: string): Tick => ({
    key: String(value),
    at: numericPixel(axis, value),
    text,
  });
  if (line.ticks === "none") return [];
  if (line.ticks === "data") {
    const values = column(axis.scale.field);
    const names = line.labelField ? column(line.labelField) : undefined;
    const wanted = wantedLabels(line);
    const seen = new Map<number, string>();
    for (const id of rows) {
      const value = readNumber(values[id]);
      if (value === undefined || !inside(value) || seen.has(value)) continue;
      const name = names ? String(names[id] ?? "") : formatTick(axis, value);
      seen.set(
        value,
        !wanted || wanted.has(name.trim().toLowerCase()) ? name : ""
      );
    }
    return [...seen]
      .sort((a, b) => a[0] - b[0])
      .map(([value, text]) => tick(value, text));
  }
  if (line.values)
    return line.values.flatMap((value, index) =>
      inside(value)
        ? [tick(value, line.labels?.[index] ?? formatTick(axis, value))]
        : []
    );
  const step = stepSize(line.step);
  const spacing = across(line) ? 72 : 36;
  const values = step
    ? steppedValues(axis.domain, step)
    : axis.dates && axis.scale.ticks !== "none" && axis.scale.ticks !== "ends"
      ? scaleUtc()
          .domain(axis.domain)
          .ticks(Math.max(2, Math.floor(length / spacing)))
          .map((date) => date.getTime())
      : tickValues(axis, length, spacing);
  return values.map((value, index) =>
    tick(value, line.labels?.[index] ?? formatTick(axis, value))
  );
}

/** An axis line's ticks in one frame, in artboard pixels along its side. */
export function axisLineTicks(
  line: AxisLine,
  scale: AxisLineScale,
  frame: Bounds,
  rows: number[],
  column: (field: string) => Record<number, datum>
): Tick[] {
  const length = across(line) ? frame.width : frame.height;
  if (scale.kind === "numeric")
    return numericTicks(line, scale.axis, rows, column, length);
  // Named bins label every nth one: as set, or as many as fit.
  if (!across(line) || line.ticks === "none" || !scale.bins.length) return [];
  const band = length / scale.bins.length;
  const widest = Math.max(...scale.bins.map((bin) => bin.label.length));
  const every =
    stepSize(line.step) ??
    Math.ceil((widest * (line.fontSize ?? 10) * 0.6 + 8) / band);
  const wanted = wantedLabels(line);
  return scale.bins.flatMap((bin, index) =>
    (
      wanted
        ? wanted.has(bin.label.trim().toLowerCase())
        : index % Math.max(1, Math.round(every)) === 0
    )
      ? [
          {
            key: bin.key,
            at: frame.x + (index + 0.5) * band,
            text: bin.label,
          },
        ]
      : []
  );
}

/** Rules across the frame at an axis line's ticks, under the marks. */
export function gridLineNodes(
  line: AxisLine,
  ticks: Tick[],
  frame: Bounds,
  base: { key: string; elementId: string; instanceKey?: string },
  ink: AxisInk
): SceneNode[] {
  if (!line.grid) return [];
  return ticks.map((tick) => ({
    ...base,
    key: `${base.key}:grid:${tick.key}`,
    type: "line",
    ...(across(line)
      ? { x1: tick.at, x2: tick.at, y1: frame.y, y2: frame.y + frame.height }
      : { x1: frame.x, x2: frame.x + frame.width, y1: tick.at, y2: tick.at }),
    stroke: line.gridColor ?? ink.grid,
    strokeWidth: 1,
  }));
}

/** An axis line's tick marks and labels beside one frame, and how deep they reach. */
export function axisLineNodes(
  line: AxisLine,
  ticks: Tick[],
  frame: Bounds,
  base: { key: string; elementId: string; instanceKey?: string },
  ink: AxisInk
): { nodes: SceneNode[]; depth: number } {
  const fontSize = line.fontSize ?? 10;
  const fill = line.color ?? ink.text;
  const mark = line.tick ?? 0;
  // Outward is away from the frame, so a negative offset moves inside it.
  const outward = line.side === "top" || line.side === "left" ? -1 : 1;
  const edge =
    line.side === "top"
      ? frame.y
      : line.side === "bottom"
        ? frame.y + frame.height
        : line.side === "left"
          ? frame.x
          : frame.x + frame.width;
  const start = edge + outward * (line.offset ?? 0);
  const nodes: SceneNode[] = [];
  const turn = line.rotate ?? 0;
  const radians = (Math.abs(turn) * Math.PI) / 180;
  let depth = mark;
  for (const tick of ticks) {
    if (mark > 0)
      nodes.push({
        ...base,
        key: `${base.key}:tick:${tick.key}`,
        type: "line",
        ...(across(line)
          ? { x1: tick.at, x2: tick.at, y1: start, y2: start + outward * mark }
          : {
              x1: start,
              x2: start + outward * mark,
              y1: tick.at,
              y2: tick.at,
            }),
        stroke: fill,
        strokeWidth: 1,
      });
    if (!tick.text) continue;
    const width = tick.text.length * fontSize * 0.55;
    const reach = across(line)
      ? 4 + fontSize * Math.cos(radians) + width * Math.sin(radians)
      : 6 + width;
    depth = Math.max(depth, mark + reach);
    // A turned label starts or ends at its tick and runs away from the frame.
    const anchor: TextNode["anchor"] = across(line)
      ? turn === 0
        ? "middle"
        : turn > 0 === (line.side === "bottom")
          ? "start"
          : "end"
      : line.side === "left"
        ? "end"
        : "start";
    const gap = start + outward * (mark + (across(line) ? 4 : 6));
    const drop =
      turn === 0
        ? line.side === "bottom"
          ? fontSize * 0.95
          : 0
        : fontSize * 0.35 * (line.side === "bottom" ? 1 : 0);
    nodes.push({
      ...base,
      key: `${base.key}:${tick.key}`,
      type: "text",
      x: across(line) ? tick.at + (turn ? fontSize * 0.3 : 0) : gap,
      lines: [
        {
          text: tick.text,
          y: across(line) ? gap + drop : tick.at + fontSize * 0.35,
        },
      ],
      fontSize,
      fontWeight: 400,
      fill,
      anchor,
      rotate: turn || undefined,
    });
  }
  return { nodes, depth: depth + (line.offset ?? 0) };
}

/** An axis line's title, centered along the frames it names. */
export function axisTitleNode(
  line: AxisLine,
  span: Bounds,
  depth: number,
  base: { key: string; elementId: string; instanceKey?: string },
  ink: AxisInk
): SceneNode[] {
  const title = line.title?.trim();
  if (!title) return [];
  const fontSize = (line.fontSize ?? 10) + 1;
  const gap = depth + 8;
  const place = {
    top: { x: span.x + span.width / 2, y: span.y - gap },
    bottom: {
      x: span.x + span.width / 2,
      y: span.y + span.height + gap + fontSize * 0.8,
    },
    left: { x: span.x - gap, y: span.y + span.height / 2 },
    right: { x: span.x + span.width + gap, y: span.y + span.height / 2 },
  }[line.side];
  return [
    {
      ...base,
      key: `${base.key}:title`,
      type: "text",
      x: place.x,
      lines: [{ text: title, y: place.y }],
      fontSize,
      fontWeight: 600,
      fill: line.color ?? ink.text,
      anchor: "middle",
      rotate: across(line) ? undefined : line.side === "left" ? -90 : 90,
    },
  ];
}
