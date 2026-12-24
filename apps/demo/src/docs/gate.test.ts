import "exploreda";
import { chartRegistry as packageRegistry } from "exploreda/core";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exampleCoverage } from "@/demos/coverage";
import { examples } from "@/demos/examples";
import { catalogue } from "./catalogue";
import { GLANCES } from "./glance";
import { findDocsErrors, type DocsGateInput } from "./gate";
import { allTargets } from "./targets";
import {
  CHART_SETTING_KEYS,
  compositionWords,
  settingWords,
} from "exploreda/docs-kit";
import { liveExamples, type LiveExampleSpec } from "./live/examples";
import {
  CHART_SETTINGS,
  COMMON_SETTINGS,
} from "./reference/settingDescriptions";

const chartRegistry = packageRegistry as {
  getAll: () => Array<{ type: string }>;
};

const docsDir = join(__dirname);
const publicDir = join(docsDir, "../../public");

/** Every file under `public/`, as the URL path the site serves it at. */
function publicFiles(dir = publicDir, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? publicFiles(join(dir, entry.name), `${prefix}/${entry.name}`)
      : [`${prefix}/${entry.name}`]
  );
}

function currentInput(): DocsGateInput {
  const pageFiles = readdirSync(join(docsDir, "pages")).filter((file) =>
    file.endsWith(".mdx")
  );
  return {
    pages: catalogue,
    sources: Object.fromEntries(
      pageFiles.map((file) => [
        file.replace(/\.mdx$/, ""),
        readFileSync(join(docsDir, "pages", file), "utf8"),
      ])
    ),
    assets: existsSync(join(docsDir, "assets"))
      ? readdirSync(join(docsDir, "assets"))
      : [],
    targets: allTargets(chartRegistry.getAll().map(({ type }) => type)),
    exampleIds: examples.map(({ id }) => id),
    exampleFeatures: Object.fromEntries(
      exampleCoverage.map(({ exampleId, features }) => [
        exampleId,
        Object.keys(features),
      ])
    ),
    liveExamples: Object.fromEntries(
      Object.entries(liveExamples as Record<string, LiveExampleSpec>).map(
        ([id, spec]) => [
          id,
          {
            exampleId: spec.notebook === undefined ? spec.exampleId : undefined,
            data: spec.data,
            charts:
              spec.notebook === undefined
                ? spec.savedData.charts.map((chart) => chart.id)
                : [],
            surfaceCharts:
              spec.notebook === undefined && spec.surface
                ? [spec.surface.chart]
                : [],
          },
        ]
      )
    ),
    publicFiles: publicFiles(),
    settingKeys: CHART_SETTING_KEYS,
    settingWords: Object.fromEntries(
      Object.keys(CHART_SETTING_KEYS).map((type) => [
        type,
        [
          ...Object.keys(settingWords(type)),
          // A composition's page quotes the settings of its parts too.
          ...(type === "composition" ? compositionWords() : []),
        ],
      ])
    ),
    glanceTypes: Object.keys(GLANCES),
    commonDescriptions: COMMON_SETTINGS,
    chartDescriptions: CHART_SETTINGS,
  };
}

describe("docs gate", () => {
  it("finds no missing, broken, or stale docs", () => {
    expect(findDocsErrors(currentInput())).toEqual([]);
  });

  it("fails for a registered chart type without a page", () => {
    const input = currentInput();
    expect(
      findDocsErrors({ ...input, targets: [...input.targets, "chart:waffle"] })
    ).toEqual(['No page covers "chart:waffle"']);
  });

  it("fails for a renamed example or a page link that goes nowhere", () => {
    const input = currentInput();
    expect(
      findDocsErrors({
        ...input,
        pages: input.pages.map((page) =>
          page.topic === "scatter"
            ? { ...page, examples: ["renamed"], related: ["nowhere"] }
            : page
        ),
      })
    ).toEqual([
      'Page "scatter" links to missing page "nowhere"',
      'Page "scatter" uses unknown example "renamed"',
    ]);
  });

  it("fails for an example that does not show the page's chart", () => {
    const input = currentInput();
    expect(
      findDocsErrors({
        ...input,
        exampleFeatures: { ...input.exampleFeatures, "scatter-trace": [] },
      })
    ).toContain(
      'Page "scatter" uses example "scatter-trace", which does not show a scatter chart'
    );
  });

  it("fails for broken links and images inside a page", () => {
    const input = currentInput();
    expect(
      findDocsErrors({
        ...input,
        sources: {
          ...input.sources,
          bar: `import gone from "../assets/gone.png";\n${input.sources.bar}\n<DocsLink topic="pie">Pie</DocsLink> [x](/docs/radar) [y](/examples/nope)`,
        },
      })
    ).toEqual([
      'pages/bar.mdx links to missing page "pie"',
      'pages/bar.mdx links to missing page "radar"',
      'pages/bar.mdx links to unknown example "nope"',
      'pages/bar.mdx imports missing image "gone.png"',
    ]);
  });

  it("fails for a page file without a catalogue entry, or the reverse", () => {
    const input = currentInput();
    const sources = { ...input.sources };
    delete sources.rendering;
    expect(
      findDocsErrors({ ...input, sources: { ...sources, stray: "" } })
    ).toEqual([
      'Page "rendering" has no pages/rendering.mdx',
      "pages/stray.mdx has no catalogue entry",
    ]);
  });

  it("fails for a Dashboard text path a chart doesn't save", () => {
    const input = currentInput();
    expect(
      findDocsErrors({
        ...input,
        sources: {
          ...input.sources,
          bar: `${input.sources.bar}\nWrite \`barWidth=3\` or \`xAxis.scaleType=symlog\`.`,
        },
      })
    ).toEqual([
      'pages/bar.mdx quotes "barWidth=", but bar charts have no setting "barWidth"',
    ]);
  });

  it("fails for a missing live example, data file, or surface chart", () => {
    const input = currentInput();
    expect(
      findDocsErrors({
        ...input,
        sources: {
          ...input.sources,
          scatter: `${input.sources.scatter}\n<LiveExample id="ghost" />`,
        },
        liveExamples: {
          ...input.liveExamples,
          broken: {
            exampleId: "nope",
            data: "/datasets/gone.csv",
            charts: ["a"],
            surfaceCharts: ["b"],
          },
        },
      })
    ).toEqual([
      'pages/scatter.mdx uses missing live example "ghost"',
      'Live example "broken" opens unknown example "nope"',
      'Live example "broken" loads missing data "/datasets/gone.csv"',
      'Live example "broken" shows missing chart "b"',
    ]);
  });

  it("fails for a chart page without a glance, or with its own settings", () => {
    const input = currentInput();
    expect(
      findDocsErrors({
        ...input,
        glanceTypes: input.glanceTypes.filter((type) => type !== "bar"),
        sources: {
          ...input.sources,
          row: `${input.sources.row}\n<SettingsReference type="row" />\n`,
        },
      })
    ).toEqual([
      "pages/row.mdx renders a settings reference; chart pages get theirs from the page template",
      'Page "bar" has no entry in glance.ts for "bar"',
    ]);
  });

  it("fails for a new setting without a description, or a stale one", () => {
    const input = currentInput();
    expect(
      findDocsErrors({
        ...input,
        settingKeys: {
          ...input.settingKeys,
          bar: [...input.settingKeys.bar!, "barWidth"],
        },
        chartDescriptions: {
          ...input.chartDescriptions,
          bar: { ...input.chartDescriptions.bar, oldKnob: "Gone." },
        },
      })
    ).toEqual([
      'Setting "bar.barWidth" has no description',
      'Description for "bar.oldKnob", which is not a setting',
    ]);
  });
});
