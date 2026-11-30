import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { DataLayerProvider, useDataLayer } from "@/providers/DataLayerProvider";
import { EMPTY_SETTINGS } from "@/lib/dsl/compile";
import type { AggregateSpec } from "@/lib/aggregates";

it("keeps the file's calculations and summaries that these rows can't run", async () => {
  // Price and Units belong to another view's query.
  const calculations = [
    { resultColumnName: "Net", expression: '["Revenue"] - ["Cost"]' },
    { resultColumnName: "Doubled", expression: '["Price"] * 2' },
    { resultColumnName: "Margin", expression: '["Net"] / ["Revenue"]' },
    { resultColumnName: "Spend", expression: '["Doubled"] + ["Net"]' },
  ];
  const aggregates = [
    {
      id: "units",
      name: "Units",
      groupField: "Region",
      measureField: "Units",
      aggregation: "sum",
    },
  ] as AggregateSpec[];
  let state!: ReturnType<typeof useState>;
  function useState() {
    return useDataLayer((store) => store);
  }
  function Probe() {
    state = useState();
    return null;
  }
  render(
    <DataLayerProvider
      data={[{ Region: "East", Revenue: 10, Cost: 2 }]}
      savedData={{ ...EMPTY_SETTINGS, calculations, aggregates }}
    >
      <Probe />
    </DataLayerProvider>
  );
  expect(state.calculations.map((item) => item.resultColumnName)).toEqual([
    "Net",
    "Margin",
  ]);
  const saved = state.saveToStructure();
  expect(saved.calculations).toEqual(calculations);
  expect(saved.aggregates).toEqual(aggregates);
  // A held calculation reads Net, and keeps its own name.
  expect(() => state.removeCalculation("Net")).toThrow(
    "Remove Net from calculation Spend"
  );
  await expect(
    state.addCalculation({
      resultColumnName: "Doubled",
      expression: state.calculations[0]!.expression,
    })
  ).rejects.toThrow("Field already exists: Doubled");
});
