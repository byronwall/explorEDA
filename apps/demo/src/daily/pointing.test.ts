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
  rasterImage,
  rasterKeyOfRow,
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
 * What a cell raster's painter draws: the item on top at each canvas pixel,
 * and the items with at least one pixel on the canvas.
 */
function paintedItems(node: RasterNode) {
  const box = rasterBounds(node);
  const width = Math.round(box.width * 2);
  const height = Math.round(box.height * 2);
  const shown = new Set<number>();
  const top = new Int32Array(width * height).fill(-1);
  let item = 0;
  const context = {
    fillRect(x: number, y: number, w: number, h: number) {
      const right = Math.max(0, Math.min(width, x + w));
      for (let row = Math.max(0, y); row < Math.min(height, y + h); row += 1)
        top.fill(item, row * width + Math.max(0, x), row * width + right);
      if (right > 0 && x < width && y + h > 0 && y < height) shown.add(item);
      item += 1;
    },
  };
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => context,
      toDataURL: () => "data:,",
    }),
  });
  rasterImage(node);
  return { top, width, box, shown };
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
              if (shown.has(item) !== Boolean(rasterKeyOfRow(node, row)))
                wrong.push(`Find row ${row} disagrees with the image`);
            }
          }
        }
        expect(wrong.slice(0, 5), `${wrong.length} wrong`).toEqual([]);
      }
    }
  );
});
