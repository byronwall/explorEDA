import type { SavedDataStructure } from "@/types/SavedDataStructure";
import type { datum, RangeFilter } from "@/types/FilterTypes";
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

/** A brush between two rows covers none, so it has no keys to lack. */
function lacksKeys(range: RangeFilter, count: number) {
  return !range.rowKeys && rowsInRange(range, count).length > 0;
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
    if (value.startsWith(unresolvedPrefix)) return value;
    return idsByKey.get(value) ?? `${unresolvedPrefix}${value}`;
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
    if (!rowKeys) return lacksKeys(filter, idsByKey.size) ? undefined : range;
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
export function hasUnkeyedRange(
  settings: SavedDataStructure | undefined,
  count: number
) {
  return Boolean(
    settings &&
      rowIdFilters(settings).some(
        (filter) => filter.type === "range" && lacksKeys(filter, count)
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
