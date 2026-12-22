/**
 * Whatever text a saved dashboard or project holds, the file that export
 * writes reads back as the same dashboard or project. The reader is the
 * judge: every string goes in every place, through the real writer and then
 * the real compiler.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { getChartDefinition } from "@/charts/registry";
import { registerAllCharts } from "@/charts/registerAllCharts";
import type { CompositionDefinition } from "@/components/charts/Composition/compositionTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import type { SavedChartSettings } from "@/types/SavedDataTypes";
import { compileDocument } from "./compile";
import { exportDocument } from "./export";
import { layoutLines } from "./layout";
import { normalizeChart } from "./normalize";
import { parseDocument } from "./parse";
import { encodeScalar, formatPath, parsePath } from "./paths";
import { compileProjectText, exportProjectText } from "./project";
import { compileViews, exportViews } from "./views";

beforeAll(() => registerAllCharts());

/** Every ASCII character, and the others a line or a scan can trip on. */
const CHARS = [
  ...Array.from({ length: 128 }, (_, code) => String.fromCharCode(code)),
  "\u0085",
  "\u00a0",
  "\u2028",
  "é",
  "漢",
  "🚲",
];
/** Text with a meaning of its own when nothing quotes it. */
const WORDS = [
  ...["true", "null", "unset", "12", "1e3", "-5", "1..2", "x..y", "2024-06-01"],
  ...["#1f2328", "@name", "$p", "string", "required", "many-to-one", "->"],
  ...["is-null", "count", "sum(x)", "mean", "layout", "view", "calc", "by"],
  ...["{x}", "x{}", "x{}=", "[x]", "a # b", 'q"=x', 'in" = out', 'Height (")'],
  ...["C:\\new\\table", "\\", '\\"', "\\u0041", " lead", "trail ", "a  b"],
];
const STRINGS = [
  ...new Set([...WORDS, ...CHARS.flatMap((c) => [c, `a${c}b`, `${c}a`])]),
].filter((text) => text.trim());

/** The strings that `check` finds changed, so a failure names them. */
function changed(check: (text: string) => boolean) {
  return STRINGS.filter((text) => {
    try {
      return !check(text);
    } catch {
      return true;
    }
  });
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;
const same = (a: unknown, b: unknown) => {
  try {
    expect(plain(a)).toEqual(plain(b));
    return true;
  } catch {
    return false;
  }
};

it("reads one written value, setting path, and layout cell back", () => {
  expect(
    changed((text) => {
      const written = encodeScalar(text);
      const { declarations, problems } = parseDocument(
        `row ${written} k=${written},${written} ${formatPath(["m", text])}{}=`
      );
      const [row] = declarations;
      const items = [
        ...row!.positional[0]!.value.items,
        ...row!.pairs[0]!.value.items,
      ];
      return (
        !problems.length &&
        declarations.length === 1 &&
        items.length === 3 &&
        items.every((item) => item.text === text) &&
        same(parsePath(row!.pairs[1]!.key), {
          segments: ["m", text],
          marker: "object",
        })
      );
    })
  ).toEqual([]);
});

describe("a dashboard", () => {
  const layout = { x: 0, y: 0, w: 6, h: 4 };
  const chart = (type: SavedChartSettings["type"], settings: object) =>
    ({
      ...getChartDefinition(type).createDefaultSettings(layout, "Cat"),
      id: "c1",
      ...settings,
    }) as SavedChartSettings;
  const callout = (attach: object, text = "Peak") => ({
    id: "c1-callout-1",
    type: "callout",
    text,
    attach,
    offset: { dx: 0, dy: 0 },
  });
  /** Each place a dashboard holds a name or text of the user's. */
  const PLACES: Record<
    string,
    (text: string, base: SavedDataStructure) => Partial<SavedDataStructure>
  > = {
    "a chart's field": (text) => ({ charts: [chart("row", { field: text })] }),
    "a chart's title": (text) => ({ charts: [chart("row", { title: text })] }),
    "a measure": (text) => ({
      charts: [
        chart("metric-card", { aggregation: "sum", measureField: text }),
      ],
    }),
    "a table column": (text) => ({
      charts: [
        chart("data-table", {
          columns: [{ id: text, field: text, width: 99 }],
        }),
      ],
    }),
    "a chart's filter": (text) => ({
      charts: [
        chart("row", {
          localFilters: [{ type: "range", field: text, min: 0, max: 5 }],
        }),
      ],
    }),
    "a callout's text": (text) => ({
      charts: [
        chart("row", {
          annotations: [callout({ kind: "category", value: "a" }, text)],
        }),
      ],
    }),
    "a callout's record": (text) => ({
      charts: [
        chart("scatter", {
          xField: "Revenue",
          yField: "Revenue",
          annotations: [
            callout({
              kind: "record",
              keyFields: [text, "Cat"],
              key: [1, text],
            }),
          ],
        }),
      ],
    }),
    "a field's label": (text) => ({
      fieldSettings: { [text]: { label: text, unit: text } },
    }),
    "a filter": (text) => ({
      workspaceFilters: [
        { type: "value", field: text, values: [1, 2] },
        { type: "value", field: "Cat", values: [text, "a"] },
      ],
    }),
    "the name": (text, base) => ({
      metadata: { ...base.metadata, name: text },
    }),
  };
  const meaning = (settings: SavedDataStructure) => ({
    name: settings.metadata.name,
    charts: settings.charts.map((item) => normalizeChart(item)),
    filters: settings.workspaceFilters ?? [],
    fields: settings.fieldSettings ?? {},
  });

  it.each(Object.keys(PLACES))("keeps any text in %s", (place) => {
    expect(
      changed((text) => {
        const rows = [
          { [text]: 1, Cat: "a", Revenue: 3 },
          { [text]: 2, Cat: text, Revenue: 4 },
        ];
        const base = compileDocument("row @c1 Cat", { rows }).settings;
        const next = { ...base, ...PLACES[place]!(text, base) };
        const { text: written, omitted } = exportDocument(next, { rows });
        const back = compileDocument(written, { rows });
        return (
          !omitted.length &&
          !back.diagnostics.length &&
          same(meaning(back.settings), meaning(next))
        );
      })
    ).toEqual([]);
  });

  it("keeps any unit name and repeat in a composition", () => {
    const rows = [{ Group: "A", Year: 1980, Jobs: 10 }];
    const base = compileDocument(
      `composition @c1 {
  scale numeric Year
  scale numeric Jobs
  unit Groups at=0,0 size=90x90 {
    repeat Group
    path Line x=Year y=Jobs orderField=Year seriesField=Group
  }
  note "Drop" at=0,0 on=Groups[A]
  override Groups[A] dx=4
}`,
      { rows }
    ).settings;
    expect(plain(base)).toMatchObject({
      charts: [{ composition: { elements: [{}, {}], overrides: [{}] } }],
    });
    const composition = (settings: SavedDataStructure) =>
      (settings.charts[0] as unknown as { composition: CompositionDefinition })
        .composition;
    expect(
      changed((text) => {
        const next = structuredClone(base);
        const { elements, overrides } = composition(next);
        for (const element of elements) {
          if (element.kind === "unit") {
            element.name = text;
          } else if ("anchor" in element) {
            Object.assign(element.anchor, { instanceKey: text });
          }
        }
        overrides[0]!.instanceKey = text;
        const { text: written } = exportDocument(next, { rows });
        const back = compileDocument(written, { rows });
        return (
          !back.diagnostics.length &&
          same(composition(back.settings), composition(next))
        );
      })
    ).toEqual([]);
  });

  it("keeps any view name, and any chart name in a layout", () => {
    const rows = [{ Cat: "a" }];
    const settings = compileDocument("row Cat", { rows }).settings;
    expect(
      changed((text) => {
        const { text: written } = exportViews(
          [
            { name: text, settings },
            { name: "Other", settings },
          ],
          { rows, name: "D" }
        );
        const { views } = compileViews(written, { rows });
        const [line] = layoutLines([{ name: text, layout }], 12)!;
        const cells = compileDocument(`row @a Cat\nlayout {\n${line}\n}`, {
          rows,
        }).diagnostics;
        // The layout names a chart this text doesn't have, and only that.
        return (
          views.length === 2 &&
          views[0]!.name === text &&
          cells.every(
            (item) => !/can't go|not a layout cell/.test(item.message)
          )
        );
      })
    ).toEqual([]);
  });
});

describe("a project", () => {
  const shop = readFileSync(
    path.resolve(__dirname, "../../../examples/shop/exploreda.eda"),
    "utf8"
  );
  const { project, paths } = compileProjectText(`${shop}
query @big glyph=■ {
  source orders
  calc margin = orders.amount * 0.2
  append @more orders match=a:b
  filter @web orders.channel = web
  aggregate @sums by=orders.channel {
    sum @total orders.amount
  }
}`);
  type Draft = typeof project;

  it("keeps any text in a name, label, value, field, and path", () => {
    expect(
      changed((text) => {
        const next = structuredClone(project) as Draft;
        const [source] = next.sources;
        const query = next.queries.at(-1)!;
        source!.name = source!.glyph = text;
        source!.fields.push({ id: text, name: text, type: "string" });
        next.relationships[0]!.name = text;
        query.name = query.frameLabel = query.glyph = text;
        for (const step of query.steps) {
          if (step.kind === "calculate") {
            step.label = text;
          } else if (step.kind === "append") {
            step.field = text;
            step.match = { [text]: text, "a:b": "c d" };
          } else if (step.kind === "filter") {
            step.fieldId = text;
            step.value = text;
          } else if (step.kind === "aggregate") {
            step.groupBy = [text, "orders.channel"];
            step.measures[0]!.label = text;
          }
        }
        const written = exportProjectText(next, {
          paths: { ...paths, orders: text },
        });
        const back = compileProjectText(written);
        return (
          !back.diagnostics.length &&
          same(back.project, next) &&
          back.paths.orders === text
        );
      })
    ).toEqual([]);
  });

  it("writes a formula with line breaks on its calc line", () => {
    const next = structuredClone(project) as Draft;
    const step = next.queries
      .at(-1)!
      .steps.find((item) => item.kind === "calculate")!;
    step.expression = `if(orders.channel == "a // b", // web
      1,
      2)`;
    const back = compileProjectText(exportProjectText(next));
    expect(back.diagnostics).toEqual([]);
    expect(
      back.project.queries
        .at(-1)!
        .steps.find((item) => item.kind === "calculate")
    ).toMatchObject({
      expression: 'if(orders.channel == "a // b", 1, 2)',
    });
  });
});
