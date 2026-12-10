import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createRef } from "react";
import { act, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { evaluateAnalysisQuery } from "@/lib/analysis/evaluateProject";
import type { AnalysisWorker } from "@/lib/analysis/useAnalysisEvaluation";
import {
  exportAnalysisText,
  readAnalysisText,
} from "@/lib/project/analysisText";
import { memoryProjectFiles } from "@/lib/project/files";
import { readProjectFolder } from "@/lib/project/folder";
import type { AnalysisView } from "@/types/AnalysisProject";
import {
  ExplorEdaProject,
  type ExplorEdaProjectHandle,
} from "../ExplorEdaProject";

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

const spring = `eda query=customer-orders
dashboard "orders"

calc doubled = ["orders.amount"] * 2

view Aster bind.customer=C01 bind.from=2025-03-01 bind.until=2025-05-31 {
  metric @revenue sum(orders.amount) title=Revenue
  hist doubled title="Doubled order size"
  row orders.channel title="By channel"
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

describe("a view of a query result", () => {
  it("keeps its calculations and charts when the query returns no rows", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const context = {
      project: folder.project,
      tables: folder.tables,
      name: "orders",
    };
    const [read] = readAnalysisText(spring, context).views;
    // Aster ordered nothing in 1999.
    const view: AnalysisView = {
      ...read!,
      id: "v",
      bindings: { customer: "C01", from: "1999-03-01", until: "1999-05-31" },
    };
    const handle = createRef<ExplorEdaProjectHandle>();
    render(
      <ExplorEdaProject
        ref={handle}
        project={folder.project}
        tables={folder.tables}
        view={view}
        onProjectChange={() => {}}
      />
    );
    // The page shows the view, with every chart and its calculation.
    expect(screen.getByText("One customer's orders")).toBeTruthy();
    const shown = handle.current!.getSettings();
    expect(shown.charts.map((chart) => chart.title)).toEqual([
      "Revenue",
      "Doubled order size",
      "By channel",
    ]);
    // The page and the file agree: what the page would save is what the
    // file reader builds from the same text.
    const live = exportAnalysisText(
      [{ ...view, settings: shown }],
      context
    ).text;
    expect(live).toContain('calc doubled = ["orders.amount"] * 2');
    const fromFile = readAnalysisText(live, context);
    expect(fromFile.diagnostics).toEqual([]);
    expect(exportAnalysisText(fromFile.views, context).text).toBe(live);
  });

  it("reports the inputs its charts show while a changed input still runs", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const [read] = readAnalysisText(spring, {
      project: folder.project,
      tables: folder.tables,
    }).views;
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
                request.queryId,
                request.bindings
              ),
            },
          } as MessageEvent);
      },
    };
    const handle = createRef<ExplorEdaProjectHandle>();
    const show = (bindings: AnalysisView["bindings"]) => (
      <ExplorEdaProject
        ref={handle}
        project={folder.project}
        tables={folder.tables}
        view={{ ...read!, id: "v", bindings }}
        createWorker={() => worker}
        onProjectChange={() => {}}
      />
    );
    const springInputs = read!.bindings;
    const summerInputs = { ...springInputs, until: "2025-08-31" };
    const { rerender } = render(show(springInputs));
    act(() => answer());
    expect(handle.current!.getShown!().bindings).toEqual(springInputs);
    // The input changes; the charts still show spring until the query ends.
    rerender(show(summerInputs));
    expect(handle.current!.getShown!().bindings).toEqual(springInputs);
    act(() => answer());
    expect(handle.current!.getShown!().bindings).toEqual(summerInputs);
  });
});
