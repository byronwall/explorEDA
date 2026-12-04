import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { memoryProjectFiles } from "@/lib/project/files";
import { readProjectFolder } from "@/lib/project/folder";
import { analysisFileText } from "@/lib/project/writeFolder";
import type { AnalysisView } from "@/types/AnalysisProject";
import { ExplorEdaProject } from "../ExplorEdaProject";

const exampleDir = path.resolve(__dirname, "../../../examples/shop");

function exampleFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (directory: string, prefix: string) => {
    for (const name of readdirSync(directory)) {
      const full = path.join(directory, name);
      const relative = prefix ? `${prefix}/${name}` : name;
      if (statSync(full).isDirectory()) {
        walk(full, relative);
      } else {
        files[relative] = readFileSync(full, "utf8");
      }
    }
  };
  walk(exampleDir, "");
  return files;
}

const analysis = `eda query=order-lines
dashboard "Orders"
calc doubled = ["orders.amount"] * 2

view First {
  row customer.region title="By region"
  hist doubled title="Doubled sizes"
}

view Second {
  metric @count count title=Orders
  hist doubled title="Doubled sizes"
}
`;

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
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});

describe("starting a view's charts over", () => {
  it("saves a view with no charts and keeps the file's other definitions", async () => {
    const read = (text: string) =>
      readProjectFolder(
        memoryProjectFiles({ ...exampleFiles(), "orders.eda": text })
      );
    const folder = await read(analysis);
    const [first, second] = folder.analyses
      .find((item) => item.path === "orders.eda")!
      .result.views.map((view, index) => ({ ...view, id: `v${index}` })) as [
      AnalysisView,
      AnalysisView,
    ];
    // The orders alone have no customer region.
    const switched = { ...first, queryId: "orders" };
    const onProjectChange = vi.fn();
    render(
      <ExplorEdaProject
        project={folder.project}
        tables={folder.tables}
        view={switched}
        onProjectChange={onProjectChange}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Query" }));
    fireEvent.click(await screen.findByRole("button", { name: /charts over/ }));
    const reset: AnalysisView = onProjectChange.mock.lastCall![0].view;
    const text = analysisFileText(
      folder,
      "orders.eda",
      [reset, second].map((view) => ({ ...view, settings: view.settings! })),
      folder.project,
      "Orders"
    );
    const saved = (await read(text)).analyses.find(
      (item) => item.path === "orders.eda"
    )!.result.views;
    expect(
      saved.map((view) => view.settings.charts.map((chart) => chart.title))
    ).toEqual([[], ["Orders", "Doubled sizes"]]);
    expect(saved[1]!.settings.calculations).toEqual(
      second.settings!.calculations
    );
  });
});
