import type { CalculationDefinition } from "@/lib/calculations/CalculationState";
import type { ChartSettings, datum } from "@/types/ChartTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import { getChartFields } from "@/components/charts/chartAccessibility";

/** Charts that read any of these fields, as an axis, filter, or facet. */
export function chartsReading<
  T extends ChartSettings | SavedDataStructure["charts"][number],
>(charts: T[], fields: Set<string>) {
  return charts.filter((saved) => {
    const chart = saved as ChartSettings;
    return [
      ...getChartFields(chart),
      ...chart.filters.map((filter) => filter.field),
      chart.facet?.rowVariable,
      chart.facet?.type === "grid" ? chart.facet.columnVariable : undefined,
    ].some((field) => field && fields.has(field));
  });
}

export function dependentCalculations(
  calculations: CalculationDefinition[],
  name: string
) {
  const names = new Set([name]);
  let added = true;
  while (added) {
    added = false;
    for (const calc of calculations) {
      if (
        !names.has(calc.resultColumnName) &&
        calc.expression.dependencies.some((field) => names.has(field))
      ) {
        names.add(calc.resultColumnName);
        added = true;
      }
    }
  }
  return calculations.filter(
    (calc) => calc.resultColumnName !== name && names.has(calc.resultColumnName)
  );
}

const numbers = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
export function calculationValue(value: datum) {
  if (value == null) return "Missing";
  if (typeof value === "number") return numbers.format(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return value === "" ? '""' : value;
}
