import { useState } from "react";
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { beforeAll, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { DataLayerProvider } from "@/providers/DataLayerProvider";
import { PlotChartPanel } from "@/components/PlotChartPanel";
import { DataTable } from "../DataTable";
import { dataTableDefinition } from "../definition";

const rows = [
  { __ID: 1, phase: "Baseline" },
  { __ID: 2, phase: "Release" },
];

function TableWithHeader() {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [settings, setSettings] = useState(() => ({
    ...dataTableDefinition.createDefaultSettings({ x: 0, y: 0, w: 6, h: 6 }),
    columns: [{ id: "phase", field: "phase" }],
  }));
  return (
    <>
      <header ref={setTarget} aria-label="Table tools" />
      <DataTable
        settings={settings}
        rows={rows}
        toolbarTarget={target}
        width={400}
        height={300}
        onSettingsChange={(next) =>
          setSettings((current) => ({ ...current, ...next }))
        }
      />
    </>
  );
}

beforeAll(registerAllCharts);

it("keeps default columns compact and leaves spare width empty", () => {
  render(
    <DataLayerProvider data={rows}>
      <TableWithHeader />
    </DataLayerProvider>
  );
  // The chart is 400px wide, but the one column needs only its name and the
  // header's two buttons.
  expect(screen.getByRole("table")).toHaveStyle({ width: "117px" });
  expect(screen.getByRole("table").querySelector("col")?.style.width).toBe(
    "117px"
  );
});

it("widens a default column to fit its longest value", () => {
  const long = [
    { __ID: 1, phase: "Baseline" },
    { __ID: 2, phase: "Release candidate with notes" },
  ];
  function LongTable() {
    const settings = {
      ...dataTableDefinition.createDefaultSettings({ x: 0, y: 0, w: 6, h: 6 }),
      columns: [{ id: "phase", field: "phase" }],
    };
    return (
      <DataTable settings={settings} rows={long} width={800} height={300} />
    );
  }
  render(
    <DataLayerProvider data={long}>
      <LongTable />
    </DataLayerProvider>
  );
  const width = parseFloat(screen.getByRole("table").style.width);
  expect(width).toBeGreaterThan(88);
  expect(width).toBeLessThan(800);
});

it("searches and clears rows from the header without adding a table toolbar row", () => {
  render(
    <DataLayerProvider data={rows}>
      <TableWithHeader />
    </DataLayerProvider>
  );
  const tools = screen.getByRole("banner", { name: "Table tools" });
  fireEvent.click(within(tools).getByRole("button", { name: "Search rows" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search table" }), {
    target: { value: "Release" },
  });
  expect(within(tools).getByText("1 row")).toBeInTheDocument();
  expect(
    screen.queryByRole("cell", { name: "Baseline" })
  ).not.toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "Release" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear table search" }));
  expect(screen.getByRole("cell", { name: "Baseline" })).toBeInTheDocument();
  expect(within(tools).getByText("2 rows")).toBeInTheDocument();
  expect(screen.getAllByRole("row")).toHaveLength(3);
});

it("closes table search with Escape without closing the details view", async () => {
  const settings = {
    ...dataTableDefinition.createDefaultSettings({ x: 0, y: 0, w: 6, h: 6 }),
    title: "Observations",
    columns: [{ id: "phase", field: "phase" }],
  };
  render(
    <DataLayerProvider data={rows}>
      <PlotChartPanel
        settings={settings}
        width={500}
        height={400}
        onDelete={() => {}}
        onDuplicate={() => {}}
      />
    </DataLayerProvider>
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Open details for Observations" })
  );
  fireEvent.click(screen.getByRole("button", { name: "Search rows" }));
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Search table" }), {
    key: "Escape",
  });
  await waitFor(() =>
    expect(
      screen.queryByRole("textbox", { name: "Search table" })
    ).not.toBeInTheDocument()
  );
  expect(
    screen.getByRole("button", { name: "Close details for Observations" })
  ).toBeInTheDocument();
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Close details for Observations" }),
    { key: "Escape" }
  );
  expect(
    await screen.findByRole("button", { name: "Open details for Observations" })
  ).toBeInTheDocument();
});
