import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, expect, it, vi } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { ChartSettingsContent } from "@/components/ChartSettingsContent";
import { DataLayerProvider } from "@/providers/DataLayerProvider";
import { CalendarSettingsPanel } from "./CalendarSettingsPanel";
import { calendarDefinition, type CalendarSettings } from "./definition";

beforeAll(() => {
  registerAllCharts();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Element.prototype.scrollIntoView = () => {};
});

it("offers only date columns in the Date list", () => {
  const chart: CalendarSettings = {
    ...calendarDefinition.createDefaultSettings(
      { x: 0, y: 0, w: 12, h: 4 },
      "when"
    ),
    id: "cal",
  };
  render(
    <DataLayerProvider
      charts={[chart]}
      data={[
        { age: 10, price: 3.5, when: "2024-01-01" },
        { age: 30, price: 4, when: "2024-02-01" },
      ]}
    >
      <CalendarSettingsPanel settings={chart} onSettingsChange={() => {}} />
    </DataLayerProvider>
  );
  fireEvent.click(screen.getByRole("combobox", { name: "Date field" }));
  const options = within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);
  expect(options.some((text) => text?.includes("when"))).toBe(true);
  expect(options.some((text) => text?.includes("age"))).toBe(false);
  expect(options.some((text) => text?.includes("price"))).toBe(false);
});

it("calls a date range inverted only when its bounds cross", () => {
  const alerts = (min: string, max: string) => {
    const chart: CalendarSettings = {
      ...calendarDefinition.createDefaultSettings(
        { x: 0, y: 0, w: 12, h: 4 },
        "when"
      ),
      id: "cal",
      filters: [{ type: "date-range", field: "when", min, max }],
    };
    const view = render(
      <DataLayerProvider charts={[chart]} data={[{ when: "2024-06-20" }]}>
        <ChartSettingsContent settings={chart} />
      </DataLayerProvider>
    );
    const count = screen.queryAllByRole("alert").length;
    view.unmount();
    return count;
  };
  expect(alerts("2024-06-15", "2024-06")).toBe(0);
  expect(alerts("2024-07", "2024-06")).toBe(1);
});
