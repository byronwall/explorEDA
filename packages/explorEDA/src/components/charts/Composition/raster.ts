import type {
  Bounds,
  CircleNode,
  RasterNode,
  RectNode,
} from "./resolveComposition";

/** How many canvas pixels draw one artboard pixel, as PNG output does. */
const DENSITY = 2;

/** Artboard pixels per bucket of the hit index. */
const BUCKET = 8;

interface HitIndex {
  columns: number;
  rows: number;
  /** Items of bucket b sit in `items` from starts[b] to starts[b + 1]. */
  starts: Uint32Array;
  items: Uint32Array;
}

const indexes = new WeakMap<RasterNode, HitIndex>();

/** Sorts a layer's items into square buckets once, on the first hit test. */
function hitIndex(node: RasterNode): HitIndex {
  const known = indexes.get(node);
  if (known) return known;
  const { frame, x, y, count } = node;
  const columns = Math.max(1, Math.ceil(frame.width / BUCKET));
  const rows = Math.max(1, Math.ceil(frame.height / BUCKET));
  const bucketOf = new Int32Array(count);
  const starts = new Uint32Array(columns * rows + 1);
  for (let item = 0; item < count; item += 1) {
    const column = Math.floor((x[item]! - frame.x) / BUCKET);
    const row = Math.floor((y[item]! - frame.y) / BUCKET);
    const inside = column >= 0 && column < columns && row >= 0 && row < rows;
    bucketOf[item] = inside ? row * columns + column : -1;
    if (inside) starts[bucketOf[item]! + 1]! += 1;
  }
  for (let bucket = 0; bucket < columns * rows; bucket += 1)
    starts[bucket + 1]! += starts[bucket]!;
  const next = starts.slice();
  const items = new Uint32Array(starts[columns * rows]!);
  for (let item = 0; item < count; item += 1) {
    const bucket = bucketOf[item]!;
    if (bucket >= 0) items[next[bucket]!++] = item;
  }
  const index = { columns, rows, starts, items };
  indexes.set(node, index);
  return index;
}

/** The item under a point: a cell that holds it, or the nearest dot in reach. */
export function rasterHit(
  node: RasterNode,
  at: { x: number; y: number }
): number | undefined {
  const { frame, x, y, size, cell } = node;
  const { columns, rows, starts, items } = hitIndex(node);
  const reachX = cell ? cell.width / 2 + 1 : 3 + node.maxSize;
  const reachY = cell ? cell.height / 2 + 1 : 3 + node.maxSize;
  // A cell is under the pointer where its whole pixels are.
  const pixelX = Math.floor((at.x - frame.x) * DENSITY);
  const pixelY = Math.floor((at.y - frame.y) * DENSITY);
  const bucket = (value: number, from: number, count: number) =>
    Math.max(0, Math.min(count - 1, Math.floor((value - from) / BUCKET)));
  let best: number | undefined;
  let nearest = Infinity;
  for (
    let row = bucket(at.y - reachY, frame.y, rows);
    row <= bucket(at.y + reachY, frame.y, rows);
    row += 1
  )
    for (
      let column = bucket(at.x - reachX, frame.x, columns);
      column <= bucket(at.x + reachX, frame.x, columns);
      column += 1
    ) {
      const slot = row * columns + column;
      for (let i = starts[slot]!; i < starts[slot + 1]!; i += 1) {
        const item = items[i]!;
        if (cell) {
          const box = cellPixels(node, item, frame);
          // The last cell painted shows where rounding makes two meet.
          if (
            pixelX >= box.left &&
            pixelX < box.left + box.width &&
            pixelY >= box.top &&
            pixelY < box.top + box.height &&
            (best === undefined || item > best)
          )
            best = item;
          continue;
        }
        const dx = Math.abs(x[item]! - at.x);
        const dy = Math.abs(y[item]! - at.y);
        const distance = Math.hypot(dx, dy);
        // The last of equals draws on top.
        if (distance <= size[item]! + 3 && distance <= nearest) {
          best = item;
          nearest = distance;
        }
      }
    }
  return best;
}

/** One item of a layer as the node it would be drawn on its own, for hover and tracing. */
export function rasterItem(
  node: RasterNode,
  item: number
): CircleNode | RectNode {
  const rowId = node.rowIds[item]!;
  const base = {
    key: `${node.key}:${rowId}`,
    elementId: node.elementId,
    instanceKey: node.instanceKey,
    fill: node.palette[node.color[item]!]!,
    glyph: node.glyphOf(rowId),
  };
  const [x, y] = [node.x[item]!, node.y[item]!];
  return node.cell
    ? {
        ...base,
        type: "rect",
        x: x - node.cell.width / 2,
        y: y - node.cell.height / 2,
        width: node.cell.width,
        height: node.cell.height,
      }
    : { ...base, type: "circle", cx: x, cy: y, r: node.size[item]! };
}

/** Finds the item a key from {@link rasterItem} names. */
export function rasterItemByKey(node: RasterNode, key: string) {
  if (!key.startsWith(`${node.key}:`)) return undefined;
  const item = node.rowIds.indexOf(Number(key.slice(node.key.length + 1)));
  return item < 0 ? undefined : rasterItem(node, item);
}

/** The key of the item that draws a row, or undefined when none shows. */
export function rasterKeyOfRow(node: RasterNode, rowId: number) {
  const item = node.rowIds.indexOf(rowId);
  if (item < 0) return undefined;
  const box = rasterBounds(node);
  const canvas = canvasSize(box);
  const radius = node.size[item]! * DENSITY;
  const drawn = node.cell
    ? cellPixels(node, item, box)
    : {
        left: (node.x[item]! - box.x) * DENSITY - radius,
        top: (node.y[item]! - box.y) * DENSITY - radius,
        width: radius * 2,
        height: radius * 2,
      };
  return drawn.left + drawn.width > 0 &&
    drawn.left < canvas.width &&
    drawn.top + drawn.height > 0 &&
    drawn.top < canvas.height
    ? `${node.key}:${rowId}`
    : undefined;
}

/** The part of the artboard a layer's image covers. */
export function rasterBounds({ frame, cell, clip, maxSize, glow }: RasterNode) {
  // Dots near an edge reach past the frame unless it clips them.
  const reach = clip
    ? 0
    : Math.ceil(cell ? Math.max(cell.width, cell.height) / 2 : maxSize + glow);
  return {
    x: frame.x - reach,
    y: frame.y - reach,
    width: frame.width + reach * 2,
    height: frame.height + reach * 2,
  };
}

const canvasSize = (box: Bounds) => ({
  width: Math.max(1, Math.round(box.width * DENSITY)),
  height: Math.max(1, Math.round(box.height * DENSITY)),
});

type Context = CanvasRenderingContext2D;

/** A dot, with its glow, drawn once and stamped for every item that looks the same. */
function dotSprite(color: string, radius: number, glow: number) {
  const reach = radius + glow;
  const side = Math.max(1, Math.ceil(reach * 2 * DENSITY) + 2);
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const middle = side / 2;
  if (glow > 0) {
    const fade = context.createRadialGradient(
      middle,
      middle,
      0,
      middle,
      middle,
      reach * DENSITY
    );
    // Falls away fast, so dense places build light and lone dots stay small.
    fade.addColorStop(0, color);
    fade.addColorStop(1, "transparent");
    context.globalAlpha = 0.28;
    context.fillStyle = fade;
    context.fillRect(0, 0, side, side);
    context.globalAlpha = 1;
  }
  context.fillStyle = color;
  context.beginPath();
  context.arc(middle, middle, radius * DENSITY, 0, Math.PI * 2);
  context.fill();
  return canvas;
}

/**
 * The nearest whole pixel, with halves a hair above always up. On a regular
 * grid the same edge reaches two cells through different sums.
 */
const snap = (value: number) => Math.round(value + 1e-2);

/** The whole canvas pixels a cell fills, so neighbors meet without a seam. */
function cellPixels(
  { x, y, cell }: RasterNode,
  item: number,
  from: { x: number; y: number }
) {
  const width = cell!.width * DENSITY;
  const height = cell!.height * DENSITY;
  const centerX = (x[item]! - from.x) * DENSITY;
  const centerY = (y[item]! - from.y) * DENSITY;
  const left = snap(centerX - width / 2);
  const top = snap(centerY - height / 2);
  return {
    left,
    top,
    width: Math.max(1, snap(centerX + width / 2) - left),
    height: Math.max(1, snap(centerY + height / 2) - top),
  };
}

function drawItems(context: Context, node: RasterNode, box: Bounds) {
  const { x, y, size, color, palette, cell, count } = node;
  context.globalAlpha = node.itemOpacity;
  if (node.blend === "add") context.globalCompositeOperation = "lighter";
  if (cell) {
    let last = -1;
    for (let item = 0; item < count; item += 1) {
      if (color[item] !== last) {
        last = color[item]!;
        context.fillStyle = palette[last]!;
      }
      const { left, top, width, height } = cellPixels(node, item, box);
      context.fillRect(left, top, width, height);
    }
    return;
  }
  const sprites = new Map<number, HTMLCanvasElement | undefined>();
  for (let item = 0; item < count; item += 1) {
    const radius = Math.round(size[item]! * 4);
    const look = color[item]! * 4096 + Math.min(4095, radius);
    let sprite = sprites.get(look);
    if (!sprite && !sprites.has(look)) {
      sprite = dotSprite(palette[color[item]!]!, radius / 4, node.glow);
      sprites.set(look, sprite);
    }
    if (sprite)
      context.drawImage(
        sprite,
        (x[item]! - box.x) * DENSITY - sprite.width / 2,
        (y[item]! - box.y) * DENSITY - sprite.height / 2
      );
  }
}

/**
 * Draws a layer onto a canvas and returns it as an image the artboard's SVG
 * can hold. A data URL rather than a blob URL, because a PNG is made by
 * loading the SVG as an image, which cannot reach a blob.
 */
export function rasterImage(node: RasterNode): string | undefined {
  if (typeof document === "undefined" || !node.count) return undefined;
  const canvas = document.createElement("canvas");
  const box = rasterBounds(node);
  Object.assign(canvas, canvasSize(box));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  drawItems(context, node, box);
  return canvas.toDataURL("image/png");
}
