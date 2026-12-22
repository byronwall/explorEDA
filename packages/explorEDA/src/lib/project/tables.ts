/**
 * Reads a data file's text into rows. CSV reads as the app's file import
 * reads it: each column's type comes from all its values. JSON is an array
 * of records, or a saved analysis with `data`.
 */
import type {
  AnalysisSourceRow,
  FieldDefinition,
} from "@/types/AnalysisProject";
import { readDelimited } from "@/lib/readers/delimited";
import { quoteUnsafeIntegers } from "@/lib/readers/json";

/** File extensions a project reads as data. */
export const DATA_EXTENSIONS = [".csv", ".json"] as const;

export function isDataFile(path: string) {
  const lower = path.toLowerCase();
  return DATA_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** File extensions of databases a `driver=sqlite` connection reads. */
export const DATABASE_EXTENSIONS = [".db", ".sqlite", ".sqlite3"] as const;

export function isDatabaseFile(path: string) {
  const lower = path.toLowerCase();
  return DATABASE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Rows from CSV text, typed by column as the app's file import types them. */
export function parseCsv(text: string): AnalysisSourceRow[] {
  return readTable("data.csv", text).rows;
}

/**
 * Rows from a JSON array, or from a saved analysis's `data`. An integer too
 * long for a JavaScript number keeps its digits as text, as import reads it.
 */
export function parseJsonRows(text: string): AnalysisSourceRow[] {
  const json = JSON.parse(quoteUnsafeIntegers(text)) as unknown;
  if (Array.isArray(json)) {
    return json as AnalysisSourceRow[];
  }
  const data = (json as { data?: unknown } | null)?.data;
  if (Array.isArray(data)) {
    return data as AnalysisSourceRow[];
  }
  throw new Error("The JSON holds no array of rows.");
}

/** Rows from a data file, chosen by its extension. */
export function parseTable(path: string, text: string): AnalysisSourceRow[] {
  return readTable(path, text).rows;
}

/**
 * Rows from a data file, with the fields a CSV header names and a note for
 * each header or row the reader changed. A type that `fields` declares holds
 * over what the values look like.
 */
export function readTable(
  path: string,
  text: string,
  fields: readonly FieldDefinition[] = []
): { rows: AnalysisSourceRow[]; header: string[]; notes: string[] } {
  if (path.toLowerCase().endsWith(".json")) {
    return { rows: parseJsonRows(text), header: [], notes: [] };
  }
  // An empty file has no rows, and no header to complain about.
  if (!text.replace(/^\uFEFF/, "").trim()) {
    return { rows: [], header: [], notes: [] };
  }
  const read = readDelimited(text, "auto", {
    declared: new Map(fields.map((field) => [field.id, field.type])),
    extraCells: "note",
  });
  return {
    rows: read.rows,
    header: read.fields.map((field) => field.id),
    notes: read.notes,
  };
}
