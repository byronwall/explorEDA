import { createRef } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExplorEdaProject } from "@/components/ExplorEdaProject";
import type { ExplorEdaHandle } from "@/components/ExplorEda";
import { compileDocument } from "@/lib/dsl/compile";
import { exportDocument } from "@/lib/dsl/export";
import {
  useDataLayer,
  type DataLayerState,
  type DatumObject,
} from "@/providers/DataLayerProvider";
import type { AnalysisView } from "@/types/AnalysisProject";
import { createShopFixture } from "@/test/fixtures/shopProject";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import { DEFAULT_CHART_SETTINGS } from "@/utils/defaultSettings";

function Probe({
  onState,
}: {
  onState: (state: DataLayerState<DatumObject>) => void;
}) {
  onState(useDataLayer((state) => state));
  return null;
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [
            {
              target,
              contentRect: { width: 1200 } as DOMRectReadOnly,
            } as ResizeObserverEntry,
          ],
          this as unknown as ResizeObserver
        );
      }
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

it("keeps a logical order selection through source reorder and removal", async () => {
  const { project, sources } = createShopFixture();
  const settings: SavedDataStructure = {
    charts: [
      {
        ...DEFAULT_CHART_SETTINGS,
        id: "selected-order",
        type: "metric-card",
        title: "Selected order amount",
        aggregation: "sum",
        measureField: "orders.amount",
        layout: { x: 0, y: 0, w: 12, h: 3 },
        filters: [{ type: "value", field: "__ID", values: [0] }],
      },
    ],
    calculations: [],
    colorScales: [],
    gridSettings: {
      columnCount: 12,
      rowHeight: 100,
      containerPadding: 10,
      showBackgroundMarkers: false,
    },
    metadata: {
      name: "Orders",
      version: 1,
      createdAt: "2026-10-05",
      modifiedAt: "2026-10-05",
    },
  };
  const view = {
    id: "orders",
    name: "Orders",
    queryId: "orders-by-customer",
    settings,
  };
  const ref = createRef<ExplorEdaHandle>();
  const props = { project, view, ref, onProjectChange: vi.fn() };
  const rendered = render(<ExplorEdaProject {...props} tables={sources} />);
  await waitFor(() => expect(screen.getByText("30")).toBeInTheDocument());
  const savedSettings = ref.current!.getSettings();
  const savedFilter = savedSettings.charts[0]!.filters[0]!;
  expect(savedFilter.type === "value" && savedFilter.values).toEqual([
    "orders:string:O1",
  ]);
  const savedView = { ...view, settings: savedSettings };
  const reordered = { ...sources, orders: [...sources.orders!].reverse() };
  rendered.rerender(
    <ExplorEdaProject {...props} view={savedView} tables={reordered} />
  );
  await waitFor(() => expect(screen.getByText("30")).toBeInTheDocument());
  const persistedSettings = ref.current!.getSettings();
  const filter = persistedSettings.charts[0]!.filters[0]!;
  expect(filter.type === "value" && filter.values).toEqual([
    "orders:string:O1",
  ]);
  const persistedView = { ...view, settings: persistedSettings };
  rendered.rerender(
    <ExplorEdaProject
      {...props}
      view={persistedView}
      tables={{
        ...reordered,
        orders: reordered.orders.filter((row) => row.orderId !== "O1"),
      }}
    />
  );
  await waitFor(() => expect(screen.getByText("No rows")).toBeInTheDocument());
  expect(
    await screen.findByText("1 selected row is not in this result.")
  ).toBeInTheDocument();

  // Saved while its row is gone, the selection finds the row once it's back.
  const missingView = { ...view, settings: ref.current!.getSettings() };
  rendered.rerender(
    <ExplorEdaProject {...props} view={missingView} tables={sources} />
  );
  await waitFor(() => expect(screen.getByText("30")).toBeInTheDocument());
  expect(ref.current!.getSettings().charts[0]!.filters).toEqual([savedFilter]);
});

it("keeps the rows of a row sequence brush in a saved view", async () => {
  const { project, sources } = createShopFixture();
  const { settings } = compileDocument("line @a x=__ID y=orders.amount", {
    rows: [{ "orders.amount": 1 }],
  });
  const view: AnalysisView = {
    id: "orders",
    name: "Orders",
    queryId: "orders-by-customer",
    settings,
  };
  let store!: DataLayerState<DatumObject>;
  const side = {
    id: "probe",
    label: "Probe",
    tooltip: "Probe",
    icon: null,
    open: true,
    onOpenChange: vi.fn(),
    children: <Probe onState={(state) => (store = state)} />,
  };
  const picked = () => {
    const ids = store.crossfilterWrapper.getFilteredRowIds();
    return store.data
      .filter((row) => ids.includes(row.__ID))
      .map((row) => row["orders.orderId"]);
  };
  let saved = view;
  const onStateChange = (next: SavedDataStructure) =>
    (saved = { ...view, settings: next });
  const props = {
    project,
    onStateChange,
    onProjectChange: vi.fn(),
    sidePanels: [side],
  };
  const rendered = render(
    <ExplorEdaProject {...props} view={view} tables={sources} />
  );
  await waitFor(() => expect(store?.data.length).toBeGreaterThan(2));
  const brush = { type: "range", field: "__ID", min: -0.2, max: 0.3 } as const;
  act(() => store.updateChart(store.charts[0]!.id, { filters: [brush] }));
  const before = picked();
  expect(before).toHaveLength(1);

  // The host passes the view back: the brush stays as it was drawn.
  rendered.rerender(
    <ExplorEdaProject {...props} view={saved} tables={sources} />
  );
  expect(store.charts[0]!.filters).toEqual([brush]);

  const reordered = { ...sources, orders: [...sources.orders!].reverse() };
  rendered.rerender(
    <ExplorEdaProject {...props} view={saved} tables={reordered} />
  );
  await waitFor(() =>
    expect(store.data.at(-1)!["orders.orderId"]).toBe(before[0])
  );
  expect(picked()).toEqual(before);

  // Text saves the rows too, so a view saved as a file keeps them.
  const { text } = exportDocument(saved.settings!, { rows: [] });
  const read = compileDocument(text, { rows: [{ "orders.amount": 1 }] });
  expect(read.diagnostics).toEqual([]);
  expect(text.match(/orders:string/g)).toHaveLength(1);
  rendered.rerender(
    <ExplorEdaProject
      {...props}
      view={{ ...view, id: "read", settings: read.settings }}
      tables={reordered}
    />
  );
  const last = store.data.length - 1;
  await waitFor(() =>
    expect(store.charts[0]!.filters).toEqual([
      { type: "range", field: "__ID", min: last - 0.5, max: last + 0.5 },
    ])
  );
  expect(picked()).toEqual(before);

  // A brush between two rows picks none, and still does once reopened.
  const between = structuredClone(view);
  const none = { type: "range", field: "__ID", min: 0.2, max: 0.8 } as const;
  between.settings!.charts[0]!.filters = [none];
  rendered.rerender(
    <ExplorEdaProject
      {...props}
      view={{ ...between, id: "between" }}
      tables={sources}
    />
  );
  await waitFor(() => expect(store.charts[0]!.filters).toEqual([none]));
  expect(picked()).toEqual([]);

  // An older view saved only positions, which may be other rows by now.
  const old = structuredClone(view);
  old.settings!.charts[0]!.filters = [brush];
  rendered.rerender(
    <ExplorEdaProject
      {...props}
      view={{ ...old, id: "old" }}
      tables={sources}
    />
  );
  await waitFor(() => expect(store.charts[0]!.filters).toEqual([]));
  expect(
    await screen.findByText(/row sequence selection was cleared/i)
  ).toBeInTheDocument();

  // So may one past the end of a file that has fewer rows now.
  const past = structuredClone(view);
  past.settings!.charts[0]!.filters = [{ ...brush, min: 98.5, max: 99.5 }];
  rendered.rerender(
    <ExplorEdaProject
      {...props}
      view={{ ...past, id: "past" }}
      tables={sources}
    />
  );
  await waitFor(() => expect(store.charts[0]!.filters).toEqual([]));
});

it("keeps a declared field name when saved settings format the field", async () => {
  const { project, sources } = createShopFixture();
  const settings: SavedDataStructure = {
    charts: [
      {
        ...DEFAULT_CHART_SETTINGS,
        id: "average-amount",
        type: "metric-card",
        title: "Average order",
        aggregation: "average",
        measureField: "orders.amount",
        layout: { x: 0, y: 0, w: 12, h: 3 },
      },
    ],
    calculations: [],
    colorScales: [],
    fieldSettings: { "orders.amount": { precision: 1 } },
    gridSettings: {
      columnCount: 12,
      rowHeight: 100,
      containerPadding: 10,
      showBackgroundMarkers: false,
    },
    metadata: {
      name: "Orders",
      version: 1,
      createdAt: "2026-10-05",
      modifiedAt: "2026-10-05",
    },
  };
  render(
    <ExplorEdaProject
      project={project}
      tables={sources}
      view={{
        id: "orders",
        name: "Orders",
        queryId: "orders-by-customer",
        settings,
      }}
      onProjectChange={vi.fn()}
    />
  );
  await waitFor(() =>
    expect(screen.getAllByText(/Average of Amount/).length).toBeGreaterThan(0)
  );
  expect(screen.queryByText(/orders\.amount/)).not.toBeInTheDocument();
});
