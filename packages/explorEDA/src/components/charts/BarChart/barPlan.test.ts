import { describe, expect, it } from "vitest";
import { calculateGroupedAggregate } from "@/lib/aggregates";
import type { datum } from "@/types/ChartTypes";
import { findAxisGuide } from "../Axis/axisPlan";
import { barChartDefinition } from "./definition";
import { barAt, findBarForRow, planBarChart } from "./barPlan";
import { resolveBarTrace } from "./barTrace";

const layout = { x: 0, y: 0, w: 6, h: 4 };

function settings(field: string, extra = {}) {
  return {
    ...barChartDefinition.createDefaultSettings(layout, field),
    id: "chart",
    colorScaleId: "groups",
    ...extra,
  };
}

function plan(
  field: string,
  values: datum[],
  options: {
    liveIds?: number[];
    extra?: object;
    aggregate?: ReturnType<typeof calculateGroupedAggregate>;
    domainAggregate?: ReturnType<typeof calculateGroupedAggregate>;
  } = {}
) {
  const fieldData = Object.fromEntries(values.map((value, id) => [id, value]));
  return planBarChart({
    settings: settings(field, options.extra),
    width: 400,
    height: 240,
    snapshot: {
      revision: "r1",
      allValues: values,
      liveIds: options.liveIds ?? values.map((_, id) => id),
      fieldData,
      aggregate: options.aggregate,
      domainAggregate: options.domainAggregate,
    },
    getColor: (value) => (value === "Z" ? "red" : "blue"),
    getFieldLabel: (name) => name,
    showTotals: options.domainAggregate !== undefined,
  });
}

describe("planBarChart", () => {
  it("keeps data order by default and sorts category labels on request", () => {
    const values = ["3 High", "1 Low", null, "10 Top", "2 Mid"];
    expect(
      plan("level", values, { extra: { forceString: true } }).bars.map(
        (bar) => bar.label
      )
    ).toEqual(["3 High", "1 Low", "(missing)", "10 Top", "2 Mid"]);
    expect(
      plan("level", values, {
        extra: { forceString: true, categoryOrder: "label" },
      }).bars.map((bar) => bar.label)
    ).toEqual(["1 Low", "2 Mid", "3 High", "10 Top", "(missing)"]);
  });

  it("places count bars left to right in label order", () => {
    const bars = plan("region", ["West", "East", "North", "East"], {
      extra: { categoryOrder: "label" },
    });
    expect(bars.mode).toBe("count");
    expect(bars.xScale.domain).toEqual(["East", "North", "West"]);
    const leftToRight = [...bars.bars].sort((a, b) => a.x - b.x);
    expect(leftToRight.map((bar) => bar.label)).toEqual([
      "East",
      "North",
      "West",
    ]);
  });

  it("sorts count bars by their all-row counts, so filters keep the order", () => {
    const values = ["A", "B", "B", "C", "C", "C"];
    const bars = plan("category", values, {
      liveIds: [0, 1],
      extra: { categoryOrder: "value" },
    });
    expect(bars.xScale.domain).toEqual(["C", "B", "A"]);
  });

  it("sorts grouped-summary bars by value, largest first", () => {
    const result = calculateGroupedAggregate(
      [
        { __ID: 1, group: "Small", amount: 2 },
        { __ID: 2, group: "Big", amount: 9 },
        { __ID: 3, group: "Mid", amount: 5 },
        { __ID: 4, group: "None", amount: "bad" },
      ],
      {
        id: "sales",
        name: "Sales",
        groupField: "group",
        measureField: "amount",
        aggregation: "sum",
      }
    );
    const bars = plan("group", ["Small", "Big", "Mid", "None"], {
      aggregate: result,
      extra: { aggregateId: "sales", categoryOrder: "value" },
    });
    expect(bars.mode).toBe("aggregate");
    expect(bars.xScale.domain.slice(0, 3)).toEqual(["Big", "Mid", "Small"]);
  });

  it("draws no shares beside a negative part", () => {
    const result = calculateGroupedAggregate(
      [
        { __ID: 1, group: "Sales", amount: 100 },
        { __ID: 2, group: "Refunds", amount: -20 },
      ],
      {
        id: "sales",
        name: "Sales",
        groupField: "group",
        measureField: "amount",
        aggregation: "sum",
      }
    );
    const shares = plan("amount", [100, -20], {
      aggregate: result,
      extra: { aggregateId: "sales", share: true },
    });
    expect(shares.bars).toEqual([]);
    expect(shares.notice).toMatch(/^Refunds is negative/);
  });

  it("draws the all-rows marks of a grouped share as shares", () => {
    const summary = (amounts: Record<string, number>) =>
      calculateGroupedAggregate(
        Object.entries(amounts).map(([group, amount], __ID) => ({
          __ID,
          group,
          amount,
        })),
        {
          id: "sales",
          name: "Sales",
          groupField: "group",
          measureField: "amount",
          aggregation: "sum",
        }
      );
    const shares = plan("amount", [], {
      aggregate: summary({ East: 20, West: 60 }),
      domainAggregate: summary({ East: 100, West: 60, North: 40 }),
      extra: { aggregateId: "sales", share: true },
    });
    // East falls from 50% of all rows to 25%; North is filtered out.
    expect(
      shares.bars.map((bar) => [bar.label, bar.value, bar.total?.value])
    ).toEqual([
      ["East", 0.25, 0.5],
      ["West", 0.75, undefined],
    ]);
    expect(shares.bars[0]!.total!.valueText).toBe("50.0%");
    expect(shares.emptySlots.map((slot) => [slot.label, slot.value])).toEqual([
      ["North", 0.2],
    ]);
    for (const mark of [shares.bars[0]!.total!, shares.emptySlots[0]!]) {
      expect(mark.y).toBeGreaterThanOrEqual(0);
    }
  });

  it("marks selected groups of a grouped result and fades the rest", () => {
    const result = calculateGroupedAggregate(
      [
        { __ID: 1, group: "Z", amount: 6 },
        { __ID: 2, group: "A", amount: 2 },
      ],
      {
        id: "sales",
        name: "Sales",
        groupField: "group",
        measureField: "amount",
        aggregation: "sum",
      }
    );
    const bars = plan("amount", [6, 2], {
      aggregate: result,
      extra: {
        aggregateId: "sales",
        filters: [{ type: "value", field: "group", values: ["A"] }],
      },
    });

    expect(bars.bars.map((bar) => [bar.label, bar.selected])).toEqual([
      ["Z", false],
      ["A", true],
    ]);
    expect(bars.bars[0]!.fillSource.kind).toBe("own-filter");
    expect(bars.bars[1]!.fillSource.kind).toBe("color-scale");
  });

  it("plans aggregate bars with contributors, exclusions, domain setters and geometry", () => {
    const result = calculateGroupedAggregate(
      [
        { __ID: 1, group: "Z", amount: 6 },
        { __ID: 2, group: "Z", amount: "bad" },
        { __ID: 3, group: "A", amount: -2 },
      ],
      {
        id: "sales",
        name: "Sales",
        groupField: "group",
        measureField: "amount",
        aggregation: "sum",
      },
      { 2: "bad" }
    );
    const bars = plan("group", ["Z", "Z", "A"], {
      aggregate: result,
      extra: { aggregateId: "sales" },
    });

    expect(bars.mode).toBe("aggregate");
    expect(bars.groupOrder).toEqual(["Z", "A"]);
    expect(bars.yScale.domain).toEqual([-2.8, 6.8]);
    expect(bars.domain.lower).toMatchObject({
      source: "bar",
      label: "A",
      value: -2,
    });
    expect(bars.domain.upper).toMatchObject({
      source: "bar",
      label: "Z",
      value: 6,
    });
    const [positive, negative] = bars.bars;
    expect(positive).toMatchObject({
      id: 'bar:sales:["string","Z"]',
      value: 6,
      fill: "red",
      fillSource: { kind: "color-scale", scaleId: "groups", value: "Z" },
    });
    // A positive bar rises from the baseline; a negative bar hangs below it.
    expect(positive!.y + positive!.height).toBeCloseTo(bars.zeroBaseline, 10);
    expect(negative!.y).toBeCloseTo(bars.zeroBaseline, 10);
    expect(negative!.height).toBeGreaterThan(0);
    expect(positive!.row.contributors).toEqual([
      expect.objectContaining({ sourceId: 1, included: true }),
      expect.objectContaining({
        sourceId: 2,
        included: false,
        exclusionReason: "Not a finite number",
      }),
    ]);

    const trace = resolveBarTrace(bars, "bar", positive!.id);
    expect(trace).toMatchObject({
      kind: "bar",
      aggregation: "sum of amount",
      domain: { population: "current result" },
      mark: { x: positive!.x, height: positive!.height },
    });
    expect(resolveBarTrace(bars, "bar", "bar:gone")).toBeUndefined();
    expect(findBarForRow(bars, 3)?.id).toBe(negative!.id);
    expect(barAt(bars, positive!.x + 1, positive!.y + 1)?.id).toBe(
      positive!.id
    );
  });

  it("keeps count bars in source order, dims filtered categories and uses stable ids", () => {
    const values = ["A", "B", "A", "C"];
    const unfiltered = plan("category", values);
    const filtered = plan("category", values, {
      liveIds: [0, 2, 3],
      extra: { filters: [{ type: "value", field: "category", values: ["A"] }] },
    });
    expect(filtered.mode).toBe("count");
    expect(filtered.groupOrder).toEqual(["A", "B", "C"]);
    expect(filtered.bars.map((bar) => bar.id)).toEqual(
      unfiltered.bars.map((bar) => bar.id)
    );
    // Counts from every source row set the domain, so other filters keep the scale.
    expect(filtered.yScale.domain).toEqual(unfiltered.yScale.domain);
    expect(filtered.domain.upper).toMatchObject({ label: "A", value: 2 });
    const [a, b, c] = filtered.bars;
    expect(a).toMatchObject({ value: 2, selected: true, fill: "blue" });
    expect(b).toMatchObject({ value: 0, selected: false });
    expect(c).toMatchObject({
      value: 1,
      fill: "blue",
      opacity: 0.3,
      fillSource: { kind: "own-filter", baseFill: "blue" },
    });
    expect(findBarForRow(filtered, 3)?.id).toBe(c!.id);
    expect(findBarForRow(filtered, 1)).toBeUndefined();
  });

  it("bins finite values only and lists each bin's source rows", () => {
    const values: datum[] = [1, 1.5, "", "  ", Infinity, "NaN", 10, null];
    const bins = plan("value", values, { extra: { binCount: 3 } });
    expect(bins.mode).toBe("bin");
    expect(
      bins.bars.map((bar) => bar.row.contributors.map((c) => c.sourceId))
    ).toEqual([[0, 1], [], [6]]);
    expect(bins.bars.map((bar) => bar.value)).toEqual([2, 0, 1]);
    // The last bin includes its end value.
    expect(bins.bars.at(-1)!.bin).toMatchObject({ end: 10, closed: true });
    expect(bins.bars[0]!.bin?.closed).toBe(false);
    expect(findBarForRow(bins, 4)).toBeUndefined();
    expect(findBarForRow(bins, 2)).toBeUndefined();
    expect(bins.bars[0]!.id).toBe(`bar:bin:1:${1 + 3}`);
  });

  it("counts categories when a field has no finite number", () => {
    const counts = plan("value", ["", Infinity, "NaN"]);
    expect(counts.mode).toBe("count");
  });

  it("plans the guides it draws, including the zero baseline", () => {
    const bars = plan("category", ["A", "B"]);
    const zero = findAxisGuide(bars.axes, "y:zero");
    expect(zero?.guide.line?.y1).toBeCloseTo(bars.zeroBaseline, 10);
    expect(resolveBarTrace(bars, "guide", "y:zero")).toMatchObject({
      kind: "guide",
      guide: { role: "zero" },
      axis: { domainSource: { population: "all source rows" } },
    });
    expect(bars.axes.x.ticks.shown).toEqual(["A", "B"]);
  });
});

describe("narrow bars", () => {
  it("says why the plot is empty when every bar is too narrow to draw", () => {
    const values = Array.from({ length: 600 }, (_, i) => `c${i}`);
    const result = plan("cat", values, { extra: { forceString: true } });
    expect(result.bars).toHaveLength(0);
    expect(result.notice).toMatch(/Widen this chart/);
    expect(plan("cat", ["a", "b"]).notice).toBeUndefined();
  });
});
