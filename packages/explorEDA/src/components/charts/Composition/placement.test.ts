import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { compileDocument } from "@/lib/dsl/compile";
import { exportDocument } from "@/lib/dsl/export";
import type { datum } from "@/types/ChartTypes";
import { labelsAt, updateScale } from "./compositionEdits";
import type { CompositionDefinition } from "./compositionTypes";
import { estimateTextWidth } from "./measureText";
import {
  rasterHit,
  rasterItemByKey,
  rasterKeyOfRow,
  showRaster,
} from "./raster";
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

describe("a frame drawn as a map", () => {
  const rows: Rows = [
    { lon: 0, lat: -90 },
    { lon: 0, lat: 0 },
    { lon: 90, lat: 0 },
    { lon: 180, lat: 0 },
    { lon: 0, lat: -45 },
  ];
  const body = `
  scale numeric lon min=-180 max=180 nice=false
  scale numeric lat min=-90 max=0 nice=false
  unit U at=0,0 size=200x200 {
    projection stereographic rotate=0,90
    label show=false
    point P x=lon y=lat radius=2
  }`;

  it("centers a south polar map on the pole", () => {
    const at = only(draw(body, rows), "circle").map((node) => [
      node.cx,
      node.cy,
    ]);
    const from = ([x, y]: number[]) => Math.hypot(x! - 100, y! - 100);
    expect(from(at[0]!)).toBeCloseTo(0, 1);
    // The equator is a circle about the pole that fills the frame.
    for (const point of at.slice(1, 4)) expect(from(point)).toBeCloseTo(100, 0);
    // A stereographic radius is the tangent of half the angle from the pole.
    expect(from(at[4]!) / from(at[1]!)).toBeCloseTo(
      Math.tan(Math.PI / 8) / Math.tan(Math.PI / 4),
      2
    );
  });

  it("holds the view still while rows are filtered", () => {
    const [every, some] = [undefined, [1, 4]].map((live) =>
      only(draw(body, rows, live), "circle")
    );
    expect(some!.map((node) => [node.cx, node.cy])).toEqual(
      [every![1]!, every![4]!].map((node) => [node.cx, node.cy])
    );
  });
});

describe("paths that change along the way", () => {
  // An army that halves, then turns back.
  const rows: Rows = [
    { at: 0, x: 0, y: 0, men: 100, way: "out" },
    { at: 1, x: 10, y: 0, men: 50, way: "out" },
    { at: 2, x: 20, y: 0, men: 50, way: "back" },
    { at: 3, x: 30, y: 0, men: 50, way: "back" },
  ];

  it("draws each stretch as wide as its row and in its color", () => {
    const paths = only(
      draw(
        `
  scale numeric x nice=false
  scale numeric y min=-1 max=1 nice=false
  unit U at=0,0 size=300x100 axis=false {
    label show=false
    path P x=x y=y orderField=at widthField=men strokeWidth=20 colorField=way colorPer=row colors=#aa0000,#0000aa
  }`,
        rows
      ),
      "path"
    );
    expect(new Set(paths.map((node) => node.fill)).size).toBe(2);
    const spans = paths.map((node) => {
      const ys = [...node.d!.matchAll(/[ML ,]?(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(
        (match) => Number(match[2])
      );
      return Math.max(...ys) - Math.min(...ys);
    });
    expect(spans[0]).toBeCloseTo(20, 1);
    expect(spans[1]).toBeCloseTo(10, 1);
  });
});

describe("labels when their places change", () => {
  it("keeps each label with its own class or tick", () => {
    const definition = {
      scales: [{ kind: "value", id: "v", breaks: [10, 20, 30] }],
      elements: [
        { kind: "legend", id: "k", scaleId: "v", labels: ["a", "b", "c", "d"] },
      ],
    } as unknown as CompositionDefinition;
    const after = updateScale(definition, "v", { breaks: [10, 15, 20, 30] });
    // 10 to 20 split in two, so its label fits neither half.
    expect(after.elements).toMatchObject([{ labels: ["a", "", "", "c", "d"] }]);
    expect(labelsAt([1, 2, 3], ["a", "b", "c"], [1, 3, 4])).toEqual([
      "a",
      "c",
      "4",
    ]);
  });
});

describe("drop lines", () => {
  const rows: Rows = [1, 2, 3].map((x) => ({ x, y: x }));
  const lines = () =>
    only(
      draw(
        `
  scale numeric x min=0 max=2 nice=false
  scale numeric y min=0 max=4 nice=false
  unit U at=0,0 size=200x100 axis=false {
    label show=false
    point P x=x y=y radius=0 drop=bottom
  }`,
        rows
      ),
      "line"
    );

  it("start at each dot after a swarm moves it", () => {
    const nodes = draw(
      `
  scale numeric x nice=false
  unit U at=0,0 size=200x100 axis=false {
    label show=false
    point P x=x radius=5 spread=swarm drop=left
  }`,
      [1, 1, 1, 9].map((x) => ({ x }))
    );
    const dots = only(nodes, "circle").map((dot) => [dot.cx, dot.cy, dot.cy]);
    expect(new Set(dots.map(([, y]) => y)).size).toBeGreaterThan(1);
    expect(
      only(nodes, "line").map((line) => [line.x1, line.y1, line.y2])
    ).toEqual(dots);
  });

  it("draw for more rows than one call can take", () => {
    const many = Array.from({ length: 150_000 }, (_, x) => ({ x, y: 1 }));
    const drawn = draw(
      `
  scale numeric x nice=false
  scale numeric y nice=false
  unit U at=0,0 size=200x100 axis=false {
    label show=false
    point P x=x y=y raster=true drop=bottom
  }`,
      many
    );
    expect(only(drawn, "line")).toHaveLength(many.length);
  });

  it("stop at a fixed limit and stand for their own row", () => {
    expect(lines().map((line) => line.glyph?.rowIds)).toEqual([[0], [1]]);
  });
});

describe("cells and rasters", () => {
  it("take their picture away when a filter leaves no points", () => {
    const [raster] = only(draw(body("raster=true"), rows), "raster");
    const image = new Map([["href", "blob:the-last-picture"]]);
    const element = {
      setAttribute: (name: string, value: string) => image.set(name, value),
      removeAttribute: (name: string) => image.delete(name),
    } as unknown as SVGImageElement;
    showRaster(element, { ...raster!, count: 0 });
    expect(image.has("href")).toBe(false);
  });

  const rows: Rows = [0, 1, 2].flatMap((x) =>
    [0, 1].map((y) => ({ x, y, v: x + y }))
  );
  const body = (extra: string) => `
  scale numeric x nice=false
  scale numeric y nice=false
  scale value Heat colors=#000000,#ffffff
  unit U at=100,100 size=200x100 axis=false {
    label show=false
    point P x=x y=y shape=cell valueField=v valueScale=Heat ${extra}
  }`;

  it("joins cells on a regular grid without gaps", () => {
    const cells = only(draw(body(""), rows), "rect");
    expect(cells).toHaveLength(6);
    const [a, b] = [cells[0]!, cells[2]!];
    expect(b.x - a.x).toBeCloseTo(100, 5);
    expect(a.width).toBeGreaterThanOrEqual(100);
    expect(a.width).toBeLessThan(101);
  });

  it("keeps a value's color when where hides the largest", () => {
    const fills = (extra: string) =>
      new Map(
        only(draw(body(extra), rows), "rect").map((node) => [
          node.glyph?.rowIds[0],
          node.fill,
        ])
      );
    expect(fills("where=v:0,1").get(1)).toBe(fills("").get(1));
  });

  it("finds no row that the image does not show", () => {
    const [raster] = only(
      draw(
        `
  scale numeric x min=0 max=2 nice=false
  scale numeric y min=0 max=2 nice=false
  unit U at=0,0 size=200x100 axis=false {
    label show=false
    point P x=x y=y raster=true radius=2
  }`,
        // Off the scale, not a number, and shown.
        [
          { x: 9, y: 1 },
          { x: null, y: 1 },
          { x: 1, y: 1 },
        ]
      ),
      "raster"
    );
    expect([0, 1, 2].map((id) => rasterKeyOfRow(raster!, id))).toEqual([
      undefined,
      undefined,
      `${raster!.key}:2`,
    ]);
    // The row that is not a number takes no item, so none reads as row zero.
    expect([...raster!.rowIds]).toEqual([0, 2]);
  });

  it("finds the row under the pointer in one image", () => {
    const [raster] = only(draw(body("raster=true"), rows), "raster");
    const hit = rasterHit(raster!, { x: 200, y: 200 });
    expect(hit).toBeDefined();
    // The middle column's lower cell is the row with x 1 and y 0.
    expect(raster!.rowIds[hit!]).toBe(2);
    expect(rasterHit(raster!, { x: 390, y: 20 })).toBeUndefined();
    // The trace panel's row finder reaches the same item.
    const key = rasterKeyOfRow(raster!, 2);
    expect(rasterItemByKey(raster!, key!)?.glyph?.rowIds).toEqual([2]);
    expect(rasterKeyOfRow(raster!, 99)).toBeUndefined();
  });
});
