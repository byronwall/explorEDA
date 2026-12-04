import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { evaluateAnalysisQuery } from "@/lib/analysis/evaluateProject";
import type { AnalysisWorker } from "@/lib/analysis/useAnalysisEvaluation";
import { memoryProjectFiles } from "@/lib/project/files";
import { readProjectFolder } from "@/lib/project/folder";
import { analysisFileText } from "@/lib/project/writeFolder";
import type { AnalysisView } from "@/types/AnalysisProject";
import { ExplorEdaProject } from "../ExplorEdaProject";
import { startOverSettings } from "./settingsCompatibility";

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

  it("waits for the query that is running before it offers to", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const view: AnalysisView = {
      ...folder.analyses[0]!.result.views[0]!,
      id: "v",
      queryId: "orders",
    };
    // A worker that answers only when the test says so.
    let answer = () => {};
    const worker: AnalysisWorker = {
      onmessage: null,
      onerror: null,
      terminate() {},
      postMessage(request) {
        if (request.type !== "evaluate") return;
        answer = () =>
          worker.onmessage!({
            data: {
              type: "result",
              requestId: request.requestId,
              evaluation: evaluateAnalysisQuery(
                folder.project,
                folder.tables,
                request.queryId
              ),
            },
          } as MessageEvent);
      },
    };
    const show = (project = folder.project) => (
      <ExplorEdaProject
        project={project}
        tables={folder.tables}
        view={view}
        createWorker={() => worker}
        onProjectChange={() => {}}
      />
    );
    const { rerender } = render(show());
    act(() => answer());
    fireEvent.click(screen.getByRole("button", { name: "Query" }));
    const button = await screen.findByRole("button", { name: /charts over/ });
    expect(button).toBeEnabled();
    rerender(show({ ...folder.project }));
    expect(screen.getByRole("button", { name: /charts over/ })).toBeDisabled();
  });

  it("is not offered when the kept definitions would not restore", () => {
    const settings = {
      charts: [],
      calculations: [{ resultColumnName: "doubled", expression: "1 + 1" }],
      colorScales: [],
    } as unknown as Parameters<typeof startOverSettings>[0];
    const offered = (
      saved: typeof settings,
      rows: { __ID: number; [field: string]: number }[]
    ) => startOverSettings(saved, new Set(["doubled"]), rows) !== undefined;
    // A calculation named like a query field, then no rows to run it on.
    expect(offered(settings, [{ __ID: 0, doubled: 2 }])).toBe(false);
    expect(offered(settings, [])).toBe(false);
    // A rate whose denominator the query lacks.
    const rate = {
      ...settings,
      calculations: [],
      aggregates: [
        {
          id: "rate",
          name: "Rate",
          groupField: "doubled",
          measureField: "doubled",
          denominatorField: "missing",
          aggregation: "sum" as const,
        },
      ],
    };
    expect(offered(rate, [{ __ID: 0, doubled: 2 }])).toBe(false);
  });
});
