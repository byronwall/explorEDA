import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { DataLayerProvider, useDataLayer } from "@/providers/DataLayerProvider";
import { stringifySavedData, validateSavedData } from "@/utils/saveDataUtils";
import { ChartTraceScope } from "../trace/ChartTraceScope";
import { ChartTracePanel } from "../trace/ChartTracePanel";
import { rowChartDefinition } from "./definition";
import type { RowChartSettings } from "@/types/ChartTypes";
import { RowChart } from "./RowChart";

beforeAll(registerAllCharts);
const settings = {
  ...rowChartDefinition.createDefaultSettings(
    { x: 0, y: 0, w: 6, h: 4 },
    "category"
  ),
  id: "categories",
  // Tall rows leave room for three, so the rest gather in Other.
  minRowHeight: 30,
  maxRowHeight: 50,
};
function Harness() {
  const [height, setHeight] = useState(160);
  const chart = useDataLayer((state) => state.charts[0]);
  const save = useDataLayer((state) => state.saveToStructure);
  const store = useDataLayer((state) => state.crossfilterWrapper);
  return (
    <>
      <button onClick={() => setHeight(800)}>Resize</button>
      <output aria-label="Saved settings">{stringifySavedData(save())}</output>
      <output aria-label="Matching IDs">
        {store.getFilteredRowIds().join(",")}
      </output>
      <ChartTraceScope>
        {chart?.type === "row" && (
          <RowChart settings={chart} width={600} height={height} />
        )}
        <ChartTracePanel />
      </ChartTraceScope>
    </>
  );
}
it("inspects typed Other members and saves exact category selections across resize", () => {
  render(
    <DataLayerProvider
      charts={[{ ...settings, topN: 1 }]}
      data={["A", "A", "A", 1, "1", null, "Other categories"].map(
        (category) => ({ category })
      )}
    >
      <Harness />
    </DataLayerProvider>
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Other categories: 4 rows" }),
    { altKey: true }
  );
  expect(
    screen.getByRole("checkbox", { name: 'Select "1"' })
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Select 1" }));
  expect(screen.getByLabelText("Matching IDs")).toHaveTextContent(/^3$/);
  expect(screen.getByRole("checkbox", { name: "Select 1" })).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Resize" }));
  expect(screen.getByLabelText("Matching IDs")).toHaveTextContent(/^3$/);
  const saved = JSON.parse(
    screen.getByLabelText("Saved settings").textContent!
  );
  expect(saved.charts[0].filters).toEqual([
    { type: "value", field: "category", values: [1] },
  ]);
  expect(validateSavedData(saved)).toBe(true);
});

it("ranks a grouped summary by its filtered value while other charts filter", () => {
  const ranking = {
    ...rowChartDefinition.createDefaultSettings(
      { x: 0, y: 0, w: 6, h: 4 },
      "Region"
    ),
    id: "ranking",
    aggregateId: "revenue-by-region",
  };
  const channel = {
    ...rowChartDefinition.createDefaultSettings(
      { x: 6, y: 0, w: 6, h: 4 },
      "Channel"
    ),
    id: "channel",
  };
  function Ranking() {
    const chart = useDataLayer((state) => state.charts[0]);
    const updateChart = useDataLayer((state) => state.updateChart);
    const save = useDataLayer((state) => state.saveToStructure);
    return (
      <>
        <button
          onClick={() =>
            updateChart("channel", {
              filters: [{ type: "value", field: "Channel", values: ["Web"] }],
            })
          }
        >
          Web only
        </button>
        <output aria-label="Saved settings">
          {stringifySavedData(save())}
        </output>
        {chart?.type === "row" && (
          <RowChart settings={chart} width={600} height={300} />
        )}
      </>
    );
  }
  render(
    <DataLayerProvider
      data={[
        { Region: "North", Channel: "Store", Revenue: 30 },
        { Region: "North", Channel: "Web", Revenue: 10 },
        { Region: "South", Channel: "Web", Revenue: 12 },
        { Region: "East", Channel: "Store", Revenue: 50 },
      ]}
      savedData={{
        charts: [ranking, channel],
        calculations: [],
        colorScales: [],
        aggregates: [
          {
            id: "revenue-by-region",
            name: "Revenue by region",
            groupField: "Region",
            measureField: "Revenue",
            aggregation: "sum",
          },
        ],
        gridSettings: {
          columnCount: 12,
          rowHeight: 76,
          containerPadding: 0,
          showBackgroundMarkers: false,
        },
        metadata: { name: "test", version: 1, createdAt: "", modifiedAt: "" },
      }}
    >
      <Ranking />
    </DataLayerProvider>
  );
  const bars = () =>
    screen
      .getAllByRole("button", { name: /Revenue by region/ })
      .map((bar) => bar.getAttribute("aria-label"));
  expect(bars()).toEqual([
    "East, Revenue by region: 50",
    "North, Revenue by region: 40",
    "South, Revenue by region: 12",
  ]);
  const axis = () =>
    document.querySelector('[data-axis-edit="x"]')!.getAttribute("data-domain");
  const before = axis();
  fireEvent.click(screen.getByRole("button", { name: "Web only" }));
  // East has no web orders, so it leaves the chart. Its length still sets the
  // axis, so the others keep theirs.
  expect(axis()).toBe(before);
  expect(bars()).toEqual([
    "South, Revenue by region: 12",
    "North, Revenue by region: 10",
  ]);
  const saved = JSON.parse(
    screen.getByLabelText("Saved settings").textContent!
  );
  expect(saved.charts[0].aggregateId).toBe("revenue-by-region");
  expect(validateSavedData(saved)).toBe(true);
});

it("holds the order and labels an average with no rows when asked", () => {
  const ranking = {
    ...rowChartDefinition.createDefaultSettings(
      { x: 0, y: 0, w: 6, h: 4 },
      "Region"
    ),
    id: "ranking",
    aggregateId: "revenue-by-region",
    keepOrder: true,
  };
  const channel = {
    ...rowChartDefinition.createDefaultSettings(
      { x: 6, y: 0, w: 6, h: 4 },
      "Channel"
    ),
    id: "channel",
  };
  function Ranking() {
    const chart = useDataLayer((state) => state.charts[0]);
    const updateChart = useDataLayer((state) => state.updateChart);
    const save = useDataLayer((state) => state.saveToStructure);
    return (
      <>
        <button
          onClick={() =>
            updateChart("channel", {
              filters: [{ type: "value", field: "Channel", values: ["Web"] }],
            })
          }
        >
          Web only
        </button>
        <output aria-label="Saved settings">
          {stringifySavedData(save())}
        </output>
        {chart?.type === "row" && (
          <RowChart settings={chart} width={600} height={300} />
        )}
      </>
    );
  }
  render(
    <DataLayerProvider
      data={[
        { Region: "North", Channel: "Store", Revenue: 30 },
        { Region: "North", Channel: "Web", Revenue: 10 },
        { Region: "South", Channel: "Web", Revenue: 12 },
        { Region: "East", Channel: "Store", Revenue: 50 },
      ]}
      savedData={{
        charts: [ranking, channel],
        calculations: [],
        colorScales: [],
        aggregates: [
          {
            id: "revenue-by-region",
            name: "Average revenue",
            groupField: "Region",
            measureField: "Revenue",
            aggregation: "average",
          },
        ],
        gridSettings: {
          columnCount: 12,
          rowHeight: 76,
          containerPadding: 0,
          showBackgroundMarkers: false,
        },
        metadata: { name: "test", version: 1, createdAt: "", modifiedAt: "" },
      }}
    >
      <Ranking />
    </DataLayerProvider>
  );
  const bars = () =>
    screen
      .getAllByRole("button", { name: /Average revenue/ })
      .map((bar) => bar.getAttribute("aria-label"));
  fireEvent.click(screen.getByRole("button", { name: "Web only" }));
  expect(bars()).toEqual([
    "East, Average revenue: No rows",
    "North, Average revenue: 10",
    "South, Average revenue: 12",
  ]);
});

it("keeps Top N membership fixed across a resize", () => {
  function Sized() {
    const [height, setHeight] = useState(160);
    const chart = useDataLayer((state) => state.charts[0]);
    return (
      <>
        <button onClick={() => setHeight(800)}>Resize</button>
        {chart?.type === "row" && (
          <RowChart settings={chart} width={600} height={height} />
        )}
      </>
    );
  }
  const otherOf = () =>
    screen.getByRole("button", { name: /^Other categories: \d+ rows$/ });
  render(
    <DataLayerProvider
      charts={[{ ...settings, topN: 2 }]}
      data={["A", "A", "A", "B", "B", "C", "D", "E"].map((category) => ({
        category,
      }))}
    >
      <Sized />
    </DataLayerProvider>
  );
  expect(otherOf()).toHaveAccessibleName("Other categories: 3 rows");
  fireEvent.click(screen.getByRole("button", { name: "Resize" }));
  expect(otherOf()).toHaveAccessibleName("Other categories: 3 rows");
  expect(
    screen
      .getAllByRole("button", { name: /rows$/ })
      .map((bar) => bar.getAttribute("aria-label"))
  ).toEqual(["A: 3 rows", "B: 2 rows", "Other categories: 3 rows"]);
});

it("traces a ranked value to its included and excluded rows", () => {
  const ranking = {
    ...rowChartDefinition.createDefaultSettings(
      { x: 0, y: 0, w: 6, h: 4 },
      "Region"
    ),
    id: "ranking",
    aggregateId: "revenue-by-region",
    topN: 1,
  };
  function Traced() {
    const chart = useDataLayer((state) => state.charts[0]);
    return (
      <ChartTraceScope>
        {chart?.type === "row" && (
          <RowChart settings={chart} width={600} height={300} />
        )}
        <ChartTracePanel />
      </ChartTraceScope>
    );
  }
  render(
    <DataLayerProvider
      data={[
        { Region: "North", Revenue: 30 },
        { Region: "North", Revenue: "n/a" },
        { Region: "South", Revenue: 4 },
        { Region: "East", Revenue: 8 },
      ]}
      savedData={{
        charts: [ranking],
        calculations: [],
        colorScales: [],
        aggregates: [
          {
            id: "revenue-by-region",
            name: "Average revenue",
            groupField: "Region",
            measureField: "Revenue",
            aggregation: "average",
          },
        ],
        gridSettings: {
          columnCount: 12,
          rowHeight: 76,
          containerPadding: 0,
          showBackgroundMarkers: false,
        },
        metadata: { name: "test", version: 1, createdAt: "", modifiedAt: "" },
      }}
    >
      <Traced />
    </DataLayerProvider>
  );
  fireEvent.click(
    screen.getByRole("button", { name: "North, Average revenue: 30" }),
    { altKey: true }
  );
  expect(screen.getByText("Average of Revenue")).toBeInTheDocument();
  expect(screen.getByText("Not a finite number")).toBeInTheDocument();
  // South and East pool into one average: (4 + 8) / 2.
  fireEvent.click(
    screen.getByRole("button", {
      name: "Other categories, Average revenue: 6",
    }),
    { altKey: true }
  );
  // Each member lists its own value, and the source rows are pooled.
  const member = (name: string) =>
    screen.getByRole("checkbox", { name: `Select ${name}` }).closest("div")!
      .textContent;
  expect(member("South")).toBe("South4Inspect");
  expect(member("East")).toBe("East8Inspect");
  expect(screen.getByText("Value").nextSibling?.textContent).toBe("6");
});

it("shows every category without Top N, and folds a Top N tail into +N more", () => {
  const data = Array.from({ length: 12 }, (_, index) => ({
    category: `C${index}`,
  }));
  const { rerender } = render(
    <DataLayerProvider charts={[settings]} data={data}>
      <RowChart settings={settings} width={600} height={300} />
    </DataLayerProvider>
  );
  expect(
    screen.queryByRole("button", { name: /^Other categories/ })
  ).not.toBeInTheDocument();
  rerender(
    <DataLayerProvider charts={[{ ...settings, topN: 5 }]} data={data}>
      <RowChart settings={{ ...settings, topN: 5 }} width={600} height={300} />
    </DataLayerProvider>
  );
  expect(screen.getByText("+7 more")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Show all 12 categories" })
  ).toBeInTheDocument();
});

describe("a row chart that follows other filters", () => {
  // All rows: A 30, B 3, C 2. Under "few", A has 1 and B and C keep theirs.
  const rows = [
    ...Array.from({ length: 30 }, (_, index) => ({
      Name: "A",
      Set: index ? "most" : "few",
    })),
    ...["B", "B", "B", "C", "C"].map((Name) => ({ Name, Set: "few" })),
  ];
  function setup(extra: Partial<RowChartSettings>) {
    const chart = (id: string, field: string) => ({
      ...rowChartDefinition.createDefaultSettings(
        { x: 0, y: 0, w: 6, h: 4 },
        field
      ),
      id,
    });
    function Workspace() {
      const settings = useDataLayer((state) => state.charts[0]);
      const update = useDataLayer((state) => state.updateChart);
      return (
        <>
          <button
            onClick={() =>
              update("sets", {
                filters: [{ type: "value", field: "Set", values: ["few"] }],
              })
            }
          >
            Few only
          </button>
          {settings?.type === "row" && (
            <RowChart settings={settings} width={600} height={300} />
          )}
        </>
      );
    }
    render(
      <DataLayerProvider
        data={rows}
        savedData={{
          charts: [
            { ...chart("names", "Name"), ...extra },
            chart("sets", "Set"),
          ],
          calculations: [],
          colorScales: [],
          gridSettings: {
            columnCount: 12,
            rowHeight: 76,
            containerPadding: 0,
            showBackgroundMarkers: false,
          },
          metadata: { name: "test", version: 1, createdAt: "", modifiedAt: "" },
        }}
      >
        <Workspace />
      </DataLayerProvider>
    );
    return {
      bar: (name: string) =>
        screen.getByRole("button", { name: new RegExp(`^${name}: `) }),
      names: () =>
        screen
          .getAllByRole("button", { name: / rows$/ })
          .map((item) => item.getAttribute("aria-label")),
      axis: () =>
        document
          .querySelector('[data-axis-edit="x"]')!
          .getAttribute("data-domain"),
      filter: () =>
        fireEvent.click(screen.getByRole("button", { name: "Few only" })),
    };
  }

  it("keeps its rows and axis through clicks on a cleared selection", () => {
    const view = setup({
      topN: 1,
      filters: [{ type: "value", field: "Name", values: ["A"] }],
    });
    const axis = view.axis();
    view.filter();
    // The selected A holds the one named row, so Other's context passes 30.
    expect(view.names()).toEqual(["A: 1 rows", "Other categories: 5 rows"]);
    expect(view.axis()).toBe(axis);
    fireEvent.click(view.bar("A"));
    const cleared = ["B: 3 rows", "Other categories: 3 rows"];
    expect(view.names()).toEqual(cleared);
    for (const pressed of ["true", "false"]) {
      fireEvent.click(view.bar("Other categories"));
      expect(view.names()).toEqual(cleared);
      expect(view.bar("Other categories")).toHaveAttribute(
        "aria-pressed",
        pressed
      );
    }
    expect(view.axis()).toBe(axis);
  });

  it("fits a share axis to the largest share", () => {
    const view = setup({ share: true, scaleTo: "filtered" });
    view.filter();
    // B is half of the six rows left.
    expect(view.axis()).toBe("0,0.5");
  });
});

describe("shares of a grouped sum", () => {
  type Row = { Name: string; Id: string; Amount: number; Set: string };
  /** A sum once per Id, as the aggregate counts it: each Id's first amount. */
  const once = (rows: Row[], names: string[]) => {
    const seen = new Map<string, number>();
    for (const row of rows)
      if (names.includes(row.Name) && !seen.has(row.Id))
        seen.set(row.Id, row.Amount);
    return [...seen.values()].reduce((sum, value) => sum + value, 0);
  };
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

  function setup(
    rows: Row[],
    extra: Partial<RowChartSettings>,
    entityField?: string
  ) {
    const chart = (id: string, field: string) => ({
      ...rowChartDefinition.createDefaultSettings(
        { x: 0, y: 0, w: 6, h: 4 },
        field
      ),
      id,
    });
    function Workspace() {
      const settings = useDataLayer((state) => state.charts[0]);
      const update = useDataLayer((state) => state.updateChart);
      return (
        <ChartTraceScope>
          <button
            onClick={() =>
              update("sets", {
                filters: [{ type: "value", field: "Set", values: ["few"] }],
              })
            }
          >
            Few only
          </button>
          {settings?.type === "row" && (
            <RowChart settings={settings} width={600} height={300} />
          )}
          <ChartTracePanel />
        </ChartTraceScope>
      );
    }
    render(
      <DataLayerProvider
        data={rows}
        savedData={{
          charts: [
            {
              ...chart("names", "Name"),
              aggregateId: "amount",
              share: true,
              ...extra,
            },
            chart("sets", "Set"),
          ],
          calculations: [],
          colorScales: [],
          aggregates: [
            {
              id: "amount",
              name: "Amount",
              groupField: "Name",
              measureField: "Amount",
              aggregation: "sum",
              ...(entityField ? { entityField } : {}),
            },
          ],
          gridSettings: {
            columnCount: 12,
            rowHeight: 76,
            containerPadding: 0,
            showBackgroundMarkers: false,
          },
          metadata: { name: "test", version: 1, createdAt: "", modifiedAt: "" },
        }}
      >
        <Workspace />
      </DataLayerProvider>
    );
    const bar = (name: string) =>
      screen.getByRole("button", { name: new RegExp(`^${name}, Amount: `) });
    return {
      bar,
      readout: (name: string, label: string) => {
        fireEvent.pointerEnter(bar(name));
        const value = [...document.querySelectorAll(".eda-readout-item")]
          .find((item) => item.firstChild?.textContent === label)
          ?.querySelector("b")?.textContent;
        fireEvent.pointerLeave(bar(name));
        return value;
      },
      traced: (label: string) =>
        screen.getByText(label, { selector: "*" }).nextSibling?.textContent,
      filter: () =>
        fireEvent.click(screen.getByRole("button", { name: "Few only" })),
    };
  }

  it("says why there are no shares beside a negative part", () => {
    setup(
      [
        { Name: "Sales", Id: "a", Amount: 100, Set: "few" },
        { Name: "Refunds", Id: "b", Amount: -20, Set: "few" },
      ],
      {}
    );
    expect(screen.getByText(/^Refunds is negative/)).toBeInTheDocument();
    expect(screen.queryByText(/125/)).toBeNull();
  });

  it("traces a share as the bar shows it, with the raw sum apart", () => {
    const rows: Row[] = [
      { Name: "X", Id: "x", Amount: 20, Set: "few" },
      { Name: "Y", Id: "y", Amount: 10, Set: "few" },
      { Name: "Z", Id: "z", Amount: 5, Set: "few" },
    ];
    const view = setup(rows, { topN: 1 });
    const whole = once(rows, ["X", "Y", "Z"]);
    const x = percent(once(rows, ["X"]) / whole);
    expect(view.bar("X")).toHaveAccessibleName(`X, Amount: ${x}`);
    fireEvent.click(view.bar("X"), { altKey: true });
    expect(view.traced("Value")).toBe(x);
    expect(view.traced("Raw value")).toBe("20");
    // Other pools Y and Z; each member lists its share and its sum.
    fireEvent.click(view.bar("Other categories"), { altKey: true });
    expect(view.traced("Value")).toBe(percent(once(rows, ["Y", "Z"]) / whole));
    expect(view.traced("Raw value")).toBe("15");
    const member = (name: string) =>
      screen.getByRole("checkbox", { name: `Select ${name}` }).closest("div")!
        .textContent;
    expect(member("Y")).toBe(`Y${percent(10 / whole)} · 10Inspect`);
    expect(member("Z")).toBe(`Z${percent(5 / whole)} · 5Inspect`);
  });

  /**
   * The source of truth for a share: each category's own once-per sum over
   * the sum of every category's, and a group's share the sum of its members'.
   */
  const shareOf = (rows: Row[], members: string[]) => {
    const names = [...new Set(rows.map((row) => row.Name))];
    const whole = names.reduce((sum, name) => sum + once(rows, [name]), 0);
    return members.reduce((sum, name) => sum + once(rows, [name]), 0) / whole;
  };

  it("keeps all-rows shares within 100% after Other regroups", () => {
    // Once per Id: A is 100 from a1 and a2; B and C are 30 each from e.
    const rows: Row[] = [
      { Name: "A", Id: "a1", Amount: 99, Set: "most" },
      { Name: "A", Id: "a2", Amount: 1, Set: "few" },
      { Name: "B", Id: "e", Amount: 30, Set: "few" },
      { Name: "C", Id: "e", Amount: 30, Set: "few" },
    ];
    const view = setup(rows, { topN: 1 }, "Id");
    view.filter();
    // A falls to 1, so B takes the named row and Other pools A and C.
    const b = view.readout("B", "All rows");
    const other = view.readout("Other categories", "All rows");
    expect(b).toBe(percent(shareOf(rows, ["B"])));
    expect(other).toBe(percent(shareOf(rows, ["A", "C"])));
    expect(parseFloat(b!) + parseFloat(other!)).toBeCloseTo(100, 0);
  });

  it("keeps a named category's all-rows share when Other regroups around it", () => {
    // A and C share order e, so pooling them in Other counts e once.
    const rows: Row[] = [
      { Name: "S", Id: "s", Amount: 50, Set: "few" },
      { Name: "B", Id: "b1", Amount: 40, Set: "most" },
      { Name: "B", Id: "b2", Amount: 5, Set: "few" },
      { Name: "A", Id: "e", Amount: 40, Set: "few" },
      { Name: "A", Id: "a2", Amount: 1, Set: "few" },
      { Name: "C", Id: "e", Amount: 40, Set: "few" },
      { Name: "D", Id: "d", Amount: 5, Set: "few" },
    ];
    const view = setup(rows, { topN: 2 }, "Id");
    // All rows: S and B are named, and Other pools A, C, and D.
    expect(view.bar("B")).toBeInTheDocument();
    const before = view.readout("S", "All rows");
    expect(before).toBe(percent(shareOf(rows, ["S"])));
    view.filter();
    // Few only: A outranks B, so Other pools B, C, and D instead.
    expect(view.bar("A")).toBeInTheDocument();
    expect(view.readout("S", "All rows")).toBe(before);
    expect(view.readout("Other categories", "All rows")).toBe(
      percent(shareOf(rows, ["B", "C", "D"]))
    );
  });

  it("gives a share when Other's pooled all-rows amount is unavailable", () => {
    // Order e carries 100 in A and 80 in C, so pooling A and C has no
    // single amount for e; each category alone still has one.
    const rows: Row[] = [
      { Name: "A", Id: "e", Amount: 100, Set: "most" },
      { Name: "A", Id: "a2", Amount: 8, Set: "few" },
      { Name: "B", Id: "b", Amount: 20, Set: "few" },
      { Name: "C", Id: "e", Amount: 80, Set: "most" },
      { Name: "C", Id: "c2", Amount: 8, Set: "few" },
    ];
    const view = setup(rows, { topN: 1 }, "Id");
    view.filter();
    expect(view.readout("B", "All rows")).toBe(percent(shareOf(rows, ["B"])));
  });

  it("keeps an unchanged all-rows bar in place when a peer filter hides the largest", () => {
    const rows: Row[] = [
      ...Array.from({ length: 6 }, (_, index) => ({
        Name: "A",
        Id: `a${index}`,
        Amount: 10,
        Set: "most",
      })),
      { Name: "B", Id: "b1", Amount: 12, Set: "few" },
      { Name: "B", Id: "b2", Amount: 8, Set: "most" },
      { Name: "C", Id: "c1", Amount: 7, Set: "few" },
    ];
    const view = setup(rows, {});
    // B's all-rows value maps to one x: the axis holds, and so does its share.
    const axis = () =>
      document
        .querySelector('[data-axis-edit="x"]')!
        .getAttribute("data-domain");
    const before = { axis: axis(), b: view.readout("B", "All rows") };
    view.filter();
    expect(screen.queryByRole("button", { name: /^A, / })).toBeNull();
    expect({ axis: axis(), b: view.readout("B", "All rows") }).toEqual(before);
    expect(view.readout("B", "All rows")).toBe(
      percent(once(rows, ["B"]) / once(rows, ["A", "B", "C"]))
    );
  });
});
