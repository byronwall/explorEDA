import {
  mapRowIdFilters,
  movedRange,
  rowIdFilters,
  rowsInRange,
  type RowIdFilter,
} from "@/lib/rowIdFilters";
import type { SavedDataStructure } from "@/types/SavedDataStructure";

type Row = Record<string, unknown>;

/** A row's values in a fixed field order, so equal records compare equal. */
function rowContent(row: Row) {
  return JSON.stringify(
    Object.keys(row)
      .filter((field) => field !== "__ID")
      .sort()
      .map((field) => [field, row[field]])
  );
}

/**
 * Saved settings pick rows by position. When the same settings meet new rows,
 * moves each picked position to the one new row with the same values, so a
 * selection keeps its records when rows are reordered or added. A filter with
 * a record that is gone, changed, or repeated is dropped: no position can
 * stand for it, and keeping the old one would pick a different record.
 * `dropped` counts those filters.
 */
export function carryRowSelections(
  settings: SavedDataStructure,
  savedRows: readonly Row[],
  nextRows: readonly Row[]
): { settings: SavedDataStructure; dropped: number } {
  const picked = (filter: RowIdFilter, count: number) =>
    filter.type === "range"
      ? rowsInRange(filter, count)
      : filter.values.filter((value) => typeof value === "number");
  const filters = rowIdFilters(settings);
  const same = (position: number) => {
    const before = savedRows[position];
    const after = nextRows[position];
    return before && after && rowContent(before) === rowContent(after);
  };
  const unchanged = filters.every((filter) => {
    const positions = picked(filter, savedRows.length);
    return (
      // A range can also reach rows past the end of the saved ones.
      picked(filter, nextRows.length).length === positions.length &&
      positions.every(same)
    );
  });
  if (unchanged) return { settings, dropped: 0 };

  const byContent = new Map<string, number[]>();
  nextRows.forEach((row, index) => {
    const content = rowContent(row);
    const found = byContent.get(content);
    if (found) found.push(index);
    else byContent.set(content, [index]);
  });
  const moved = (position: number) => {
    const before = savedRows[position];
    const matches = before ? byContent.get(rowContent(before)) : undefined;
    return matches?.length === 1 ? matches[0] : undefined;
  };
  let dropped = 0;
  const carried = mapRowIdFilters(settings, (filter) => {
    const before =
      filter.type === "range"
        ? rowsInRange(filter, savedRows.length)
        : filter.values;
    const values = before.map((value) =>
      typeof value === "number" ? moved(value) : value
    );
    if (
      values.some((value) => value === undefined) ||
      // Two equal rows found one row: the other was changed or is gone.
      new Set(values).size < new Set(before).size
    ) {
      dropped += 1;
      return undefined;
    }
    return filter.type === "range"
      ? movedRange(values as number[])
      : { ...filter, values };
  });
  return { settings: carried, dropped };
}
