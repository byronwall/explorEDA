import { useEffect, useRef, useState } from "react";
import { tickStep } from "d3-array";
import {
  useHeldTyping,
  useTypedValue,
} from "@/components/settings/annotations/annotationInputs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Choice } from "@/components/settings/annotations/annotationInputs";
import { ActionTooltip } from "@/components/ui/tooltip";
import type { SpecLimits } from "@/lib/specification";
import { finiteNumbers, parseNumber } from "@/lib/valueParsing";
import { useGetColumnDataForIds } from "../useGetColumnData";
import type { BarChartSettings, HistogramSettings } from "./definition";
import {
  edgeAt,
  fitIndices,
  indexAtOrAbove,
  indexAtOrBelow,
  widthEdges,
  widthProblem,
  type WidthBinning,
} from "./histogramBins";
import { minMax } from "../../../lib/extent";

/**
 * A number typed in place: valid text applies at once, and the whole edit
 * is one undo step. Invalid text stays in the field, marked, and changes
 * nothing.
 */
function NumberField({
  label,
  value,
  onCommit,
  onFocus,
  onBlur,
  valid = (number) => Number.isFinite(number),
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  valid?: (value: number) => boolean;
}) {
  const typing = useHeldTyping();
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);
  const number = parseNumber(text);
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      value={text}
      aria-invalid={!valid(number)}
      className="h-7 min-w-0 aria-[invalid=true]:border-destructive"
      onFocus={() => {
        setFocused(true);
        typing.onFocus();
        onFocus?.();
      }}
      onBlur={() => {
        setFocused(false);
        typing.onBlur();
        onBlur?.();
      }}
      onChange={(event) => {
        setText(event.target.value);
        const next = parseNumber(event.target.value);
        if (valid(next)) onCommit(next);
      }}
    />
  );
}

/** A round width that gives about `count` bins over the values. */
function startingWidth(values: number[], count: number) {
  if (!values.length) return 1;
  const [low, high] = minMax(values);
  const step = tickStep(low, high === low ? low + 1 : high, count);
  return step > 0 && Number.isFinite(step) ? step : 1;
}

/**
 * A grid or a pair of limits as text, to tell whether two are the same. The
 * keys have one order, so a host may send them in any.
 */
const gridText = (grid: WidthBinning | undefined) =>
  JSON.stringify(grid, ["mode", "width", "origin", "firstIndex", "lastIndex"]);
const limitsText = (limits: SpecLimits) =>
  JSON.stringify(limits, ["lower", "upper"]);

/** The Bins section of a histogram's settings: auto count or a saved grid. */
export function HistogramSettingsSection({
  settings,
  onSettingsChange,
}: {
  settings: BarChartSettings;
  onSettingsChange: (settings: BarChartSettings) => void;
}) {
  const source = finiteNumbers(useGetColumnDataForIds(settings.field));
  const binning = settings.histogram?.binning;
  const width = binning?.mode === "width" ? binning : undefined;
  const setHistogram = (histogram: HistogramSettings | undefined) =>
    onSettingsChange({ ...settings, histogram });
  const setBinning = (next: WidthBinning) =>
    setHistogram({ ...settings.histogram, binning: next });
  // Typing keeps the whole grid it made, so a host that sets any part of the
  // grid itself wins, and no field works out its edges on another grid.
  const { type, end } = useTypedValue(gridText(width), (grid) =>
    setBinning(JSON.parse(grid!) as WidthBinning)
  );
  const typeBinning = (next: WidthBinning) => type(gridText(next));
  const fit = (next: Pick<WidthBinning, "width" | "origin">) =>
    setBinning({
      mode: "width",
      ...next,
      ...fitIndices(source, next.width, next.origin),
    });
  // The range a width or origin edit keeps, read when the field takes focus,
  // so each keystroke rebins the same values instead of the last keystroke's.
  const range = useRef<{ first: number; last: number } | undefined>(undefined);
  const keepRange = () => {
    if (width)
      range.current = {
        first: edgeAt(width.origin, width.width, width.firstIndex),
        last: edgeAt(width.origin, width.width, width.lastIndex),
      };
  };
  const dropRange = () => {
    end();
    range.current = undefined;
  };
  const regrid = (next: Pick<WidthBinning, "width" | "origin">) => {
    if (!width) return;
    if (!range.current) keepRange();
    const { first, last } = range.current!;
    typeBinning({
      mode: "width",
      ...next,
      firstIndex: indexAtOrBelow(first, next.origin, next.width),
      lastIndex: indexAtOrAbove(last, next.origin, next.width),
    });
  };
  const result = width ? widthEdges(width) : undefined;
  const problem = result && "problem" in result ? result.problem : undefined;

  return (
    <section aria-label="Bins" className="eda-setting-section">
      <h5>Bins</h5>
      <div className="eda-setting-grid">
        <span className="eda-setting-label">Edges</span>
        <Choice
          label="Bin edges"
          value={width ? "width" : "auto"}
          options={[
            {
              value: "auto",
              label: "Auto",
              help: "Picks edges from the data for about the bin count you set. Edges move when the data changes.",
            },
            {
              value: "width",
              label: "Width",
              help: "Saves equal bins of a width you choose, lined up with an origin. Edges and selections stay put when the data changes.",
            },
          ]}
          onChange={(mode) => {
            // Limits stay with auto bins; without them auto needs no setting.
            if (mode === "auto")
              setHistogram(
                settings.histogram?.spec
                  ? { binning: { mode: "auto" }, spec: settings.histogram.spec }
                  : undefined
              );
            else
              fit({
                width: startingWidth(source, settings.binCount ?? 20),
                origin: 0,
              });
          }}
        />
        {!width && (
          <>
            <span className="eda-setting-label">
              Count · {settings.binCount ?? 20}
            </span>
            <Slider
              aria-label="Histogram bin count"
              value={[settings.binCount ?? 20]}
              min={2}
              max={50}
              step={1}
              onValueChange={([value]) =>
                onSettingsChange({ ...settings, binCount: value })
              }
            />
          </>
        )}
        {width && (
          <>
            <span className="eda-setting-label">Width</span>
            <NumberField
              label="Bin width"
              value={width.width}
              valid={(value) => !widthProblem(value, width.origin)}
              onFocus={keepRange}
              onBlur={dropRange}
              onCommit={(value) =>
                regrid({ width: value, origin: width.origin })
              }
            />
            <span className="eda-setting-label">Origin</span>
            <NumberField
              label="Bin origin"
              value={width.origin}
              onFocus={keepRange}
              onBlur={dropRange}
              onCommit={(value) =>
                regrid({ width: width.width, origin: value })
              }
            />
            <span className="eda-setting-label">Range</span>
            <div className="flex min-w-0 items-center gap-1">
              <NumberField
                label="First edge"
                value={edgeAt(width.origin, width.width, width.firstIndex)}
                onCommit={(value) => {
                  const firstIndex = indexAtOrBelow(
                    value,
                    width.origin,
                    width.width
                  );
                  if (firstIndex < width.lastIndex)
                    typeBinning({ ...width, firstIndex });
                }}
                onBlur={end}
              />
              <span className="text-xs text-muted-foreground">to</span>
              <NumberField
                label="Last edge"
                value={edgeAt(width.origin, width.width, width.lastIndex)}
                onCommit={(value) => {
                  const lastIndex = indexAtOrAbove(
                    value,
                    width.origin,
                    width.width
                  );
                  if (lastIndex > width.firstIndex)
                    typeBinning({ ...width, lastIndex });
                }}
                onBlur={end}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 shrink-0 px-2"
                tooltip="Sets the range to the smallest run of bins that covers every value, keeping width and origin."
                onClick={() => fit(width)}
              >
                Fit
              </Button>
            </div>
            <p
              className={`col-start-2 text-xs ${problem ? "text-destructive" : "text-muted-foreground"}`}
              role={problem ? "alert" : undefined}
            >
              {problem ??
                `${(width.lastIndex - width.firstIndex).toLocaleString()} bins. Values past the range count in the tails.`}
            </p>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * A limit typed in place. Blank removes it, and valid text applies at once.
 * Text that is not a number, or a limit past the other one, stays marked
 * and changes nothing.
 */
function LimitField({
  label,
  value,
  valid,
  onCommit,
  onBlur,
}: {
  label: string;
  value: number | undefined;
  valid: (value: number | undefined) => boolean;
  onCommit: (value: number | undefined) => void;
  onBlur: () => void;
}) {
  const typing = useHeldTyping();
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(value === undefined ? "" : String(value));
  }, [value, focused]);
  const read = (raw: string) => {
    if (raw.trim() === "") return { ok: true, value: undefined };
    const number = parseNumber(raw);
    return { ok: Number.isFinite(number), value: number };
  };
  const current = read(text);
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      placeholder="None"
      value={text}
      aria-invalid={!current.ok || !valid(current.value)}
      className="h-7 min-w-0 aria-[invalid=true]:border-destructive"
      onFocus={() => {
        setFocused(true);
        typing.onFocus();
      }}
      onBlur={() => {
        setFocused(false);
        typing.onBlur();
        onBlur();
      }}
      onChange={(event) => {
        setText(event.target.value);
        const next = read(event.target.value);
        if (next.ok && valid(next.value)) onCommit(next.value);
      }}
    />
  );
}

/**
 * Inclusive specification limits. Either side may be blank. They draw guide
 * lines, and status selections read them live.
 */
export function SpecSettingsSection({
  settings,
  onSettingsChange,
}: {
  settings: BarChartSettings;
  onSettingsChange: (settings: BarChartSettings) => void;
}) {
  const spec = settings.histogram?.spec ?? {};
  const set = (next: SpecLimits) => {
    const empty = next.lower === undefined && next.upper === undefined;
    const binning = settings.histogram?.binning ?? { mode: "auto" as const };
    onSettingsChange({
      ...settings,
      histogram:
        empty && binning.mode === "auto"
          ? undefined
          : { binning, ...(empty ? {} : { spec: next }) },
    });
  };
  // Both limits together: a host that sets either one wins.
  const { type, end } = useTypedValue(limitsText(spec), (limits) =>
    set(JSON.parse(limits) as SpecLimits)
  );
  return (
    <section aria-label="Specification limits" className="eda-setting-section">
      <h5>Specification</h5>
      <div className="eda-setting-grid">
        <span className="eda-setting-label">Limits</span>
        <div className="flex min-w-0 items-center gap-1">
          <ActionTooltip content="Lower specification limit (LSL). A value equal to it passes. Leave blank for none.">
            <span className="min-w-0 flex-1">
              <LimitField
                label="Lower specification limit"
                value={spec.lower}
                valid={(lower) =>
                  lower === undefined ||
                  spec.upper === undefined ||
                  lower <= spec.upper
                }
                onCommit={(lower) => type(limitsText({ ...spec, lower }))}
                onBlur={end}
              />
            </span>
          </ActionTooltip>
          <span className="text-xs text-muted-foreground">to</span>
          <ActionTooltip content="Upper specification limit (USL). A value equal to it passes. Leave blank for none.">
            <span className="min-w-0 flex-1">
              <LimitField
                label="Upper specification limit"
                value={spec.upper}
                valid={(upper) =>
                  upper === undefined ||
                  spec.lower === undefined ||
                  upper >= spec.lower
                }
                onCommit={(upper) => type(limitsText({ ...spec, upper }))}
                onBlur={end}
              />
            </span>
          </ActionTooltip>
        </div>
      </div>
    </section>
  );
}
