import { ChartSettings } from "@/types/ChartTypes";
import { aggregationLabel } from "@/lib/aggregates";
import { getChartDefinition } from "@/charts/registry";

const chartNames: Record<string, string> = {
  map: "Map",
  row: "Row chart",
  bar: "Bar chart",
  scatter: "Scatter plot",
  line: "Line chart",
  boxplot: "Box plot",
  "3d-scatter": "3D scatter plot",
  pivot: "Pivot table",
  "data-table": "Data table",
  summary: "Summary table",
  "color-legend": "Color legend",
  markdown: "Markdown note",
  sankey: "Sankey diagram",
  hierarchy: "Hierarchy",
  "parallel-coordinates": "Parallel coordinates",
  "scatter-matrix": "Scatter matrix",
  calendar: "Calendar heatmap",
  heatmap: "Heatmap",
  ecdf: "Cumulative distribution",
  "metric-card": "Metric card",
  composition: "Composition",
  waterfall: "Waterfall",
  donut: "Donut",
  funnel: "Funnel",
  retention: "Retention",
  timeline: "Timeline",
  "joint-missingness": "Joint missingness",
};

export function getChartTitle(
  settings: ChartSettings,
  getFieldLabel: (field: string) => string = (field) => field
): string {
  const title = settings.title.trim();
  if (
    settings.type === "color-legend" &&
    settings.fields.length === 1 &&
    (!title || settings.title === "Color Legend")
  ) {
    return getFieldLabel(settings.fields[0]!);
  }
  if (title) {
    return title;
  }

  if (settings.type === "line" && settings.time) {
    const metric =
      settings.time.aggregation === "count"
        ? "Rows"
        : `${aggregationLabel(settings.time.aggregation)} of ${getFieldLabel(settings.time.measureField ?? "")}`;
    return `${metric} by ${settings.time.interval}`;
  }

  if (settings.type === "metric-card") {
    if (settings.aggregation === "count")
      return settings.entityField
        ? `Distinct ${getFieldLabel(settings.entityField)}`
        : "Matching rows";
    const metric = aggregationLabel(settings.aggregation);
    const once = settings.entityField
      ? `, once per ${getFieldLabel(settings.entityField)}`
      : "";
    return settings.measureField
      ? `${metric} of ${getFieldLabel(settings.measureField)}${once}`
      : "Metric card";
  }
  if (settings.type === "donut") {
    if (!settings.field) return getChartDefinition(settings.type).name;
    const field = getFieldLabel(settings.field);
    return settings.aggregation === "sum" && settings.measureField
      ? `Share of ${getFieldLabel(settings.measureField)} by ${field}`
      : `Share of rows by ${field}`;
  }
  if (settings.type === "funnel") {
    const first = settings.steps[0];
    const last = settings.steps[settings.steps.length - 1];
    return settings.steps.length >= 2 && settings.entityField
      ? `${getFieldLabel(settings.entityField)} from ${String(first)} to ${String(last)}`
      : getChartDefinition(settings.type).name;
  }
  if (settings.type === "joint-missingness") {
    return `Missing together: ${settings.fields.map(getFieldLabel).join(", ")}`;
  }
  if (settings.type === "timeline") {
    return settings.field
      ? `${getFieldLabel(settings.field)} timeline`
      : getChartDefinition(settings.type).name;
  }
  if (settings.type === "retention") {
    return settings.entityField
      ? `${getFieldLabel(settings.entityField)} retention by ${settings.period}`
      : getChartDefinition(settings.type).name;
  }
  if (settings.type === "waterfall") {
    const [start, end] = settings.states;
    return start?.label && end?.label && settings.field
      ? `${start.label} to ${end.label} by ${getFieldLabel(settings.field)}`
      : getChartDefinition(settings.type).name;
  }
  if (settings.type === "sankey") {
    const labels = settings.stages.filter(Boolean).map(getFieldLabel);
    return labels.length > 1
      ? `${labels.join(" → ")}`
      : getChartDefinition(settings.type).name;
  }
  if (settings.type === "hierarchy") {
    const labels = settings.levels.filter(Boolean).map(getFieldLabel);
    return labels.length
      ? labels.join(" › ")
      : getChartDefinition(settings.type).name;
  }
  if (settings.type === "scatter-matrix") {
    const labels = settings.fields.filter(Boolean).map(getFieldLabel);
    return labels.length
      ? labels.length > 3
        ? `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`
        : labels.join(", ")
      : getChartDefinition(settings.type).name;
  }
  if (settings.type === "parallel-coordinates") {
    const labels = settings.axes
      .filter((axis) => axis.field)
      .map((axis) => getFieldLabel(axis.field));
    return labels.length
      ? labels.length > 3
        ? `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`
        : labels.join(", ")
      : getChartDefinition(settings.type).name;
  }
  const field =
    settings.type === "bar" ||
    settings.type === "row" ||
    settings.type === "boxplot" ||
    settings.type === "calendar" ||
    settings.type === "heatmap" ||
    settings.type === "ecdf"
      ? settings.field
      : settings.type === "scatter" || settings.type === "3d-scatter"
        ? settings.yField
        : settings.type === "line" && settings.seriesField.length === 1
          ? settings.seriesField[0]
          : undefined;
  if (!field) {
    return getChartDefinition(settings.type).name;
  }
  const label = field === "__ID" ? "Row sequence" : getFieldLabel(field);
  if (settings.type === "bar") {
    return `Distribution of ${label}`;
  }
  if (settings.type === "row") {
    return `Rows by ${label}`;
  }
  if (settings.type === "calendar") {
    return `${label} by day`;
  }
  if (settings.type === "heatmap") {
    return settings.columnField
      ? `${label} by ${getFieldLabel(settings.columnField)}`
      : `Heatmap · ${label}`;
  }
  if (settings.type === "ecdf") {
    return `Cumulative share of ${label}`;
  }
  return `${getChartDefinition(settings.type).name} · ${label}`;
}

/**
 * Every string held under a `field`, `…Field`, `fields`, or `…Fields` key,
 * at any depth: the fields a nested definition names.
 */
export function namedFields(value: unknown, key = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => namedFields(item, key));
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([childKey, child]) =>
      namedFields(child, childKey)
    );
  }
  return typeof value === "string" && value && /(^f|F)ields?$/.test(key)
    ? [value]
    : [];
}

export function getChartFields(settings: ChartSettings): string[] {
  const fields = (() => {
    switch (settings.type) {
      case "bar":
        return [settings.field, settings.seriesField, settings.colorField];
      case "line":
        return settings.time
          ? [
              settings.xField,
              settings.time.aggregation === "count"
                ? undefined
                : settings.time.measureField,
              settings.time.splitField,
              settings.colorField,
            ]
          : [settings.xField, ...settings.seriesField, settings.colorField];
      case "map":
        return [
          settings.latitudeField,
          settings.longitudeField,
          settings.labelField,
          settings.colorField,
          settings.sizeField,
          settings.regionField,
          settings.measureField,
        ];
      case "scatter":
        return [
          settings.xField,
          settings.yField,
          settings.colorField,
          settings.sizeField,
          settings.labelField,
          settings.connect?.orderField,
          settings.connect?.groupField,
        ];
      case "3d-scatter":
        return [
          settings.xField,
          settings.yField,
          settings.zField,
          settings.colorField,
          settings.sizeField,
        ];
      case "pivot":
        return [
          ...settings.rowFields,
          settings.columnField,
          ...settings.valueFields.map((field) => field.field),
        ];
      case "data-table":
        return settings.columns.map((column) => column.field);
      case "color-legend":
        return settings.fields;
      case "sankey":
        return [...settings.stages, settings.measureField];
      case "hierarchy":
        return [...settings.levels, settings.measureField];
      case "parallel-coordinates":
        return [
          ...settings.axes.map((axis) => axis.field),
          settings.colorField,
        ];
      case "scatter-matrix":
        return [...settings.fields, settings.colorField];
      case "calendar":
        return [settings.field, settings.measureField];
      case "heatmap":
        return [settings.field, settings.columnField, settings.measureField];
      case "metric-card":
        return [
          settings.aggregation === "count" ? undefined : settings.measureField,
          settings.entityField,
          settings.trendField,
        ];
      case "joint-missingness":
        return [...settings.fields, settings.groupField];
      case "timeline":
        return [
          settings.field,
          settings.startField,
          settings.endField,
          settings.colorField,
        ];
      case "funnel":
      case "retention":
        return [settings.entityField, settings.field, settings.timeField];
      case "donut":
        return [
          settings.field,
          settings.aggregation === "sum" ? settings.measureField : undefined,
        ];
      case "waterfall":
        return [
          settings.field,
          settings.parentField,
          ...(settings.aggregation === "count"
            ? []
            : [
                settings.measureField,
                ...settings.states.map((state) => state.measureField),
              ]),
          ...settings.states.flatMap((state) =>
            state.filters.map((filter) => filter.field)
          ),
        ];
      case "composition":
        return namedFields(settings.composition);
      default:
        return [settings.field, settings.colorField];
    }
  })();

  return Array.from(
    new Set(fields.filter((field): field is string => Boolean(field)))
  );
}

export function getChartAxisFields(settings: ChartSettings): {
  x?: string;
  y?: string;
} {
  switch (settings.type) {
    case "bar":
      return { x: settings.field };
    case "row":
      return { y: settings.field };
    case "scatter":
      return { x: settings.xField, y: settings.yField };
    case "line":
      return {
        x: settings.xField,
        y: settings.time
          ? settings.time.measureField
          : settings.seriesField.length === 1
            ? settings.seriesField[0]
            : undefined,
      };
    case "boxplot":
      return { y: settings.field };
    case "ecdf":
      return { x: settings.field };
    case "3d-scatter":
      return { x: settings.xField, y: settings.yField };
    default:
      return {};
  }
}

export function getChartAxisLabel(
  field: string | undefined,
  local: string,
  getFieldLabel: (field: string) => string = (value) => value
): string {
  return (
    local ||
    (field === "__ID" ? "Row sequence" : field ? getFieldLabel(field) : "")
  );
}

export function getChartSummary(
  settings: ChartSettings,
  getFieldLabel: (field: string) => string = (field) => field
): string {
  if (settings.type === "scatter" && settings.display === "density") {
    return `Density bins count rows by ${getFieldLabel(settings.xField)} and ${getFieldLabel(settings.yField)}.`;
  }
  const name = chartNames[settings.type] ?? "Chart";
  if (settings.type === "summary") {
    return `${name} of all data columns.`;
  }
  if (settings.type === "markdown") {
    return `${name}.`;
  }
  if (settings.type === "metric-card") {
    return settings.aggregation === "count" && !settings.entityField
      ? "Metric card showing the count of rows that match the active filters."
      : `${getChartTitle({ ...settings, title: "" }, getFieldLabel)} for rows that match the active filters.`;
  }
  const fields = getChartFields(settings);
  return fields.length
    ? `${name} showing ${fields.map(getFieldLabel).join(", ")}.`
    : `${name} with no data fields selected.`;
}
