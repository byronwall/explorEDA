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

/**
 * Pixels being painted: one packed RGBA number each, with the colors already
 * multiplied by their alpha so that adding and covering are plain sums.
 */
interface Paint {
  width: number;
  height: number;
  pixels: Int32Array;
}

/** A dot, with its glow, as rows of pixels: left, top, length and the pixels. */
interface Sprite {
  /** The dot's middle, from the sprite's top left corner. */
  middle: number;
  runs: Int32Array;
  pixels: Int32Array;
}

/** Dots land on halves of a canvas pixel, so a sprite is drawn once for each. */
const STEPS = 2;

/** Packs a color multiplied by its alpha and a share. */
function pack(rgba: Uint8ClampedArray, at: number, share: number) {
  const alpha = (rgba[at + 3]! / 255) * share;
  const part = (value: number) => Math.round(value * alpha);
  return (
    part(rgba[at]!) |
    (part(rgba[at + 1]!) << 8) |
    (part(rgba[at + 2]!) << 16) |
    (Math.round(255 * alpha) << 24)
  );
}

/** Adds two packed pixels, stopping each channel at 255. */
function addPixel(under: number, over: number) {
  // Each byte's top bit is summed apart, so no byte carries into the next.
  const sum =
    ((under & 0x7f7f7f7f) + (over & 0x7f7f7f7f)) ^
    ((under ^ over) & 0x80808080);
  const full = ((under & over) | ((under | over) & ~sum)) & 0x80808080;
  return full === 0 ? sum : sum | Math.imul(full >>> 7, 255);
}

/** Covers one packed pixel with another. */
function coverPixel(under: number, over: number) {
  const alpha = over >>> 24;
  if (alpha === 255 || under === 0) return over;
  const rest = 255 - alpha;
  const part = (shift: number) =>
    Math.min(
      255,
      ((over >>> shift) & 255) +
        Math.round((((under >>> shift) & 255) * rest) / 255)
    ) << shift;
  return part(0) | part(8) | part(16) | part(24);
}

function dotSprite(
  context: CanvasRenderingContext2D,
  color: string,
  radius: number,
  glow: number,
  step: { x: number; y: number },
  opacity: number
): Sprite {
  const reach = radius + glow;
  const middle = Math.ceil(reach * DENSITY) + 1;
  const side = middle * 2 + 1;
  const { canvas } = context;
  if (canvas.width < side) canvas.width = canvas.height = side;
  context.clearRect(0, 0, side, side);
  const x = middle + step.x / STEPS;
  const y = middle + step.y / STEPS;
  if (glow > 0) {
    const fade = context.createRadialGradient(x, y, 0, x, y, reach * DENSITY);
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
  context.arc(x, y, radius * DENSITY, 0, Math.PI * 2);
  context.fill();
  const { data } = context.getImageData(0, 0, side, side);
  const runs: number[] = [];
  const pixels: number[] = [];
  for (let row = 0; row < side; row += 1) {
    const line = Array.from({ length: side }, (_, column) =>
      pack(data, (row * side + column) * 4, opacity)
    );
    const left = line.findIndex((pixel) => pixel !== 0);
    if (left < 0) continue;
    let right = side;
    while (line[right - 1] === 0) right -= 1;
    runs.push(left, row, right - left);
    pixels.push(...line.slice(left, right));
  }
  return {
    middle,
    runs: Int32Array.from(runs),
    pixels: Int32Array.from(pixels),
  };
}

function scratch(side: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  return canvas.getContext("2d", { willReadFrequently: true });
}

/** Each palette color as a packed pixel at the layer's opacity. */
function packedPalette(context: CanvasRenderingContext2D, node: RasterNode) {
  return Int32Array.from(node.palette, (color) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return pack(context.getImageData(0, 0, 1, 1).data, 0, node.itemOpacity);
  });
}

function paintCells(
  { width, height, pixels }: Paint,
  node: RasterNode,
  box: Bounds,
  colors: Int32Array
) {
  const blend = node.blend === "add" ? addPixel : coverPixel;
  for (let item = 0; item < node.count; item += 1) {
    const cell = cellPixels(node, item, box);
    const color = colors[node.color[item]!]!;
    const left = Math.max(0, cell.left);
    const right = Math.min(width, cell.left + cell.width);
    const bottom = Math.min(height, cell.top + cell.height);
    for (let row = Math.max(0, cell.top); row < bottom; row += 1)
      for (let at = row * width + left; at < row * width + right; at += 1)
        pixels[at] = blend(pixels[at]!, color);
  }
}

/**
 * Item numbers sorted by row. Adding light gives the same sum in any order,
 * and painting top to bottom keeps nearby pixels in the processor's cache.
 */
function byRow(node: RasterNode, box: Bounds, height: number) {
  const { y, count } = node;
  const row = (item: number) =>
    Math.max(0, Math.min(height - 1, Math.floor((y[item]! - box.y) * DENSITY)));
  const starts = new Uint32Array(height + 1);
  for (let item = 0; item < count; item += 1) starts[row(item) + 1]! += 1;
  for (let at = 0; at < height; at += 1) starts[at + 1]! += starts[at]!;
  const items = new Uint32Array(count);
  for (let item = 0; item < count; item += 1)
    items[starts[row(item)]!++] = item;
  return items;
}

function paintDots(
  { width, height, pixels }: Paint,
  node: RasterNode,
  box: Bounds,
  context: CanvasRenderingContext2D
) {
  const { x, y, size, color, palette, count, glow } = node;
  const add = node.blend === "add";
  const order = add ? byRow(node, box, height) : undefined;
  const sprites = new Map<number, Sprite>();
  for (let index = 0; index < count; index += 1) {
    const item = order ? order[index]! : index;
    const radius = Math.min(4095, Math.round(size[item]! * 4));
    const stepX = Math.round((x[item]! - box.x) * DENSITY * STEPS);
    const stepY = Math.round((y[item]! - box.y) * DENSITY * STEPS);
    const pixelX = Math.floor(stepX / STEPS);
    const pixelY = Math.floor(stepY / STEPS);
    const step = { x: stepX - pixelX * STEPS, y: stepY - pixelY * STEPS };
    const look =
      (color[item]! * 4096 + radius) * STEPS * STEPS + step.x * STEPS + step.y;
    let sprite = sprites.get(look);
    if (!sprite) {
      const shade = palette[color[item]!]!;
      sprite = dotSprite(
        context,
        shade,
        radius / 4,
        glow,
        step,
        node.itemOpacity
      );
      sprites.set(look, sprite);
    }
    const { runs, pixels: dot } = sprite;
    const left = pixelX - sprite.middle;
    const top = pixelY - sprite.middle;
    let from = 0;
    for (let run = 0; run < runs.length; run += 3) {
      const start = left + runs[run]!;
      const row = top + runs[run + 1]!;
      const length = runs[run + 2]!;
      if (row >= 0 && row < height) {
        const first = Math.max(0, -start);
        const last = Math.min(length, width - start);
        const at = row * width + start;
        if (add)
          for (let i = first; i < last; i += 1)
            pixels[at + i] = addPixel(pixels[at + i]!, dot[from + i]!);
        else
          for (let i = first; i < last; i += 1)
            pixels[at + i] = coverPixel(pixels[at + i]!, dot[from + i]!);
      }
      from += length;
    }
  }
}

/** Paints a layer and returns its pixels as an image stores them, unmultiplied. */
export function rasterPixels(node: RasterNode): ImageData | undefined {
  if (typeof document === "undefined" || !node.count) return undefined;
  const context = scratch(16);
  if (!context) return undefined;
  const box = rasterBounds(node);
  const { width, height } = canvasSize(box);
  const image = new ImageData(width, height);
  const pixels = new Int32Array(image.data.buffer);
  const paint = { width, height, pixels };
  if (node.cell) paintCells(paint, node, box, packedPalette(context, node));
  else paintDots(paint, node, box, context);
  for (let at = 0; at < pixels.length; at += 1) {
    const pixel = pixels[at]!;
    const alpha = pixel >>> 24;
    if (alpha === 0 || alpha === 255) continue;
    const share = 255 / alpha;
    const part = (shift: number) =>
      Math.min(255, Math.round(((pixel >>> shift) & 255) * share)) << shift;
    pixels[at] = part(0) | part(8) | part(16) | (alpha << 24);
  }
  return image;
}

/** The size of a BMP header that says where each color and the alpha sit. */
const HEADER = 122;

/** Pixels as an uncompressed BMP: compressing a large PNG takes longer than drawing it. */
function bitmap({ width, height, data }: ImageData) {
  const header = new DataView(new ArrayBuffer(HEADER));
  header.setUint16(0, 0x424d);
  header.setUint32(2, HEADER + data.byteLength, true);
  header.setUint32(10, HEADER, true);
  header.setUint32(14, HEADER - 14, true);
  header.setInt32(18, width, true);
  // A negative height stores the top row first.
  header.setInt32(22, -height, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 32, true);
  // The channels follow masks: red, green, blue, then alpha.
  header.setUint32(30, 3, true);
  header.setUint32(34, data.byteLength, true);
  [0xff, 0xff00, 0xff0000, 0xff000000].forEach((mask, index) =>
    header.setUint32(54 + index * 4, mask, true)
  );
  // Plain sRGB.
  header.setUint32(70, 0x73524742, true);
  return new Blob([header, data.buffer as ArrayBuffer], {
    type: "image/bmp",
  });
}

/** The layer each picture on the page shows, by its address. */
const shown = new Map<string, RasterNode>();

/** Shows a layer in an SVG image. Returns what removes the picture again. */
export function showRaster(image: SVGImageElement, node: RasterNode) {
  const pixels = rasterPixels(node);
  if (!pixels) {
    // The last picture would stay on screen after a filter leaves no points.
    image.removeAttribute("href");
    return undefined;
  }
  const url = URL.createObjectURL(bitmap(pixels));
  shown.set(url, node);
  image.setAttribute("href", url);
  return () => {
    shown.delete(url);
    URL.revokeObjectURL(url);
  };
}

/**
 * Puts each layer's picture inside a copied drawing as a PNG. A PNG export
 * loads the copy as an image, which cannot reach the page's own pictures.
 */
export function embedRasters(copy: Element) {
  for (const image of copy.querySelectorAll("image[href^='blob:']")) {
    const node = shown.get(image.getAttribute("href")!);
    const pixels = node && rasterPixels(node);
    if (!pixels) continue;
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    canvas.getContext("2d")?.putImageData(pixels, 0, 0);
    image.setAttribute("href", canvas.toDataURL("image/png"));
  }
}
