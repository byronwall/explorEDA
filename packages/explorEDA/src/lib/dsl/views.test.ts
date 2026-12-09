import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { compileDocument } from "./compile";
import { compileViews, exportViews } from "./views";

const rows = [
  { Revenue: 100, Cost: 60, Channel: "Web", Units: 3 },
  { Revenue: 50, Cost: 20, Channel: "Store", Units: 1 },
  { Revenue: 75, Cost: 30, Channel: "Web", Units: 2 },
];

const TEXT = `dashboard "Sales"
calc profit=Revenue-Cost
field profit format=currency

view Overview {
  metric sum(Revenue)
  scatter x=Revenue y=profit color=Channel
}

view "By channel" {
  grid rowHeight=80
  row Channel where.Units=2..
  calc margin=profit/Revenue
  hist margin
}`;

beforeAll(() => registerAllCharts());

describe("compileViews", () => {
  it("keeps a filter line with the view it sits in", () => {
    const text = `view Overview {
  metric count
}

view Web {
  filter Channel=Web
  metric count
}`;
    const result = compileViews(text, { rows });
    expect(result.diagnostics).toEqual([]);
    const [overview, web] = result.views;
    expect(overview!.settings).not.toHaveProperty("workspaceFilters");
    expect(web!.settings.workspaceFilters).toEqual([
      { type: "value", field: "Channel", values: ["Web"] },
    ]);
    const exported = exportViews(
      result.views.map((view) => ({
        name: view.name,
        settings: view.settings,
      })),
      { rows }
    );
    expect(exported.text.split("view Web")[1]).toContain("filter Channel=Web");
    expect(exported.text.split("view Web")[0]).not.toContain("filter ");
  });

  it("builds each view with the shared definitions", () => {
    const result = compileViews(TEXT, { rows });
    expect(result.diagnostics).toEqual([]);
    expect(result.name).toBe("Sales");
    expect(result.views.map((view) => view.name)).toEqual([
      "Overview",
      "By channel",
    ]);
    const [overview, byChannel] = result.views;
    expect(overview!.settings.charts.map((chart) => chart.type)).toEqual([
      "metric-card",
      "scatter",
    ]);
    expect(byChannel!.settings.charts.map((chart) => chart.type)).toEqual([
      "row",
      "bar",
    ]);
    // A calc inside a view is still shared; the grid is not.
    for (const view of result.views) {
      expect(
        view.settings.calculations.map((calc) => calc.resultColumnName)
      ).toEqual(["profit", "margin"]);
      expect(view.settings.fieldSettings?.profit?.format).toBe("currency");
    }
    expect(overview!.settings.gridSettings.rowHeight).toBe(100);
    expect(byChannel!.settings.gridSettings.rowHeight).toBe(80);
    expect(byChannel!.line).toBe(10);
  });

  it("reports a shared problem once", () => {
    const result = compileViews(
      `calc broken=Revenue+Nope\nview A { metric count }\nview B { metric count }`,
      { rows }
    );
    expect(result.views).toHaveLength(2);
    expect(result.diagnostics.filter((item) => item.line === 1)).toHaveLength(
      1
    );
  });

  it("reads text without view lines as one view", () => {
    const result = compileViews(`dashboard Solo\nmetric count`, { rows });
    expect(result.views.map((view) => view.name)).toEqual(["Solo"]);
  });

  it("warns when one-view compiling skips later views", () => {
    const result = compileDocument(TEXT, { rows });
    expect(result.settings.metadata.name).toBe("Overview");
    expect(result.settings.charts).toHaveLength(2);
    expect(result.diagnostics).toMatchObject([
      { line: 10, effect: "chart-skipped" },
    ]);
  });
});

describe("exportViews", () => {
  it("writes every view as one text that rebuilds them all", () => {
    const start = compileViews(TEXT, { rows });
    const edited = start.views.map((view) => structuredClone(view));
    edited[1]!.settings.charts[0]!.title = "Rows by channel";

    const { text, omitted } = exportViews(edited, { rows, name: "Sales" });
    expect(omitted).toEqual([]);
    // Shared definitions appear once, above the first view.
    expect(text.match(/^calc profit = /gm)).toHaveLength(1);
    expect(text.indexOf("calc margin")).toBeLessThan(
      text.indexOf("view Overview")
    );
    expect(text).toContain('view "By channel" {');

    const rebuilt = compileViews(text, { rows });
    expect(rebuilt.diagnostics).toEqual([]);
    expect(rebuilt.name).toBe("Sales");
    const strip = (settings: (typeof edited)[number]["settings"]) => ({
      ...settings,
      metadata: { ...settings.metadata, createdAt: "", modifiedAt: "" },
      charts: settings.charts.map((chart) => ({ ...chart, id: "" })),
    });
    expect(rebuilt.views.map((view) => strip(view.settings))).toEqual(
      edited.map((view) => strip(view.settings))
    );
  });

  it("names views whose shared definitions differ", () => {
    const { views } = compileViews(TEXT, { rows });
    views[1]!.settings.calculations = [];
    const { omitted } = exportViews(views, { rows });
    expect(omitted).toEqual([
      expect.stringMatching(/^By channel: its own fields/),
    ]);
  });
});

describe("charts defined once", () => {
  const SHARED = `row Channel title="By channel"
hist Revenue
metric @total sum(Revenue)

view Overview {
  layout {
    2: total
    4: Channel Revenue
  }
}

view Web {
  Channel select.Channel=Web title="Web only"
  total
}

view Everything {
  grid rowHeight=80
}`;

  it("places a shared chart in each view that names it", () => {
    const result = compileViews(SHARED, { rows });
    expect(result.diagnostics).toEqual([]);
    const [overview, web, everything] = result.views;
    expect(overview!.settings.charts.map((chart) => chart.id)).toEqual([
      "Channel",
      "Revenue",
      "total",
    ]);
    // An override line replaces the chart's settings of the same name.
    expect(web!.settings.charts).toMatchObject([
      {
        id: "Channel",
        title: "Web only",
        filters: [{ type: "value", field: "Channel", values: ["Web"] }],
      },
      { id: "total" },
    ]);
    // A view that names no shared chart shows them all.
    expect(everything!.settings.charts).toHaveLength(3);
  });

  it("keeps shared charts out of a view whose own charts overlap", () => {
    // Overlapping charts are written with at= and no layout block.
    const start = compileViews(
      `view Stacked {
  hist @size Revenue at=0,0,6,4
  row @local Channel at=2,2,6,4
}

view North {
  row @region Channel title=Region
}

view South {
  row @region Channel title=Region
}`,
      { rows }
    );
    expect(start.diagnostics).toEqual([]);
    const { text } = exportViews(start.views, { rows, name: "Sales" });
    // Region is written once, above the views that share it.
    expect(text.match(/^row @region/gm)).toHaveLength(1);
    const rebuilt = compileViews(text, { rows });
    expect(rebuilt.diagnostics).toEqual([]);
    expect(
      rebuilt.views.map((view) =>
        view.settings.charts.map((chart) => [chart.id, chart.layout])
      )
    ).toEqual(
      start.views.map((view) =>
        view.settings.charts.map((chart) => [chart.id, chart.layout])
      )
    );
    expect(exportViews(rebuilt.views, { rows, name: "Sales" }).text).toBe(text);
  });

  it("writes charts several views share once, and each view's changes", () => {
    const start = compileViews(SHARED, { rows });
    const { text } = exportViews(start.views, { rows, name: "Sales" });
    expect(text.match(/^row Channel/gm)).toHaveLength(1);
    expect(text).toContain('  Channel select.Channel=Web title="Web only"');
    const rebuilt = compileViews(text, { rows });
    expect(rebuilt.diagnostics).toEqual([]);
    const strip = (settings: (typeof start.views)[number]["settings"]) => ({
      ...settings,
      metadata: { ...settings.metadata, createdAt: "", modifiedAt: "" },
    });
    expect(rebuilt.views.map((view) => strip(view.settings))).toEqual(
      start.views.map((view) => strip(view.settings))
    );
  });
});
