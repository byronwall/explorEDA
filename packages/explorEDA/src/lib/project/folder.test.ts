import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import { evaluateAnalysisQuery } from "@/lib/analysis/evaluateProject";
import { exportAnalysisText, readAnalysisText } from "./analysisText";
import { memoryProjectFiles, normalizeProjectPath, textVersion } from "./files";
import { readProjectFolder } from "./folder";
import { parseCsv } from "./tables";
import { readTableText } from "@/lib/readers/readTable";

const exampleDir = path.resolve(__dirname, "../../../examples/shop");

/** The bundled example folder, as files in memory. */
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

describe("readProjectFolder", () => {
  it("loads the example project and builds every view", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    expect(folder.problems).toEqual([]);
    expect(folder.layout).toBe("visible");
    expect(folder.project.sources.map((source) => source.id)).toEqual([
      "customers",
      "orders",
      "items",
      "products",
    ]);
    expect(folder.tables.orders).toHaveLength(80);
    expect(folder.analyses.map((analysis) => analysis.path)).toEqual([
      "orders.eda",
      "products.eda",
    ]);
    const [overview, spring] = folder.analyses[0]!.result.views;
    expect(overview).toMatchObject({
      name: "Overview",
      queryId: "order-lines",
    });
    expect(spring).toMatchObject({
      name: "Aster in spring",
      queryId: "customer-orders",
      bindings: { customer: "C01", from: "2025-03-01", until: "2025-05-31" },
    });
    const rows = evaluateAnalysisQuery(
      folder.project,
      folder.tables,
      spring!.queryId,
      spring!.bindings
    ).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.data["orders.customerId"] === "C01")).toBe(
      true
    );
  });

  it("keeps loading the other sources when a data file is missing", async () => {
    const files = exampleFiles();
    delete files["data/products.csv"];
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(folder.missingSources).toEqual(["products"]);
    expect(folder.tables.orders).toHaveLength(80);
    expect(folder.problems[0]).toMatchObject({
      path: "exploreda.eda",
      message: "products reads data/products.csv, which doesn't exist.",
    });
  });

  it("reads project text kept in .exploreda", async () => {
    const files = exampleFiles();
    files[".exploreda/project.eda"] = files["exploreda.eda"]!;
    delete files["exploreda.eda"];
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(folder.layout).toBe("hidden");
    expect(folder.projectPath).toBe(".exploreda/project.eda");
    expect(folder.problems).toEqual([]);
  });

  it("lets an analysis bring its own file, with fields and key from the data", async () => {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "sales.csv": "order_id,region,revenue\nA1,West,10\nA2,East,20\n",
        "sales.eda": `source @sales path=sales.csv
row sales.region title="By region"
`,
      })
    );
    expect(folder.problems).toEqual([]);
    expect(folder.layout).toBe("none");
    expect(folder.localSources).toEqual({ sales: "sales.eda" });
    expect(folder.implicitQueries).toEqual(["sales"]);
    expect(folder.inferredSources).toEqual(["sales"]);
    expect(folder.project.sources[0]).toMatchObject({
      entityKey: "order_id",
      fields: [
        { id: "order_id", name: "Order ID", type: "string" },
        { id: "region", name: "Region", type: "string" },
        { id: "revenue", name: "Revenue", type: "number" },
      ],
    });
    expect(folder.analyses[0]!.result.views[0]!.queryId).toBe("sales");
  });

  it("reads absolute paths and marks them as outside the folder", async () => {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "/shared/sales.csv": "id,revenue\nA,1\n",
        "sales.eda":
          "source @sales key=id path=/shared/sales.csv\nhist revenue\n",
      })
    );
    expect(folder.outsideSources).toEqual(["sales"]);
    expect(folder.tables.sales).toHaveLength(1);
    expect(folder.dataFiles).toEqual([]);
  });

  it("doesn't list the app's own records in .exploreda as data", async () => {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "data/sales.csv": "id\n1\n",
        ".exploreda/fetched.json": "{}",
      })
    );
    expect(folder.dataFiles).toEqual(["data/sales.csv"]);
  });

  it("prefers the project's source when an analysis names the same one", async () => {
    const files = exampleFiles();
    files["extra.eda"] = `source @orders path=elsewhere.csv
eda query=order-lines
hist orders.amount
`;
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(folder.paths.orders).toBe("data/orders.csv");
    expect(folder.problems).toEqual([]);
  });

  it("names a query the project doesn't have", async () => {
    const files = exampleFiles();
    files["broken.eda"] = "eda query=nope\nhist orders.amount\n";
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(folder.problems[0]).toMatchObject({
      path: "broken.eda",
      message: "No query is named nope.",
    });
  });

  it("warns when a row chart counts a query's aggregated rows", async () => {
    const files = exampleFiles();
    files["exploreda.eda"] += `
query @per-channel "Per channel" glyph=▲ {
  source orders
  aggregate @pc by=orders.channel {
    sum @total orders.amount
  }
}
`;
    files["channels.eda.md"] = [
      "```eda",
      "eda query=per-channel",
      "row orders.channel",
      "group @by sum(total) by=orders.channel",
      "row orders.channel group=by",
      "```",
    ].join("\n");
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(folder.problems.map(({ message, line }) => [line, message])).toEqual(
      [
        [
          3,
          "The query's rows are one per orders.channel, so this row chart counts 1 for each bar.",
        ],
      ]
    );
  });

  it("says which field a step means when it names one its rows lack", async () => {
    const files = exampleFiles();
    files["exploreda.eda"] += `
query @per-channel "Per channel" glyph=▲ {
  source orders
  calc big = ["orders.amount"] > 100 ? 1 : 0
  aggregate @pc by=orders.channel {
    sum @total orders.amount
    sum @bigs orders.big
  }
  aggregate @overall {
    average @mean pc.total
  }
}
`;
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(
      folder.problems.map(({ message, line }) => ({ message, line }))
    ).toEqual([
      {
        message: "orders.big isn't a field here; use big.",
        line: expect.any(Number),
      },
      {
        message: "pc.total isn't a field here; use total.",
        line: expect.any(Number),
      },
    ]);
    const lines = files["exploreda.eda"]!.split("\n");
    expect(lines[folder.problems[1]!.line - 1]).toContain("aggregate @overall");
  });
});

describe("analysis text", () => {
  it("writes each view's query and inputs back the way it read them", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const analysis = folder.analyses[0]!;
    const context = {
      project: folder.project,
      tables: folder.tables,
      name: "orders",
    };
    const { text } = exportAnalysisText(analysis.result.views, context);
    expect(text).toContain("eda query=order-lines");
    expect(text).toContain(
      'view "Aster in spring" query=customer-orders bind.customer=C01 bind.from=2025-03-01 bind.until=2025-05-31 {'
    );
    const again = readAnalysisText(text, context);
    expect(again.diagnostics).toEqual([]);
    expect(
      again.views.map(({ name, queryId, bindings }) => ({
        name,
        queryId,
        bindings,
      }))
    ).toEqual(
      analysis.result.views.map(({ name, queryId, bindings }) => ({
        name,
        queryId,
        bindings,
      }))
    );
    // Unnamed charts get new IDs on each read, so compare the text.
    expect(exportAnalysisText(again.views, context).text).toBe(text);
  });
});

describe("analysis text with views on two queries", () => {
  const titles = (view: { settings: { charts: { title?: string }[] } }) =>
    view.settings.charts.map((chart) => chart.title);

  it("keeps a sibling view's charts when the first view's query changes", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const [overview, aster] = folder.analyses[0]!.result.views;
    const context = {
      project: folder.project,
      tables: folder.tables,
      name: "orders",
    };
    // Aster in spring still reads customer-orders, whose fields item-lines
    // names differently.
    const { text } = exportAnalysisText(
      [{ ...overview!, queryId: "item-lines" }, aster!],
      context
    );
    const again = readAnalysisText(text, context);
    expect(again.views[1]!.queryId).toBe("customer-orders");
    expect(titles(again.views[1]!)).toEqual(titles(aster!));
  });

  it("keeps a calculation that only a sibling view's query can run", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const context = {
      project: folder.project,
      tables: folder.tables,
      name: "orders",
    };
    // item-lines has no orders.amount, so only the second view runs these.
    const text = `eda query=item-lines
dashboard "Orders"

calc doubled = ["orders.amount"] * 2
calc units = ["items.quantity"] + 0

view Overview {
  hist units title="Units"
}

view "Aster in spring" query=customer-orders bind.customer=C01 bind.from=2025-03-01 bind.until=2025-05-31 {
  metric @spring-count count title=Orders
  hist doubled title="Doubled order size"
}
`;
    const read = readAnalysisText(text, context);
    const calcs = (view: (typeof read.views)[number]) =>
      view.settings.calculations.map((calc) => calc.resultColumnName);
    // Each view keeps the calculations its own query can run.
    expect(read.views.map(calcs)).toEqual([["units"], ["doubled"]]);
    expect(read.views.map(titles)).toEqual([
      ["Units"],
      ["Orders", "Doubled order size"],
    ]);
    const saved = exportAnalysisText(read.views, context).text;
    expect(saved).toContain('calc doubled = ["orders.amount"] * 2');
    expect(saved).toContain('calc units = ["items.quantity"] + 0');
    const again = readAnalysisText(saved, context);
    expect(again.views.map(calcs)).toEqual([["units"], ["doubled"]]);
    expect(again.views.map(titles)).toEqual(read.views.map(titles));
    // The next save writes the same file.
    expect(exportAnalysisText(again.views, context).text).toBe(saved);
  });
});

describe("charts an exported analysis can't open", () => {
  it("names a chart whose measure is not in the view's query", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const context = { project: folder.project, tables: folder.tables };
    const text = `eda query=order-lines
line @trend x=orders.orderedAt y=orders.amount title=Sales
row customer.region title=Regions
`;
    const { views } = readAnalysisText(text, context);
    expect(exportAnalysisText(views, context).omitted).toEqual([]);
    // item-lines has no orders.amount.
    const moved = views.map((view) => ({ ...view, queryId: "item-lines" }));
    const { text: saved, omitted } = exportAnalysisText(moved, context);
    const { skippedCharts } = readAnalysisText(saved, context);
    expect(omitted).toHaveLength(skippedCharts.length);
    expect(omitted[0]).toMatch(/trend.*opening the text skips this chart/);
  });
});

describe("analysis text for a query with no rows", () => {
  it("reads and writes a view the same as when its query has rows", async () => {
    const folder = await readProjectFolder(memoryProjectFiles(exampleFiles()));
    const context = {
      project: folder.project,
      tables: folder.tables,
      name: "orders",
    };
    const spring = `eda query=customer-orders
dashboard "orders"

calc doubled = ["orders.amount"] * 2

view Aster bind.customer=C01 bind.from=2025-03-01 bind.until=2025-05-31 {
  metric @revenue sum(orders.amount) title=Revenue
  hist doubled title="Doubled order size"
  row orders.channel title="By channel"
  line @trend x=orders.orderedAt y=orders.amount title="Over time"
}
`;
    const withRows = readAnalysisText(spring, context);
    expect(withRows.diagnostics).toEqual([]);
    const saved = exportAnalysisText(withRows.views, context).text;
    // Aster ordered nothing in 1999. The query still declares its fields.
    const empty = saved.replaceAll("2025-", "1999-");
    const read = readAnalysisText(empty, context);
    expect(read.diagnostics).toEqual([]);
    expect(read.views[0]!.settings.calculations).toEqual(
      withRows.views[0]!.settings.calculations
    );
    expect(exportAnalysisText(read.views, context).text).toBe(empty);
  });

  it("saves and reopens a Rows table for a source with only a header", async () => {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda":
          "project @mine\nsource @a key=id path=a.csv {\n  field id string\n  field region string\n}\n",
        "a.csv": "id,region\n",
      })
    );
    expect(folder.tables.a).toEqual([]);
    const context = { project: folder.project, tables: folder.tables };
    // The source explorer's text: a summary beside every row (#718).
    const text = `eda query=a
dashboard "a"
summary @fields title=Fields
table @rows title=Rows
`;
    const read = readAnalysisText(text, context);
    expect(read.diagnostics).toEqual([]);
    const types = read.views[0]!.settings.charts.map((chart) => chart.type);
    expect(types).toEqual(["summary", "data-table"]);
    const saved = exportAnalysisText(read.views, context).text;
    expect(saved).toContain("table @rows a.id,a.region");
    const reopened = readAnalysisText(saved, context);
    expect(reopened.diagnostics).toEqual([]);
    expect(
      reopened.views[0]!.settings.charts.map((chart) => chart.type)
    ).toEqual(types);
  });
});

describe("project files", () => {
  it("keeps paths inside the folder", () => {
    expect(normalizeProjectPath("data\\orders.csv")).toBe("data/orders.csv");
    expect(normalizeProjectPath("./a/../b.csv")).toBe("b.csv");
    expect(normalizeProjectPath("../outside.csv")).toBeUndefined();
  });

  it("refuses writes outside the folder", async () => {
    const files = memoryProjectFiles();
    await expect(
      files.write("../escape.eda", "x", textVersion(undefined))
    ).rejects.toMatchObject({
      code: "refused",
    });
    await expect(
      files.write("/tmp/escape.eda", "x", textVersion(undefined))
    ).rejects.toMatchObject({
      code: "refused",
    });
  });

  it("skips a copied example inside the folder", async () => {
    const files = {
      "exploreda.eda": "project @mine\nsource @a key=id path=a.csv\n",
      "a.csv": "id\n1\n",
      "notes.eda.md": "```eda\nrow a.id\n```\n",
      "exploreda-example/exploreda.eda": "project @shop\n",
      "exploreda-example/data/orders.csv": "id\n1\n",
      "exploreda-example/overview.eda": "eda query=orders\n",
      "copy/.exploreda/project.eda": "project @hidden\n",
      "copy/forecast.eda.md": "# Forecast\n",
    };
    const folder = await readProjectFolder(memoryProjectFiles(files));
    expect(folder.problems).toEqual([]);
    expect(folder.dataFiles).toEqual(["a.csv"]);
    expect(folder.analyses).toEqual([]);
    expect(folder.notebooks.map((item) => item.path)).toEqual(["notes.eda.md"]);
  });

  it("types a CSV column by all its values, as file import does", () => {
    const text = '﻿code,name,paid,on\n0012,"x, y",true,2025-01-01\n7,true,,\n';
    expect(parseCsv(text)).toEqual([
      { code: "0012", name: "x, y", paid: true, on: "2025-01-01" },
      { code: "7", name: "true", paid: null, on: null },
    ]);
    expect(parseCsv(text)).toEqual(readTableText(text).rows);
  });

  it("finds TRUE and the number 7 in saved filters and selections", async () => {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda": `project @p

source @d path=d.csv

query @paid "Paid" glyph=◆ {
  source d
  filter @f d.paid = TRUE
}

query @seven "Seven" glyph=◆ {
  source d
  filter @f d.code = 7
}
`,
        "d.csv": "id,paid,code\n1,TRUE,007\n2,FALSE,008\n3,TRUE,009\n",
        "v.eda":
          "eda query=d\nrow d.id select.d.paid=TRUE\nrow d.paid select.d.code=7\n",
      })
    );
    expect(folder.problems).toEqual([]);
    const count = (id: string) =>
      evaluateAnalysisQuery(folder.project, folder.tables, id).rows.length;
    expect([count("paid"), count("seven")]).toEqual([2, 1]);
    expect(
      folder.analyses[0]!.result.views[0]!.settings!.charts.map(
        (chart) => chart.filters
      )
    ).toMatchObject([[{ values: [true] }], [{ values: ["007"] }]]);
  });

  it.each([
    ["= 9007199254740993", ["9007199254740993"]],
    ["!= 9007199254740993", ["9007199254740992", "5"]],
    ["> 5", ["9007199254740993", "9007199254740992"]],
  ])("filters long whole-number IDs: %s", async (test, expected) => {
    const { project, tables } = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda": `project @p

source @d path=d.csv

query @q "Q" glyph=◆ {
  source d
  filter @f d.v ${test}
}
`,
        "d.csv": "v\n9007199254740993\n9007199254740992\n5\n",
      })
    );
    const { rows } = evaluateAnalysisQuery(project, tables, "q");
    expect(rows.map((row) => row.values["d.v"])).toEqual(expected);
  });

  it("leaves a column its own name when a repeated header needs one", () => {
    expect(parseCsv("Value,Value,Value_2\n2,20,200\n")).toEqual([
      { Value: 2, Value_3: 20, Value_2: 200 },
    ]);
  });

  it("keeps repeated columns and declared types, and links codes to numbers", async () => {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda": `project @p

source @sales key=id path=sales.csv {
  field id string
  field store number
  field Value number
  field Value_2 number
}
source @stores key=code path=stores.csv {
  field code string
  field city string
}
relate @store sales.store -> stores.code

query @all "All sales" glyph=◆ {
  source sales
  lookup s via=store
}
`,
        "sales.csv": "id,store,Value,Value\n001,12,1,10\n002,A7,2,20\n",
        "stores.csv": "code,city\n12,Oslo\nA7,Bergen\n",
      })
    );
    expect(folder.tables.sales).toEqual([
      { id: "001", store: 12, Value: 1, Value_2: 10 },
      { id: "002", store: "A7", Value: 2, Value_2: 20 },
    ]);
    expect(folder.problems).toEqual([
      expect.objectContaining({
        path: "sales.csv",
        severity: "warning",
        message: 'Renamed header "Value" to "Value_2".',
      }),
    ]);
    const { rows } = evaluateAnalysisQuery(
      folder.project,
      folder.tables,
      "all"
    );
    expect(rows.map((row) => row.values["s.city"])).toEqual(["Oslo", "Bergen"]);
  });

  it("keeps every chart when a file is refreshed to only its header", async () => {
    const read = (body: string) =>
      readProjectFolder(
        memoryProjectFiles({
          "exploreda.eda":
            "project @p\n\nsource @d path=d.csv\nsource @e path=e.csv\n",
          "d.csv": `id,region,day,amount\n${body}`,
          "e.csv": `id,region,day,amount\n${body}`,
          "v.eda":
            "eda query=d\nrow d.region\nhist d.amount\nline x=d.day y=d.amount\n",
          "n.eda.md":
            '```eda\neda query=d\namount:num=d.amount\nrow d.region where."d.region"=East\n```\n\n```eda\neda query=e\nline x=e.day y=e.amount\n```\n',
        })
      );
    const charts = (folder: Awaited<ReturnType<typeof read>>) =>
      folder.analyses[0]!.result.views[0]!.settings!.charts.map(
        (chart) => chart.type
      );
    const full = await read("1,East,2024-01-01,5\n2,West,2024-01-02,6\n");
    const empty = await read("");
    expect(charts(full)).toEqual(["row", "bar", "line"]);
    expect(charts(empty)).toEqual(charts(full));
    for (const { result } of [full.notebooks[0]!, empty.notebooks[0]!]) {
      expect(result.blocks.map((block) => block.status)).toEqual(["ok", "ok"]);
      expect(result.charts.map((chart) => chart.type)).toEqual(["row", "line"]);
    }
    expect(empty.problems).toEqual([]);
  });

  it("keeps filters through a save made while a file has only its header", async () => {
    const read = (body: string, text: string) =>
      readProjectFolder(
        memoryProjectFiles({
          "exploreda.eda": "project @p\n\nsource @d path=d.csv\n",
          "d.csv": `id,region,day,amount,sent\n${body}`,
          "v.eda": text,
        })
      );
    const rows = "1,East,2024-01-01,5,20240105\n2,West,2024-02-02,6,20240206\n";
    const text = [
      "eda query=d",
      // Its values are numbers, and its setting says they are dates.
      'field "d.sent" as=date',
      'filter "d.day"=2024-01-01..2024-01-31',
      'filter "d.sent"=2024-01-01..2024-01-31',
      'row d.region where."d.day"=2024-01.. where."d.amount"=2..5',
      'hist d.amount select."d.amount"=[2..5)',
      'line x=d.day y=d.amount select."d.day"=..2024-01-31T12:00:00Z',
      "",
    ].join("\n");
    const filters = (folder: Awaited<ReturnType<typeof read>>) => {
      const { settings } = folder.analyses[0]!.result.views[0]!;
      return [
        settings.workspaceFilters,
        settings.charts.map((chart) => [chart.localFilters, chart.filters]),
      ];
    };
    const full = await read(rows, text);
    const empty = await read("", text);
    expect(full.problems).toEqual([]);
    expect(empty.problems).toEqual([]);
    for (const folder of [full, empty]) {
      const { views } = folder.analyses[0]!.result;
      const saved = exportAnalysisText(views, folder);
      expect(saved.omitted).toEqual([]);
      expect(filters(await read(rows, saved.text))).toEqual(filters(full));
    }
  });

  it("keeps long whole-number IDs apart in a JSON file", async () => {
    const ids = ["9007199254740992", "9007199254740993"];
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda": "project @p\n\nsource @t key=id path=t.json\n",
        "t.json": `[{"id":${ids[0]},"n":1},{"id":${ids[1]},"n":2}]`,
      })
    );
    expect(folder.tables.t!.map((row) => row.id)).toEqual(ids);
  });

  it.each([
    ["gt 40", 1],
    ["neq 29", 3],
    ["eq 29", 1],
  ])(
    "filters numbers in a column with a text cell: %s",
    async (test, count) => {
      const [operator, value] = test.split(" ");
      const { project, tables } = await readProjectFolder(
        memoryProjectFiles({
          "exploreda.eda": "project @p\nsource @trips path=trips.csv\n",
          "trips.csv": "Hours\n29.0\n41\nunknown\n7\n",
        })
      );
      const query = project.queries[0]!;
      const filtered = {
        ...query,
        steps: [
          ...query.steps,
          {
            id: "f",
            kind: "filter" as const,
            inputStepId: query.outputStepId,
            fieldId: "trips.Hours",
            operator: operator as "gt",
            value: Number(value),
          },
          {
            id: "c",
            kind: "calculate" as const,
            inputStepId: "f",
            fieldId: "twice",
            label: "Twice",
            expression: '["trips.Hours"] * 2',
          },
        ],
        outputStepId: "c",
      };
      const { rows } = evaluateAnalysisQuery(
        { ...project, queries: [filtered] },
        tables,
        query.id
      );
      expect(rows).toHaveLength(count);
      if (operator === "gt") expect(rows[0]!.values.twice).toBe(82);
    }
  );

  it("reads a quote inside an unquoted cell as text", async () => {
    const lines = ["item,price"];
    for (let i = 0; i < 1000; i++) {
      lines.push(i === 10 ? '27" monitor,100' : `item${i},${i}`);
    }
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda":
          "project @p\n\nsource @t key=item path=data/t.csv {\n  field item string\n  field price number\n}\n",
        "data/t.csv": lines.join("\n") + "\n",
      })
    );
    expect(folder.problems).toEqual([]);
    expect(folder.tables.t).toHaveLength(1000);
    expect(folder.tables.t![10]).toMatchObject({
      item: '27" monitor',
      price: 100,
    });
  });

  it("reports an unclosed quote instead of swallowing the file", async () => {
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda":
          "project @p\n\nsource @t path=data/t.csv {\n  field a string\n}\n",
        "data/t.csv": 'a,b\n"open,1\nx,2\n',
      })
    );
    expect(folder.problems.map((item) => item.message).join()).toContain(
      "quote"
    );
  });
});
