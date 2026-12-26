import type {
  AnalysisScalar,
  AnalysisSourceReference,
  AnalysisSourceRow,
  SourceDefinition,
} from "@/types/AnalysisProject";

/**
 * A key as relationships match it: a number matches the same number as text.
 * A file reads a column as text when one of its codes isn't a number, and the
 * file it links to may hold numbers only.
 */
export const matchKey = (key: AnalysisScalar) =>
  typeof key === "number" ? String(key) : key;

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
 * Keys for rows that no key column names: each row's content, and a number
 * that tells rows with the same content apart. A row keeps its key wherever
 * it moves in the file, and a changed row gets another. So does every row
 * when the columns change, or two renamed columns could trade values.
 */
function contentKeys(
  source: SourceDefinition,
  rows: readonly AnalysisSourceRow[]
) {
  const fields = [
    ...new Set([source.entityKey, ...source.fields.map((field) => field.id)]),
  ]
    .filter((id) => id && id !== source.rowNumberField)
    .sort();
  const basis = JSON.stringify([source.id, fields]);
  const cached = contentKeyCache.get(rows);
  if (cached?.basis === basis) return cached.keys;
  const columns = hashText(JSON.stringify(fields));
  const counts = new Map<string, number>();
  const keys = rows.map((row) => {
    let content = columns;
    for (const field of fields) {
      const value = row[field];
      // A length keeps text apart from the next value, and "12" from 12.
      content +=
        typeof value === "string"
          ? `,${value.length}"${value}`
          : `,${value ?? ""}`;
    }
    const hash = hashText(content);
    const copy = counts.get(hash) ?? 0;
    counts.set(hash, copy + 1);
    return `${source.id}:content:${hash}-${copy}`;
  });
  contentKeyCache.set(rows, { basis, keys });
  return keys;
}

/** A row by its key, or by its content when its key is missing or repeats. */
export function sourceRowIdentities(
  source: SourceDefinition,
  rows: readonly AnalysisSourceRow[]
): SourceRowIdentity[] {
  const noKey = hasNoKey(source);
  const counts = new Map<string, number>();
  if (!noKey)
    for (const row of rows) {
      const key = row[source.entityKey];
      if (!validKey(key)) continue;
      const token = `${typeof key}:${String(key)}`;
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  let contents: string[] | undefined;
  return rows.map((row, index) => {
    const entityKey = row[source.entityKey];
    const token = `${typeof entityKey}:${String(entityKey)}`;
    if (counts.get(token) === 1 && validKey(entityKey))
      return {
        ref: {
          sourceId: source.id,
          rowKey: `${source.id}:${token}`,
          entityKey,
        },
      };
    contents ??= contentKeys(source, rows);
    const ref = { sourceId: source.id, rowKey: contents[index]! };
    if (noKey) return { ref: { ...ref, entityKey } };
    return {
      ref,
      issue: validKey(entityKey) ? "duplicate-key" : "missing-key",
    };
  });
}

export function resolveSourceRow(
  source: SourceDefinition,
  rows: readonly AnalysisSourceRow[],
  ref: AnalysisSourceReference
): { row?: AnalysisSourceRow; issue?: "ambiguous" | "unresolved" } {
  const noKey = hasNoKey(source);
  if (ref.entityKey != null && !noKey) {
    const matches = rows.filter(
      (row) => row[source.entityKey] === ref.entityKey
    );
    if (matches.length === 1) return { row: matches[0] };
    return { issue: matches.length > 1 ? "ambiguous" : "unresolved" };
  }

  const row = rows[contentKeys(source, rows).indexOf(ref.rowKey)];
  if (!row) return { issue: "unresolved" };
  // A row whose key is unique now goes by that key, as in a query's result.
  const key = row[source.entityKey];
  if (
    !noKey &&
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
  value: AnalysisScalar
) {
  const key = matchKey(value);
  return sourceRowIdentities(source, rows).flatMap(({ ref, issue }, index) =>
    matchKey(rows[index]?.[fieldId]) === key
      ? [{ ref, row: rows[index]!, issue }]
      : []
  );
}
