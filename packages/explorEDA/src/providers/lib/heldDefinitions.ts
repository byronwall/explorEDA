import { parseExpression } from "@/lib/calculations/parser/semantics";
import type { AggregateSpec } from "@/lib/aggregates";
import type { SavedCalculation } from "@/types/SavedDataStructure";

/**
 * Saved calculations and grouped summaries that need fields these rows lack.
 * An analysis file shares its definitions with views on other queries, so a
 * workspace keeps them, unrun, and saves them back where they were.
 */
export interface HeldDefinitions {
  calculations: { index: number; item: SavedCalculation }[];
  aggregates: { index: number; item: AggregateSpec }[];
}

export const NOTHING_HELD: HeldDefinitions = {
  calculations: [],
  aggregates: [],
};

const aggregateFields = (aggregate: AggregateSpec) =>
  [
    aggregate.groupField,
    aggregate.measureField,
    aggregate.denominatorField,
    aggregate.entityField,
  ].filter((field): field is string => Boolean(field));

/** Splits saved definitions into those these fields can run and the rest. */
export function splitRunnable(
  calculations: SavedCalculation[],
  aggregates: AggregateSpec[],
  fields: Iterable<string>
) {
  const available = new Set(fields);
  const inputs = calculations.map((calculation) => {
    try {
      return parseExpression(calculation.expression).dependencies;
    } catch {
      return undefined;
    }
  });
  // A calculation runs once every field it reads is a source field or a
  // calculation that runs, in any order.
  const runs = calculations.map(() => false);
  for (let changed = true; changed; ) {
    changed = false;
    calculations.forEach((calculation, index) => {
      if (runs[index] || !inputs[index]) return;
      if (inputs[index]!.every((field) => available.has(field))) {
        runs[index] = true;
        available.add(calculation.resultColumnName);
        changed = true;
      }
    });
  }
  const aggregateRuns = aggregates.map((aggregate) =>
    aggregateFields(aggregate).every((field) => available.has(field))
  );
  return {
    calculations: calculations.filter((_, index) => runs[index]),
    aggregates: aggregates.filter((_, index) => aggregateRuns[index]),
    held: {
      calculations: calculations.flatMap((item, index) =>
        runs[index] ? [] : [{ index, item }]
      ),
      aggregates: aggregates.flatMap((item, index) =>
        aggregateRuns[index] ? [] : [{ index, item }]
      ),
    } satisfies HeldDefinitions,
  };
}

/** Puts held items back at their saved places among the ones that run. */
export function withHeld<T>(
  items: T[],
  held: { index: number; item: T }[]
): T[] {
  const result = [...items];
  for (const { index, item } of held) {
    result.splice(Math.min(index, result.length), 0, item);
  }
  return result;
}

/** Why a held definition needs this field, or undefined when none does. */
export function heldUseOf(held: HeldDefinitions, field: string) {
  const calculation = held.calculations.find(({ item }) => {
    try {
      return parseExpression(item.expression).dependencies.includes(field);
    } catch {
      return false;
    }
  });
  if (calculation) return `calculation ${calculation.item.resultColumnName}`;
  const aggregate = held.aggregates.find(({ item }) =>
    aggregateFields(item).includes(field)
  );
  return aggregate ? `grouped summary ${aggregate.item.name}` : undefined;
}
