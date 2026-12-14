import { useRef, useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { getChartDefinition } from "../../charts/registry";
import { registerAllCharts } from "../../charts/registerAllCharts";
import { SummaryTable } from "../../components/charts/SummaryTable/SummaryTable";
import type { SummaryTableSettings } from "../../components/charts/SummaryTable/definition";
import {
  DataLayerProvider,
  useDataLayer,
} from "../../providers/DataLayerProvider";
import { SavedDataStructure } from "../../types/SavedDataStructure";
import { useGetLiveIds } from "../../components/charts/useGetLiveData";
import { useColorScales } from "../../hooks/useColorScales";
import { RowsView } from "../../components/RowsView";
import {
  parseSavedAnalysis,
  stringifySavedAnalysis,
} from "../../utils/saveDataUtils";

const data = [
  { name: "A", value: 2 },
  { name: "B", value: 3 },
];

const dataWithLateField = [
  { name: "A", value: 2 },
  { name: "B", value: 3, late: true },
];

const filteredSummaryData = [
  { region: "North", units: 10 },
  { region: "North", units: 20 },
  { region: "South", units: 30 },
];

const aggregateFixture = [
  { region: "North", Revenue: "10" },
  { region: "North", Revenue: "NULL" },
  { region: "North", Revenue: "10" },
  { region: "South", Revenue: "25.25" },
];

// A summary beside a rows table, so a probe can filter one chart and read
// the live rows of the other.
function summaryAndTable() {
  const layout = { x: 0, y: 0, w: 6, h: 6 };
  return [
    getChartDefinition("summary").createDefaultSettings(layout),
    getChartDefinition("data-table").createDefaultSettings(layout),
  ];
}

function LiveIdsProbe() {
  const charts = useDataLayer((state) => state.charts);
  const updateChart = useDataLayer((state) => state.updateChart);
  const clearAllFilters = useDataLayer((state) => state.clearAllFilters);
  const table = charts.find((chart) => chart.type === "data-table")!;
  const summary = charts.find((chart) => chart.type === "summary")!;
  const ids = useGetLiveIds(summary);
  return (
    <>
      <output data-testid="live-count">{ids.length}</output>
      <button
        onClick={() =>
          updateChart(table.id, {
            filters: [{ type: "range", field: "units", min: 15 }],
          })
        }
      >
        Filter rows
      </button>
      <button onClick={clearAllFilters}>Clear rows</button>
    </>
  );
}

function Probe() {
  const rows = useDataLayer((state) => state.data);
  const calculations = useDataLayer((state) => state.calculations);
  const getColumnNames = useDataLayer((state) => state.getColumnNames);
  const getColumnData = useDataLayer((state) => state.getColumnData);

  return (
    <>
      <output data-testid="rows">{rows.length}</output>
      <output data-testid="calculations">{calculations.length}</output>
      <output data-testid="columns">{JSON.stringify(getColumnNames())}</output>
      <output data-testid="values">
        {JSON.stringify(getColumnData("double"))}
      </output>
      <output data-testid="missing">
        {Object.keys(getColumnData("missing")).join(",")}
      </output>
    </>
  );
}

function LayoutProbe() {
  const charts = useDataLayer((state) => state.charts);
  const updateChartLayouts = useDataLayer((state) => state.updateChartLayouts);

  return (
    <>
      <output data-testid="layout-count">{charts.length}</output>
      <button
        onClick={() =>
          updateChartLayouts({
            first: { x: 2, y: 3, w: 4, h: 5 },
            second: { x: 6, y: 7, w: 8, h: 9 },
          })
        }
      >
        update layouts
      </button>
      <output data-testid="layouts">
        {JSON.stringify(charts.map(({ id, layout }) => ({ id, layout })))}
      </output>
    </>
  );
}

function WorkspaceProbe() {
  const charts = useDataLayer((state) => state.charts);
  const setData = useDataLayer((state) => state.setData);

  return (
    <>
      <output data-testid="workspace">
        {JSON.stringify(
          charts.map((chart) => ({
            type: chart.type,
            title: chart.title,
            xAxisLabel: chart.xAxisLabel,
            yAxisLabel: chart.yAxisLabel,
            columns: chart.type === "data-table" ? chart.columns : undefined,
          }))
        )}
      </output>
      <button onClick={() => setData([{ replacement: 1 }])}>replace</button>
    </>
  );
}

function LiveItemsIdentityProbe() {
  const charts = useDataLayer((state) => state.charts);
  const liveItems = useDataLayer((state) => state.liveItems);
  const updateChart = useDataLayer((state) => state.updateChart);
  const seen = useRef<unknown[]>([]);
  if (!seen.current.includes(liveItems)) seen.current.push(liveItems);
  const table = charts.find((chart) => chart.type === "data-table")!;
  return (
    <>
      <output data-testid="live-versions">{seen.current.length}</output>
      <button onClick={() => updateChart(table.id, { title: "Renamed" })}>
        Rename table
      </button>
      <button
        onClick={() =>
          updateChart(table.id, {
            filters: [{ type: "value", field: "region", values: ["North"] }],
          })
        }
      >
        Filter table
      </button>
    </>
  );
}

function StateChangeProbe() {
  const charts = useDataLayer((state) => state.charts);
  const updateChart = useDataLayer((state) => state.updateChart);
  const getColumnData = useDataLayer((state) => state.getColumnData);
  const table =
    charts.find((chart) => chart.type === "data-table") ?? charts[0];

  return (
    <>
      <button
        onClick={() => table && updateChart(table.id, { title: "Changed" })}
      >
        change chart
      </button>
      <button
        onClick={() =>
          table &&
          updateChart(table.id, {
            filters: [{ type: "value", field: "name", values: ["A"] }],
          })
        }
      >
        change filter
      </button>
      <button onClick={() => getColumnData("name")}>read column</button>
    </>
  );
}

function ColorScaleProbe() {
  const { colorScales, getOrCreateScaleForField, updateColorScale } =
    useColorScales();
  const scaleId = getOrCreateScaleForField("category");
  return (
    <>
      <output data-testid="bound-scale">{scaleId}</output>
      <output data-testid="scale-count">{colorScales.length}</output>
      <button onClick={() => updateColorScale(scaleId, { name: "Renamed" })}>
        Rename scale
      </button>
    </>
  );
}

function FilteredSummaryProbe() {
  const charts = useDataLayer((state) => state.charts);
  const updateChart = useDataLayer((state) => state.updateChart);
  const summary = charts.find((chart) => chart.type === "summary");
  const table = charts.find((chart) => chart.type === "data-table");
  if (!summary || !table || table.type !== "data-table") {
    return null;
  }

  return (
    <>
      <SummaryTable
        settings={summary as SummaryTableSettings}
        width={400}
        height={400}
      />
      <button
        onClick={() =>
          updateChart(table.id, {
            filters: [{ type: "range", field: "units", min: 10, max: 20 }],
          })
        }
      >
        filter summary
      </button>
      <button
        onClick={() =>
          updateChart(table.id, {
            filters: [{ type: "range", field: "units", min: 100, max: 200 }],
          })
        }
      >
        empty summary
      </button>
    </>
  );
}

function savedData(calculations: SavedDataStructure["calculations"] = []) {
  return {
    charts: [],
    calculations,
    gridSettings: {
      columnCount: 12,
      rowHeight: 100,
      containerPadding: 10,
      showBackgroundMarkers: true,
    },
    metadata: {
      name: "Test",
      version: 1,
      createdAt: "2025-01-01T00:00:00.000Z",
      modifiedAt: "2025-01-01T00:00:00.000Z",
    },
    colorScales: [],
  } satisfies SavedDataStructure;
}

describe("DataLayerProvider", () => {
  it("saves the chosen theme, and saves no theme for Compact", () => {
    const changes: SavedDataStructure[] = [];
    function ThemeProbe() {
      const setTheme = useDataLayer((state) => state.setTheme);
      return (
        <>
          <button onClick={() => setTheme("newsprint")}>newsprint</button>
          <button onClick={() => setTheme("compact")}>compact</button>
        </>
      );
    }
    render(
      <DataLayerProvider
        data={[{ value: 1 }]}
        savedData={savedData()}
        onStateChange={(state) => changes.push(state)}
      >
        <ThemeProbe />
      </DataLayerProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: "newsprint" }));
    expect(changes.at(-1)?.theme).toEqual({ id: "newsprint" });
    fireEvent.click(screen.getByRole("button", { name: "compact" }));
    expect(changes.at(-1)).not.toHaveProperty("theme");
  });

  it("restores a saved theme", () => {
    function ThemeReader() {
      const theme = useDataLayer((state) => state.theme);
      return <span data-testid="theme">{theme?.id ?? "none"}</span>;
    }
    render(
      <DataLayerProvider
        data={[{ value: 1 }]}
        savedData={{ ...savedData(), theme: { id: "newsprint" } }}
      >
        <ThemeReader />
      </DataLayerProvider>
    );
    expect(screen.getByTestId("theme")).toHaveTextContent("newsprint");
  });

  it("keeps an exact chart color scale binding when the saved scale is renamed", () => {
    const chart = getChartDefinition("row").createDefaultSettings(
      { x: 0, y: 0, w: 4, h: 4 },
      "category"
    );
    chart.colorField = "category";
    chart.colorScaleId = "shared-scale";

    render(
      <DataLayerProvider
        data={[{ category: "A" }, { category: "B" }]}
        savedData={{
          ...savedData(),
          charts: [chart],
          colorScales: [
            {
              id: "shared-scale",
              name: "Old name",
              type: "categorical",
              palette: ["#111111", "#222222"],
              mapping: [
                ["A", "#111111"],
                ["B", "#222222"],
              ],
            },
          ],
        }}
      >
        <ColorScaleProbe />
      </DataLayerProvider>
    );

    expect(screen.getByTestId("bound-scale")).toHaveTextContent("shared-scale");
    expect(screen.getByTestId("scale-count")).toHaveTextContent("1");
    fireEvent.click(screen.getByRole("button", { name: "Rename scale" }));
    expect(screen.getByTestId("bound-scale")).toHaveTextContent("shared-scale");
    expect(screen.getByTestId("scale-count")).toHaveTextContent("1");
  });

  it("recomputes named grouped summaries from converted values and persists one definition", () => {
    const useStateLayer = () => useDataLayer((current) => current);
    void useStateLayer;
    let state!: ReturnType<typeof useStateLayer>;
    function AggregateProbe() {
      state = useDataLayer((current) => current);
      return null;
    }
    const spec = {
      id: "revenue-by-region",
      name: "Revenue by region",
      groupField: "region",
      measureField: "Revenue",
      aggregation: "sum" as const,
    };
    render(
      <DataLayerProvider
        data={aggregateFixture}
        savedData={{
          ...savedData(),
          fieldSettings: { Revenue: { type: "numeric", nullTokens: ["NULL"] } },
          aggregates: [spec],
        }}
      >
        <AggregateProbe />
      </DataLayerProvider>
    );
    expect(
      state.getAggregateResult(spec.id)?.rows.map((row) => row.value)
    ).toEqual([20, 25.25]);
    expect(state.saveToStructure().aggregates).toEqual([spec]);
    act(() => state.removeAggregate(spec.id));
    expect(state.getAggregate(spec.id)).toBeUndefined();
  });

  it("rejects duplicate grouped summary ids before restore replaces state", () => {
    const useStateLayer = () => useDataLayer((current) => current);
    void useStateLayer;
    let state!: ReturnType<typeof useStateLayer>;
    function AggregateProbe() {
      state = useDataLayer((current) => current);
      return null;
    }
    render(
      <DataLayerProvider data={data}>
        <AggregateProbe />
      </DataLayerProvider>
    );
    const before = state.saveToStructure();
    expect(() =>
      state.restoreFromStructure({
        ...before,
        aggregates: [
          { id: "same", name: "One", groupField: "name", aggregation: "count" },
          { id: "same", name: "Two", groupField: "name", aggregation: "count" },
        ],
      })
    ).toThrow(/Duplicate grouped summary id/);
    expect(state.saveToStructure().aggregates).toEqual([]);
  });

  it("keeps original raw rows when saved settings are cleared after conversion", () => {
    const useStateLayer = () => useDataLayer((current) => current);
    let state!: ReturnType<typeof useStateLayer>;
    function AggregateProbe() {
      state = useStateLayer();
      return null;
    }
    const convertedSettings = {
      ...savedData(),
      fieldSettings: { Revenue: { type: "numeric" as const } },
    };
    const view = render(
      <DataLayerProvider
        data={[{ Revenue: "12.5" }]}
        savedData={convertedSettings}
      >
        <AggregateProbe />
      </DataLayerProvider>
    );
    expect(state.data[0]?.Revenue).toBe(12.5);
    act(() =>
      view.rerender(
        <DataLayerProvider data={[{ Revenue: "12.5" }]}>
          <AggregateProbe />
        </DataLayerProvider>
      )
    );
    expect(state.saveAnalysisToStructure().data).toEqual([{ Revenue: "12.5" }]);
  });

  it("rejects grouped summaries that reference unavailable fields atomically", () => {
    const useStateLayer = () => useDataLayer((current) => current);
    let state!: ReturnType<typeof useStateLayer>;
    function AggregateProbe() {
      state = useStateLayer();
      return null;
    }
    render(
      <DataLayerProvider data={data}>
        <AggregateProbe />
      </DataLayerProvider>
    );
    const before = state.saveToStructure();
    expect(() =>
      state.restoreFromStructure({
        ...before,
        aggregates: [
          {
            id: "missing",
            name: "Missing",
            groupField: "nope",
            aggregation: "count",
          },
        ],
      })
    ).toThrow(/missing group field/);
    expect(state.saveToStructure().aggregates).toEqual([]);
  });

  it("refreshes live row ids when another chart changes or clears filters", () => {
    render(
      <DataLayerProvider data={filteredSummaryData} charts={summaryAndTable()}>
        <LiveIdsProbe />
      </DataLayerProvider>
    );
    expect(screen.getByTestId("live-count")).toHaveTextContent("3");
    fireEvent.click(screen.getByRole("button", { name: "Filter rows" }));
    expect(screen.getByTestId("live-count")).toHaveTextContent("2");
    fireEvent.click(screen.getByRole("button", { name: "Clear rows" }));
    expect(screen.getByTestId("live-count")).toHaveTextContent("3");
  });

  it("keeps live items when a chart's text changes and rebuilds them when its filters change", () => {
    render(
      <DataLayerProvider data={filteredSummaryData} charts={summaryAndTable()}>
        <LiveItemsIdentityProbe />
      </DataLayerProvider>
    );
    const versions = () =>
      Number(screen.getByTestId("live-versions").textContent);
    const before = versions();
    fireEvent.click(screen.getByRole("button", { name: "Rename table" }));
    expect(versions()).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Filter table" }));
    expect(versions()).toBe(before + 1);
  });
  beforeAll(() => registerAllCharts());

  it("exposes source columns without the internal row id", () => {
    render(
      <DataLayerProvider data={data}>
        <Probe />
      </DataLayerProvider>
    );

    expect(screen.getByTestId("rows")).toHaveTextContent("2");
    expect(screen.getByTestId("columns")).toHaveTextContent("name");
    expect(screen.getByTestId("columns")).toHaveTextContent("value");
    expect(screen.getByTestId("columns")).not.toHaveTextContent("__ID");
  });

  it("keeps declared columns when the result has no rows", () => {
    render(
      <DataLayerProvider data={[]} fieldNames={["customer.id", "amount"]}>
        <Probe />
      </DataLayerProvider>
    );

    expect(screen.getByTestId("rows")).toHaveTextContent("0");
    expect(screen.getByTestId("columns")).toHaveTextContent("customer.id");
    expect(screen.getByTestId("columns")).toHaveTextContent("amount");
  });

  it("applies declared fields before restoring grouped charts for an empty query result", async () => {
    const emptyFieldNames: string[] = [];
    const declaredFieldNames = ["orders.customerId", "orders.amount"];
    const chart = {
      ...getChartDefinition("bar").createDefaultSettings(
        { x: 0, y: 0, w: 6, h: 5 },
        "orders.customerId"
      ),
      aggregateId: "amount-by-customer",
    };
    const settings = {
      ...savedData(),
      charts: [chart],
      aggregates: [
        {
          id: "amount-by-customer",
          name: "Amount by customer",
          groupField: "orders.customerId",
          measureField: "orders.amount",
          aggregation: "sum" as const,
        },
      ],
    };

    function ResultProbe() {
      const state = useDataLayer((current) => current);
      return (
        <>
          <output data-testid="result-rows">{state.data.length}</output>
          <output data-testid="result-fields">
            {JSON.stringify(state.getColumnNames())}
          </output>
          <output data-testid="result-settings">
            {JSON.stringify({
              aggregates: state.aggregates,
              charts: state.charts.map((chart) => ({
                type: chart.type,
                aggregateId:
                  "aggregateId" in chart ? chart.aggregateId : undefined,
              })),
            })}
          </output>
        </>
      );
    }

    const view = render(
      <DataLayerProvider data={[]} fieldNames={emptyFieldNames}>
        <ResultProbe />
      </DataLayerProvider>
    );

    view.rerender(
      <DataLayerProvider
        data={[
          { "orders.customerId": "C1", "orders.amount": 25 },
          { "orders.customerId": "C1", "orders.amount": 25 },
        ]}
        fieldNames={emptyFieldNames}
      >
        <ResultProbe />
      </DataLayerProvider>
    );
    await waitFor(() =>
      expect(screen.getByTestId("result-rows")).toHaveTextContent("2")
    );

    view.rerender(
      <DataLayerProvider
        data={[]}
        fieldNames={declaredFieldNames}
        savedData={settings}
      >
        <ResultProbe />
      </DataLayerProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("result-fields")).toHaveTextContent(
        "orders.customerId"
      )
    );
    expect(screen.getByTestId("result-rows")).toHaveTextContent("0");
    expect(screen.getByTestId("result-fields")).toHaveTextContent(
      "orders.amount"
    );
    expect(screen.getByTestId("result-settings")).toHaveTextContent(
      "amount-by-customer"
    );
    expect(screen.getByTestId("result-settings")).toHaveTextContent(
      '"type":"bar"'
    );
  });

  it("creates only a summary by default", () => {
    render(
      <DataLayerProvider data={dataWithLateField}>
        <WorkspaceProbe />
      </DataLayerProvider>
    );

    expect(screen.getByTestId("workspace")).toHaveTextContent(
      '"type":"summary"'
    );
    const charts = JSON.parse(screen.getByTestId("workspace").textContent!);
    expect(charts.map((chart: { type: string }) => chart.type)).toEqual([
      "summary",
    ]);
  });

  it("does not create defaults when saved data is supplied", () => {
    render(
      <DataLayerProvider data={data} savedData={savedData()}>
        <WorkspaceProbe />
      </DataLayerProvider>
    );

    expect(screen.getByTestId("workspace")).toHaveTextContent("[]");
  });

  it("keeps saved state precedence when the source rows change", async () => {
    const view = render(
      <DataLayerProvider data={data}>
        <WorkspaceProbe />
      </DataLayerProvider>
    );

    view.rerender(
      <DataLayerProvider data={dataWithLateField} savedData={savedData()}>
        <WorkspaceProbe />
      </DataLayerProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("workspace")).toHaveTextContent("[]")
    );
  });

  it("does not expose the internal row id when saved state is removed", async () => {
    const view = render(
      <DataLayerProvider data={data} savedData={savedData()}>
        <WorkspaceProbe />
      </DataLayerProvider>
    );

    view.rerender(
      <DataLayerProvider data={data}>
        <WorkspaceProbe />
      </DataLayerProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("workspace")).toHaveTextContent(
        '"type":"summary"'
      )
    );
    expect(screen.getByTestId("workspace")).not.toHaveTextContent("__ID");
  });

  it("adds calculated fields to the shared summary profiles", () => {
    const calculation = {
      expression: "value * 2",
      resultColumnName: "double",
    };
    const settings = getChartDefinition("summary").createDefaultSettings({
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    }) as SummaryTableSettings;

    render(
      <DataLayerProvider data={data} savedData={savedData([calculation])}>
        <SummaryTable settings={settings} width={400} height={400} />
      </DataLayerProvider>
    );

    expect(screen.getByText("double")).toBeInTheDocument();
  });

  it("profiles only rows surviving chart filters and keeps fields when empty", () => {
    render(
      <DataLayerProvider data={filteredSummaryData} charts={summaryAndTable()}>
        <FilteredSummaryProbe />
      </DataLayerProvider>
    );

    expect(screen.getByText("3 rows")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "filter summary" }));
    expect(screen.getByText("2 rows")).toBeInTheDocument();
    expect(screen.getByText(/^Range 10 to 20,/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "empty summary" }));
    expect(screen.getByText("0 rows")).toBeInTheDocument();
    expect(screen.getByText("units")).toBeInTheDocument();
  });

  it("creates no defaults for empty rows and reuses the builder on setData", async () => {
    const view = render(
      <DataLayerProvider data={[]}>
        <WorkspaceProbe />
      </DataLayerProvider>
    );

    expect(screen.getByTestId("workspace")).toHaveTextContent("[]");
    fireEvent.click(screen.getByRole("button", { name: "replace" }));

    await waitFor(() =>
      expect(screen.getByTestId("workspace")).toHaveTextContent(
        '"type":"summary"'
      )
    );
    view.unmount();
  });

  it("replaces data when the input prop changes", async () => {
    const view = render(
      <DataLayerProvider data={data}>
        <Probe />
      </DataLayerProvider>
    );

    view.rerender(
      <DataLayerProvider data={[{ name: "C", value: 7 }]}>
        <Probe />
      </DataLayerProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("rows")).toHaveTextContent("1")
    );
    expect(screen.getByTestId("columns")).toHaveTextContent("name");
    expect(screen.getByTestId("missing")).toHaveTextContent("0");
    expect(screen.getByTestId("missing")).not.toHaveTextContent("1");
  });

  it("restores saved calculations when the input prop changes", async () => {
    const view = render(
      <DataLayerProvider data={data}>
        <Probe />
      </DataLayerProvider>
    );
    const calculation = {
      expression: "value * 2",
      resultColumnName: "double",
    };

    view.rerender(
      <DataLayerProvider data={data} savedData={savedData([calculation])}>
        <Probe />
      </DataLayerProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("calculations")).toHaveTextContent("1")
    );
    expect(screen.getByTestId("columns")).toHaveTextContent("double");
    expect(screen.getByTestId("values")).toHaveTextContent("4");
  });

  it("updates chart layouts together", async () => {
    const createSummary = (id: string, y: number) => ({
      ...getChartDefinition("summary").createDefaultSettings({
        x: 0,
        y,
        w: 1,
        h: 1,
      }),
      id,
    });

    render(
      <DataLayerProvider
        data={data}
        charts={[createSummary("first", 0), createSummary("second", 1)]}
      >
        <LayoutProbe />
      </DataLayerProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "update layouts" }));

    await waitFor(() => {
      expect(screen.getByTestId("layouts")).toHaveTextContent('"x":2');
    });
    expect(screen.getByTestId("layouts")).toHaveTextContent('"x":6');
  });

  it("does not emit on mount or prop-driven replacements", async () => {
    const onStateChange = vi.fn();
    const saved = savedData();
    const view = render(
      <DataLayerProvider
        data={data}
        savedData={saved}
        onStateChange={onStateChange}
      >
        <Probe />
      </DataLayerProvider>
    );

    expect(onStateChange).not.toHaveBeenCalled();

    view.rerender(
      <DataLayerProvider
        data={[{ name: "C", value: 7 }]}
        savedData={savedData()}
        onStateChange={onStateChange}
      >
        <Probe />
      </DataLayerProvider>
    );

    await waitFor(() =>
      expect(screen.getByTestId("rows")).toHaveTextContent("1")
    );
    expect(onStateChange).not.toHaveBeenCalled();
  });

  /** The store actions a source test drives, read from inside a provider. */
  function sourceProbe() {
    const layer = {} as {
      charts: { id: string }[];
      updateChart: (id: string, settings: { title: string }) => void;
      fillDefaults: (write: () => void) => void;
      holdStateChanges: () => () => void;
      saveToStructure: () => SavedDataStructure;
    };
    function Grab() {
      Object.assign(layer, {
        charts: useDataLayer((state) => state.charts),
        updateChart: useDataLayer((state) => state.updateChart),
        fillDefaults: useDataLayer((state) => state.fillDefaults),
        holdStateChanges: useDataLayer((state) => state.holdStateChanges),
        saveToStructure: useDataLayer((state) => state.saveToStructure),
      });
      return null;
    }
    const onStateChange = vi.fn();
    const sources = () =>
      onStateChange.mock.calls.map(([, change]) => change.source);
    return { layer, Grab, onStateChange, sources };
  }

  it("names who made each reported change, also across a held edit", () => {
    const { layer, Grab, onStateChange, sources } = sourceProbe();
    render(
      <DataLayerProvider data={data} onStateChange={onStateChange}>
        <Grab />
      </DataLayerProvider>
    );
    const id = layer.charts[0]!.id;

    act(() => layer.fillDefaults(() => layer.updateChart(id, { title: "A" })));
    act(() => layer.updateChart(id, { title: "B" }));
    expect(sources()).toEqual(["defaults", "person"]);

    // A fill alone inside a hold stays a fill.
    let release = layer.holdStateChanges();
    act(() => layer.fillDefaults(() => layer.updateChart(id, { title: "C" })));
    act(() => release());
    expect(sources()).toEqual(["defaults", "person", "defaults"]);

    // A person's change and a fill in one hold report once, as the person's.
    release = layer.holdStateChanges();
    act(() => layer.updateChart(id, { title: "D" }));
    act(() => layer.fillDefaults(() => layer.updateChart(id, { title: "E" })));
    expect(sources()).toHaveLength(3);
    act(() => release());
    expect(sources()).toEqual(["defaults", "person", "defaults", "person"]);
  });

  it("forgets a held change the host's savedData replaced", () => {
    const { layer, Grab, onStateChange, sources } = sourceProbe();
    const view = render(
      <DataLayerProvider data={data} onStateChange={onStateChange}>
        <Grab />
      </DataLayerProvider>
    );
    const id = layer.charts[0]!.id;
    const release = layer.holdStateChanges();
    act(() => layer.updateChart(id, { title: "Typed" }));
    const hosted = layer.saveToStructure();
    view.rerender(
      <DataLayerProvider
        data={data}
        savedData={{
          ...hosted,
          charts: hosted.charts.map((chart) => ({ ...chart, title: "Host" })),
        }}
        onStateChange={onStateChange}
      >
        <Grab />
      </DataLayerProvider>
    );
    // The chart fills a default while the field still holds its edit.
    act(() =>
      layer.fillDefaults(() => layer.updateChart(id, { title: "Fill" }))
    );
    act(() => release());
    expect(sources()).toEqual(["defaults"]);
  });

  it("emits one serializable snapshot for chart and filter edits", () => {
    const onStateChange = vi.fn();
    render(
      <DataLayerProvider data={data} onStateChange={onStateChange}>
        <StateChangeProbe />
      </DataLayerProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "change chart" }));
    expect(onStateChange).toHaveBeenCalledTimes(1);
    const snapshot = onStateChange.mock.calls[0]![0] as SavedDataStructure;
    expect(snapshot.charts).toHaveLength(1);
    expect(snapshot.gridSettings).toBeDefined();
    expect(snapshot.calculations).toEqual([]);
    expect(snapshot.colorScales).toEqual([]);
    expect(() => JSON.stringify(snapshot)).not.toThrow();
    const roundTrip = JSON.parse(
      JSON.stringify(snapshot)
    ) as SavedDataStructure;
    expect(roundTrip.metadata).toEqual(snapshot.metadata);
    expect(roundTrip.gridSettings).toEqual(snapshot.gridSettings);

    fireEvent.click(screen.getByRole("button", { name: "change filter" }));
    expect(onStateChange).toHaveBeenCalledTimes(2);
    expect(
      (onStateChange.mock.calls[1]![0] as SavedDataStructure).charts
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filters: [{ type: "value", field: "name", values: ["A"] }],
        }),
      ])
    );
  });

  it("does not rebuild when a controlled host passes back its own snapshot", () => {
    const wrappers = new Set<unknown>();
    function WrapperProbe() {
      wrappers.add(useDataLayer((state) => state.crossfilterWrapper));
      const titles = useDataLayer((state) =>
        state.charts.map((chart) => chart.title).join(",")
      );
      return <output data-testid="titles">{titles}</output>;
    }
    function ControlledHost() {
      const [saved, setSaved] = useState<SavedDataStructure>();
      return (
        <>
          <button
            onClick={() =>
              setSaved((current) => ({
                ...current!,
                charts: current!.charts.map((chart) => ({
                  ...chart,
                  title: "From host",
                })),
              }))
            }
          >
            host edit
          </button>
          <DataLayerProvider
            data={data}
            savedData={saved}
            onStateChange={setSaved}
          >
            <StateChangeProbe />
            <WrapperProbe />
          </DataLayerProvider>
        </>
      );
    }
    render(<ControlledHost />);

    fireEvent.click(screen.getByRole("button", { name: "change filter" }));
    fireEvent.click(screen.getByRole("button", { name: "change chart" }));
    expect(wrappers.size).toBe(1);
    expect(screen.getByTestId("titles")).toHaveTextContent("Changed");

    fireEvent.click(screen.getByRole("button", { name: "host edit" }));
    expect(wrappers.size).toBe(2);
    expect(screen.getByTestId("titles")).toHaveTextContent("From host");
  });

  it("does not emit for derived column cache updates", async () => {
    const onStateChange = vi.fn();
    render(
      <DataLayerProvider data={data} onStateChange={onStateChange}>
        <StateChangeProbe />
      </DataLayerProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "read column" }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it("serializes 3D camera vectors in callback state", () => {
    const chart = getChartDefinition("3d-scatter").createDefaultSettings({
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    });
    const onStateChange = vi.fn();
    render(
      <DataLayerProvider
        data={[{ x: 1, y: 2, z: 3 }]}
        savedData={{
          ...savedData(),
          charts: [chart as unknown as SavedDataStructure["charts"][number]],
        }}
        onStateChange={onStateChange}
      >
        <StateChangeProbe />
      </DataLayerProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "change chart" }));
    const emittedChart = (onStateChange.mock.calls[0]![0] as SavedDataStructure)
      .charts[0]!;
    expect(emittedChart.type).toBe("3d-scatter");
    if (emittedChart.type === "3d-scatter") {
      expect(emittedChart.cameraPosition).toEqual({ x: 20, y: 14, z: 20 });
      expect(emittedChart.cameraTarget).toEqual({ x: 0, y: 0, z: 0 });
    }
  });

  it("restores edited formula text and independent rows settings", async () => {
    const useStateLayer = () => useDataLayer((current) => current);
    let state!: ReturnType<typeof useStateLayer>;
    const onStateChange = vi.fn();
    function StateProbe() {
      state = useStateLayer();
      return null;
    }

    render(
      <DataLayerProvider
        data={[{ value: 2 }, { value: 3, missing: undefined }]}
        savedData={{
          ...savedData(),
          metadata: {
            name: "Named analysis",
            version: 1,
            createdAt: "2025-01-01T00:00:00.000Z",
            modifiedAt: "2025-01-02T00:00:00.000Z",
          },
          calculations: [
            { resultColumnName: "double", expression: "value * 2" },
          ],
        }}
        onStateChange={onStateChange}
      >
        <StateProbe />
      </DataLayerProvider>
    );

    expect(state.getColumnData("double")[1]).toBe(6);
    onStateChange.mockClear();
    act(() =>
      state.restoreFromStructure({
        ...state.saveToStructure(),
        calculations: [{ resultColumnName: "double", expression: "value * 3" }],
      })
    );
    expect(state.getColumnData("double")[1]).toBe(9);
    expect(onStateChange).toHaveBeenCalledTimes(1);
    expect(onStateChange.mock.calls[0]?.[0]).toMatchObject({
      calculations: [{ resultColumnName: "double", expression: "value * 3" }],
    });

    act(() =>
      state.updateRowsSettings({
        columns: [
          { id: "value", field: "value", width: 240 },
          { id: "missing", field: "missing", width: 180 },
        ],
        sortBy: "value",
        sortDirection: "desc",
        filters: [
          { type: "text", field: "missing", operator: "equals", value: "x" },
        ],
        globalSearch: "needle",
      })
    );
    const snapshot = state.saveToStructure();
    expect(snapshot.metadata.name).toBe("Named analysis");
    expect(snapshot.calculations).toEqual([
      { resultColumnName: "double", expression: "value * 3" },
    ]);
    expect(snapshot.rowsSettings?.columns[0]?.width).toBe(240);

    const analysis = parseSavedAnalysis(
      stringifySavedAnalysis(state.saveAnalysisToStructure())
    );
    expect(analysis.data[1]).toEqual({ value: 3, missing: undefined });
    act(() => state.updateRowsSettings({ globalSearch: "changed" }));
    onStateChange.mockClear();
    act(() => state.restoreAnalysisFromStructure(analysis));
    expect(onStateChange).toHaveBeenCalledTimes(1);
    expect(state.rowsSettings.sortDirection).toBe("desc");
    expect(state.rowsSettings.columns[0]?.width).toBe(240);
    expect(state.data[1]?.missing).toBeUndefined();

    const beforeInvalidRestore = state.data.map((row) => ({ ...row }));
    expect(() =>
      state.restoreAnalysisFromStructure({
        ...analysis,
        settings: {
          ...analysis.settings,
          calculations: [{ resultColumnName: "double", expression: "value *" }],
        },
      })
    ).toThrow();
    expect(state.data).toEqual(beforeInvalidRestore);
  });

  it("keeps RowsView selections across mount and clears only on clear-all", () => {
    function RowsProbe() {
      const rowsSettings = useDataLayer((state) => state.rowsSettings);
      const updateRowsSettings = useDataLayer(
        (state) => state.updateRowsSettings
      );
      const clearAllFilters = useDataLayer((state) => state.clearAllFilters);
      return (
        <>
          <output data-testid="rows-settings">
            {JSON.stringify(rowsSettings)}
          </output>
          <button
            onClick={() =>
              updateRowsSettings({
                columns: [{ id: "value", field: "value", width: 240 }],
                globalSearch: "needle",
                filters: [
                  {
                    type: "text",
                    field: "value",
                    operator: "contains",
                    value: "2",
                  },
                ],
              })
            }
          >
            hide name
          </button>
          <button onClick={clearAllFilters}>clear all</button>
          <RowsView width={800} height={600} toolbarTarget={null} />
        </>
      );
    }

    render(
      <DataLayerProvider data={[{ name: "A", value: 2 }]}>
        <RowsProbe />
      </DataLayerProvider>
    );
    expect(
      screen.getByRole("columnheader", { name: /name/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "hide name" }));
    expect(
      screen.queryByRole("columnheader", { name: /name/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: /value/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "clear all" }));
    expect(screen.getByTestId("rows-settings")).toHaveTextContent(
      '"globalSearch":""'
    );
    expect(screen.getByTestId("rows-settings")).toHaveTextContent(
      '"filters":[]'
    );
    expect(
      screen.queryByRole("columnheader", { name: /name/i })
    ).not.toBeInTheDocument();
  });

  it("keeps a newly restored calculated column hidden when RowsView mounts", () => {
    const useStateLayer = () => useDataLayer((current) => current);
    let state!: ReturnType<typeof useStateLayer>;
    function RowsProbe() {
      state = useStateLayer();
      return <RowsView width={800} height={600} toolbarTarget={null} />;
    }

    render(
      <DataLayerProvider data={data}>
        <RowsProbe />
      </DataLayerProvider>
    );

    const analysis = state.saveAnalysisToStructure();
    analysis.settings.calculations = [
      { resultColumnName: "double", expression: "value * 2" },
    ];
    analysis.settings.rowsSettings = {
      columns: [{ id: "value", field: "value" }],
      sortDirection: "asc",
      filters: [],
      globalSearch: "",
    };
    act(() => state.restoreAnalysisFromStructure(analysis));

    expect(
      screen.getByRole("columnheader", { name: /value/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("columnheader", { name: /double/i })
    ).not.toBeInTheDocument();
  });

  describe("workspace filters", () => {
    const regions = [
      { region: "West", units: 5 },
      { region: "East", units: 15 },
      { region: "West", units: 25 },
    ];

    function WorkspaceProbe() {
      const filters = useDataLayer((state) => state.workspaceFilters);
      const setWorkspaceFilter = useDataLayer(
        (state) => state.setWorkspaceFilter
      );
      const clearAllFilters = useDataLayer((state) => state.clearAllFilters);
      const updateFieldSettings = useDataLayer(
        (state) => state.updateFieldSettings
      );
      const count = useDataLayer((state) =>
        state.crossfilterWrapper.getFilteredRowCount()
      );
      return (
        <>
          <output data-testid="count">{count}</output>
          <output data-testid="filters">{JSON.stringify(filters)}</output>
          <button
            onClick={() =>
              setWorkspaceFilter("region", {
                type: "value",
                field: "region",
                values: ["West"],
              })
            }
          >
            west
          </button>
          <button
            onClick={() =>
              setWorkspaceFilter("region", {
                type: "value",
                field: "region",
                values: ["East"],
              })
            }
          >
            east
          </button>
          <button onClick={() => setWorkspaceFilter("region")}>remove</button>
          <button onClick={clearAllFilters}>clear</button>
          <button
            onClick={() =>
              updateFieldSettings("region", { type: "categorical" })
            }
          >
            retype
          </button>
        </>
      );
    }

    it("saves one filter per field and narrows a workspace with no charts", () => {
      const changes: SavedDataStructure[] = [];
      render(
        <DataLayerProvider
          data={regions}
          savedData={savedData()}
          onStateChange={(state) => changes.push(state)}
        >
          <WorkspaceProbe />
        </DataLayerProvider>
      );
      expect(screen.getByTestId("count")).toHaveTextContent("3");
      fireEvent.click(screen.getByRole("button", { name: "west" }));
      expect(screen.getByTestId("count")).toHaveTextContent("2");
      fireEvent.click(screen.getByRole("button", { name: "east" }));
      expect(screen.getByTestId("count")).toHaveTextContent("1");
      expect(changes.at(-1)?.workspaceFilters).toEqual([
        { type: "value", field: "region", values: ["East"] },
      ]);
      fireEvent.click(screen.getByRole("button", { name: "remove" }));
      expect(screen.getByTestId("count")).toHaveTextContent("3");
      expect(changes.at(-1)).not.toHaveProperty("workspaceFilters");
    });

    it("restores saved filters, and loads older saves with none", () => {
      const { unmount } = render(
        <DataLayerProvider
          data={regions}
          savedData={{
            ...savedData(),
            workspaceFilters: [
              { type: "value", field: "region", values: ["West"] },
            ],
          }}
        >
          <WorkspaceProbe />
        </DataLayerProvider>
      );
      expect(screen.getByTestId("count")).toHaveTextContent("2");
      unmount();
      render(
        <DataLayerProvider data={regions} savedData={savedData()}>
          <WorkspaceProbe />
        </DataLayerProvider>
      );
      expect(screen.getByTestId("count")).toHaveTextContent("3");
      expect(screen.getByTestId("filters")).toHaveTextContent("[]");
    });

    it("round-trips through a saved analysis", () => {
      const text = stringifySavedAnalysis({
        format: "exploreda-analysis",
        version: 1,
        data: regions,
        settings: {
          ...savedData(),
          workspaceFilters: [{ type: "range", field: "units", min: 10 }],
        },
      });
      expect(parseSavedAnalysis(text).settings.workspaceFilters).toEqual([
        { type: "range", field: "units", min: 10 },
      ]);
    });

    it("clears with every other filter and when the field changes type", () => {
      render(
        <DataLayerProvider data={regions} savedData={savedData()}>
          <WorkspaceProbe />
        </DataLayerProvider>
      );
      fireEvent.click(screen.getByRole("button", { name: "west" }));
      fireEvent.click(screen.getByRole("button", { name: "clear" }));
      expect(screen.getByTestId("count")).toHaveTextContent("3");
      expect(screen.getByTestId("filters")).toHaveTextContent("[]");

      fireEvent.click(screen.getByRole("button", { name: "west" }));
      fireEvent.click(screen.getByRole("button", { name: "retype" }));
      expect(screen.getByTestId("count")).toHaveTextContent("3");
      expect(screen.getByTestId("filters")).toHaveTextContent("[]");
    });

    it("narrows Rows", () => {
      render(
        <DataLayerProvider
          data={regions}
          savedData={{
            ...savedData(),
            workspaceFilters: [
              { type: "value", field: "region", values: ["East"] },
            ],
          }}
        >
          <RowsView width={800} height={600} toolbarTarget={null} />
        </DataLayerProvider>
      );
      expect(screen.getAllByText("East").length).toBeGreaterThan(0);
      expect(screen.queryByText("West")).not.toBeInTheDocument();
    });
  });
});
