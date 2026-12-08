/** The docs index, or one docs page. */
export function docsPath(topic?: string) {
  return topic ? `/docs/${encodeURIComponent(topic)}` : "/docs";
}

/** The docs topic in a pathname, "" for the index, or null outside the docs. */
export function docsTopic(pathname: string): string | null {
  if (pathname === "/docs" || pathname === "/docs/") {
    return "";
  }
  const match = /^\/docs\/([^/]+)\/?$/.exec(pathname);
  const topic = match?.[1];
  return topic ? decodeSegment(topic) : null;
}

/** True for any docs URL, including screenshot capture routes. */
export function isDocsPath(pathname: string) {
  return pathname === "/docs" || pathname.startsWith("/docs/");
}

/** The live example a capture route shows, or null. */
export function captureId(pathname: string): string | null {
  const id = /^\/docs\/_capture\/([^/]+)\/?$/.exec(pathname)?.[1];
  return id ? decodeSegment(id) : null;
}

/** A path segment decoded, or as written when it has a bad escape like %. */
function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Below this viewport width a live example shows its screenshot. */
export const LIVE_MIN_WIDTH = 1024;

/** Where the docs check saves each example's screenshot. */
export function liveShotPath(id: string) {
  return `/docs-shots/example-${id}.png`;
}

/** Where the docs check saves a page's index thumbnail: one chart. */
export function thumbPath(topic: string) {
  return `/docs-shots/thumb-${topic}.png`;
}

/** A heading's anchor id, from its visible text. */
export function slugify(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** The chart builder: a docs route that is a tool, not a catalogue page. */
export const BUILDER_TOPIC = "chart-builder";
