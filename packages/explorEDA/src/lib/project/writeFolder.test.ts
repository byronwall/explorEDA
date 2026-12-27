import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { registerAllCharts } from "@/charts/registerAllCharts";
import type { SavedChartSettings } from "@/types/SavedDataTypes";
import { exportAnalysisText, type AnalysisTextView } from "./analysisText";
import { memoryProjectFiles, textVersion } from "./files";
import { readProjectFolder } from "./folder";
import {
  analysisFileText,
  projectFileText,
  withScaleEdits,
} from "./writeFolder";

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

  it("keeps the text of charts it could not build through an edit", async () => {
    const csv = "region,revenue,cost\nWest,10,4\nEast,20,9\n";
    const text = [
      "eda query=sales",
      'dashboard "Sales"',
      "",
      "view Overview {",
      '  row sales.region title="By region"',
      '  scatter x=sales.revenue y=sales.cots title="Cost vs revenue"',
      "  heatmap sales.region {",
      '    title="Region heat"',
      "  }",
      '  note "recheck East"',
      "  hist sales.revenue title=Revenue",
      "}",
      "",
      "view Second {",
      "  hist sales.cost title=Cost",
      "  line x=sales.nope title=Trend",
      "}",
      "",
    ].join("\n");
    const folder = await readProjectFolder(
      memoryProjectFiles({
        "exploreda.eda": "source @sales path=sales.csv\n",
        "sales.csv": csv,
        "sales.eda": text,
      })
    );
    const analysis = folder.analyses[0]!;
    const write = (views: typeof analysis.result.views) =>
      analysisFileText(
        folder,
        analysis.path,
        views,
        folder.project,
        analysis.result.name
      );
    const [overview, second] = analysis.result.views;
    const charts = overview!.settings.charts;

    // Retitle one chart: each skipped block stays, in its place.
    const retitled = write([
      {
        ...overview!,
        settings: {
          ...overview!.settings,
          charts: charts.map((chart) =>
            chart.title === "By region"
              ? { ...chart, title: "Per region" }
              : chart
          ),
        },
      },
      second!,
    ]);
    const lines = retitled.split("\n");
    const at = (line: string) => lines.indexOf(line);
    expect(at('  row sales.region title="Per region"')).toBeGreaterThan(-1);
    expect(retitled).toContain(
      [
        '  scatter x=sales.revenue y=sales.cots title="Cost vs revenue"',
        "  heatmap sales.region {",
        '    title="Region heat"',
        "  }",
        '  note "recheck East"',
      ].join("\n")
    );
    expect(at('  row sales.region title="Per region"')).toBeLessThan(
      at('  scatter x=sales.revenue y=sales.cots title="Cost vs revenue"')
    );
    expect(at('  note "recheck East"')).toBeLessThan(
      at("  hist sales.revenue title=Revenue")
    );
    expect(at("  line x=sales.nope title=Trend")).toBeGreaterThan(
      at("view Second {")
    );

    // Delete the chart before them on purpose: only that chart goes.
    const deleted = write([
      {
        ...overview!,
        settings: {
          ...overview!.settings,
          charts: charts.filter((chart) => chart.title !== "By region"),
        },
      },
      second!,
    ]);
    expect(deleted).not.toContain("sales.region title=");
    expect(deleted).toContain(
      '  scatter x=sales.revenue y=sales.cots title="Cost vs revenue"'
    );
    expect(deleted).toContain("  line x=sales.nope title=Trend");
  });

  it("keeps skipped shared charts when it prints the whole text", async () => {
    const files = (text: string, field = "other") =>
      memoryProjectFiles({
        "exploreda.eda": "project @shop\n\nsource @sales path=sales.csv\n",
        "sales.csv": `region,${field}\nEast,1\nWest,2\n`,
        "sales.eda": text,
      });
    const text = `eda query=sales
dashboard sales

row @one sales.region
bar @gone sales.cost title=Cost

view First {
  one title="Built here"
  gone title="Skipped here"
  layout {
    4: one one gone
  }
}

view Second {
  layout {
    4: one gone .
  }
}
`;
    const folder = await readProjectFolder(files(text));
    // Another name for the file's views has no place in the text as it is.
    const saved = analysisFileText(
      folder,
      "sales.eda",
      folder.analyses[0]!.result.views,
      folder.project,
      "Regions"
    );
    expect(saved).toContain('dashboard "Regions"');
    const again = await readProjectFolder(files(saved, "cost"));
    expect(again.problems).toEqual([]);
    expect(
      again.analyses[0]!.result.views.map((view) =>
        view.settings.charts.map((chart) => [
          chart.title,
          chart.layout.x,
          chart.layout.w,
        ])
      )
    ).toEqual([
      [
        ["Built here", 0, 8],
        ["Skipped here", 8, 4],
      ],
      [
        [expect.any(String), 0, 4],
        ["Cost", 4, 4],
      ],
    ]);
  });

  it("changes only what an edit changes", async () => {
    const edited = async (
      text: string,
      edit: (view: AnalysisTextView) => AnalysisTextView
    ) => {
      const folder = await readProjectFolder(
        memoryProjectFiles({ ...exampleFiles(), "mine.eda": text })
      );
      const { result } = folder.analyses.find(
        (item) => item.path === "mine.eda"
      )!;
      const views = result.views.map((view, index) =>
        index === 0 ? edit(view) : view
      );
      const saved = analysisFileText(
        folder,
        "mine.eda",
        views,
        folder.project,
        result.name
      );
      const before = text.split("\n");
      return saved.split("\n").filter((line) => !before.includes(line));
    };
    const chart =
      (index: number, change: object) => (view: AnalysisTextView) => ({
        ...view,
        settings: {
          ...view.settings,
          charts: view.settings.charts.map((item, at) =>
            at === index ? { ...item, ...change } : item
          ) as typeof view.settings.charts,
        },
      });

    // A query with more fields would add columns to a table that lists none.
    expect(
      await edited("eda query=orders\ntable @rows\n", (view) => ({
        ...view,
        queryId: "order-lines",
      }))
    ).toEqual([
      "eda query=order-lines",
      "table @rows orders.orderId,orders.customerId,orders.channel,orders.orderedAt,orders.amount",
    ]);
    // The layout names a chart by its field.
    expect(
      await edited(
        "eda query=order-lines\nrow customer.region\nrow orders.channel\nlayout {\n  4: customer.region orders.channel\n}\n",
        chart(1, { field: "orders.customerId" })
      )
    ).toEqual([
      "row orders.customerId",
      "  4: customer.region orders.customerId",
    ]);
    // A chart named in its view would come before the ones that aren't.
    const shared =
      "eda query=order-lines\nrow @a customer.region\nrow @b orders.channel\nview One {\n  layout {\n    4: a b\n  }\n}\nview Two {\n  layout {\n    4: a b\n  }\n}\n";
    expect(await edited(shared, chart(1, { title: "New" }))).toEqual([
      "  a",
      "  b title=New",
    ]);
  });

  it("gives a view its own copy of a shared table when their columns part", async () => {
    const text = [
      "eda query=orders",
      "# Ask before you change this.",
      "table @all pageSize=7 # every order",
      "view One {",
      "  all title=Mine # for Ana",
      "}",
      "view Two {",
      "  layout {",
      "    5: all # top",
      "  }",
      "}",
      "",
    ].join("\n");
    const folder = await readProjectFolder(
      memoryProjectFiles({ ...exampleFiles(), "mine.eda": text })
    );
    const { result } = folder.analyses.find(
      (item) => item.path === "mine.eda"
    )!;
    const save = (changed: number[]) =>
      analysisFileText(
        folder,
        "mine.eda",
        result.views.map((view, index) =>
          changed.includes(index) ? { ...view, queryId: "order-lines" } : view
        ),
        folder.project,
        result.name
      );
    const columns =
      "orders.orderId,orders.customerId,orders.channel,orders.orderedAt,orders.amount";
    expect(save([1])).toBe(
      text
        .replace("view Two {", "view Two query=order-lines {")
        .replace(
          "  layout {",
          `  table @all-2 ${columns} {\n    pageSize=7\n  }\n  layout {`
        )
        .replace("5: all #", "5: all-2 #")
    );
    // The shared line goes once every view has its own, but not its comments.
    const both = save([0, 1]);
    for (const note of ["Ask before", "every order", "for Ana", "top"]) {
      expect(both).toContain(note);
    }
    expect(both).not.toContain("table @all ");

    const saveCharts = (
      queries: string[],
      edit: (charts: SavedChartSettings[], view: number) => SavedChartSettings[]
    ) =>
      analysisFileText(
        folder,
        "mine.eda",
        result.views.map((view, index) => ({
          ...view,
          queryId: queries[index]!,
          settings: {
            ...view.settings,
            charts: edit(view.settings.charts, index),
          },
        })),
        folder.project,
        result.name
      );
    // An edit to the copy, before the file is opened again.
    const sorted = saveCharts(["orders", "order-lines"], (charts, view) =>
      view
        ? charts.map(
            (chart) => ({ ...chart, sortBy: "orders.amount" }) as never
          )
        : charts
    );
    expect(sorted).toBe(
      save([1]).replace(
        "    pageSize=7\n",
        "    pageSize=7 sortBy=orders.amount\n"
      )
    );
    // One view has its own copy, and the other drops the table.
    const dropped = saveCharts(["orders", "order-lines"], (charts, view) =>
      view ? charts : []
    );
    expect(dropped).toContain("every order");
    expect(dropped).not.toContain("table @all ");
  });

  it("changes a shared chart's axis field on the view's own line", async () => {
    const text = [
      "eda query=item-lines",
      "# Ask first.",
      "scatter @dots x=items.quantity y=items.revenue {",
      '  rule y=35 "Goal"',
      "}",
      "view One {",
      "  layout {",
      "    4: dots",
      "  }",
      "}",
      "view Two {",
      "  layout {",
      "    4: dots",
      "  }",
      "}",
      "",
    ].join("\n");
    const folder = await readProjectFolder(
      memoryProjectFiles({ ...exampleFiles(), "mine.eda": text })
    );
    const { result } = folder.analyses.find(
      (item) => item.path === "mine.eda"
    )!;
    const [one, two] = result.views;
    const charts = one!.settings.charts.map(
      (chart) => ({ ...chart, xField: "product.price" }) as never
    );
    const saved = analysisFileText(
      folder,
      "mine.eda",
      [{ ...one!, settings: { ...one!.settings, charts } }, two!],
      folder.project,
      result.name
    );
    expect(saved).toBe(
      text.replace("view One {\n", "view One {\n  dots x=product.price\n")
    );
  });

  it("keeps the other views when a view's query changes and changes back", async () => {
    const queries = ["orders", "order-lines", "products"];
    const open = async (text: string) => {
      const folder = await readProjectFolder(
        memoryProjectFiles({ ...exampleFiles(), "mine.eda": text })
      );
      const { result } = folder.analyses.find(
        (item) => item.path === "mine.eda"
      )!;
      return { folder, result };
    };
    /** What a view shows, without the time it was read. */
    const shown = ({ queryId, settings }: AnalysisTextView) => ({
      queryId,
      charts: settings.charts,
      grid: settings.gridSettings,
    });
    // Two or three views on two shared charts, a table that lists no columns
    // and one that names its field by an alias: one view takes another query,
    // so does the last view, then the first goes back, with and without a
    // reopen between.
    const pairs = queries.flatMap((a) => queries.map((b) => [a, b]));
    const starts = [...pairs, ...pairs.map((pair) => [...pair, "order-lines"])];
    for (const start of starts) {
      const text = `eda query=orders\n# Ask first.\nchannel=orders.channel\ntable @all\nrow @ch channel\n${start
        .map(
          (query, index) =>
            `view V${index} query=${query} {\n  layout {\n    5: ${index ? "ch all" : "all ch"}\n  }\n}\n`
        )
        .join("")}`;
      for (const query of queries.filter((item) => item !== start[0])) {
        for (const reopen of [true, false]) {
          let before = await open(text);
          let { folder, result } = before;
          let { views } = result;
          for (const [edited, next] of [
            [0, query],
            [start.length - 1, "customers"],
            [0, start[0]!],
          ] as const) {
            views = views.map((view, index) =>
              index === edited ? { ...view, queryId: next } : view
            );
            const saved = analysisFileText(
              folder,
              "mine.eda",
              views,
              folder.project,
              result.name
            );
            const after = await open(saved);
            const others = ({ result }: typeof after) =>
              result.views.filter((_, index) => index !== edited).map(shown);
            expect(others(after)).toEqual(others(before));
            expect(saved).toContain("\n# Ask first.\n");
            before = after;
            if (reopen) {
              ({ folder, result } = after);
              ({ views } = result);
            }
          }
        }
      }
    }
  });

  it("keeps a composition's other lines through two edits", async () => {
    const text = `eda query=orders
composition @page width=600 height=400 at=0,0,12,6 {
  title "First" at=20,20 fontSize=24 # the headline
  title "Second" at=20,60 fontSize=20
  scale numeric orders.amount zero=false
  # the marks
  unit Amounts at=40,90 size=500x240 {
    point Order x=orders.orderedAt y=orders.amount radius=2
  }
  footnote "Shop orders." at=20,380 fontSize=10
}
`;
    const folder = await readProjectFolder(
      memoryProjectFiles({ ...exampleFiles(), "mine.eda": text })
    );
    const { result } = folder.analyses.find(
      (item) => item.path === "mine.eda"
    )!;
    type Part = { id: string; type: string; text?: string };
    const saved = (edit: (parts: Part[]) => Part[]) =>
      analysisFileText(
        folder,
        "mine.eda",
        result.views.map((view) => ({
          ...view,
          settings: {
            ...view.settings,
            charts: view.settings.charts.map((chart) => {
              const { composition } = chart as unknown as {
                composition: { elements: Part[] };
              };
              return {
                ...chart,
                composition: {
                  ...composition,
                  elements: edit(composition.elements),
                },
              } as unknown as SavedChartSettings;
            }),
          },
        })),
        folder.project,
        result.name
      );
    const without = (words: string) => (parts: Part[]) =>
      parts.filter((part) => part.text !== words);
    const words = (was: string, now: string) => (parts: Part[]) =>
      parts.map((part) => (part.text === was ? { ...part, text: now } : part));
    const footnote = '  footnote "Shop orders." at=20,380 fontSize=10\n';

    expect(
      saved((parts) => words("First", "New")(without("Shop orders.")(parts)))
    ).toBe(text.replace(footnote, "").replace('"First"', "New"));
    // The title that stays keeps its line, with the name that tells it apart.
    expect(
      saved((parts) => without("First")(without("Shop orders.")(parts)))
    ).toBe(
      text
        .replace(footnote, "")
        .replace('  title "First" at=20,20 fontSize=24 # the headline\n', "")
        .replace('title "Second"', 'title @title-2 "Second"')
    );
    // A new part goes last, where a removed one leaves no gap.
    expect(
      saved((parts) => [
        ...without("Shop orders.")(parts),
        { ...parts[0]!, id: "extra", text: "Extra" } as Part,
      ])
    ).toBe(text.replace(footnote, "  title @extra Extra at=20,20\n"));
  });

  it("keeps chart order and a scale's field when it prints the whole text", async () => {
    const text = `eda query=orders
scale @channel field=orders.channel map=Web:#3479a8,Store:#c77a45
row orders.channel color=orders.channel colorScale=channel
row customer.region
view One query=item-lines {
  layout {
    4: orders.channel customer.region
  }
}
view Two {
  layout {
    4: orders.channel
  }
}
view Three query=products {
  layout {
  }
}
`;
    const files = { ...exampleFiles(), "mine.eda": text };
    const read = async (next: string) => {
      const folder = await readProjectFolder(
        memoryProjectFiles({ ...files, "mine.eda": next })
      );
      return {
        folder,
        result: folder.analyses.find((item) => item.path === "mine.eda")!
          .result,
      };
    };
    const { folder, result } = await read(text);
    // View One could not build its first chart until it took this query, and
    // a new view name prints the whole text.
    const views = result.views.map((view) =>
      view.name === "One"
        ? { ...view, queryId: "order-lines" }
        : view.name === "Two"
          ? { ...view, name: "Second" }
          : view
    );
    const saved = analysisFileText(
      folder,
      "mine.eda",
      views,
      folder.project,
      result.name
    );
    expect(saved).toContain("scale @channel field=orders.channel map=");
    const again = await read(saved);
    expect(
      again.result.views[0]!.settings.charts.map(
        (chart) => (chart as { field?: string }).field
      )
    ).toEqual(["orders.channel", "customer.region"]);

    // A file without view lines keeps the chart its new query can't build.
    const one = await read("eda query=orders\nrow orders.channel\n");
    expect(
      analysisFileText(
        one.folder,
        "mine.eda",
        one.result.views.map((view) => ({
          ...view,
          name: "Renamed",
          queryId: "products",
        })),
        one.folder.project,
        one.result.name
      )
    ).toContain("row orders.channel");
  });

  it.each(["products", "orders"])(
    "saves a color changed in the second view, after one on %s",
    async (query) => {
      const text = `eda query=${query}
# Brand colors
scale @channel field=orders.channel map=Web:#3479a8,Store:#c77a45 # agreed
view One {
  table
}
view Two query=orders {
  row orders.channel color=orders.channel colorScale=channel
}
`;
      const files = { ...exampleFiles(), "mine.eda": text };
      const folder = await readProjectFolder(memoryProjectFiles(files));
      const { result } = folder.analyses.find(
        (item) => item.path === "mine.eda"
      )!;
      const [one, two] = result.views;
      const recolor = (view: AnalysisTextView): AnalysisTextView => ({
        ...view,
        settings: {
          ...view.settings,
          colorScales: view.settings.colorScales.map((scale) =>
            scale.type === "categorical"
              ? {
                  ...scale,
                  mapping: scale.mapping.map(
                    ([value, color]): [typeof value, string] => [
                      value,
                      value === "Web" ? "#ff0000" : color,
                    ]
                  ),
                }
              : scale
          ),
        },
      });
      const save = (views: AnalysisTextView[]) =>
        analysisFileText(
          folder,
          "mine.eda",
          views,
          folder.project,
          result.name
        );
      const saved = save([one!, recolor(two!)]);
      expect(saved).toContain("map=Web:#ff0000,Store:#c77a45");
      // As if every view had the edit, and only the scale's line changes.
      expect(saved).toBe(save([recolor(one!), recolor(two!)]));
      const withoutScale = (value: string) => value.replace(/^scale.*$/m, "");
      expect(withoutScale(saved)).toBe(withoutScale(text));
      expect(saved).toContain("# agreed");
      // So the app does not report the color as left out.
      const edited = withScaleEdits([one!, recolor(two!)], result.views);
      const context = { project: folder.project, tables: folder.tables };
      expect(exportAnalysisText(edited, context).omitted).toEqual(
        exportAnalysisText(result.views, context).omitted
      );
      // An undo puts the file back.
      expect(save([one!, two!])).toBe(text);
    }
  );

  it("writes a shared chart once when only some views can build it", async () => {
    // cost_eu has no `margin`, so its view skips the shared chart.
    const start = {
      "exploreda.eda": `source @sales path=sales.csv
source @costs path=costs.csv
`,
      "sales.csv": "region,margin\nEast,1\nWest,2\n",
      "costs.csv": "region,cost\nEast,1\nWest,2\n",
      "sales.eda": `# Reviewed in March
eda query=sales
region:cat=sales.region  # shown by its short name

bar @margin sales.margin title=Margin # the one we argue about
row region title="By region"

view First {
  margin
  layout {
    7: margin
  }
}

view Second {
  margin color.x=ignored
}

view Third query=costs {
  layout {
    5: margin margin .
  }
}
`,
    };
    const folder = await readProjectFolder(memoryProjectFiles(start));
    const { views } = folder.analyses[0]!.result;
    const rename = (index: number, title: string) =>
      analysisFileText(
        folder,
        "sales.eda",
        views.map((view, at) =>
          at === index
            ? {
                ...view,
                settings: {
                  ...view.settings,
                  charts: view.settings.charts.map((chart) => ({
                    ...chart,
                    title,
                  })),
                },
              }
            : view
        ),
        folder.project
      );
    const saved = rename(0, "Net margin");
    expect(saved).toBe(
      start["sales.eda"].replace(
        "view First {\n  margin\n",
        'view First {\n  margin title="Net margin"\n'
      )
    );
    const again = await readProjectFolder(
      memoryProjectFiles({ ...start, "sales.eda": saved })
    );
    expect(
      again.analyses[0]!.result.views.map((view) =>
        view.settings.charts.map((chart) => chart.title)
      )
    ).toEqual([["Net margin"], ["Margin"], []]);
    // The same views save as the same text: an undo puts the file back.
    expect(rename(0, "Margin")).toBe(start["sales.eda"]);
  });

  it("keeps the size of a skipped shared chart through a move", async () => {
    const files = (header: string, text: string) =>
      memoryProjectFiles({
        "exploreda.eda": "source @sales path=sales.csv\n",
        "sales.csv": `region,${header}\nEast,1\nWest,2\n`,
        "sales.eda": text,
      });
    const text = `eda query=sales

row @one sales.region
bar @cost sales.cost

view First {
  layout {
    4: one one cost
    3: . . cost
  }
}

view Second {
  one
}
`;
    const folder = await readProjectFolder(files("other", text));
    const [first, second] = folder.analyses[0]!.result.views;
    const place = async (layout: object) => {
      const saved = analysisFileText(
        folder,
        "sales.eda",
        [
          {
            ...first!,
            settings: {
              ...first!.settings,
              charts: first!.settings.charts.map((chart) => ({
                ...chart,
                layout: { ...chart.layout, ...layout },
              })),
            },
          },
          second!,
        ],
        folder.project
      );
      const again = await readProjectFolder(files("cost", saved));
      return again.analyses[0]!.result.views[0]!.settings.charts.map(
        (chart) => [chart.id, chart.layout]
      );
    };
    expect(await place({ h: 5 })).toEqual([
      ["one", { x: 0, y: 0, w: 8, h: 5 }],
      ["cost", { x: 8, y: 0, w: 4, h: 7 }],
    ]);
    // A chart now covers its place, so it goes below, at its size.
    expect(await place({ w: 12 })).toEqual([
      ["one", { x: 0, y: 0, w: 12, h: 4 }],
      ["cost", { x: 0, y: 4, w: 4, h: 7 }],
    ]);
  });

  it("keeps every chart of an analysis whose data is missing", async () => {
    // The demo folder's data is fetched at build time, so a checkout has none.
    const demoDir = path.resolve(
      __dirname,
      "../../../../../docker/demo/project"
    );
    const files = Object.fromEntries(
      readdirSync(demoDir)
        .filter((name) => name.endsWith(".eda"))
        .map((name) => [name, readFileSync(path.join(demoDir, name), "utf8")])
    );
    const folder = await readProjectFolder(memoryProjectFiles(files));
    for (const analysis of folder.analyses) {
      const text = analysisFileText(
        folder,
        analysis.path,
        analysis.result.views,
        folder.project,
        analysis.result.name
      );
      for (const line of files[analysis.path]!.split("\n")) {
        if (/^\s*(metric|row|hist|table|line|bar|scatter)\b/.test(line)) {
          expect(text).toContain(line);
        }
      }
    }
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
    expect(written).toBe(text);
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
      await files.write(
        projectPath,
        projectFileText(folder, project),
        textVersion(folder.projectText)
      );
      const analysis = folder.analyses[0]!;
      await files.write(
        analysis.path,
        analysisFileText(
          folder,
          analysis.path,
          analysis.result.views,
          project,
          analysis.result.name
        ),
        textVersion(analysis.text)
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
