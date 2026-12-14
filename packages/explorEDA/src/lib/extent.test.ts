import { describe, expect, it } from "vitest";
import { numericBins } from "../components/charts/BarChart/bins";
import { planHeatScale } from "../components/charts/heatScale";
import { planObservationSeries } from "../components/charts/LineChart/observationSeries";
import { statisticOf } from "./annotations/resolve";
import { reduceDataPoints } from "./chartUtils";
import { defaultColorScaleForField } from "./colorScaleMath";
import { minMax, pushAll } from "./extent";

// A spread into Math.min or push throws past about 125,000 values in a
// browser. The test worker has a larger stack, so it needs a million to throw.
const N = 1_000_000;
const values = Array.from({ length: N }, (_, i) => ((i * 7919) % N) - 1000);

describe("row-sized inputs", () => {
  it("minMax and pushAll match Math.min and Math.max on small input", () => {
    expect(minMax([])).toEqual([Infinity, -Infinity]);
    expect(minMax([3, 1, 2])).toEqual([1, 3]);
    expect(minMax([3, NaN, 2]).every(Number.isNaN)).toBe(true);
    const target = [1];
    pushAll(target, [2, 3]);
    expect(target).toEqual([1, 2, 3]);
  });

  it("charts and scales read a million values without overflowing the stack", () => {
    expect(minMax(values)).toEqual([-1000, N - 1001]);
    pushAll([], values);
    expect(numericBins(values, values, 10)).toHaveLength(10);
    expect(planHeatScale(values).position(N - 1001)).toBe(1);
    expect(statisticOf("min", values)).toBe(-1000);
    expect(statisticOf("max", values)).toBe(N - 1001);
    expect(defaultColorScaleForField("v", values, true)).toMatchObject({
      min: -1000,
      max: N - 1001,
    });
    const points = values.map((y, x) => ({ x, y }));
    expect(reduceDataPoints(points, 100).length).toBeGreaterThan(0);
    const [line] = planObservationSeries({
      fields: ["y"],
      xs: values.map((_, x) => x),
      ys: { y: values },
    });
    expect(line!.data).toHaveLength(N);
  });
});
