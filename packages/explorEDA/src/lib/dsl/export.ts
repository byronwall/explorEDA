import type { datum } from "@/types/ChartTypes";
import type { Filter } from "@/types/FilterTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import type { FieldSettings } from "@/lib/fieldSettings";
import type { GridSettings, SavedChartSettings } from "@/types/SavedDataTypes";
import {
  compileDocument,
  isUntypedField,
  rowFieldTypes,
  type DslChartResult,
  type DslDiagnostic,
  type DslField,
} from "./compile";
import { normalizeChart } from "./normalize";
import {
  diffPaths,
  encodeScalar,
  formatPath,
  getPath,
  parsePath,
} from "./paths";
import { mapRowIdFilters } from "@/lib/rowIdFilters";
import { splitPair } from "./parse";
import { formulaLine } from "./quoting";
import { wordForPath } from "./schema";
import { layoutLines } from "./layout";
import { block } from "./print";
import { encodeValue, liftComposition } from "./composition";
import { axisValue, liftAnnotations, type DateAxes } from "./annotations";
import { liftListChildren } from "./lists";
import { FIELD_SETTING_WORDS, GRID_SETTING_WORDS } from "./settingKeys";

export interface DslExportOptions {
  /** The rows the dashboard shows; text is checked against their fields. */
  rows: Array<Record<string, datum>>;
  /** The fields the rows have, as `compileDocument` takes them. */
  fields?: readonly DslField[];
}

export interface DslExportResult {
  text: string;
  /** Parts of the dashboard the text does not carry yet. Empty when whole. */
  omitted: string[];
}

const TYPE_WORDS = {
  numeric: "num",
  categorical: "cat",
  datetime: "date",
  boolean: "bool",
} as const;

const IDENTIFIER = /^[A-Za-z_][\w]*$/;
const GENERATED_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * A range as text: `0..2` includes both ends. A strict end reads as
 * interval brackets, `[0..2)` or `(12..)`, and an open end takes a
 * parenthesis.
 */
export function rangeText(filter: {
  min?: number | string;
  max?: number | string;
  minExclusive?: boolean;
  maxExclusive?: boolean;
}) {
  const body = `${filter.min ?? ""}..${filter.max ?? ""}`;
  if (!filter.minExclusive && !filter.maxExclusive) return body;
  const open = filter.minExclusive || filter.min === undefined ? "(" : "[";
  const close = filter.maxExclusive || filter.max === undefined ? ")" : "]";
  return `${open}${body}${close}`;
}

/**
 * `where.` text for a chart's filters, or the bare `field=` pairs of a
 * `filter` line, or undefined when one needs records.
 */
function filterPairs(
  prefix: "where" | "select" | undefined,
  filters: Filter[],
  /** Whether the reader takes a range on the filter's field as dates. */
  readsDates: (filter: Filter) => boolean
): string[] | undefined {
  const fields = filters.map((filter) => filter.field);
  if (new Set(fields).size !== fields.length) {
    return undefined;
  }
  const pairs: string[] = [];
  for (const filter of filters) {
    const field = (prefix ? `${prefix}.` : "") + formatPath([filter.field]);
    switch (filter.type) {
      case "value":
        if (
          !filter.values.length ||
          filter.values.some((value) => value === undefined || value === "")
        ) {
          return undefined;
        }
        pairs.push(
          `${field}=${filter.values.map((value) => encodeScalar(value as string | number | boolean | null)).join(",")}`
        );
        break;
      case "range":
      case "date-range": {
        if ((filter.type === "date-range") !== readsDates(filter)) {
          return undefined;
        }
        if (filter.min === undefined && filter.max === undefined) {
          return undefined;
        }
        pairs.push(`${field}=${rangeText(filter)}`);
        break;
      }
      case "spec-status":
        pairs.push(`${field}.spec=${filter.region}`);
        break;
      case "missingness-inputs":
        if (prefix !== "select") {
          return undefined;
        }
        pairs.push(`inputSelection=${filter.side}`);
        break;
      case "missingness-pattern":
        // A joint-missingness chart's selection reads as its own paths.
        if (prefix !== "select") {
          return undefined;
        }
        pairs.push("patterns[]=");
        filter.patterns.forEach((pattern, index) =>
          pairs.push(
            `patterns.${index}[]=${pattern.map((name) => encodeScalar(name)).join(",")}`
          )
        );
        break;
      case "text":
        pairs.push(
          `${field}.${filter.operator}=${JSON.stringify(filter.value)}`
        );
        break;
    }
  }
  return pairs;
}

/** An aggregation as a call: count, sum(Revenue), avg("Net sales"). */
export function callFor(aggregation: string, field: string | undefined) {
  if (aggregation === "count" || !field) {
    return "count";
  }
  return `${aggregation === "average" ? "avg" : aggregation}(${encodeValue(field)})`;
}

/** Chart words whose head names one field. */
const ONE_FIELD: Record<string, string> = {
  row: "row",
  boxplot: "boxplot",
  calendar: "calendar",
  ecdf: "ecdf",
  heatmap: "heatmap",
};

/** Chart words that need nothing in the head. */
const BARE: Record<string, string> = {
  line: "line",
  pivot: "pivot",
  sankey: "sankey",
  hierarchy: "hierarchy",
  markdown: "markdown",
  map: "map",
  summary: "summary",
  composition: "composition",
};

function headFor(chart: SavedChartSettings): string {
  const name = (field: string | undefined) => encodeScalar(field ?? "");
  switch (chart.type) {
    case "scatter":
      return `scatter x=${name(chart.xField)} y=${name(chart.yField)}`;
    case "bar":
      return `${chart.forceString ? "bar" : "hist"} ${name(chart.field)}`;
    case "metric-card":
      return `metric ${callFor(chart.aggregation, chart.measureField)}`;
    case "data-table":
      // Columns with their own settings are written as column lines.
      return chart.columns.length &&
        chart.columns.every(
          (column) =>
            column.id === column.field && Object.keys(column).length === 2
        )
        ? `table ${chart.columns.map((column) => name(column.field)).join(",")}`
        : "table";
    case "joint-missingness":
      // Its patterns name these fields, so they read before the selection.
      return [
        `chart joint-missingness fields[]=${chart.fields.map(name).join(",")}`,
        // inputSelection= reads this rule.
        ...(chart.eligibility
          ? [
              `eligibility.fields[]=${chart.eligibility.fields.map(name).join(",")}`,
              `eligibility.requirement=${chart.eligibility.requirement}`,
            ]
          : []),
      ].join(" ");
    case "parallel-coordinates":
      return chart.axes.length && chart.axes.every((axis) => !axis.inverted)
        ? `parallel ${chart.axes.map((axis) => name(axis.field)).join(",")}`
        : "parallel";
  }
  if (ONE_FIELD[chart.type] && chart.field) {
    return `${ONE_FIELD[chart.type]} ${name(chart.field)}`;
  }
  if (BARE[chart.type]) {
    return BARE[chart.type]!;
  }
  return `chart ${chart.type}${chart.field ? ` field=${name(chart.field)}` : ""}`;
}

/** Which axes of a chart show dates, so annotation values read as dates. */
function dateAxes(
  chart: SavedChartSettings,
  types: Record<string, string>
): DateAxes {
  const record = chart as unknown as Record<string, unknown>;
  const xField = (record.xField ?? record.field) as string | undefined;
  const yField = record.yField as string | undefined;
  return {
    x: !!xField && types[xField] === "datetime",
    y: !!yField && types[yField] === "datetime",
  };
}

/** An axis range on a date axis reads as an ISO date: x.min=2021-02-07. */
function dateLimit(token: string, axes: DateAxes): string {
  const match = /^(x|y)\.(min|max)=(-?[\d.]+)$/.exec(token);
  return match && axes[match[1] as "x"] && Number.isFinite(Number(match[3]))
    ? `${match[1]}.${match[2]}=${axisValue(Number(match[3]), true)}`
    : token;
}

/** The field a chart's head names, which it goes by without an @name. */
function implicitField(chart: SavedChartSettings): string | undefined {
  if (
    ["scatter", "metric-card", "data-table", "summary"].includes(chart.type)
  ) {
    return undefined;
  }
  return chart.field || undefined;
}

/**
 * The name each chart goes by in text, and whether the text must write it.
 * A chart keeps a readable saved ID. Otherwise it goes by its field when no
 * other chart shares it, or by its type and a number.
 */
function chartHandles(charts: SavedChartSettings[]) {
  const fields = charts.map(implicitField);
  const counts = new Map<string, number>();
  for (const field of fields) {
    if (field !== undefined) {
      counts.set(field, (counts.get(field) ?? 0) + 1);
    }
  }
  const readable = charts.map(
    (chart) => !GENERATED_ID.test(chart.id) && /^[\w-]+$/.test(chart.id)
  );
  const taken = new Set(
    charts.flatMap((chart, index) => (readable[index] ? [chart.id] : []))
  );
  const unique = (field: string | undefined) =>
    field !== undefined && counts.get(field) === 1;
  const names: string[] = [];
  const written: boolean[] = [];
  charts.forEach((chart, index) => {
    const field = fields[index];
    if (readable[index]) {
      names.push(chart.id);
      // Compile names an unnamed chart by its field when it can.
      written.push(!(unique(field) && field === chart.id));
      return;
    }
    if (unique(field) && !taken.has(field!)) {
      names.push(field!);
      taken.add(field!);
      written.push(false);
      return;
    }
    let count = 1;
    while (taken.has(`${chart.type}-${count}`)) {
      count++;
    }
    const name = `${chart.type}-${count}`;
    taken.add(name);
    names.push(name);
    written.push(true);
  });
  return { names, written };
}

/** Writes a `path=value` pair with the setting's word when it has one. */
function toWord(type: string, pair: string, base: unknown): string {
  const [key, value] = splitPair(pair) ?? [pair, ""];
  const path = parsePath(key);
  if (!path) {
    return pair;
  }
  // A setting that is a list reads a,b without [] once compile knows it is.
  // Records in a list are rewritten whole, so a list inside one keeps [].
  const list =
    path.marker === "list" &&
    !path.segments.some((segment) => /^\d+$/.test(segment)) &&
    Array.isArray(getPath(base, path.segments));
  if (path.marker && !list) {
    return pair;
  }
  const joined = path.segments.join(".");
  // size= takes a field or a number, so it writes both of these.
  const word =
    type === "scatter" && (joined === "sizeField" || joined === "pointSize")
      ? "size"
      : wordForPath(type, joined);
  return `${word ?? formatPath(path.segments)}=${value}`;
}

/** Text for one dashboard, split into what views share and what each owns. */
export interface DslExportParts {
  /** The `dashboard name=` line. */
  name: string;
  /** Field settings, calculations, color scales, and grouped summaries. */
  shared: DslSharedPart[];
  /** The grid, the Rows view, and the charts. */
  view: string[][];
  /** The Rows view and workspace filter lines. */
  context: string[];
  /** Each chart, in order, as the pieces of its declaration. */
  charts: DslChartPart[];
  /** The layout block. */
  layout: string[];
  omitted: string[];
}

/** One shared definition's lines, so views' definitions can merge. */
export interface DslSharedPart {
  kind: (typeof SHARED_KINDS)[number];
  /** The field, calculation, scale, or summary the lines define. */
  name: string;
  lines: string[];
}

/**
 * The order shared definitions are written in: source fields; calculations
 * and their settings; color scales and grouped summaries.
 */
const SHARED_KINDS = ["field", "calc", "calcField", "scale", "group"] as const;

/** Shared definitions as the blocks the text shows, a blank line between. */
export function sharedBlocks(parts: DslSharedPart[]): string[][] {
  const lines = (...kinds: DslSharedPart["kind"][]) =>
    kinds.flatMap((kind) =>
      parts.filter((part) => part.kind === kind).flatMap((part) => part.lines)
    );
  return [
    lines("field"),
    lines("calc", "calcField"),
    lines("scale", "group"),
  ].filter((block) => block.length);
}

/** One chart's declaration, in pieces, so views can share charts. */
export interface DslChartPart {
  id: string;
  /** What the text calls the chart: its @name, or its field. */
  name: string;
  /** The chart word and subject, with @name when the text must write it. */
  head: string;
  tokens: string[];
  children: string[];
}

/** The deprecated axis `min` and `max` mean nothing; text never writes them. */
const AXIS_PLACEHOLDER = /^[xy]Axis\.(min|max)=/;

/**
 * Writes the current dashboard as text that rebuilds it. Each chart is its
 * short form plus a path for every setting that differs from what the short
 * form builds, so the text stays brief and the rebuild stays exact.
 */
export function exportDocument(
  settings: SavedDataStructure,
  options: DslExportOptions
): DslExportResult {
  const parts = exportParts(settings, options);
  const blocks = [
    [parts.name, ...(parts.view[0] ?? [])],
    ...sharedBlocks(parts.shared),
    ...parts.view.slice(1),
  ].filter((block) => block.length);
  const text = `${blocks.map((block) => block.join("\n")).join("\n\n")}\n`;
  const { skippedCharts, diagnostics } = compileDocument(text, {
    ...options,
    geometryAssets: settings.geometryAssets,
  });
  return {
    text,
    omitted: [
      ...parts.omitted,
      ...skippedCharts.map((chart) => skippedChart(chart, diagnostics)),
    ],
  };
}

/**
 * Names a chart that the written text holds and opening it skips, such as
 * one whose measure the rows no longer have, with the reader's reason.
 */
export function skippedChart(
  { line, subject }: DslChartResult,
  diagnostics: DslDiagnostic[]
) {
  const reason = diagnostics.find(
    (item) => item.effect === "chart-skipped" && item.line === line
  );
  return `${subject}: opening the text skips this chart. ${reason?.message ?? ""}`.trim();
}

export function exportParts(
  saved: SavedDataStructure,
  options: DslExportOptions
): DslExportParts {
  // Text names a brushed range's rows, since a position can be another row
  // later.
  const settings = mapRowIdFilters(saved, (filter) => {
    if (filter.type === "value") return filter;
    const { rowKeys, ...range } = filter;
    return rowKeys?.length
      ? { type: "value", field: filter.field, values: rowKeys }
      : range;
  });
  const omitted: string[] = [];
  const types = rowFieldTypes(options.rows, options.fields);
  const calcNames = new Set(
    settings.calculations.map((calc) => calc.resultColumnName)
  );

  // As the reader types a field: its own setting, then its values, then, when
  // it has neither, the ends of the range.
  const readsDates = ({ field, type }: Filter) => {
    const set = calcNames.has(field)
      ? undefined
      : settings.fieldSettings?.[field]?.type;
    if (set) return set === "datetime";
    return field in types && isUntypedField(field, options.rows, options.fields)
      ? type === "date-range"
      : types[field] === "datetime";
  };

  const workspace: string[] = [
    `dashboard ${JSON.stringify(settings.metadata.name)}`,
  ];
  const grid = Object.entries(GRID_SETTING_WORDS).flatMap(
    ([key, { word, fallback }]) => {
      const value = settings.gridSettings[key as keyof GridSettings];
      return value === undefined || value === fallback
        ? []
        : [`${word}=${value}`];
    }
  );
  if (grid.length) {
    workspace.push(`grid ${grid.join(" ")}`);
  }
  if (settings.theme) {
    workspace.push(`theme ${settings.theme.id}`);
  }

  const fieldParts = (
    names: string[],
    kind: "field" | "calcField"
  ): DslSharedPart[] =>
    names.flatMap((field) => {
      const value = settings.fieldSettings?.[field];
      if (!value || !Object.keys(value).length) {
        return [];
      }
      const pairs = Object.entries(value).flatMap(([key, item]) => {
        if (item === undefined) {
          return [];
        }
        const word = FIELD_SETTING_WORDS[key as keyof FieldSettings];
        if (!word) {
          omitted.push(`field ${field}: ${key} has no text form`);
          return [];
        }
        if (key === "type") {
          return calcNames.has(field)
            ? []
            : [`${word}=${TYPE_WORDS[item as keyof typeof TYPE_WORDS]}`];
        }
        if (Array.isArray(item)) {
          return [
            `${word}=${item.map((token) => JSON.stringify(token)).join(",")}`,
          ];
        }
        return [
          `${word}=${typeof item === "string" ? encodeValue(item) : item}`,
        ];
      });
      const lines = block(`field ${encodeScalar(field)}`, pairs);
      return lines.length ? [{ kind, name: field, lines }] : [];
    });
  const sourceSettings = Object.keys(settings.fieldSettings ?? {}).filter(
    (field) => !calcNames.has(field)
  );
  const sourceFieldParts = fieldParts(sourceSettings, "field");
  const calcFieldParts = fieldParts([...calcNames], "calcField");
  const linesOf = (parts: DslSharedPart[]) =>
    parts.flatMap((part) => part.lines);
  const calcLines = settings.calculations.flatMap((calc) => [
    `calc ${IDENTIFIER.test(calc.resultColumnName) ? calc.resultColumnName : JSON.stringify(calc.resultColumnName)} = ${formulaLine(calc.expression)}`,
  ]);

  // Build a skeleton from each chart's short form, then add what differs.
  // Charts are compared in full, so a partial saved axis reads as default.
  const charts = settings.charts.map((chart) => normalizeChart(chart));
  const { names, written } = chartHandles(charts);
  // Charts that overlap can't be drawn as layout lines; each gets at=.
  const layoutText = layoutLines(
    charts.map((chart, index) => ({
      name: names[index]!,
      layout: chart.layout,
    })),
    settings.gridSettings.columnCount
  );
  const heads = charts.map((chart, index) => {
    const pairs = [`@${names[index]}`];
    if (!layoutText) {
      const { x, y, w, h } = chart.layout;
      pairs.push(`at=${x},${y},${w},${h}`);
    }
    // color= also builds a scale; a chart saved without one says so.
    if (chart.colorField) {
      pairs.push(
        `${chart.colorScaleId ? "color" : "colorField"}=${encodeScalar(chart.colorField)}`
      );
    }
    const local = chart.localFilters?.length
      ? filterPairs("where", chart.localFilters, readsDates)
      : [];
    const linked = chart.filters.length
      ? filterPairs("select", chart.filters, readsDates)
      : [];
    // The name reads right after the chart word: scatter @size x=… y=….
    const [word, ...rest] = headFor(chart).split(" ");
    const lead = word === "chart" ? 2 : 1;
    const parts = [word!, ...rest];
    const extras = [...pairs.slice(1), ...(local ?? []), ...(linked ?? [])];
    const withName = (name: string[]) =>
      [...parts.slice(0, lead), ...name, ...parts.slice(lead)].join(" ");
    return {
      head: withName(written[index] ? [pairs[0]!] : []),
      pairs: extras,
      // The skeleton names each chart by position, whatever the text calls it.
      skeleton: [withName([`@__c${index}`]), ...extras].join(" "),
    };
  });
  // Shared definitions keep their IDs, so charts can point at them.
  const known = new Set([...Object.keys(types), ...calcNames]);
  const scaleHeads = settings.colorScales.map((scale) => {
    const field =
      scale.sourceField && known.has(scale.sourceField)
        ? ` field=${encodeScalar(scale.sourceField)}`
        : "";
    // Each value's color reads as a map; theme settings follow as their own.
    const map =
      scale.type === "categorical" && scale.mapping.length
        ? ` map=${scale.mapping
            .map(([value, color]) => `${encodeValue(value)}:${color}`)
            .join(",")}`
        : "";
    return `scale @${scale.id}${field}${map}`;
  });
  const groupHeads = (settings.aggregates ?? []).map(
    (spec) =>
      `group @${spec.id} ${callFor(spec.aggregation, spec.measureField)}${spec.groupField ? ` by=${encodeValue(spec.groupField)}` : ""}`
  );
  const skeleton = [
    ...workspace,
    ...linesOf(sourceFieldParts),
    ...calcLines,
    ...linesOf(calcFieldParts),
    ...scaleHeads,
    ...groupHeads,
    "rows",
    ...heads.map(({ skeleton }) => skeleton),
  ].join("\n");
  const base = compileDocument(
    skeleton,
    {
      rows: options.rows,
      fields: options.fields,
      geometryAssets: settings.geometryAssets,
    },
    { keepIncomplete: true }
  );
  const record = (value: unknown) => value as Record<string, unknown>;
  const diffRecord = (built: unknown, next: unknown, skip: string[]) =>
    [...new Set([...Object.keys(record(built)), ...Object.keys(record(next))])]
      .filter((key) => !skip.includes(key))
      .flatMap((key) =>
        diffPaths(record(built)[key], record(next)[key], [key])
      );
  const scaleParts = settings.colorScales.map((scale, index): DslSharedPart => {
    const built = base.settings.colorScales.find(
      (item) => item.id === scale.id
    );
    return {
      kind: "scale",
      name: scale.id,
      lines: block(
        scaleHeads[index]!,
        diffRecord(built ?? {}, scale, ["id"]).map((pair) =>
          toWord("", pair, built)
        )
      ),
    };
  });
  const groupParts = (settings.aggregates ?? []).map(
    (spec, index): DslSharedPart => {
      const built = base.settings.aggregates?.find(
        (item) => item.id === spec.id
      );
      return {
        kind: "group",
        name: spec.id,
        lines: block(groupHeads[index]!, diffRecord(built ?? {}, spec, ["id"])),
      };
    }
  );
  // The Rows view reads like a table: where. filters and column lines.
  const rows = settings.rowsSettings;
  const rowsFilters = rows?.filters.length
    ? filterPairs("where", rows.filters, readsDates)
    : [];
  const rowsColumns = rows
    ? liftListChildren(
        "data-table",
        rows as unknown as Record<string, unknown>,
        base.settings.rowsSettings as unknown as Record<string, unknown>
      )
    : { lines: [], keys: [] };
  const rowsPairs = rows
    ? [
        ...(rowsFilters ?? []),
        ...diffRecord(base.settings.rowsSettings, rows, [
          ...rowsColumns.keys,
          ...(rowsFilters ? ["filters"] : []),
        ]).map((pair) => toWord("", pair, base.settings.rowsSettings)),
      ]
    : [];
  // A Rows view left at its defaults says nothing, so it isn't written.
  const rowsLines =
    rows && (rowsPairs.length || rowsColumns.lines.length)
      ? block("rows", rowsPairs, rowsColumns.lines)
      : [];
  // One `filter` line per workspace filter, so each reads on its own.
  const filterLines = (settings.workspaceFilters ?? []).flatMap((filter) => {
    const pairs = filterPairs(undefined, [filter], readsDates);
    if (!pairs) {
      omitted.push(
        `filter ${filter.field}: its values have no text form, such as a blank value`
      );
      return [];
    }
    return pairs.map((pair) => `filter ${pair}`);
  });
  const baseCharts = new Map(
    base.settings.charts.map((chart) => [chart.id, chart])
  );

  const chartParts = charts.flatMap((chart, index): DslChartPart[] => {
    const built = baseCharts.get(`__c${index}`);
    const { head, pairs } = heads[index]!;
    if (!built) {
      omitted.push(`${head}: the chart could not be rebuilt from its fields`);
      return [];
    }
    const graphic =
      chart.type === "composition"
        ? liftComposition(chart.composition)
        : undefined;
    const lists = liftListChildren(
      chart.type,
      chart as unknown as Record<string, unknown>,
      built as unknown as Record<string, unknown>
    );
    const annotations = chart.annotations?.length
      ? liftAnnotations(chart.annotations, chart.id, dateAxes(chart, types))
      : [];
    const skip = new Set([
      "id",
      "type",
      "layout",
      ...(graphic ? ["composition"] : []),
      ...lists.keys,
      ...(annotations.length ? ["annotations"] : []),
    ]);
    const extra: string[] = [];
    for (const key of new Set([...Object.keys(built), ...Object.keys(chart)])) {
      if (skip.has(key)) {
        continue;
      }
      extra.push(
        ...diffPaths(
          (built as unknown as Record<string, unknown>)[key],
          (chart as unknown as Record<string, unknown>)[key],
          [key]
        ).filter((pair) => !AXIS_PLACEHOLDER.test(pair))
      );
    }
    return [
      {
        id: chart.id,
        name: names[index]!,
        head,
        tokens: [
          ...pairs,
          ...(graphic?.head ?? []),
          ...extra.map((pair) =>
            dateLimit(toWord(chart.type, pair, built), dateAxes(chart, types))
          ),
        ],
        children: [...(graphic?.body ?? []), ...lists.lines, ...annotations],
      },
    ];
  });
  const chartLines = chartParts.flatMap((part) =>
    block(part.head, part.tokens, part.children)
  );
  const layoutBlock = layoutText?.length
    ? ["layout {", ...layoutText.map((line) => `  ${line}`), "}"]
    : [];

  return {
    name: workspace[0]!,
    shared: [
      ...sourceFieldParts,
      ...settings.calculations.map(
        (calc, index): DslSharedPart => ({
          kind: "calc",
          name: calc.resultColumnName,
          lines: [calcLines[index]!],
        })
      ),
      ...calcFieldParts,
      ...scaleParts,
      ...groupParts,
    ],
    // The grid line rides with the name in a single-view export.
    view: [
      workspace.slice(1),
      [...rowsLines, ...filterLines, ...chartLines, ...layoutBlock],
    ],
    context: [...rowsLines, ...filterLines],
    charts: chartParts,
    layout: layoutBlock,
    omitted,
  };
}
