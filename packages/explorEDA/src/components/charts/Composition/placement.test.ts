import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { compileDocument } from "@/lib/dsl/compile";
import { exportDocument } from "@/lib/dsl/export";
import type { datum } from "@/types/ChartTypes";
import type { CompositionDefinition } from "./compositionTypes";
import { estimateTextWidth } from "./measureText";
import { resolveComposition, type SceneNode } from "./resolveComposition";

beforeAll(() => registerAllCharts());

type Rows = Record<string, datum>[];

/** Compiles a composition's body, checks that it writes back, and draws it. */
function draw(body: string, rows: Rows, live?: number[]) {
  const text = `composition @c width=400 height=300 {\n${body}\n}`;
  const result = compileDocument(text, { rows });
  expect(result.diagnostics).toEqual([]);
  const again = compileDocument(
    exportDocument(result.settings, { rows }).text,
    { rows }
  );
  expect(again.settings.charts).toEqual(result.settings.charts);
  const { composition } = result.settings.charts[0] as unknown as {
    composition: CompositionDefinition;
  };
  const all = rows.map((_, id) => id);
  return resolveComposition(composition, estimateTextWidth, {
    allIds: all,
    liveIds: live ?? all,
    column: (field) =>
      Object.fromEntries(rows.map((row, id) => [id, row[field]])),
  }).nodes;
}
const only = <T extends SceneNode["type"]>(nodes: SceneNode[], type: T) =>
  nodes.filter(
    (node): node is Extract<SceneNode, { type: T }> => node.type === type
  );

describe("rows a mark draws", () => {
  const rows: Rows = [
    { kind: "stop", x: 0, y: 0 },
    { kind: "stop", x: 10, y: 5 },
    { kind: "town", x: 20, y: 10 },
  ];
  const body = (where: string) => `
  scale numeric x nice=false
  scale numeric y nice=false
  unit U at=0,0 size=200x100 axis=false {
    label show=false
    point P x=x y=y radius=2 ${where}
  }`;

  it("keeps the listed values and leaves the shared scale alone", () => {
    const every = only(draw(body(""), rows), "circle");
    const stops = only(draw(body("where=kind:stop"), rows), "circle");
    expect(every).toHaveLength(3);
    // The third row still sets the domain, so the first two do not move.
    expect(stops.map((node) => [node.cx, node.cy])).toEqual(
      every.slice(0, 2).map((node) => [node.cx, node.cy])
    );
  });
});

describe("value classes", () => {
  it("puts an edge in the class above it", () => {
    const rows: Rows = [9, 10, 19, 20].map((v, x) => ({ x, y: 0, v }));
    const circles = only(
      draw(
        `
  scale numeric x nice=false
  scale numeric y nice=false
  scale value Heat colors=#111111,#222222,#333333 breaks=10,20
  unit U at=0,0 size=200x100 axis=false {
    label show=false
    point P x=x y=y radius=2 valueField=v valueScale=Heat
  }`,
        rows
      ),
      "circle"
    );
    expect(circles.map((node) => node.fill)).toEqual([
      "#111111",
      "#222222",
      "#222222",
      "#333333",
    ]);
  });
});

describe("unusable class edges", () => {
  it.each([
    ["10", "needs 2 colors"],
    ["20,10", "breaks must go up"],
  ])("draws the ramp and says why for breaks=%s", (breaks, reason) => {
    const { settings, diagnostics } = compileDocument(
      `composition @c {
  scale value Heat colors=#111111,#222222,#333333 breaks=${breaks}
  title "Kept"
}`,
      { rows: [{ v: 1 }] }
    );
    expect(diagnostics.map((item) => item.message).join()).toContain(reason);
    expect(settings.charts).toHaveLength(1);
  });
});

describe("placed axes", () => {
  it("names given places on a scale that runs from the top down", () => {
    const rows: Rows = [
      { x: 0, y: 0 },
      { x: 1, y: 10 },
    ];
    const nodes = draw(
      `
  scale numeric x nice=false
  scale numeric y nice=false reverse=true
  unit U at=50,50 size=200x100 {
    label show=false
    axis y side=right values=0,10 labels=top,bottom
    point P x=x y=y radius=2
  }`,
      rows
    );
    expect(only(nodes, "circle").map((node) => node.cy)).toEqual([50, 150]);
    const labels = only(nodes, "text").map((node) => ({
      text: node.lines[0]!.text,
      right: node.x > 250,
      y: Math.round(node.lines[0]!.y / 50) * 50,
    }));
    expect(labels).toEqual([
      { text: "top", right: true, y: 50 },
      { text: "bottom", right: true, y: 150 },
    ]);
  });
});
