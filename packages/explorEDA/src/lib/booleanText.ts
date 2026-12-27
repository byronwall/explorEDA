/**
 * Rows with "TRUE" and "true" as text can load as booleans. Settings saved
 * before that, and formulas a person typed, still name the text. These read
 * that text as the boolean the field now holds, and only when no row spells
 * it out: a text field keeps true, "true", and "TRUE" apart.
 */
import { categoryKey } from "@/lib/categories";
import { mapFilters } from "@/lib/rowIdFilters";
import { isMissingValue, parseBoolean } from "@/lib/valueParsing";
import type { Expression } from "@/lib/calculations/types";
import type { datum } from "@/types/ChartTypes";
import type { Filter } from "@/types/FilterTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";

/** Whether a field holds booleans, and no text that reads as one. */
export type HoldsBooleans = (field: string) => boolean;

export function holdsBooleans(values: Iterable<unknown>): boolean {
  let found = false;
  for (const value of values) {
    if (typeof value === "boolean") found = true;
    else if (typeof value === "string" && parseBoolean(value) !== undefined)
      return false;
  }
  return found;
}

const isBooleanText = (value: unknown): value is string =>
  typeof value === "string" && parseBoolean(value) !== undefined;

/** Filters whose saved text names a boolean, with that boolean instead. */
function readFilter(filter: Filter, holds: HoldsBooleans): Filter {
  if (
    filter.type !== "value" ||
    !filter.values.some(isBooleanText) ||
    !holds(filter.field)
  )
    return filter;
  const values = filter.values.map((value) => parseBoolean(value) ?? value);
  return { ...filter, values: [...new Set(values)] };
}

/** A facet's saved ID holds the category key of each of its fields. */
function readFacetId(
  id: string,
  fields: (string | undefined)[],
  holds: HoldsBooleans
): string {
  try {
    const keys = JSON.parse(id) as (string | null)[];
    return JSON.stringify(
      keys.map((key, index) => {
        const [type, value] = JSON.parse(key ?? "[]") as [string?, datum?];
        const field = fields[index];
        return type === "string" &&
          isBooleanText(value) &&
          field &&
          holds(field)
          ? categoryKey(parseBoolean(value))
          : key;
      })
    );
  } catch {
    // Settings a person wrote can hold any text; it names no facet.
    return id;
  }
}

/** Saved filters and facet choices, as the fields hold their values now. */
export function readSavedBooleans<
  S extends Pick<
    SavedDataStructure,
    "charts" | "rowsSettings" | "workspaceFilters"
  >,
>(settings: S, holds: HoldsBooleans): S {
  const next = mapFilters(settings, (filter) => readFilter(filter, holds));
  return {
    ...next,
    charts: next.charts.map((chart) => {
      const { facet } = chart;
      if (!facet?.visibleFacetIds) return chart;
      const fields = [
        facet.rowVariable,
        facet.type === "grid" ? facet.columnVariable : undefined,
      ];
      const ids = facet.visibleFacetIds.map((id) =>
        readFacetId(id, fields, holds)
      );
      return {
        ...chart,
        facet: { ...facet, visibleFacetIds: [...new Set(ids)] },
      } as typeof chart;
    }),
  };
}

const fieldOf = (expression: Expression | undefined) =>
  expression?.type === "literal" && expression.dependencies.length === 1
    ? expression.dependencies[0]
    : undefined;

/**
 * A formula with the text it compares to a field read as the field holds it:
 * the sources of recode(), and either side of == and !=.
 */
export function readFormulaBooleans(
  expression: Expression,
  holds: HoldsBooleans
): Expression {
  const read = (item: Expression) => readFormulaBooleans(item, holds);
  const against = (item: Expression, field: string | undefined) =>
    field !== undefined &&
    item.type === "literal" &&
    !item.dependencies.length &&
    isBooleanText(item.value) &&
    holds(field)
      ? { ...item, value: parseBoolean(item.value) }
      : read(item);
  switch (expression.type) {
    case "literal":
      return expression;
    case "unary":
      return { ...expression, operand: read(expression.operand) };
    case "ternary":
      return {
        ...expression,
        condition: read(expression.condition),
        trueBranch: read(expression.trueBranch),
        falseBranch: read(expression.falseBranch),
      };
    case "basic": {
      const equality =
        expression.operator === "==" || expression.operator === "!=";
      return {
        ...expression,
        left: against(
          expression.left,
          equality ? fieldOf(expression.right) : undefined
        ),
        right: against(
          expression.right,
          equality ? fieldOf(expression.left) : undefined
        ),
      };
    }
    case "function": {
      const [input, ...rest] = expression.arguments;
      if (expression.functionName.toLowerCase() !== "recode" || !input)
        return { ...expression, arguments: expression.arguments.map(read) };
      const field = fieldOf(input);
      return {
        ...expression,
        arguments: [
          read(input),
          // Pairs of source and target; a last odd value is the fallback.
          ...rest.map((item, index) =>
            index % 2 === 0 && index + 1 < rest.length
              ? against(item, field)
              : read(item)
          ),
        ],
      };
    }
  }
}

/**
 * A filter's values after its field's values were converted: each becomes
 * what its rows hold now. A value no row held stays as it is.
 */
export function convertFilterValues(
  values: datum[],
  before: datum[],
  after: datum[]
): datum[] {
  const held = new Map<string, Set<datum>>();
  before.forEach((value, row) => {
    const next = after[row];
    // Text that a new type cannot read is not a missing value.
    if (isMissingValue(next) && !isMissingValue(value)) return;
    const key = categoryKey(value);
    held.set(key, (held.get(key) ?? new Set()).add(next));
  });
  return [
    ...new Set(
      values.flatMap((value) => [...(held.get(categoryKey(value)) ?? [value])])
    ),
  ];
}
