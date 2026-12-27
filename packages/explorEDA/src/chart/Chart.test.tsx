import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// jsdom has no WebGL; the 3D scatter draws through a stand-in renderer.
vi.mock("three", async (importOriginal) => {
  const three = await importOriginal<typeof import("three")>();
  class WebGLRenderer {
    domElement = document.createElement("canvas");
    setSize() {}
    setPixelRatio() {}
    setClearColor() {}
    render() {}
    dispose() {}
    forceContextLoss() {}
  }
  return { ...three, WebGLRenderer };
});
// Counts how often a chart's data layer profiles its rows: once per rebuild.
vi.mock("@/lib/fieldProfiles", async (importOriginal) => {
  const profiles = await importOriginal<typeof import("@/lib/fieldProfiles")>();
  return {
    ...profiles,
    buildFieldProfiles: vi.fn(profiles.buildFieldProfiles),
  };
});
import { chartRegistry } from "@/charts/registry";
import { Chart } from "./index";
import { SAMPLE_CONFIGS as CONFIGS, SAMPLE_ROWS as ROWS } from "./samples";
import {
  textToSavedData,
  toChartSettings,
  toSavedData,
  type ChartConfig,
} from "./config";
import {
  DataLayerProvider,
  useDataLayer,
  useDataLayerSnapshot,
} from "@/providers/DataLayerProvider";
import type { ChartSettings } from "@/types/ChartTypes";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { buildFieldProfiles } from "@/lib/fieldProfiles";
import { settingsFieldUsage } from "@/components/project/settingsCompatibility";

// These tests draw charts; loading types on demand has its own test.
registerAllCharts();

// jsdom has no 2D canvas either; canvas charts skip their drawing.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext;

/** Configs that name a field in each place a chart reads one. */
const FIELD_CONFIGS: Record<string, ChartConfig | string> = {
  "bar series, local filter, facet": {
    type: "bar",
    field: "Region",
    seriesField: "Product",
    localFilters: [{ type: "value", field: "Event", values: ["visit"] }],
    facet: { enabled: true, type: "wrap", rowVariable: "User", columnCount: 3 },
  },
  "bar grouped sum": "group @u sum(Units) by=Region\nbar Region group=u",
  "row grouped average":
    "group @p average(Price) by=Product\nrow Product group=p",
  "line with a color split": {
    type: "line",
    xField: "Date",
    seriesField: ["Units"],
    colorField: "Region",
  },
  "donut sum": {
    type: "donut",
    field: "Region",
    aggregation: "sum",
    measureField: "Units",
  },
  "metric sum with trend": {
    type: "metric-card",
    aggregation: "sum",
    measureField: "Units",
    trendField: "Date",
  },
  "waterfall states": {
    type: "waterfall",
    field: "Region",
    aggregation: "sum",
    measureField: "Units",
    states: [
      {
        label: "Lamp",
        filters: [{ type: "value", field: "Product", values: ["Lamp"] }],
      },
      {
        label: "Desk",
        filters: [{ type: "value", field: "Product", values: ["Desk"] }],
      },
    ],
  },
  "scatter labels, paths, notes": {
    type: "scatter",
    xField: "Price",
    yField: "Rating",
    colorField: "Region",
    sizeField: "Units",
    labelField: "User",
    connect: { orderField: "Date", groupField: "Product" },
    annotations: [
      {
        id: "n1",
        type: "callout",
        text: "First",
        attach: {
          kind: "record",
          keyFields: ["End", "Event"],
          key: ["2026-01-28", "visit"],
        },
        offset: { dx: 0, dy: 0 },
      },
      {
        id: "n2",
        type: "interval",
        lowerField: "Lat",
        upperField: "Lon",
        meaning: "range",
      },
    ],
  },
  "line time series": {
    type: "line",
    xField: "Date",
    time: { aggregation: "sum", measureField: "Units", splitField: "Region" },
  },
  "heatmap measure": {
    type: "heatmap",
    field: "Region",
    columnField: "Product",
    measureField: "Units",
  },
  "timeline color": {
    type: "timeline",
    field: "Product",
    startField: "Date",
    endField: "End",
    colorField: "Region",
  },
};

describe("Chart", () => {
  it("has a smoke config for every registered chart type", () => {
    expect(Object.keys(CONFIGS).sort()).toEqual(
      chartRegistry
        .getAll()
        .map((definition) => definition.type)
        .sort()
    );
  });

  it.each(Object.entries(CONFIGS))(
    "draws %s from rows and a config",
    (_, config) => {
      const { container } = render(
        <Chart data={ROWS} config={config} width={480} height={320} />
      );
      const root = container.querySelector(".eda-standalone");
      expect(root).not.toBeNull();
      expect(
        root!.querySelector("svg, canvas, table, [role='grid']") ??
          root!.textContent?.trim()
      ).toBeTruthy();
    }
  );

  it("draws category colors for a dark host", () => {
    const config = {
      type: "bar",
      field: "Region",
      colorField: "Region",
    } as const;
    const fills = (container: HTMLElement) =>
      [...container.querySelectorAll<SVGElement>("rect[data-plan-id]")]
        .map((rect) => rect.getAttribute("fill") || rect.style.fill)
        .sort()
        .join(" ");
    const light = render(
      <Chart data={ROWS} config={config} width={400} height={300} />
    );
    const dark = render(
      <div className="dark">
        <Chart data={ROWS} config={config} width={400} height={300} />
      </div>
    );
    expect(fills(light.container)).not.toBe("");
    expect(fills(dark.container)).not.toBe(fills(light.container));
  });

  it("fills its parent when no size is given", () => {
    const sized = class {
      constructor(private report: ResizeObserverCallback) {}
      observe(element: Element) {
        const contentRect = { width: 420, height: 260 } as DOMRectReadOnly;
        this.report(
          [{ target: element, contentRect } as ResizeObserverEntry],
          this as unknown as ResizeObserver
        );
      }
      unobserve() {}
      disconnect() {}
    };
    const original = globalThis.ResizeObserver;
    globalThis.ResizeObserver = sized as unknown as typeof ResizeObserver;
    try {
      const { container } = render(
        <Chart data={ROWS} config={{ type: "bar", field: "Region" }} />
      );
      const svg = container.querySelector(".eda-standalone svg");
      expect(svg?.getAttribute("width")).toBe("420");
    } finally {
      globalThis.ResizeObserver = original;
    }
  });

  it("shows the config title, a field-based name, or nothing", () => {
    const { container, rerender } = render(
      <Chart
        data={ROWS}
        config={{ type: "bar", field: "Region" }}
        width={300}
        height={200}
      />
    );
    expect(container.querySelector(".eda-standalone-title")?.textContent).toBe(
      "Bar Chart"
    );
    rerender(
      <Chart
        data={ROWS}
        config={{ type: "bar", field: "Region", title: "Sales" }}
        width={300}
        height={200}
      />
    );
    expect(container.querySelector(".eda-standalone-title")?.textContent).toBe(
      "Sales"
    );
    rerender(
      <Chart
        data={ROWS}
        config={{ type: "bar", field: "Region" }}
        title={false}
        width={300}
        height={200}
      />
    );
    expect(container.querySelector(".eda-standalone-title")).toBeNull();
  });

  it("rebuilds its data only when the config or the rows change", () => {
    const profiles = vi.mocked(buildFieldProfiles);
    const draw = (config: ChartConfig, data: typeof ROWS) => (
      <Chart data={data} config={config} width={300} height={200} />
    );
    const bars = () =>
      [...document.querySelectorAll("rect[data-plan-id][aria-label]")]
        .map((rect) => rect.getAttribute("aria-label")!.split(":")[0])
        .sort();
    const { rerender } = render(draw({ type: "bar", field: "Region" }, ROWS));
    const regions = bars();
    profiles.mockClear();

    // A parent re-render: an equal inline literal and a new array of the
    // same rows.
    rerender(draw({ field: "Region", type: "bar" }, [...ROWS]));
    expect(profiles).not.toHaveBeenCalled();

    rerender(draw({ type: "bar", field: "Product" }, [...ROWS]));
    expect(bars()).not.toEqual(regions);
    expect(bars()).toEqual(
      [...new Set(ROWS.map((row) => String(row.Product)))].sort()
    );

    profiles.mockClear();
    const replaced = [...ROWS.slice(0, -1), { ...ROWS.at(-1)! }];
    rerender(draw({ type: "bar", field: "Product" }, replaced));
    expect(profiles).toHaveBeenCalled();
  });

  // A host that passes `fields` keeps only those columns plus the ones the
  // settings read. Offering none must still draw the same chart.
  const columns = new Set(Object.keys(ROWS[0]!));
  const all = Object.entries({ ...CONFIGS, ...FIELD_CONFIGS });
  /** Each column a setting names, as `key: value`, at any depth. */
  const named = (value: unknown, key = ""): string[] =>
    Array.isArray(value)
      ? value.flatMap((item) => named(item, key))
      : value && typeof value === "object"
        ? Object.entries(value).flatMap(([k, v]) => named(v, k))
        : typeof value === "string" && columns.has(value) && key !== "label"
          ? [value]
          : [];

  it.each(all)("%s keeps every column its settings name", (_, config) => {
    const saved =
      typeof config === "string"
        ? textToSavedData(config, ROWS, "c1").savedData
        : toSavedData(config, "c1");
    const kept = new Set(
      settingsFieldUsage(saved).uses.map((use) => use.field)
    );
    expect(named(saved).filter((field) => !kept.has(field))).toEqual([]);
  });

  // A summary lists the offered fields, so it is left out.
  const drawn = all.filter(([name]) => name !== "summary");
  it.each(drawn)("%s draws the same when `fields` offers none", (_, config) => {
    const draw = (fields?: string[]) => {
      const { container, unmount } = render(
        <Chart
          data={ROWS}
          config={config}
          fields={fields}
          width={480}
          height={320}
        />
      );
      // React's ids count up across renders.
      const html = container.innerHTML
        .replace(/[«:]r[0-9a-v]+[»:]/g, "id")
        .replace(/\br[0-9a-v]+(?=-)/g, "id");
      unmount();
      return html;
    };
    expect(draw([])).toBe(draw());
  });

  it("drops the filters a chart writes, but keeps other edits", () => {
    const chart = toChartSettings({ type: "bar", field: "Region" }, "c1");
    let api:
      | {
          update: (u: Partial<ChartSettings>) => void;
          read: () => ChartSettings;
        }
      | undefined;
    function Probe() {
      const updateChart = useDataLayer((state) => state.updateChart);
      const getState = useDataLayerSnapshot();
      api = {
        update: (u) => updateChart("c1", u),
        read: () => getState().charts[0] as ChartSettings,
      };
      return null;
    }
    render(
      <DataLayerProvider data={ROWS} charts={[chart]} selections={false}>
        <Probe />
      </DataLayerProvider>
    );
    act(() =>
      api!.update({
        filters: [{ type: "value", field: "Region", values: ["West"] }],
      })
    );
    expect(api!.read().filters).toEqual([]);
    act(() => api!.update({ title: "Kept" }));
    expect(api!.read().title).toBe("Kept");
  });
});

const SAMPLE_3D = CONFIGS["3d-scatter"]!;

// A config may give a settings record in part; the rest takes its defaults.
describe("Chart with a partly filled settings record", () => {
  const draw = (config: ChartConfig) =>
    render(<Chart data={ROWS} config={config} width={480} height={320} />)
      .container;

  it("counts rows per week from time: { interval: 'week' }", () => {
    const text = draw({
      type: "line",
      xField: "Date",
      seriesField: [],
      time: { interval: "week" },
    }).textContent;
    expect(text).toContain("Rows by week");
    expect(text).not.toContain("undefined");
  });

  it("draws a fit from regression: {}", () => {
    const container = draw({
      type: "scatter",
      xField: "Price",
      yField: "Rating",
      regression: {},
    });
    expect(container.textContent).not.toContain("can't draw");
    expect(container.querySelector(".eda-fit-label")).not.toBeNull();
  });

  it("keeps the default line width and opacity beside a lineColor", () => {
    const container = draw({
      type: "line",
      xField: "Price",
      seriesField: ["Units"],
      seriesSettings: { Units: { lineColor: "#ff0000" } },
    });
    const line = container.querySelector('path[stroke="#ff0000"]');
    expect(line?.getAttribute("stroke-width")).toBe("2");
    expect(line?.getAttribute("stroke-opacity")).toBe("1");
  });
});

describe("Chart on a config or page that used to break it", () => {
  it("draws true and false once each, however the rows write them", () => {
    const flags = ["true", "false", "TRUE", "False", null, true];
    const { container } = render(
      <Chart
        data={flags.map((Paid) => ({ Paid }))}
        config={{ type: "row", field: "Paid" }}
        width={480}
        height={320}
      />
    );
    expect(
      [...container.querySelectorAll("[aria-label]")]
        .map((item) => item.getAttribute("aria-label")!)
        .filter((label) => /: \d+ rows?$/.test(label))
        .sort()
    ).toEqual(["(missing): 1 rows", "false: 2 rows", "true: 3 rows"]);
  });

  it("finds true and false text for a filter in dashboard text", () => {
    const flags = ["true", "false", "TRUE"];
    for (const value of ["true", "TRUE"]) {
      const { container, unmount } = render(
        <Chart
          data={flags.map((Paid) => ({ Paid, Region: "East" }))}
          config={`row Region where.Paid=${value}`}
          width={480}
          height={320}
        />
      );
      expect(container.querySelector('[aria-label="East: 2 rows"]')).not.toBe(
        null
      );
      unmount();
    }
  });

  it("asks for stages when a sankey has none", () => {
    const { container } = render(
      <Chart data={ROWS} config={{ type: "sankey" }} width={480} height={320} />
    );
    expect(container.textContent).toContain(
      "Choose at least two category fields for the stages"
    );
  });

  it("offers no new charts from a summary, which has no workspace", () => {
    const { container } = render(
      <Chart
        data={ROWS}
        config={{ type: "summary" }}
        width={480}
        height={320}
      />
    );
    expect(container.textContent).toContain("Price");
    expect(
      container.querySelector('[aria-label^="Create bar chart"]')
    ).toBeNull();
  });

  it("says why a 3D chart is blank after the browser drops its context", () => {
    const { container } = render(
      <Chart data={ROWS} config={SAMPLE_3D} width={480} height={320} />
    );
    const canvas = container.querySelector("canvas")!;
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost"));
    });
    expect(container.textContent).toContain("too many open");
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    expect(container.textContent).not.toContain("too many open");
  });
});
