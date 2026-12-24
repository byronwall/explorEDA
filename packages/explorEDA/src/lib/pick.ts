import isEqual from "react-fast-compare";
import type {
  datum,
  DateRangeFilter,
  Filter,
  RangeFilter,
  ValueFilter,
} from "@/types/FilterTypes";
import { categoryKey } from "./categories";
import { dateBound, isMissingValue } from "./valueParsing";

/**
 * How a mark joins its chart's pick. `only` makes the mark the whole pick,
 * `add` puts it beside the marks already picked. A click on the whole pick
 * clears it, and `add` also takes one picked mark out of several.
 */
export type PickMode = "only" | "add";

/**
 * The mode of a click or key press on a mark that replaces the pick, such as
 * a histogram bin, a point, or a heatmap cell: Shift, Command, and Control
 * add it instead. A mark of one value adds without them.
 */
export const pickMode = (event: {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}): PickMode =>
  event.shiftKey || event.metaKey || event.ctrlKey ? "add" : "only";

const sameKeys = (left: string[], right: string[]) => {
  const keys = new Set(left);
  return (
    keys.size === new Set(right).size && right.every((key) => keys.has(key))
  );
};
const keysOf = (values: readonly datum[]) => values.map(categoryKey);
const patternKeys = (patterns: readonly string[][]) =>
  patterns.map((fields) => JSON.stringify([...fields].sort()));

/** True when two filters keep the same rows of their field. */
export function sameFilter(left: Filter, right: Filter) {
  if (left.type === "value" && right.type === "value")
    return sameKeys(keysOf(left.values), keysOf(right.values));
  if (
    left.type === "missingness-pattern" &&
    right.type === "missingness-pattern"
  )
    return sameKeys(patternKeys(left.patterns), patternKeys(right.patterns));
  if (left.type === "range" && right.type === "range")
    return (
      left.min === right.min &&
      left.max === right.max &&
      !left.minExclusive === !right.minExclusive &&
      !left.maxExclusive === !right.maxExclusive
    );
  if (left.type === "date-range" && right.type === "date-range")
    return (
      sameBound(left.min, right.min) && sameBound(left.max, right.max, true)
    );
  return isEqual(left, right);
}

/** A blank cell and a null are one missing value to a filter. */
const blankAsNull = (value: datum) => (isMissingValue(value) ? null : value);

/** True for two texts of one moment: a last bound of 2024-02 is 2024-02-29. */
const sameBound = (left?: string, right?: string, end = false) =>
  left && right
    ? dateBound(left, end) === dateBound(right, end)
    : !left === !right;

/** The shortest range that covers both. A missing end stays open. */
function hull(own: RangeFilter, mark: RangeFilter): RangeFilter {
  const { rowKeys: _, ...rest } = own;
  // The end that reaches further wins; on a tie, the one that keeps its bound.
  const wins = (
    a: number | undefined,
    b: number | undefined,
    aOut: boolean | undefined,
    sign: 1 | -1
  ) =>
    a === undefined ||
    (b !== undefined && (a === b ? !aOut : (a - b) * sign > 0));
  const low = wins(own.min, mark.min, own.minExclusive, -1) ? own : mark;
  const high = wins(own.max, mark.max, own.maxExclusive, 1) ? own : mark;
  return {
    ...rest,
    min: low.min,
    max: high.max,
    minExclusive: low.minExclusive,
    maxExclusive: high.maxExclusive,
  };
}

/** The same for dates, where each end keeps the text it was picked with. */
function dateHull(
  own: DateRangeFilter,
  mark: DateRangeFilter
): DateRangeFilter {
  const low =
    !own.min || (mark.min && dateBound(own.min) <= dateBound(mark.min))
      ? own
      : mark;
  const high =
    !own.max ||
    (mark.max && dateBound(own.max, true) >= dateBound(mark.max, true))
      ? own
      : mark;
  return { ...own, min: low.min, max: high.max };
}

/** The union of two filters on one field; undefined when they don't combine. */
function join(own: Filter, mark: Filter): Filter | undefined {
  if (own.type === "value" && mark.type === "value") {
    const held = new Set(keysOf(own.values));
    const added = mark.values.filter((value) => !held.has(categoryKey(value)));
    return { ...own, values: [...own.values, ...added] };
  }
  if (own.type === "missingness-pattern" && mark.type === own.type) {
    const held = new Set(patternKeys(own.patterns));
    const keys = patternKeys(mark.patterns);
    const added = mark.patterns.filter((_, index) => !held.has(keys[index]!));
    return { ...own, patterns: [...own.patterns, ...added] };
  }
  if (own.type === "range" && mark.type === "range") return hull(own, mark);
  if (own.type === "date-range" && mark.type === "date-range")
    return dateHull(own, mark);
  return undefined;
}

/** What is left of a filter without the mark; undefined when nothing is. */
function without(own: Filter, mark: Filter): Filter | undefined {
  if (own.type === "missingness-pattern" && mark.type === own.type) {
    const gone = new Set(patternKeys(mark.patterns));
    const keys = patternKeys(own.patterns);
    const patterns = own.patterns.filter((_, index) => !gone.has(keys[index]!));
    return patterns.length ? { ...own, patterns } : undefined;
  }
  if (own.type !== "value" || mark.type !== "value") return undefined;
  const gone = new Set(keysOf(mark.values));
  const values = own.values.filter((value) => !gone.has(categoryKey(value)));
  return values.length ? { ...own, values } : undefined;
}

/** The filters that a pick on these fields leaves alone. */
const besidePick = (filters: readonly Filter[], fields: readonly string[]) =>
  filters.filter(
    (filter) => !fields.includes(filter.field) || filter.type === "text"
  );

/** The filters with this mark as the whole pick, whatever was picked. */
export const onlyMark = (
  filters: readonly Filter[],
  mark: readonly Filter[],
  fields: readonly string[] = mark.map((filter) => filter.field)
): Filter[] => [...besidePick(filters, fields), ...mark];

/**
 * The filters without this mark's values. It leaves the other picked values,
 * or every other value of the field (`column`) when no others are picked.
 * Undefined when no value is left.
 */
export function excludeMark(
  filters: readonly Filter[],
  mark: ValueFilter,
  column: readonly datum[],
  fields?: readonly string[]
): Filter[] | undefined {
  const gone = new Set(keysOf(mark.values.map(blankAsNull)));
  const others = (values: readonly datum[]) =>
    [
      ...new Map(
        values.map(blankAsNull).map((value) => [categoryKey(value), value])
      ),
    ]
      .filter(([key]) => !gone.has(key))
      .map(([, value]) => value);
  const held = filters.find(
    (filter): filter is ValueFilter =>
      filter.type === "value" && filter.field === mark.field
  );
  let values = held ? others(held.values) : [];
  if (!values.length) values = others(column);
  return values.length
    ? onlyMark(filters, [{ ...mark, values }], fields)
    : undefined;
}

/**
 * A chart's filters after a click on one mark. `mark` is what the mark stands
 * for, with one filter for each of its fields: a bar has one, a Sankey link
 * or a heatmap cell has two.
 *
 * - The pick is the chart's filters on the mark's fields, or on `fields`
 *   when a mark covers only some of them, as a branch covers some levels.
 *   Text conditions and filters on other fields stay.
 * - `add` joins each field's filter, so two marks of two fields also pick the
 *   pairs between them, and a second range stretches the first over what lies
 *   between. A mark inside the range changes nothing.
 * - A mark that covers other fields than the pick can't join it, so it starts
 *   a new pick.
 */
export function pickMark(
  filters: readonly Filter[],
  mark: readonly Filter[],
  mode: PickMode = "add",
  fields: readonly string[] = mark.map((filter) => filter.field)
): Filter[] {
  const rest = besidePick(filters, fields);
  const own = filters.filter((filter) => !rest.includes(filter));
  const pairs = mark.map((filter) => ({
    mark: filter,
    own: own.find((item) => item.field === filter.field),
  }));
  const fits =
    own.length === mark.length && pairs.every((pair) => pair.own !== undefined);
  if (!fits) return [...rest, ...mark];
  if (pairs.every((pair) => sameFilter(pair.own!, pair.mark))) return rest;
  if (mode === "only") return [...rest, ...mark];

  const joined = pairs.map((pair) => join(pair.own!, pair.mark));
  if (joined.some((filter) => filter === undefined)) return [...rest, ...mark];
  const picked = pairs.every((pair, index) =>
    sameFilter(pair.own!, joined[index]!)
  );
  // Two open tails leave a range with no ends, which is no pick at all.
  if (!picked)
    return [
      ...rest,
      ...(joined as Filter[]).filter(
        (filter) =>
          filter.type !== "range" ||
          filter.min !== undefined ||
          filter.max !== undefined
      ),
    ];
  // A field the mark shares with every other mark keeps its value.
  return [
    ...rest,
    ...pairs.map((pair) => without(pair.own!, pair.mark) ?? pair.own!),
  ];
}

/**
 * `pickMark` for a mark of whole records, such as a point or a density bin.
 * It joins a pick of records. Beside any other filter its chart holds, such
 * as a brush or a text condition, it replaces them all.
 */
export const pickRows = (
  filters: readonly Filter[],
  ids: readonly number[],
  mode: PickMode
) =>
  pickMark(
    filters.every((filter) => filter.field === "__ID") ? filters : [],
    [{ type: "value", field: "__ID", values: [...ids] }],
    mode
  );
