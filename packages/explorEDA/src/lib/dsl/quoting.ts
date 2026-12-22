/**
 * Quoting in dashboard and project text, in one place: how a string is
 * written as a quoted literal, how that literal is read, and how a scan
 * steps over it. The writers and the readers share these, so text that one
 * writes always reads back.
 *
 * A literal is a JSON string. A reader also takes any other escaped
 * character as itself, so hand-typed `"a\'b"` reads as a'b.
 */
const ESCAPES: Record<string, string> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

/** Writes text as a quoted literal. */
export function quote(text: string): string {
  return JSON.stringify(text);
}

/** Reads the escapes in the text between a literal's quotes. */
export function unescape(body: string): string {
  return body.replace(/\\(u[0-9a-fA-F]{4}|[^])/g, (_match, escaped: string) =>
    escaped.length > 1
      ? String.fromCharCode(parseInt(escaped.slice(1), 16))
      : (ESCAPES[escaped] ?? escaped)
  );
}

/** The index after the literal that opens at `start`, or -1 if it never closes. */
export function quotedEnd(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") {
      index++;
    } else if (text[index] === '"') {
      return index + 1;
    }
  }
  return -1;
}

/** A quoted literal's text, or undefined when `text` isn't exactly one. */
export function readQuoted(text: string): string | undefined {
  return text.startsWith('"') && quotedEnd(text, 0) === text.length
    ? unescape(text.slice(1, -1))
    : undefined;
}

/** The first index outside quotes that `test` accepts, or -1. */
export function findUnquoted(
  text: string,
  test: (char: string, index: number) => boolean,
  start = 0
): number {
  let index = start;
  while (index < text.length) {
    if (text[index] === '"') {
      const end = quotedEnd(text, index);
      if (end < 0) {
        return -1;
      }
      index = end;
    } else if (test(text[index]!, index)) {
      return index;
    } else {
      index++;
    }
  }
  return -1;
}

/** Splits at commas outside quotes, keeping each piece as written. */
export function splitItems(text: string): string[] {
  const items: string[] = [];
  let start = 0;
  for (;;) {
    const comma = findUnquoted(text, (char) => char === ",", start);
    if (comma < 0) {
      items.push(text.slice(start));
      return items;
    }
    items.push(text.slice(start, comma));
    start = comma + 1;
  }
}

/**
 * A formula on one line, since a calc line ends where its line does. Line
 * breaks between terms become spaces, and a `//` comment, which would hide
 * the rest of the line, is left out.
 */
export function formulaLine(formula: string): string {
  if (!/[\r\n]/.test(formula)) {
    return formula;
  }
  return formula
    .replace(
      /("(?:[^"\\]|\\[^])*")|\/\/[^\n]*/g,
      (_match, literal: string | undefined) =>
        literal?.replace(/\r/g, "\\r").replace(/\n/g, "\\n") ?? ""
    )
    .replace(/\s*[\r\n]\s*/g, " ")
    .trim();
}
