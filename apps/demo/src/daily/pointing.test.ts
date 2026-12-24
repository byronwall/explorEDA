import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compileViews } from "exploreda";
import { compileProjectText, evaluateAnalysisQuery } from "exploreda/analysis";
import { readTableText } from "exploreda/readers";
import {
  estimateTextWidth,
  rasterBounds,
  rasterHit,
  rasterKeyOfRow,
  rasterPixels,
  resolveComposition,
  traceIdOf,
  type RasterNode,
} from "exploreda/docs-kit";
import catalog from "../../public/daily-viz/catalog.json";

const root = path.resolve(__dirname, "../../public/daily-viz/projects");
const pieces = catalog
  .filter((entry) => entry.kind !== "notebook")
  .map((entry) => {
    const dir = path.join(root, entry.family);
    const text = readFileSync(path.join(dir, entry.entry), "utf8");
    return { slug: entry.slug, query: entry.query, dir, text };
  })
  .filter((entry) => /^\s*composition /m.test(entry.text));

/** Each composition of a piece, drawn from its real rows. */
function scenes({ dir, text, query }: (typeof pieces)[number]) {
  const { project, paths } = compileProjectText(
    readFileSync(path.join(dir, "exploreda.eda"), "utf8")
  );
  const tables = Object.fromEntries(
    Object.entries(paths).map(([id, file]) => [
      id,
      readTableText(readFileSync(path.join(dir, file), "utf8")).rows,
    ])
  );
  const rows = evaluateAnalysisQuery(project, tables, query).rows.map(
    (row) => row.data
  );
  const ids = rows.map((_, id) => id);
  const columns = new Map<string, Record<number, (typeof rows)[0][string]>>();
  const column = (field: string) => {
    if (!columns.has(field))
      columns.set(
        field,
        Object.fromEntries(rows.map((row, id) => [id, row[field]]))
      );
    return columns.get(field)!;
  };
  return compileViews(text, { rows }).views.flatMap((view) =>
    view.settings.charts.flatMap((chart) =>
      chart.type === "composition"
        ? [
            {
              definition: chart.composition,
              scene: resolveComposition(chart.composition, estimateTextWidth, {
                allIds: ids,
                liveIds: ids,
                column,
              }),
            },
          ]
        : []
    )
  );
}

/**
 * The cell on top at each pixel of a raster's picture, read from the real
 * painter by giving each cell its own color.
 */
function paintedItems(node: RasterNode) {
  const context = {
    fillStyle: "",
    clearRect() {},
    fillRect() {},
    getImageData() {
      const color = Number(context.fillStyle);
      return { data: [color & 255, (color >> 8) & 255, color >> 16, 255] };
    },
  };
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => context }),
  });
  vi.stubGlobal(
    "ImageData",
    class {
      data;
      constructor(
        readonly width: number,
        readonly height: number
      ) {
        this.data = new Uint8ClampedArray(width * height * 4);
      }
    }
  );
  const { data, width } = rasterPixels({
    ...node,
    itemOpacity: 1,
    blend: undefined,
    color: Uint32Array.from({ length: node.count }, (_, item) => item),
    palette: Array.from({ length: node.count }, (_, item) => String(item)),
  })!;
  const top = new Int32Array(data.buffer).map((pixel) =>
    pixel === 0 ? -1 : pixel & 0xffffff
  );
  // Cells at one place cover each other, and all of them count as shown.
  const place = (item: number) => `${node.x[item]},${node.y[item]}`;
  const places = new Set([...new Set(top)].filter((at) => at >= 0).map(place));
  const shown = (item: number) => places.has(place(item));
  return { top, width, box: rasterBounds(node), shown };
}

describe("what you point at is what is drawn there", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(pieces.map((piece) => [piece.slug, piece] as const))(
    "%s",
    (_, piece) => {
      for (const { definition, scene } of scenes(piece)) {
        const wrong: string[] = [];
        const at = new Map(scene.nodes.map((node) => [node.key, node]));
        for (const node of scene.nodes) {
          const unit = definition.elements.find(
            (element) => element.id === node.elementId
          );
          // A mark's shape opens the mark's rows, not the whole repeat's.
          // Text is left out: a donut's total does speak for its repeat.
          const drawsMark =
            unit?.kind === "unit" &&
            node.type !== "raster" &&
            node.type !== "text" &&
            unit.marks.some((mark) =>
              node.key.startsWith(`${unit.id}:${node.instanceKey}:${mark.id}`)
            );
          if (drawsMark && traceIdOf(node, unit)?.startsWith("repeat:"))
            wrong.push(`${node.type} ${node.key} opens its whole repeat`);
          if (node.type === "line" && node.key.endsWith(":drop")) {
            const dot = at.get(node.key.slice(0, -":drop".length));
            if (dot?.type === "circle" && dot.cy !== node.y1)
              wrong.push(`${node.key} starts away from its dot`);
          }
          if (node.type === "raster" && node.cell) {
            const { top, width, box, shown } = paintedItems(node);
            for (let pixel = 0; pixel < top.length; pixel += 7) {
              const hit = rasterHit(node, {
                x: box.x + ((pixel % width) + 0.5) / 2,
                y: box.y + (Math.floor(pixel / width) + 0.5) / 2,
              });
              if ((hit ?? -1) !== top[pixel])
                wrong.push(`${node.key} pixel ${pixel}`);
            }
            for (let item = 0; item < node.count; item += 1) {
              const row = node.rowIds[item]!;
              if (shown(item) !== Boolean(rasterKeyOfRow(node, row)))
                wrong.push(`Find row ${row} disagrees with the image`);
            }
          }
        }
        expect(wrong.slice(0, 5), `${wrong.length} wrong`).toEqual([]);
      }
    }
  );
});
