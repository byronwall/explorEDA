import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expect, it } from "vitest";
import { DataLayerProvider, useDataLayer } from "@/providers/DataLayerProvider";
import { parseExpression } from "@/lib/calculations/parser/semantics";
import { EMPTY_SETTINGS } from "@/lib/dsl/compile";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import { AnalysisChartContextProvider } from "@/components/AnalysisChartContext";
import { CalculationManager } from "./CalculationManager";
import { CalculationEditorProvider } from "./CalculationEditor";
import { CalculatedFieldBadge } from "./CalculatedFieldBadge";

const definition = (resultColumnName: string, expression: string) => ({
  resultColumnName,
  expression: parseExpression(expression),
});
const useStateLayer = () => useDataLayer((state) => state);

it("inspects a chain in place, keeps drafts across steps, and applies only the selected edit", async () => {
  let state!: ReturnType<typeof useStateLayer>;
  function Workspace() {
    state = useStateLayer();
    return (
      <CalculationEditorProvider>
        <CalculatedFieldBadge field="Retained" showName />
      </CalculationEditorProvider>
    );
  }
  render(
    <DataLayerProvider
      data={[
        { Revenue: 10, Cost: 2 },
        { Revenue: 20, Cost: 4 },
      ]}
      charts={[]}
    >
      <Workspace />
    </DataLayerProvider>
  );
  await act(async () => {
    await state.addCalculation(definition("Net", "Revenue - Cost"));
    await state.addCalculation(definition("Retained", "Net * 0.8"));
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Inspect Retained calculation" })
  );
  expect(screen.getByText("Net * 0.8")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Inspect chain & edit" }));
  await screen.findByText("Valid for all 2 rows.");
  const chain = () =>
    screen.getByRole("list", { name: "Calculation dependency chain" });
  fireEvent.click(within(chain()).getByRole("button", { name: /Net/ }));
  expect(screen.getByLabelText("Field name")).toHaveValue("Net");
  fireEvent.change(screen.getByLabelText("Formula"), {
    target: { value: "Revenue - Cost - 1" },
  });
  await screen.findByText("Valid for all 2 rows.");
  expect(state.getColumnData("Net")[0]).toBe(8);
  fireEvent.click(within(chain()).getByRole("button", { name: /Retained/ }));
  fireEvent.click(within(chain()).getByRole("button", { name: /Net/ }));
  expect(screen.getByLabelText("Formula")).toHaveValue("Revenue - Cost - 1");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Apply changes/ })).toBeEnabled()
  );
  fireEvent.keyDown(screen.getByLabelText("Formula"), {
    key: "Enter",
    ctrlKey: true,
  });
  await waitFor(() => expect(state.getColumnData("Net")[0]).toBe(7));
  expect(state.getColumnData("Retained")[0]).toBeCloseTo(5.6);
  fireEvent.change(screen.getByLabelText("Formula"), {
    target: { value: "unknown(Revenue)" },
  });
  await screen.findByRole("alert");
  expect(screen.getByRole("button", { name: /Apply changes/ })).toBeDisabled();
  expect(
    screen.getByText(/Saved values remain in the dependency trace/)
  ).toBeInTheDocument();
  expect(within(chain()).queryByText("Draft preview")).not.toBeInTheDocument();
  expect(state.getColumnData("Net")[0]).toBe(7);
  fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
  expect(screen.getByLabelText("Formula")).toHaveValue("Revenue - Cost - 1");
});

it("keeps an unapplied formula when the workspace remounts with the host's drafts", async () => {
  const drafts = { current: {} };
  const savedData = {
    ...EMPTY_SETTINGS,
    calculations: [{ resultColumnName: "Net", expression: "Revenue - Cost" }],
  };
  const mount = () =>
    render(
      <DataLayerProvider
        data={[{ Revenue: 10, Cost: 2 }]}
        savedData={savedData}
      >
        <CalculationEditorProvider drafts={drafts}>
          <CalculatedFieldBadge field="Net" showName />
        </CalculationEditorProvider>
      </DataLayerProvider>
    );
  const openEditor = async () => {
    fireEvent.click(
      await screen.findByRole("button", { name: "Inspect Net calculation" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Inspect chain & edit" })
    );
  };
  const first = mount();
  await openEditor();
  fireEvent.change(screen.getByLabelText("Formula"), {
    target: { value: "Revenue - Cost - 1" },
  });
  // The host's Undo remounts the workspace.
  first.unmount();
  mount();
  await openEditor();
  expect(screen.getByLabelText("Formula")).toHaveValue("Revenue - Cost - 1");
});

it("keeps the names and calculations that other views of the analysis read", async () => {
  // A sibling view charts Net. Doubled reads a field only its query has, so
  // this view holds it unrun.
  const sibling = {
    fields: [],
    sources: [],
    steps: [],
    resultRows: [],
    otherCharts: [
      { id: "s1", type: "bar", field: "Net", filters: [], title: "Net" },
    ] as unknown as SavedDataStructure["charts"],
  };
  render(
    <AnalysisChartContextProvider value={sibling}>
      <DataLayerProvider
        data={[{ Revenue: 10, Cost: 2 }]}
        savedData={{
          ...EMPTY_SETTINGS,
          calculations: [
            { resultColumnName: "Net", expression: '["Revenue"] - ["Cost"]' },
            { resultColumnName: "Doubled", expression: '["Price"] * 2' },
          ],
        }}
      >
        <CalculationEditorProvider>
          <CalculationManager />
        </CalculationEditorProvider>
      </DataLayerProvider>
    </AnalysisChartContextProvider>
  );
  fireEvent.click(await screen.findByRole("button", { name: "Delete Net" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Net is used by a chart in other views."
  );
  fireEvent.click(screen.getByRole("button", { name: "Net" }));
  expect(await screen.findByLabelText("Field name")).toHaveAttribute(
    "readonly"
  );
  fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
  fireEvent.click(screen.getByRole("button", { name: "New calculation" }));
  fireEvent.change(screen.getByLabelText("Field name"), {
    target: { value: "Doubled" },
  });
  fireEvent.change(screen.getByLabelText("Formula"), {
    target: { value: '["Revenue"] * 2' },
  });
  expect(
    await screen.findByText(
      "This analysis already has a calculation named Doubled for another query."
    )
  ).toBeInTheDocument();
});
