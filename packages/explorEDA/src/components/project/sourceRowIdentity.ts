import type {
  AnalysisSourceReference,
  AnalysisSourceRow,
  SourceDefinition,
} from "@/types/AnalysisProject";

export interface SourceRowIdentity {
  ref: AnalysisSourceReference;
  issue?: "duplicate-key" | "missing-key";
}

function validKey(value: unknown): value is string | number | boolean {
  return (
    value != null &&
    (typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean")
  );
}

/** Whether no column names a source's rows, only their order in the file. */
const hasNoKey = (source: SourceDefinition) =>
  !source.entityKey || source.entityKey === source.rowNumberField;

/** A 53-bit hash of text (cyrb53). */
function hashText(text: string) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const contentKeyCache = new WeakMap<
  readonly AnalysisSourceRow[],
  { basis: string; keys: string[] }
>();

/**
 * Keys for the rows of a source that has none: each row's content, and a
 * number that tells rows with the same content apart. A row keeps its key
 * wherever it moves in the file, and a changed row gets another.
 */
function contentKeys(
  source: SourceDefinition,
  rows: readonly AnalysisSourceRow[]
) {
  const fields = source.fields
    .map((field) => field.id)
    .filter((id) => id !== source.rowNumberField)
    .sort();
  const basis = JSON.stringify([source.id, fields]);
  const cached = contentKeyCache.get(rows);
  if (cached?.basis === basis) return cached.keys;
  const counts = new Map<string, number>();
  const keys = rows.map((row) => {
    let content = "";
    for (const field of fields) {
      const value = row[field];
      // Quotes keep the text "12" apart from the number.
      content +=
        typeof value === "string"
          ? `${JSON.stringify(value)},`
          : `${value ?? ""},`;
    }
    const hash = hashText(content);
    const copy = counts.get(hash) ?? 0;
    counts.set(hash, copy + 1);
    return `${source.id}:content:${hash}-${copy}`;
  });
  contentKeyCache.set(rows, { basis, keys });
  return keys;
}

export function sourceRowIdentities(
  source: SourceDefinition,
  rows: readonly AnalysisSourceRow[]
): SourceRowIdentity[] {
  if (hasNoKey(source))
    return contentKeys(source, rows).map((rowKey, index) => ({
      ref: {
        sourceId: source.id,
        rowKey,
        entityKey: rows[index]![source.entityKey],
      },
    }));
  const counts = new Map<string, number>();
  const keys = rows.map((row) => row[source.entityKey]);
  for (const key of keys) {
    if (!validKey(key)) continue;
    const token = `${typeof key}:${String(key)}`;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }

  return keys.map((key, index) => {
    const duplicate =
      validKey(key) && counts.get(`${typeof key}:${String(key)}`)! > 1;
    const rowKey =
      validKey(key) && !duplicate
        ? `${source.id}:${typeof key}:${String(key)}`
        : `${source.id}:row:${index}`;
    return {
      ref: {
        sourceId: source.id,
        rowKey,
        ...(!duplicate && validKey(key) ? { entityKey: key } : {}),
      },
      issue: duplicate
        ? "duplicate-key"
        : !validKey(key)
          ? "missing-key"
          : undefined,
    };
  });
}

/** The position a reference names, when it names a row by position. */
function rowPosition(source: SourceDefinition, rowKey: string) {
  // Keyed references read `<source>:<type>:<key>`, and a key's type is never
  // "row", so only an exact `<source>:row:<n>` is a position. A key that
  // ends in ":row:9" is still a key.
  const prefix = `${source.id}:row:`;
  if (!rowKey.startsWith(prefix)) return undefined;
  const rest = rowKey.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : undefined;
}

export function resolveSourceRow(
  source: SourceDefinition,
  rows: readonly AnalysisSourceRow[],
  ref: AnalysisSourceReference
): { row?: AnalysisSourceRow; issue?: "ambiguous" | "unresolved" } {
  if (hasNoKey(source)) {
    const row = rows[contentKeys(source, rows).indexOf(ref.rowKey)];
    return row ? { row } : { issue: "unresolved" };
  }
  if (ref.entityKey != null) {
    const matches = rows.filter(
      (row) => row[source.entityKey] === ref.entityKey
    );
    if (matches.length === 1) return { row: matches[0] };
    return { issue: matches.length > 1 ? "ambiguous" : "unresolved" };
  }

  const index = rowPosition(source, ref.rowKey);
  const row = index == null ? undefined : rows[index];
  if (!row) return { issue: "unresolved" };
  // A position stands in for a record only while the record there has no
  // key of its own. A uniquely keyed record at that position now is another
  // record, so the old reference no longer finds anything.
  const key = row[source.entityKey];
  if (
    validKey(key) &&
    rows.filter((other) => other[source.entityKey] === key).length === 1
  )
    return { issue: "unresolved" };
  return { row };
}

export function matchingSourceRows(
  source: SourceDefinition,
  rows: readonly AnalysisSourceRow[],
  fieldId: string,
  value: unknown
) {
  return sourceRowIdentities(source, rows).flatMap(({ ref, issue }, index) =>
    rows[index]?.[fieldId] === value ? [{ ref, row: rows[index]!, issue }] : []
  );
}
