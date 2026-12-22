import { memoryProjectFiles, readProjectFolder, sourceUsage } from "exploreda";
import { describe, expect, it } from "vitest";
import {
  exploreView,
  liveNotebook,
  notebookViews,
  ownQuery,
  savedName,
} from "./explore";
import { openView } from "./projectActions";

const SALES = "order_id,region,revenue\nA1,West,10\nA2,East,20\nA3,West,5\n";

describe("exploring a source", () => {
  it("starts a draft over when the source's undeclared key moves", async () => {
    const query = async (header: string) => {
      const folder = await readProjectFolder(
        memoryProjectFiles({
          "sales.csv": `${header},region\nA1,B1,West\nA2,B2,East\n`,
          "exploreda.eda": "source @sales path=sales.csv\n",
        })
      );
      return ownQuery(folder.project, "sales");
    };
    // Both columns can be the key, and the first one is.
    expect(await query("id,code")).not.toBe(await query("code,id"));
  });

  it("opens the field summary beside every row, and saves what was filtered", async () => {
    const files = memoryProjectFiles({
      "data/sales.csv": SALES,
      "exploreda.eda": "project @shop\n\nsource @sales path=data/sales.csv\n",
    });
    const folder = await readProjectFolder(files);
    const view = exploreView(folder.project, folder.tables, "sales")!;
    expect(view.queryId).toBe("sales");
    const [summary, rows] = view.settings!.charts;
    expect(summary!.type).toBe("summary");
    expect(rows!.type).toBe("data-table");
    // A table with no field list shows every field.
    expect(
      (rows as { columns: Array<{ field: string }> }).columns.map(
        (column) => column.field
      )
    ).toEqual(["sales.order_id", "sales.region", "sales.revenue"]);

    // A value clicked in the summary is a filter on the summary chart.
    const filtered = {
      ...view.settings!,
      charts: view.settings!.charts.map((chart) =>
        chart.type === "summary"
          ? {
              ...chart,
              filters: [
                {
                  type: "value" as const,
                  field: "sales.region",
                  values: ["West"],
                },
              ],
            }
          : chart
      ),
    };
    const path = await openView(files, folder, {
      view: { ...view, settings: filtered },
      name: "Sales",
      layout: "visible",
    });
    expect(path).toBe("sales.eda");
    const saved = await readProjectFolder(files);
    expect(saved.problems).toEqual([]);
    const [reopened] = saved.analyses.find((item) => item.path === path)!.result
      .views;
    expect(reopened!.queryId).toBe("sales");
    expect(reopened!.settings.charts.map((chart) => chart.type)).toEqual([
      "summary",
      "data-table",
    ]);
    expect(reopened!.settings.charts[0]!.filters).toEqual(
      filtered.charts[0]!.filters
    );
  });

  it("has nothing to open for a source the project doesn't have", async () => {
    const files = memoryProjectFiles({
      "data/sales.csv": SALES,
      "exploreda.eda": "project @shop\n\nsource @sales path=data/sales.csv\n",
    });
    const folder = await readProjectFolder(files);
    expect(
      exploreView(folder.project, folder.tables, "orders")
    ).toBeUndefined();
  });
});

describe("naming a saved source", () => {
  it("takes the source's name, or the next free number", () => {
    expect(savedName("Orders", ["Products"])).toBe("Orders");
    expect(savedName("Orders", ["Orders", "Orders 2"])).toBe("Orders 3");
  });
});

describe("edge cases of exploring", () => {
  const PROJECT =
    "project @shop\n\n# Sales from the till.\nsource @sales path=data/sales.csv {\n  field order_id string\n  field region string\n}\n";

  it("lists an empty source's declared fields in its rows table", async () => {
    const files = memoryProjectFiles({
      "data/sales.csv": "order_id,region\n",
      "exploreda.eda": PROJECT,
    });
    const folder = await readProjectFolder(files);
    const view = exploreView(folder.project, folder.tables, "sales")!;
    const rows = view.settings!.charts.find(
      (chart) => chart.type === "data-table"
    ) as { columns: Array<{ field: string }> } | undefined;
    expect(rows?.columns.map((column) => column.field)).toEqual([
      "sales.order_id",
      "sales.region",
    ]);
  });

  it("saves only the new analysis, leaving hand-written project text be", async () => {
    const files = memoryProjectFiles({
      "data/sales.csv": SALES,
      "exploreda.eda": PROJECT,
    });
    const folder = await readProjectFolder(files);
    const view = exploreView(folder.project, folder.tables, "sales")!;
    await openView(files, folder, {
      view,
      name: "Sales",
      context: folder.project,
      layout: "visible",
    });
    expect(files.snapshot()["exploreda.eda"]).toBe(PROJECT);
    expect(files.snapshot()["sales.eda"]).toMatch(/^eda query=sales\n/);
  });
});

describe("a notebook in Used by", () => {
  const PROJECT = `project @shop
source @orders key=id path=data/orders.csv
source @catalog key=sku path=data/catalog.csv
`;
  const ORDERS = "id,amount\n1,10\n";
  const CATALOG = "sku,price\nA,3\nB,4\n";
  const notebook = (...lines: string[]) =>
    ["# Notes", "", "```eda", ...lines, "```", ""].join("\n");

  async function open(text: string) {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda": PROJECT,
        "data/orders.csv": ORDERS,
        "data/catalog.csv": CATALOG,
        "notes.eda.md": text,
      })
    );
    const item = folder.notebooks[0]!;
    const read = (next: string, project = folder.project) =>
      liveNotebook(item, next, {
        folder,
        project,
      });
    const usedBy = (next: string) =>
      sourceUsage(
        folder.project,
        folder.tables,
        notebookViews(item.path, read(next))
      );
    return { folder, item, read, usedBy };
  }

  it("leaves out a notebook once its only chart of a source is gone", async () => {
    const charted = notebook("eda query=orders", "metric count @orders");
    const { usedBy } = await open(charted);
    expect([...usedBy(charted).keys()]).toEqual(["orders"]);
    const commented = notebook("eda query=orders", "# metric count @orders");
    expect([...usedBy(commented).keys()]).toEqual([]);
  });

  it("reads an untouched notebook once per project", async () => {
    const text = notebook("eda query=orders", "metric count @orders");
    const { folder, item } = await open(text);
    // An edit to the project: the folder's own read no longer holds.
    const project = { ...folder.project };
    const read = () => liveNotebook(item, text, { folder, project });
    expect(read()).toBe(read());
  });

  it("draws and counts the query its text names now", async () => {
    const loaded = notebook("eda query=orders", "metric count @rows");
    const { item, read, usedBy } = await open(loaded);
    const edited = notebook("eda query=catalog", "metric count @rows");
    // Catalog has two rows, from its CSV.
    expect(read(edited).rows).toHaveLength(
      CATALOG.trim().split("\n").length - 1
    );
    expect([...usedBy(edited).keys()]).toEqual(["catalog"]);
    // Text that keeps the query keeps the rows the notebook drew.
    const retitled = loaded.replace("# Notes", "# Order notes");
    expect(read(retitled).rows).toBe(item.result.rows);
  });

  it("reads edited text as a new folder read does", async () => {
    const loaded = notebook("eda query=catalog", "metric count @rows");
    const { read } = await open(loaded);
    for (const text of [
      notebook("metric count @rows"),
      notebook("eda query=catalgo", "metric count @rows"),
      notebook("eda query=orders", "metric count @rows"),
    ]) {
      const fresh = (await open(text)).item.result;
      const { queryId, rows, queryProblems } = read(text);
      expect({ queryId, rows, queryProblems }).toEqual({
        queryId: fresh.queryId,
        rows: fresh.rows,
        queryProblems: fresh.queryProblems,
      });
    }
    expect(
      read(notebook("eda query=catalgo", "metric count @rows")).queryProblems
    ).toEqual([
      expect.objectContaining({
        message: "No query is named catalgo.",
        line: 4,
      }),
    ]);
  });

  it("draws a query as the project defines it now", async () => {
    const text = notebook("eda query=catalog", "metric count @rows");
    const { folder, read } = await open(text);
    const project = {
      ...folder.project,
      queries: folder.project.queries.map((query) =>
        query.id === "catalog"
          ? {
              ...query,
              steps: [
                ...query.steps,
                {
                  id: "dear",
                  kind: "filter" as const,
                  inputStepId: query.outputStepId,
                  fieldId: "catalog.price",
                  operator: "gt" as const,
                  value: 3,
                },
              ],
              outputStepId: "dear",
            }
          : query
      ),
    };
    expect(read(text, project).rows).toHaveLength(1);
    // The same project keeps the same rows while the text changes.
    expect(read(text + "\nMore.\n", project).rows).toBe(
      read(text, project).rows
    );
  });

  it("counts a finding only when it compiles", async () => {
    const works = notebook("eda query=orders", "finding @n count");
    const { usedBy } = await open(works);
    expect([...usedBy(works).keys()]).toEqual(["orders"]);
    expect([
      ...usedBy(
        notebook("eda query=orders", "finding @n count chart=@gone")
      ).keys(),
    ]).toEqual([]);
  });
});
