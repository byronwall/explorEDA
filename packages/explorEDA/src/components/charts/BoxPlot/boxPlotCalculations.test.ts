import { describe, expect, it } from "vitest";
import {
  calculateBeeSwarmPositions,
  calculateBoxPlotStats,
  calculateKernelDensity,
  MAX_BEE_SWARM_POINTS_PER_GROUP,
} from "./boxPlotCalculations";

describe("calculateBoxPlotStats", () => {
  it("uses observed Tukey whisker endpoints inside the fences", () => {
    expect(calculateBoxPlotStats([1, 2, 3, 4, 100], "tukey")).toMatchObject({
      q1: 2,
      median: 3,
      q3: 4,
      iqr: 2,
      whiskerLow: 1,
      whiskerHigh: 4,
      outliers: [100],
      totalCount: 5,
    });
  });

  it("keeps a violin finite when the bandwidth is empty or zero", () => {
    for (const bandwidth of [NaN, 0, -1]) {
      const density = calculateKernelDensity([1, 2, 3, 10], bandwidth);
      expect(density).toHaveLength(100);
      expect(
        density.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
      ).toBe(true);
    }
  });

  it("uses screen-space Y distances for beeswarm collisions", () => {
    expect(
      calculateBeeSwarmPositions([0, 1], 20, 1000, 0, (value) => value * 100)
    ).toEqual([
      [0, 0],
      [0, 1],
    ]);
    expect(
      calculateBeeSwarmPositions([0, 1], 20, 1000, 0, (value) => value)
    ).toEqual([
      [0, 0],
      [4, 1],
    ]);
  });

  it("samples deterministically at the group cap", () => {
    const data = Array.from(
      { length: MAX_BEE_SWARM_POINTS_PER_GROUP + 1 },
      (_, i) => i
    );
    const first = calculateBeeSwarmPositions(data, 100, undefined, 42);

    expect(first).toHaveLength(MAX_BEE_SWARM_POINTS_PER_GROUP);
    expect(first).toEqual(calculateBeeSwarmPositions(data, 100, undefined, 42));
  });
});
