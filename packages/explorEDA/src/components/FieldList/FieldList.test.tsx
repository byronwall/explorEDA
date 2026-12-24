import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { rowChartDefinition } from "@/components/charts/RowChart/definition";
import { scatterPlotDefinition } from "@/components/charts/ScatterPlot/definition";
import { summaryTableDefinition } from "@/components/charts/SummaryTable/definition";
import { PlotManager } from "@/components/PlotManager";
import { DataLayerProvider, useDataLayer } from "@/providers/DataLayerProvider";
import type { ChartSettings } from "@/types/ChartTypes";
import { matchesField } from "./FieldList";

const layout = { x: 0, y: 0, w: 6, h: 4 };
const data = [
  { region: "North", revenue: 10, units: 1 },
  { region: "North", revenue: 20, units: 2 },
  { region: "South", revenue: 30, units: 3 },
  { region: "West", revenue: 40, units: 4 },
];

let saved: () => string = () => "";
function SavedLayout() {
  const saveToStructure = useDataLayer((state) => state.saveToStructure);
  saved = () => JSON.stringify(saveToStructure().charts);
  return null;
}

function renderWorkspace(
  charts: ChartSettings[],
  rows: Array<Record<string, string | number | null>> = data
) {
  return render(
    <DataLayerProvider data={rows} charts={charts}>
      <PlotManager />
      <SavedLayout />
    </DataLayerProvider>
  );
}

const openList = () => {
  fireEvent.click(screen.getByRole("button", { name: "Fields" }));
  return screen.getByRole("complementary", { name: "Fields" });
};

beforeAll(() => {
  registerAllCharts();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = vi.fn();
});

describe("matchesField", () => {
  it("matches the display label or the source name", () => {
    expect(matchesField("net", "net_sales", "Sales after discount")).toBe(true);
    expect(matchesField("after", "net_sales", "Sales after discount")).toBe(
      true
    );
    expect(matchesField("cost", "net_sales", "Sales after discount")).toBe(
      false
    );
    expect(matchesField("  ", "net_sales", "Net sales")).toBe(true);
  });
});

describe("FieldList", () => {
  it("opens, searches, and closes without changing the saved layout", () => {
    const scatter = {
      ...scatterPlotDefinition.createDefaultSettings(layout, "revenue"),
      xField: "units",
      yField: "revenue",
    } as ChartSettings;
    renderWorkspace([scatter]);
    const before = saved();

    const list = openList();
    expect(screen.getByRole("button", { name: "Fields" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    const rows = within(list).getByRole("list", { name: "Fields" });
    expect(within(rows).getAllByRole("listitem")).toHaveLength(3);

    const search = within(list).getByRole("searchbox", {
      name: "Search fields",
    });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: "rev" } });
    expect(within(rows).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("1 of 3")).toBeInTheDocument();

    // The first Escape clears the search; the second closes the list.
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fields" })).toHaveFocus();

    expect(saved()).toBe(before);
  });

  it("toggles with the F key but not while typing", () => {
    renderWorkspace([]);
    fireEvent.keyDown(document.body, { key: "f" });
    const search = screen.getByRole("searchbox", { name: "Search fields" });
    fireEvent.keyDown(search, { key: "f" });
    expect(screen.getByRole("complementary")).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "F" });
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it("describes the rows that pass chart filters", () => {
    const row = {
      ...rowChartDefinition.createDefaultSettings(layout, "region"),
      filters: [{ type: "value", field: "region", values: ["North"] }],
    } as ChartSettings;
    renderWorkspace([row]);
    const list = openList();

    expect(
      within(list).getByText("Values describe 2 of 4 rows after filters")
    ).toBeInTheDocument();
    const line = (name: RegExp) =>
      within(list)
        .getByRole("button", { name })
        .closest(".eda-field-row-line") as HTMLElement;
    expect(line(/^revenue/)).toHaveTextContent("10–20");
    expect(line(/^region/)).toHaveTextContent(/Distinct values: 1/);
  });

  it("keeps a field's full shape when the list filters it", () => {
    const summary = {
      ...summaryTableDefinition.createDefaultSettings(layout),
      filters: [{ type: "range", field: "revenue", min: 10, max: 20 }],
    } as ChartSettings;
    renderWorkspace([summary]);
    const list = openList();
    const line = (name: RegExp) =>
      within(list)
        .getByRole("button", { name })
        .closest(".eda-field-row-line") as HTMLElement;
    expect(
      within(list).getByText("Values describe 2 of 4 rows after filters")
    ).toBeInTheDocument();
    // Revenue reads every row; other fields read the two filtered rows.
    expect(line(/^revenue/)).toHaveTextContent("10–40");
    expect(line(/^units/)).toHaveTextContent("1–2");
  });

  it("filters to missing rows from a field's missing count", () => {
    const summary = summaryTableDefinition.createDefaultSettings(layout);
    renderWorkspace(
      [summary],
      [
        { region: "North", revenue: 10 },
        { region: "South", revenue: null },
      ]
    );
    const list = openList();
    fireEvent.click(
      within(list).getByRole("button", {
        name: "1 missing. Show only rows missing revenue",
      })
    );
    expect(
      within(list).getByText("Values describe 1 of 2 rows after filters")
    ).toBeInTheDocument();
  });

  it("counts the blank categories its missing filter selects", () => {
    const summary = summaryTableDefinition.createDefaultSettings(layout);
    renderWorkspace(
      [summary],
      [
        { region: "North", revenue: 10 },
        { region: null, revenue: 20 },
        { region: "", revenue: 30 },
        { region: "   ", revenue: 40 },
        { region: "South", revenue: 50 },
      ]
    );
    const list = openList();
    fireEvent.click(
      within(list).getByRole("button", {
        name: "3 missing, 2 of them blank text. Show only rows missing region",
      })
    );
    expect(
      within(list).getByText("Values describe 3 of 5 rows after filters")
    ).toBeInTheDocument();
  });

  it("lists the charts that use an expanded field", () => {
    const scatter = {
      ...scatterPlotDefinition.createDefaultSettings(layout, "revenue"),
      title: "Revenue by units",
      xField: "units",
      yField: "revenue",
    } as ChartSettings;
    const row = {
      ...rowChartDefinition.createDefaultSettings(layout, "region"),
      title: "Orders by region",
    } as ChartSettings;
    renderWorkspace([scatter, row]);
    const list = openList();

    const revenue = within(list).getByRole("button", { name: /^revenue/ });
    fireEvent.click(revenue);
    expect(revenue).toHaveAttribute("aria-expanded", "true");
    expect(
      within(list).getByRole("button", { name: "Revenue by units" })
    ).toBeInTheDocument();
    expect(
      within(list).queryByRole("button", { name: "Orders by region" })
    ).not.toBeInTheDocument();

    // One row opens at a time.
    fireEvent.click(within(list).getByRole("button", { name: /^region/ }));
    expect(revenue).toHaveAttribute("aria-expanded", "false");
    expect(
      within(list).getByRole("button", { name: "Orders by region" })
    ).toBeInTheDocument();
  });

  it("adds a chart and keeps the list open", async () => {
    renderWorkspace([]);
    const list = openList();
    const before = JSON.parse(saved()) as unknown[];
    const trigger = within(list).getByRole("button", {
      name: "Add a chart of revenue",
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    const item = await screen.findByRole("menuitem", { name: "Bar chart" });
    await act(async () => {
      fireEvent.click(item);
    });
    expect(JSON.parse(saved())).toHaveLength(before.length + 1);
    expect(screen.getByRole("complementary")).toBeInTheDocument();
  });

  it("opens the field menu and inspector from a field's name", async () => {
    renderWorkspace([]);
    const list = openList();
    const name = list.querySelector<HTMLElement>('[data-field="region"]')!;

    fireEvent.click(name, { metaKey: true });
    expect(
      await screen.findByRole("dialog", { name: "Inspect field: region" })
    ).toBeInTheDocument();
    expect(name).toHaveAttribute("aria-expanded", "false");

    fireEvent.contextMenu(name);
    expect(
      await screen.findByRole("menuitem", { name: "Inspect region" })
    ).toBeInTheDocument();
  });

  it("expands to a card for every field and collapses back", () => {
    const row = {
      ...rowChartDefinition.createDefaultSettings(layout, "region"),
      filters: [{ type: "value", field: "region", values: ["North"] }],
    } as ChartSettings;
    renderWorkspace([row]);
    const before = saved();
    const list = openList();
    fireEvent.click(
      within(list).getByRole("button", {
        name: "Expand to every field's distribution",
      })
    );

    const overview = screen.getByRole("dialog", { name: "Fields" });
    const cards = within(overview).getAllByRole("article");
    expect(cards).toHaveLength(3);
    const revenue = within(overview).getByRole("article", {
      name: "Number: revenue",
    });
    // Medians describe the filtered rows: North has 10 and 20.
    expect(revenue).toHaveTextContent("Median15");
    const region = within(overview).getByRole("article", {
      name: "Text: region",
    });
    expect(region).toHaveTextContent("North100%");

    const search = within(overview).getByRole("searchbox", {
      name: "Search fields",
    });
    fireEvent.change(search, { target: { value: "unit" } });
    expect(within(overview).getAllByRole("article")).toHaveLength(1);

    fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("complementary")).toBeInTheDocument();
    expect(saved()).toBe(before);
  });

  it("opens the full view with Shift+F", () => {
    renderWorkspace([]);
    fireEvent.keyDown(document.body, { key: "F", shiftKey: true });
    expect(screen.getByRole("dialog", { name: "Fields" })).toBeInTheDocument();
    expect(screen.getByRole("complementary")).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "F", shiftKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("complementary")).toBeInTheDocument();
  });
});
