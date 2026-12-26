import type { SavedDataStructure } from "@/types/SavedDataStructure";
import type { datum, RangeFilter } from "@/types/FilterTypes";
import { applyFilter } from "@/hooks/applyFilter";
import {
  mapRowIdFilters,
  movedRange,
  rowIdFilters,
  rowsInRange,
} from "@/lib/rowIdFilters";

const unresolvedPrefix = "__unresolved-analysis-row-key__:";

export function encodeAnalysisRowKeys(
  settings: SavedDataStructure,
  keysById: Map<number, string>
) {
  const keyOf = (value: datum) =>
    typeof value === "number"
      ? (keysById.get(value) ?? `${unresolvedPrefix}${value}`)
      : value;
  return mapRowIdFilters(settings, (filter) =>
    filter.type === "range"
      ? {
          ...filter,
          rowKeys: rowsInRange(filter, keysById.size).map(
            (row) => keysById.get(row)!
          ),
        }
      : { ...filter, values: filter.values.map(keyOf) }
  );
}

/**
 * Whether a range covers rows it doesn't name. A brush between two rows
 * covers none. One past the last row does: its file had more rows then.
 */
function lacksKeys(range: RangeFilter) {
  if (range.rowKeys) return false;
  const first = Math.max(0, Math.ceil(range.min ?? 0));
  // A range can leave out the row at its lower bound.
  return applyFilter(first, range) || applyFilter(first + 1, range);
}

/**
 * Turns saved row keys into positions in this result. A range whose rows are
 * still the ones it covers stays as it was drawn. A range that covers rows
 * but was saved without their keys is dropped: nothing says which rows it
 * picked.
 */
export function decodeAnalysisRowKeys(
  settings: SavedDataStructure,
  idsByKey: Map<string, number>
) {
  const idOf = (value: datum) => {
    if (typeof value !== "string") return value;
    // A row that was missing when the view was saved may be back.
    const key = value.startsWith(unresolvedPrefix)
      ? value.slice(unresolvedPrefix.length)
      : value;
    return idsByKey.get(key) ?? `${unresolvedPrefix}${key}`;
  };
  const allFound = (values: datum[]): values is number[] =>
    values.every((value) => typeof value === "number");
  return mapRowIdFilters(settings, (filter, chart) => {
    if (filter.type === "value") {
      const values = filter.values.map(idOf);
      // Text saves a brush as its rows. A line chart selects rows only by
      // brushing, so rows side by side draw as a brush again.
      return chart?.type === "line" && allFound(values)
        ? movedRange(values)
        : { ...filter, values };
    }
    const { rowKeys, ...range } = filter;
    if (!rowKeys) return lacksKeys(filter) ? undefined : range;
    const values = rowKeys.map(idOf);
    const covered = new Set<datum>(rowsInRange(range, idsByKey.size));
    if (
      values.length === covered.size &&
      values.every((value) => covered.has(value))
    )
      return range;
    return allFound(values)
      ? movedRange(values)
      : { type: "value", field: "__ID", values };
  });
}

/** Whether a view holds a row sequence range that doesn't name its rows. */
export function hasUnkeyedRange(settings: SavedDataStructure | undefined) {
  return Boolean(
    settings &&
      rowIdFilters(settings).some(
        (filter) => filter.type === "range" && lacksKeys(filter)
      )
  );
}

export function unresolvedAnalysisRowKeys(settings?: SavedDataStructure) {
  if (!settings) return [];
  return rowIdFilters(settings)
    .flatMap((filter): datum[] =>
      filter.type === "range" ? (filter.rowKeys ?? []) : filter.values
    )
    .filter(
      (value): value is string =>
        typeof value === "string" && value.startsWith(unresolvedPrefix)
    );
}
