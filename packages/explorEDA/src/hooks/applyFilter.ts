import {
  dateBound,
  finiteNumber,
  isMissingValue,
  timestampOf,
} from "@/lib/valueParsing";
import { categoryIncludes } from "@/lib/categories";
import { inSpecRegion, type SpecLimits } from "@/lib/specification";
import { datum, DateRangeFilter, Filter } from "@/types/FilterTypes";

/**
 * Whether a value passes a filter. A spec-status filter reads the limits of
 * the chart that owns it, passed as `spec`; without limits only Within can
 * match.
 */
export function applyFilter(
  value: datum,
  filter: Filter,
  spec?: SpecLimits
): boolean {
  switch (filter.type) {
    case "missingness-pattern":
    case "missingness-inputs":
      // It tests whole rows, so only its owning chart applies it.
      return false;
    case "spec-status":
      return inSpecRegion(value, filter.region, spec);
    case "value":
      // A missing entry matches every missing value, blank text included.
      return (
        categoryIncludes(filter.values, value) ||
        (isMissingValue(value) && filter.values.some((item) => item == null))
      );
    case "range":
      if (
        typeof value === "number" ||
        (typeof value === "string" && value.trim() !== "")
      ) {
        const number = finiteNumber(value);
        if (number === undefined) {
          return false;
        }
        return (
          (filter.min === undefined ||
            (filter.minExclusive
              ? number > filter.min
              : number >= filter.min)) &&
          (filter.max === undefined ||
            (filter.maxExclusive ? number < filter.max : number <= filter.max))
        );
      }
      break;
    case "text":
      // A number or boolean matches by the text it shows as.
      if (!isMissingValue(value)) {
        const lower = String(value).toLowerCase();
        const search = filter.value.toLowerCase();

        switch (filter.operator) {
          case "contains":
            return lower.includes(search);
          case "equals":
            return lower === search;
          case "startsWith":
            return lower.startsWith(search);
          case "endsWith":
            return lower.endsWith(search);
        }
      }
      break;
    case "date-range": {
      const timestamp = timestampOf(value);
      if (timestamp === undefined) {
        return false;
      }

      const min = filter.min === undefined ? undefined : dateBound(filter.min);
      const max =
        filter.max === undefined ? undefined : dateBound(filter.max, true);

      return (
        (min === undefined || (!Number.isNaN(min) && timestamp >= min)) &&
        (max === undefined || (!Number.isNaN(max) && timestamp <= max))
      );
    }
  }

  return false;
}

/**
 * Which date buckets, such as days or weeks, a date filter selects: those
 * with a row the filter keeps. A bucket with no rows has none to ask, so the
 * filter is asked about its first moment from the filter's start.
 */
export function selectedBuckets(
  filter: DateRangeFilter,
  ids: readonly number[],
  data: Record<number, datum>,
  bucketOf: (value: datum) => number | undefined
): (start: number, end: number) => boolean {
  const held = new Set<number>();
  const passing = new Set<number>();
  for (const id of ids) {
    const start = bucketOf(data[id]);
    if (start === undefined) continue;
    held.add(start);
    if (!passing.has(start) && applyFilter(data[id], filter))
      passing.add(start);
  }
  const min = filter.min === undefined ? -Infinity : dateBound(filter.min);
  return (start, end) => {
    if (held.has(start)) return passing.has(start);
    const first = Math.max(start, min);
    return first < end && applyFilter(first, filter);
  };
}
