import Papa from "papaparse";
import { fieldNamesFromHeader, typeTextColumns } from "./columns";
import { TableReadError } from "./types";
import type {
  AnalysisSourceRow,
  FieldDefinition,
} from "@/types/AnalysisProject";

const QUOTE_ERRORS = new Set(["MissingQuotes", "InvalidQuotes"]);

/**
 * Splits delimited text into rows of text cells, header row included. A quote
 * opens a quoted cell only at a cell's start (RFC 4180); elsewhere it is text.
 * Throws a `TableReadError` on an unclosed or stray quote.
 */
export function splitDelimited(
  text: string,
  delimiter: "," | "\t" | "auto"
): string[][] {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    header: false,
    dynamicTyping: false,
    skipEmptyLines: "greedy",
    delimiter: delimiter === "auto" ? "" : delimiter,
  });
  const quoteError = parsed.errors.find((error) =>
    QUOTE_ERRORS.has(error.code)
  );
  if (quoteError) {
    const row = quoteError.row ?? 0;
    throw new TableReadError(
      row > 0
        ? `Row ${row} has an unclosed or stray quote.`
        : "The header row has an unclosed or stray quote.",
      { row: row > 0 ? row : undefined }
    );
  }
  return parsed.data;
}

/**
 * Reads delimited text with a header row. TSV splits on tabs; CSV detects
 * its delimiter (comma, semicolon, tab, or pipe). Quoted cells may hold
 * delimiters and line breaks. Every cell is read as text first, then typed
 * by column, so "0012" and long IDs keep their digits.
 *
 * A short row's missing cells are blank. A row with extra non-blank cells is
 * an error, since its values can't be matched to fields; with
 * `extraCells: "note"` they are left out, and a note says so.
 */
export function readDelimited(
  text: string,
  delimiter: "\t" | "auto",
  {
    declared,
    extraCells = "error",
  }: {
    /** Field types that hold over what the values look like. */
    declared?: ReadonlyMap<string, FieldDefinition["type"]>;
    extraCells?: "error" | "note";
  } = {}
): { rows: AnalysisSourceRow[]; fields: FieldDefinition[]; notes: string[] } {
  const [header, ...body] = splitDelimited(text, delimiter);
  if (!header) throw new TableReadError("The file has no header row.");
  const notes: string[] = [];
  const names = fieldNamesFromHeader(header, notes);
  let ragged: { row: number; count: number } | undefined;
  const cells = body.map((row, index) => {
    if (row.length > names.length) {
      const extra = row.slice(names.length);
      if (extra.some((cell) => cell.trim() !== "")) {
        if (extraCells === "note") {
          ragged = {
            row: ragged?.row ?? index + 1,
            count: (ragged?.count ?? 0) + 1,
          };
          return row.slice(0, names.length);
        }
        throw new TableReadError(
          `Row ${index + 1} has ${row.length} values, but the header names ${names.length} fields.`,
          { row: index + 1 }
        );
      }
    }
    return names.map((_, column) => row[column] ?? null);
  });
  if (ragged) {
    notes.push(
      `Row ${ragged.row}${ragged.count > 1 ? ` and ${ragged.count - 1} more` : ""} has more values than the header has fields, so the extra values are left out.`
    );
  }
  return { ...typeTextColumns(names, cells, declared), notes };
}
