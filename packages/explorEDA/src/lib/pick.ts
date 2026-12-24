import isEqual from "react-fast-compare";
import type { datum, Filter } from "@/types/FilterTypes";
import { categoryKey } from "./categories";

/**
 * How a mark joins its chart's pick. `only` makes the mark the whole pick,
 * `add` puts it beside the marks already picked. In both, a mark that is
 * picked already comes out.
 */
export type PickMode = "only" | "add";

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
  return isEqual(left, right);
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

/**
 * A chart's filters after a click on one mark. `mark` is what the mark stands
 * for, with one filter for each of its fields: a bar has one, a Sankey link
 * or a heatmap cell has two.
 *
 * - The pick is the chart's filters on the mark's fields, or on `fields`
 *   when a mark covers only some of them, as a branch covers some levels.
 *   Text conditions and filters on other fields stay.
 * - `add` joins each field's filter, so two marks of two fields also pick the
 *   pairs between them. A mark that covers other fields than the pick can't
 *   join it, so it starts a new pick.
 */
export function pickMark(
  filters: readonly Filter[],
  mark: readonly Filter[],
  mode: PickMode = "add",
  fields: readonly string[] = mark.map((filter) => filter.field)
): Filter[] {
  const isPick = (filter: Filter) =>
    fields.includes(filter.field) && filter.type !== "text";
  const rest = filters.filter((filter) => !isPick(filter));
  const own = filters.filter(isPick);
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
  if (!picked) return [...rest, ...(joined as Filter[])];
  // A field the mark shares with every other mark keeps its value.
  return [
    ...rest,
    ...pairs.map((pair) => without(pair.own!, pair.mark) ?? pair.own!),
  ];
}
