import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { memoryProjectFiles, readProjectFolder } from "@/lib/project";
import { condenseProject } from "./schemaCompact";
import { projectSchemaGraph } from "./schemaGraph";
import { sourceUsage } from "./sourceUsage";

const SHOP = join(__dirname, "../../../examples/shop");

beforeAll(() => registerAllCharts());

async function shopFiles() {
  const files: Record<string, string> = {};
  for (const name of ["exploreda.eda", "orders.eda", "products.eda"]) {
    files[name] = readFileSync(join(SHOP, name), "utf8");
  }
  for (const name of readdirSync(join(SHOP, "data"))) {
    files[`data/${name}`] = readFileSync(join(SHOP, "data", name), "utf8");
  }
  return files;
}

async function usageOf(files: Record<string, string>) {
  const folder = await readProjectFolder(memoryProjectFiles(files));
  expect(folder.problems).toEqual([]);
  const views = folder.analyses.flatMap((analysis) =>
    analysis.result.views.map((view, index) => ({
      id: `${analysis.path}#${index}`,
      name: view.name,
      queryId: view.queryId,
      settings: view.settings,
    }))
  );
  return sourceUsage(folder.project, folder.tables, views);
}

it("lists the views that read each source their queries read", async () => {
  const usage = await usageOf(await shopFiles());
  // Overview's query reads orders and looks up their customers; "Aster in
  // spring" reads orders alone. Products' query reads items and looks up
  // their orders, products, and the orders' customers.
  expect(usage.get("orders")).toEqual([
    "orders.eda#0",
    "orders.eda#1",
    "products.eda#0",
  ]);
  expect(usage.get("customers")).toEqual(["orders.eda#0", "products.eda#0"]);
  expect(usage.get("items")).toEqual(["products.eda#0"]);
  expect(usage.get("products")).toEqual(["products.eda#0"]);
});

it("counts a view that names no field, such as a row count", async () => {
  const files = await shopFiles();
  files["count.eda"] =
    'eda query=order-lines\ndashboard "Count"\nmetric @count count title=Orders\n';
  const usage = await usageOf(files);
  expect(usage.get("orders")).toContain("count.eda#0");
  expect(usage.get("customers")).toContain("count.eda#0");
  expect(usage.get("items") ?? []).not.toContain("count.eda#0");
});

it("counts a source appended to another", async () => {
  const files = await shopFiles();
  files["data/more-orders.csv"] =
    "orderId,customerId,channel,orderedAt,amount\nO900,C01,Mail,2025-03-01,99\n";
  files["exploreda.eda"] +=
    '\nsource @more-orders path=data/more-orders.csv\n\nquery @all-orders "All orders" glyph=◇ {\n  source orders\n  append more-orders field=origin\n}\n';
  files["all.eda"] =
    'eda query=all-orders\ndashboard "All"\nrow orders.channel title=Channel\n';
  const usage = await usageOf(files);
  expect(usage.get("orders")).toContain("all.eda#0");
  expect(usage.get("more-orders")).toContain("all.eda#0");
});

/** The fields the diagram marks as read by a view, such as `web.customer`. */
async function usedFields(files: Record<string, string>) {
  const folder = await readProjectFolder(memoryProjectFiles(files));
  expect(folder.problems).toEqual([]);
  const views = [
    ...folder.analyses.flatMap(({ path, result }) =>
      result.views.map((view) => ({ ...view, id: path }))
    ),
    ...folder.notebooks.map(({ path, result }) => ({
      id: path,
      name: path,
      queryId: result.queryId,
      settings: result.settings,
    })),
  ];
  const graph = condenseProject(
    projectSchemaGraph(folder.project, folder.tables, views),
    new Set()
  );
  return graph.nodes.flatMap((node) =>
    node.kind === "table"
      ? node.rows
          .filter((row) => row.used)
          .map((row) => `${node.sourceId}.${row.field}`)
      : []
  );
}

const STORE = {
  "store.csv": "id,buyer,total\n1,C1,10\n",
  "web.csv": "id,customer,total\n2,C2,20\n",
  "clients.csv": "code,name\nC1,Ada\nC2,Bo\n",
  "exploreda.eda": `project @p
source @store key=id path=store.csv
source @web key=id path=web.csv
source @clients key=code path=clients.csv
relate @buyer store.buyer -> clients.code

query @all "All sales" glyph=◇ {
  source store
  append web match=buyer:customer
  lookup client via=buyer on=store.buyer
}
`,
};

it("marks the key a looked-up field is found by, and what fills it", async () => {
  expect(
    await usedFields({
      ...STORE,
      "names.eda": 'eda query=all\ndashboard "Names"\nrow client.name\n',
    })
  ).toEqual(["store.buyer", "web.customer", "clients.code", "clients.name"]);
});

it("marks the fields a notebook finding measures and filters", async () => {
  const notebook = (...lines: string[]) => ({
    ...STORE,
    "notes.eda.md": ["```eda", "eda query=all", ...lines, "```", ""].join("\n"),
  });
  expect(
    await usedFields(
      notebook("finding @total sum store.total where.store.id=1..5")
    )
  ).toEqual(["store.id", "store.total", "web.id", "web.total"]);
});
