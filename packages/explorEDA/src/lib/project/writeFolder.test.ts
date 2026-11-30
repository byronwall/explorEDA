import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { memoryProjectFiles } from "./files";
import { readProjectFolder } from "./folder";
import { analysisFileText, projectFileText } from "./writeFolder";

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

beforeAll(() => {
  registerAllCharts();
});

describe("writing a project folder", () => {
  it("writes every file of the example back unchanged", async () => {
    const files = exampleFiles();
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(projectFileText(folder, folder.project)).toBe(
      files["exploreda.eda"]
    );
    for (const analysis of folder.analyses) {
      expect(
        analysisFileText(
          folder,
          analysis.path,
          analysis.result.views,
          folder.project,
          analysis.result.name
        )
      ).toBe(files[analysis.path]);
    }
  });

  it("changes one line when one chart's title changes", async () => {
    const files = exampleFiles();
    const folder = await readProjectFolder(memoryProjectFiles(files));
    const analysis = folder.analyses[0]!;
    const [overview, ...rest] = analysis.result.views;
    const charts = overview!.settings.charts.map((chart) =>
      chart.title === "Orders by region"
        ? { ...chart, title: "Orders per region" }
        : chart
    );
    const text = analysisFileText(
      folder,
      analysis.path,
      [{ ...overview!, settings: { ...overview!.settings, charts } }, ...rest],
      folder.project,
      analysis.result.name
    );
    const before = files[analysis.path]!.split("\n");
    const changed = text
      .split("\n")
      .filter((line, index) => line !== before[index]);
    expect(changed).toEqual([
      '  row customer.region title="Orders per region"',
    ]);
  });

  it("writes a view whose charts start over as one with no charts", async () => {
    // Three views share a calculation, and two of them share a chart.
    const analysis = `eda query=order-lines
dashboard "Orders"
calc doubled = ["orders.amount"] * 2

view First {
  hist doubled title="First sizes"
}

view Second {
  metric @count count title=Orders
  hist doubled title="Doubled sizes"
}

view Third {
  metric @count count title=Orders
}
`;
    const read = async (text: string) =>
      (
        await readProjectFolder(
          memoryProjectFiles({ ...exampleFiles(), "orders.eda": text })
        )
      ).analyses.find((item) => item.path === "orders.eda")!.result.views;
    const charts = (views: Awaited<ReturnType<typeof read>>) =>
      views.map((view) => view.settings.charts.map((chart) => chart.title));
    const folder = await readProjectFolder(
      memoryProjectFiles({ ...exampleFiles(), "orders.eda": analysis })
    );
    const [first, ...rest] = await read(analysis);
    expect(charts([first!, ...rest])).toEqual([
      ["First sizes"],
      ["Orders", "Doubled sizes"],
      ["Orders"],
    ]);
    // The file's shared definitions are written once, whatever each view
    // holds; the view whose charts start over holds none.
    const shared = { calculations: first!.settings.calculations };
    const reread = await read(
      analysisFileText(
        folder,
        "orders.eda",
        [{ ...first!, settings: undefined }, ...rest],
        folder.project,
        "Orders",
        shared
      )
    );
    expect(charts(reread)).toEqual([
      [],
      ["Orders", "Doubled sizes"],
      ["Orders"],
    ]);
    expect(reread[1]!.settings.calculations).toEqual(shared.calculations);
  });

  it("keeps every other view's charts when one view's query changes", async () => {
    const files = exampleFiles();
    const folder = await readProjectFolder(memoryProjectFiles(files));
    const analysis = folder.analyses.find(
      (item) => item.path === "orders.eda"
    )!;
    // Charts without a name get a new ID on each read.
    const charts = (views: typeof analysis.result.views) =>
      views.map((view) =>
        view.settings.charts.map(({ id: _id, ...chart }) => chart)
      );
    const write = (switched: typeof analysis.result.views) =>
      analysisFileText(
        folder,
        analysis.path,
        switched,
        folder.project,
        analysis.result.name
      );
    const read = async (text: string) =>
      (
        await readProjectFolder(
          memoryProjectFiles({ ...files, [analysis.path]: text })
        )
      ).analyses.find((item) => item.path === analysis.path)!.result.views;
    const [overview, aster] = analysis.result.views;
    // The first view switches: the other keeps its charts.
    const first = await read(
      write([{ ...overview!, queryId: "item-lines" }, aster!])
    );
    expect(charts(first).slice(1)).toEqual(charts([aster!]));
    // A later view switches: its charts stay in the file, so switching its
    // query back brings them back.
    const later = write([overview!, { ...aster!, queryId: "products" }]);
    expect(later).toContain(" query=products ");
    expect(
      charts(
        await read(
          later.replace(" query=products ", ` query=${aster!.queryId} `)
        )
      )
    ).toEqual(charts([overview!, aster!]));
  });

  it("keeps an analysis's own source in the short form it was written in", async () => {
    const text = `source @sales path=sales.csv
row sales.region title="By region"
`;
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "sales.csv": "order_id,region\nA1,West\n",
        "sales.eda": text,
      })
    );
    const analysis = folder.analyses[0]!;
    const written = analysisFileText(
      folder,
      analysis.path,
      analysis.result.views,
      folder.project,
      analysis.result.name
    );
    expect(written.startsWith("source @sales path=sales.csv\n\n")).toBe(true);
    expect(written).not.toContain("field ");
    const again = await readProjectFolder(
      memoryProjectFiles({
        "sales.csv": "order_id,region\nA1,West\n",
        "sales.eda": written,
      })
    );
    expect(again.problems).toEqual([]);
  });

  it("keeps an edit to a query made for one source", async () => {
    const data = "order_id,region\nA1,West\nA2,west\n";
    const starts: Record<string, string>[] = [
      // The project file declares the source.
      {
        "sales.csv": data,
        "exploreda.eda": "project @shop\n\nsource @sales path=sales.csv\n",
        "sales.eda": "row sales.region\n",
      },
      // Only the analysis declares it, and there is no project file yet.
      {
        "sales.csv": data,
        "sales.eda": "source @sales path=sales.csv\nrow sales.region\n",
      },
    ];
    for (const start of starts) {
      const files = memoryProjectFiles(start);
      const folder = await readProjectFolder(files);
      expect(folder.implicitQueries).toEqual(["sales"]);
      const projectPath = folder.projectPath ?? "exploreda.eda";
      // Unchanged, the query isn't written.
      expect(projectFileText(folder, folder.project)).not.toContain("query");

      const query = folder.project.queries[0]!;
      const project = {
        ...folder.project,
        queries: [
          {
            ...query,
            steps: [
              ...query.steps,
              {
                id: "upper",
                kind: "calculate" as const,
                inputStepId: query.outputStepId,
                fieldId: "region_group",
                label: "Region group",
                expression:
                  'if ["sales.region"] == "west" then "West" else ["sales.region"]',
              },
            ],
            outputStepId: "upper",
          },
        ],
      };
      await files.write(projectPath, projectFileText(folder, project));
      const analysis = folder.analyses[0]!;
      await files.write(
        analysis.path,
        analysisFileText(
          folder,
          analysis.path,
          analysis.result.views,
          project,
          analysis.result.name
        )
      );

      const again = await readProjectFolder(files);
      expect(again.problems).toEqual([]);
      expect(again.implicitQueries).toEqual([]);
      const saved = again.project.queries.find((item) => item.id === "sales");
      expect(saved?.steps.map((step) => step.kind)).toEqual([
        "source",
        "calculate",
      ]);
    }
  });
});
