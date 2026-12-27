import { act, render } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { getChartDefinition } from "@/charts/registry";
import { groupFacetData } from "@/components/charts/FacetRelated/FacetContainer";
import { DataLayerProvider, useDataLayer } from "@/providers/DataLayerProvider";
import type { datum } from "@/types/ChartTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";

// #780: rows with "TRUE" as text now load as booleans. Settings saved before
// that hold the text, and must find the same rows.
let state: any;
function Probe() {
  state = useDataLayer((all) => all);
  return null;
}
const passing = () => state.crossfilterWrapper.getFilteredRowIds();

const ROWS = [
  { Paid: "TRUE", Region: "East" },
  { Paid: "false", Region: "East" },
  { Paid: "true", Region: "West" },
  { Paid: null, Region: "West" },
];

function row(extra: object) {
  return {
    ...getChartDefinition("row").createDefaultSettings(
      { x: 0, y: 0, w: 6, h: 4 },
      "Paid"
    ),
    id: "chart",
    ...extra,
  } as any;
}

function saved(extra: Partial<SavedDataStructure>): SavedDataStructure {
  return {
    charts: [],
    calculations: [],
    colorScales: [],
    gridSettings: {
      columnCount: 12,
      rowHeight: 100,
      containerPadding: 10,
      showBackgroundMarkers: true,
    },
    metadata: { name: "Saved", version: 1, createdAt: "", modifiedAt: "" },
    ...extra,
  };
}

function mount(settings: SavedDataStructure, rows: object[] = ROWS) {
  const view = (next: SavedDataStructure) => (
    <DataLayerProvider data={rows as any} savedData={next}>
      <Probe />
    </DataLayerProvider>
  );
  const { rerender } = render(view(settings));
  return (next: SavedDataStructure) => rerender(view(next));
}

const paid = (...values: datum[]) => ({
  type: "value" as const,
  field: "Paid",
  values,
});

beforeAll(() => registerAllCharts());

describe("settings saved with true and false as text", () => {
  it("finds the rows of a saved filter, at mount and on a restore", () => {
    const filters = [
      saved({ workspaceFilters: [paid("TRUE")] }),
      saved({ charts: [row({ filters: [paid("TRUE", "true")] })] }),
    ];
    for (const settings of filters) {
      const restore = mount(settings);
      expect(passing()).toEqual([0, 2]);
      restore(saved({ workspaceFilters: [paid("false")] }));
      expect(passing()).toEqual([1]);
    }
    mount(saved({ charts: [row({ localFilters: [paid("TRUE")] })] }));
    expect(state.charts[0].localFilters).toEqual([paid(true)]);
  });

  it("does not restore again when the host passes the saved text back", () => {
    mount(saved({ workspaceFilters: [paid(true)] }));
    const settings = {
      ...state.saveToStructure(),
      workspaceFilters: [paid("TRUE")],
    };
    const restore = mount(settings);
    const { filterReset } = state;
    restore(structuredClone(settings));
    expect(state.filterReset).toBe(filterReset);
  });

  it("keeps the panels of a saved facet choice", () => {
    const columns = [{ 0: "TRUE" }, { 0: "true" }].map((column) =>
      groupFacetData([0], column, { 0: "East" })
    );
    mount(
      saved({
        charts: [
          row({
            facet: {
              enabled: true,
              type: "grid",
              rowVariable: "Paid",
              columnVariable: "Region",
              visibleFacetIds: columns.map(([facet]) => facet!.id),
            },
          }),
        ],
      })
    );
    const [now] = groupFacetData([0], state.getColumnData("Paid"), {
      0: "East",
    });
    expect(state.charts[0].facet.visibleFacetIds).toEqual([now!.id]);
  });

  it("matches the text in a recode and a comparison", () => {
    mount(
      saved({
        calculations: [
          {
            resultColumnName: "Status",
            expression: 'recode(["Paid"], "TRUE", "Paid", "Open")',
          },
          { resultColumnName: "Done", expression: '["Paid"] == "TRUE"' },
        ],
      })
    );
    expect(Object.values(state.getColumnData("Status"))).toEqual([
      "Paid",
      "Open",
      "Paid",
      "Open",
    ]);
    expect(Object.values(state.getColumnData("Done"))).toEqual([
      true,
      false,
      true,
      false,
    ]);
    // The type chosen by hand reads the text the same way.
    act(() => state.updateFieldSettings("Paid", { type: "boolean" }));
    expect(state.getColumnData("Status")[0]).toBe("Paid");
    expect(state.calculationManager.traceRow("Status", 0).value).toBe("Paid");
    // The formula stays as the person wrote it.
    expect(state.saveToStructure().calculations[0].expression).toBe(
      'recode(["Paid"], "TRUE", "Paid", "Open")'
    );
  });

  it("reads only the text that the rows held", () => {
    mount(
      saved({
        workspaceFilters: [paid("TRUE")],
        calculations: [
          { resultColumnName: "Done", expression: '["Paid"] == "TRUE"' },
        ],
      }),
      [{ Paid: true }, { Paid: false }]
    );
    expect(passing()).toEqual([]);
    expect(Object.values(state.getColumnData("Done"))).toEqual([false, false]);
  });

  it("keeps the spellings of a categorical field apart", () => {
    const settings = {
      workspaceFilters: [paid("true")],
      calculations: [
        {
          resultColumnName: "Status",
          expression: 'recode(["Paid"], "true", "Text", "Other")',
        },
      ],
      fieldSettings: { Paid: { type: "categorical" as const } },
    };
    mount(saved(settings), [
      { Paid: true },
      { Paid: "true" },
      { Paid: "TRUE" },
    ]);
    expect(passing()).toEqual([1]);
    expect(Object.values(state.getColumnData("Status"))).toEqual([
      "Other",
      "Text",
      "Other",
    ]);
  });

  it("keeps a chart's own rows when its field becomes text and back", async () => {
    mount(saved({ charts: [row({ localFilters: [paid(true, null)] })] }));
    await act(async () =>
      state.updateFieldSettings("Paid", { type: "categorical" })
    );
    expect(state.charts[0].localFilters).toEqual([paid("TRUE", "true", null)]);
    await act(async () =>
      state.updateFieldSettings("Paid", { type: undefined })
    );
    expect(state.charts[0].localFilters).toEqual([paid(true, null)]);
  });
});
