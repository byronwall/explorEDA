import { isChartAnnotations } from "@/lib/annotations/validate";
import { isDateText } from "@/lib/valueParsing";
import {
  isAdditiveAggregation,
  isAdditiveSpec,
  isAggregation,
} from "@/lib/aggregates";
import { isCompositionDefinition } from "@/components/charts/Composition/validateComposition";
import { isGeometryAsset } from "@/lib/geometryAssets";
import { isSavedTheme } from "@/lib/themes";
import type {
  SavedAnalysisStructure,
  SavedDataStructure,
  SavedRow,
  SavedSpecialValue,
} from "@/types/SavedDataStructure";
import { CalculationManager } from "@/lib/calculations/CalculationState";
import { parseExpression } from "@/lib/calculations/parser/semantics";
import { initializeData } from "@/providers/lib/dataLayerState";
import type { DataType } from "@/components/SummaryTable/utils/dataTypeDetection";
import type { AggregateSpec } from "@/lib/aggregates";
import { getFieldSettingsError } from "@/lib/fieldSettings";
import { isNumberInput } from "@/lib/numericInput";
import type { FieldSettings } from "@/lib/fieldSettings";
import { SAVED_MAX_ZOOM } from "@/components/charts/Map/streetCamera";
import { BOUNDARY_PREFIX } from "@/lib/boundaries/registry";

export async function saveToClipboard(data: SavedDataStructure): Promise<void> {
  try {
    const jsonString = stringifySavedData(data);
    await navigator.clipboard.writeText(jsonString);
  } catch {
    throw new Error("Failed to save data to clipboard");
  }
}

export function stringifySavedData(data: SavedDataStructure): string {
  if (!validateSavedData(data)) {
    throw new Error("Cannot serialize invalid ExploreEDA settings");
  }
  return JSON.stringify(data);
}

export function parseSavedData(text: string): SavedDataStructure {
  const value = JSON.parse(text) as unknown;
  if (!validateSavedData(value)) {
    throw new Error("Invalid ExploreEDA settings JSON");
  }
  return value;
}

export function stringifySavedAnalysis(data: SavedAnalysisStructure): string {
  if (!validateSavedData(data.settings)) {
    throw new Error("Cannot serialize invalid ExploreEDA settings");
  }
  const specialValues: Record<string, SavedSpecialValue> = {};
  const rows = data.data.map((row, rowIndex) => {
    const cleanRow = Object.create(null) as SavedRow;
    Object.entries(row).forEach(([field, value]) => {
      const key = JSON.stringify([rowIndex, field]);
      if (value === undefined) {
        specialValues[key] = "undefined";
      } else if (typeof value === "number" && !Number.isFinite(value)) {
        specialValues[key] = Number.isNaN(value)
          ? "NaN"
          : value === Infinity
            ? "Infinity"
            : "-Infinity";
      } else {
        cleanRow[field] = value;
      }
    });
    return cleanRow;
  });
  return JSON.stringify({
    ...data,
    data: rows,
    specialValues: Object.keys(specialValues).length
      ? specialValues
      : undefined,
  });
}

export function parseSavedAnalysis(text: string): SavedAnalysisStructure {
  const value = JSON.parse(text) as unknown;
  if (
    isRecord(value) &&
    Array.isArray(value.data) &&
    isRecord(value.specialValues)
  ) {
    const rows = value.data as unknown[];
    Object.entries(value.specialValues).forEach(([encodedKey, tag]) => {
      if (
        !["undefined", "NaN", "Infinity", "-Infinity"].includes(tag as string)
      ) {
        return;
      }
      let path: unknown;
      try {
        path = JSON.parse(encodedKey);
      } catch {
        return;
      }
      if (
        !Array.isArray(path) ||
        path.length !== 2 ||
        typeof path[0] !== "number" ||
        typeof path[1] !== "string" ||
        !isRecord(rows[path[0]])
      ) {
        return;
      }
      const row = rows[path[0]] as Record<string, unknown>;
      Object.defineProperty(row, path[1], {
        value:
          tag === "undefined"
            ? undefined
            : tag === "NaN"
              ? NaN
              : tag === "Infinity"
                ? Infinity
                : -Infinity,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    });
  }
  if (!validateSavedAnalysis(value)) {
    throw new Error("Invalid ExploreEDA analysis JSON");
  }
  return value;
}

export async function saveAnalysisToClipboard(
  data: SavedAnalysisStructure
): Promise<void> {
  try {
    await navigator.clipboard.writeText(stringifySavedAnalysis(data));
  } catch {
    throw new Error("Failed to save analysis to clipboard");
  }
}

/** A saved scatter fit: one known method and its shared parameters. */
function isScatterRegression(value: unknown) {
  if (value === undefined) return true;
  return (
    isRecord(value) &&
    ["linear", "polynomial", "loess"].includes(value.method as string) &&
    (value.degree === undefined ||
      (Number.isInteger(value.degree) &&
        (value.degree as number) >= 2 &&
        (value.degree as number) <= 6)) &&
    (value.span === undefined ||
      (isFiniteNumber(value.span) && value.span >= 0.2 && value.span <= 1)) &&
    (value.overall === undefined || typeof value.overall === "boolean")
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isFindingDefinition(value: unknown): boolean {
  if (
    isRecord(value) &&
    (value.kind === "share" || value.kind === "difference")
  )
    return (
      typeof value.id === "string" &&
      Array.isArray(value.of) &&
      value.of.length === 2 &&
      value.of.every((item) => typeof item === "string") &&
      (value.digits === undefined ||
        (typeof value.digits === "number" && Number.isInteger(value.digits)))
    );
  return (
    isRecord(value) &&
    value.kind === undefined &&
    typeof value.id === "string" &&
    isAggregation(value.aggregation) &&
    (value.aggregation === "count" || typeof value.field === "string") &&
    (value.chart === undefined || typeof value.chart === "string") &&
    (value.population === undefined || value.population === "eligible") &&
    (value.filters === undefined ||
      (Array.isArray(value.filters) && value.filters.every(isFilter))) &&
    (value.digits === undefined ||
      (typeof value.digits === "number" && Number.isInteger(value.digits)))
  );
}

function isFilter(value: unknown): boolean {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }
  if (typeof value.field !== "string") {
    return false;
  }
  if (value.type === "value") {
    return Array.isArray(value.values) && value.values.every(isDatum);
  }
  if (value.type === "range") {
    return (
      (value.min === undefined || isFiniteNumber(value.min)) &&
      (value.max === undefined || isFiniteNumber(value.max)) &&
      (value.maxExclusive === undefined ||
        typeof value.maxExclusive === "boolean") &&
      (value.minExclusive === undefined ||
        typeof value.minExclusive === "boolean") &&
      (value.rowKeys === undefined ||
        (Array.isArray(value.rowKeys) &&
          value.rowKeys.every((key) => typeof key === "string")))
    );
  }
  if (value.type === "spec-status") {
    return ["below", "within", "above", "outside"].includes(
      value.region as string
    );
  }
  if (value.type === "date-range") {
    const isIsoDate = (date: unknown) =>
      typeof date === "string" && isDateText(date, "iso");

    return (
      (value.min === undefined || isIsoDate(value.min)) &&
      (value.max === undefined || isIsoDate(value.max))
    );
  }
  return (
    value.type === "text" &&
    typeof value.value === "string" &&
    ["contains", "equals", "startsWith", "endsWith"].includes(
      value.operator as string
    )
  );
}

/**
 * A joint-missingness selection: whole-row patterns over the owning chart's
 * own fields, each sorted and unique. Only that chart's `filters` take it.
 */
function isPatternFilter(
  value: unknown,
  chart: Record<string, unknown>
): boolean {
  if (
    isRecord(value) &&
    value.type === "missingness-inputs" &&
    value.field === "__ID"
  )
    return (
      (value.side === "admitted" || value.side === "excluded") &&
      isRecord(chart.eligibility)
    );
  if (
    !isRecord(value) ||
    value.type !== "missingness-pattern" ||
    value.field !== "__ID" ||
    !Array.isArray(value.patterns) ||
    !Array.isArray(chart.fields)
  )
    return false;
  const fields = new Set(chart.fields);
  const keys = new Set<string>();
  return value.patterns.every((pattern) => {
    if (
      !Array.isArray(pattern) ||
      !pattern.every(
        (field, index) =>
          typeof field === "string" &&
          fields.has(field) &&
          (index === 0 || pattern[index - 1] < field)
      )
    )
      return false;
    const key = pattern.join("\u001f");
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

function isDatum(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    isFiniteNumber(value)
  );
}

function isFieldSettings(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  const shapeIsValid =
    (value.type === undefined ||
      (
        ["numeric", "categorical", "datetime", "boolean"] as DataType[]
      ).includes(value.type as DataType)) &&
    (value.label === undefined || typeof value.label === "string") &&
    (value.description === undefined ||
      typeof value.description === "string") &&
    (value.format === undefined ||
      ["auto", "number", "currency", "percent", "date", "datetime"].includes(
        value.format as string
      )) &&
    (value.precision === undefined ||
      (isFiniteNumber(value.precision) &&
        Number.isInteger(value.precision) &&
        value.precision >= 0 &&
        value.precision <= 20)) &&
    (value.unit === undefined || typeof value.unit === "string") &&
    (value.currency === undefined ||
      (typeof value.currency === "string" &&
        /^[A-Z]{3}$/.test(value.currency))) &&
    (value.datePreset === undefined ||
      ["iso", "month-day-year", "day-month-year"].includes(
        value.datePreset as string
      )) &&
    (value.numberInput === undefined || isNumberInput(value.numberInput)) &&
    ["percentInput", "accountingInput", "currencyInput"].every(
      (key) => value[key] === undefined || typeof value[key] === "boolean"
    ) &&
    (value.nullTokens === undefined ||
      (Array.isArray(value.nullTokens) &&
        value.nullTokens.every((token) => typeof token === "string")));
  return shapeIsValid && !getFieldSettingsError(value as FieldSettings);
}

function isAggregateSpec(value: unknown): value is AggregateSpec {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    typeof value.groupField === "string" &&
    value.groupField.length > 0 &&
    (value.entityField === undefined ||
      (typeof value.entityField === "string" &&
        value.entityField.trim().length > 0)) &&
    isAggregation(value.aggregation) &&
    (value.measureField === undefined ||
      (typeof value.measureField === "string" &&
        value.measureField.trim().length > 0)) &&
    (value.aggregation === "count" ||
      (typeof value.measureField === "string" &&
        value.measureField.trim().length > 0)) &&
    (value.denominatorField === undefined ||
      (value.aggregation === "sum" &&
        typeof value.denominatorField === "string" &&
        value.denominatorField.trim().length > 0))
  );
}

function isVector3(value: unknown): boolean {
  return (
    isRecord(value) &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.z)
  );
}

function isAxis(value: unknown, zoomLevel = false): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    (value.title === undefined || typeof value.title === "string") &&
    (value.scaleType === undefined ||
      ["linear", "log", "symlog", "time", "band"].includes(
        value.scaleType as string
      )) &&
    (value.grid === undefined || typeof value.grid === "boolean") &&
    (value.min === undefined || isFiniteNumber(value.min)) &&
    (value.max === undefined || isFiniteNumber(value.max)) &&
    (value.limits === undefined ||
      (isRecord(value.limits) &&
        (value.limits.min === undefined || isFiniteNumber(value.limits.min)) &&
        (value.limits.max === undefined ||
          isFiniteNumber(value.limits.max)))) &&
    (!zoomLevel || isFiniteNumber(value.zoomLevel))
  );
}

function isFacet(value: unknown): boolean {
  if (!isRecord(value) || typeof value.enabled !== "boolean") {
    return false;
  }
  if (value.type === "grid") {
    return (
      typeof value.rowVariable === "string" &&
      typeof value.columnVariable === "string"
    );
  }
  return (
    value.type === "wrap" &&
    typeof value.rowVariable === "string" &&
    isFiniteNumber(value.columnCount)
  );
}

const STYLE_KEYS = ["titleSize", "titleWeight", "subtitleSize"];

function isStyleOverrides(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([key, item]) =>
        STYLE_KEYS.includes(key) &&
        (item === undefined || (isFiniteNumber(item) && item > 0))
    )
  );
}

function isBaseChart(value: Record<string, unknown>): boolean {
  return (
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    (value.subtitle === undefined || typeof value.subtitle === "string") &&
    (value.note === undefined || typeof value.note === "string") &&
    (value.style === undefined || isStyleOverrides(value.style)) &&
    typeof value.field === "string" &&
    isRecord(value.layout) &&
    isFiniteNumber(value.layout.x) &&
    isFiniteNumber(value.layout.y) &&
    isFiniteNumber(value.layout.w) &&
    isFiniteNumber(value.layout.h) &&
    (value.colorScaleId === undefined ||
      typeof value.colorScaleId === "string") &&
    (value.colorField === undefined || typeof value.colorField === "string") &&
    isFacet(value.facet) &&
    isAxis(value.xAxis) &&
    isAxis(value.yAxis) &&
    isRecord(value.margin) &&
    isFiniteNumber(value.margin.top) &&
    isFiniteNumber(value.margin.right) &&
    isFiniteNumber(value.margin.bottom) &&
    isFiniteNumber(value.margin.left) &&
    Array.isArray(value.filters) &&
    value.filters.every(
      (filter) =>
        isFilter(filter) ||
        (value.type === "joint-missingness" && isPatternFilter(filter, value))
    ) &&
    (value.localFilters === undefined ||
      (Array.isArray(value.localFilters) &&
        value.localFilters.every(isFilter))) &&
    isChartAnnotations(value.annotations) &&
    typeof value.xAxisLabel === "string" &&
    typeof value.yAxisLabel === "string" &&
    isFiniteNumber(value.xGridLines) &&
    isFiniteNumber(value.yGridLines)
  );
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isSeriesSettings(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.showPoints === "boolean" &&
    isFiniteNumber(value.pointSize) &&
    isFiniteNumber(value.pointOpacity) &&
    isFiniteNumber(value.lineWidth) &&
    isFiniteNumber(value.lineOpacity) &&
    (value.lineColor === undefined || typeof value.lineColor === "string") &&
    ["solid", "dashed", "dotted"].includes(value.lineStyle as string) &&
    typeof value.useRightAxis === "boolean"
  );
}

/** A bar chart's engineering histogram: auto or a saved width grid. */
function isHistogram(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.binning)) return false;
  const binning = value.binning;
  const spec = value.spec;
  if (
    spec !== undefined &&
    !(
      isRecord(spec) &&
      (spec.lower === undefined || isFiniteNumber(spec.lower)) &&
      (spec.upper === undefined || isFiniteNumber(spec.upper)) &&
      (spec.lower === undefined ||
        spec.upper === undefined ||
        (spec.lower as number) <= (spec.upper as number))
    )
  )
    return false;
  return (
    binning.mode === "auto" ||
    (binning.mode === "width" &&
      isFiniteNumber(binning.width) &&
      binning.width > 0 &&
      isFiniteNumber(binning.origin) &&
      Number.isSafeInteger(binning.firstIndex) &&
      Number.isSafeInteger(binning.lastIndex) &&
      (binning.lastIndex as number) > (binning.firstIndex as number))
  );
}

/** Share, number format, and decimals on row and bar charts. */
function isValueDisplay(value: Record<string, unknown>) {
  return (
    (value.share === undefined || typeof value.share === "boolean") &&
    (value.valueFormat === undefined ||
      value.valueFormat === "percent" ||
      value.valueFormat === "plain") &&
    (value.valueDecimals === undefined ||
      (Number.isInteger(value.valueDecimals) &&
        (value.valueDecimals as number) >= 0 &&
        (value.valueDecimals as number) <= 6))
  );
}

function isChart(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (!isBaseChart(value)) {
    return false;
  }

  switch (value.type) {
    case "row":
      return (
        isFiniteNumber(value.minRowHeight) &&
        isFiniteNumber(value.maxRowHeight) &&
        (value.aggregateId === undefined ||
          typeof value.aggregateId === "string") &&
        (value.keepOrder === undefined ||
          typeof value.keepOrder === "boolean") &&
        (value.topN === undefined ||
          (Number.isInteger(value.topN) && (value.topN as number) > 0)) &&
        isValueDisplay(value)
      );
    case "bar":
      return (
        isValueDisplay(value) &&
        (value.binCount === undefined || isFiniteNumber(value.binCount)) &&
        (value.histogram === undefined || isHistogram(value.histogram)) &&
        (value.forceString === undefined ||
          typeof value.forceString === "boolean") &&
        (value.seriesField === undefined ||
          (typeof value.seriesField === "string" &&
            value.seriesField.length > 0)) &&
        (value.seriesLayout === undefined ||
          ["grouped", "stacked", "percent"].includes(
            value.seriesLayout as string
          )) &&
        (value.aggregateId === undefined ||
          typeof value.aggregateId === "string")
      );
    case "scatter":
      return (
        typeof value.xField === "string" &&
        typeof value.yField === "string" &&
        (value.display === undefined ||
          ["points", "density", "hexbin", "contour"].includes(
            value.display as string
          )) &&
        (value.density === undefined ||
          (isRecord(value.density) &&
            [value.density.xBins, value.density.yBins].every(
              (count) =>
                count === undefined ||
                (isFiniteNumber(count) &&
                  Number.isInteger(count) &&
                  count >= 2 &&
                  count <= 60)
            ) &&
            (value.density.colorMax === undefined ||
              (isFiniteNumber(value.density.colorMax) &&
                value.density.colorMax >= 1)))) &&
        (value.sizeField === undefined ||
          (typeof value.sizeField === "string" &&
            value.sizeField.length > 0)) &&
        (value.labelField === undefined ||
          (typeof value.labelField === "string" &&
            value.labelField.length > 0)) &&
        (value.maxBubbleRadius === undefined ||
          (isFiniteNumber(value.maxBubbleRadius) &&
            value.maxBubbleRadius >= 6 &&
            value.maxBubbleRadius <= 32)) &&
        isScatterRegression(value.regression) &&
        (value.hexbin === undefined ||
          (isRecord(value.hexbin) &&
            (value.hexbin.columns === undefined ||
              (Number.isInteger(value.hexbin.columns) &&
                (value.hexbin.columns as number) >= 5 &&
                (value.hexbin.columns as number) <= 60)) &&
            (value.hexbin.colorMax === undefined ||
              (isFiniteNumber(value.hexbin.colorMax) &&
                value.hexbin.colorMax >= 1)) &&
            (value.hexbin.showPoints === undefined ||
              typeof value.hexbin.showPoints === "boolean"))) &&
        (value.contour === undefined ||
          (isRecord(value.contour) &&
            (value.contour.bandwidth === undefined ||
              (isFiniteNumber(value.contour.bandwidth) &&
                value.contour.bandwidth >= 0.25 &&
                value.contour.bandwidth <= 4)) &&
            (value.contour.levels === undefined ||
              (Number.isInteger(value.contour.levels) &&
                (value.contour.levels as number) >= 2 &&
                (value.contour.levels as number) <= 12)) &&
            [
              value.contour.fill,
              value.contour.lines,
              value.contour.showPoints,
            ].every(
              (flag) => flag === undefined || typeof flag === "boolean"
            ))) &&
        (value.summary === undefined || typeof value.summary === "boolean") &&
        (value.connect === undefined ||
          (isRecord(value.connect) &&
            [value.connect.orderField, value.connect.groupField].every(
              (field) =>
                field === undefined ||
                (typeof field === "string" && field.length > 0)
            ) &&
            (value.connect.labels === undefined ||
              value.connect.labels === "end" ||
              value.connect.labels === "both"))) &&
        (value.marginals === undefined ||
          (isRecord(value.marginals) &&
            (value.marginals.bins === undefined ||
              (Number.isInteger(value.marginals.bins) &&
                (value.marginals.bins as number) >= 5 &&
                (value.marginals.bins as number) <= 60))))
      );
    case "pivot":
      return (
        isStringArray(value.rowFields) &&
        typeof value.columnField === "string" &&
        Array.isArray(value.valueFields) &&
        value.valueFields.every((field) => {
          if (!isRecord(field)) {
            return false;
          }
          return (
            typeof field.field === "string" &&
            [
              "sum",
              "count",
              "avg",
              "min",
              "max",
              "median",
              "mode",
              "stddev",
              "variance",
              "countUnique",
              "singleValue",
            ].includes(field.aggregation as string) &&
            (field.label === undefined || typeof field.label === "string")
          );
        })
      );
    case "data-table":
      return (
        Array.isArray(value.columns) &&
        value.columns.every((column) => {
          if (!isRecord(column)) {
            return false;
          }
          return (
            typeof column.id === "string" &&
            typeof column.field === "string" &&
            (column.width === undefined || isFiniteNumber(column.width))
          );
        }) &&
        (value.sortBy === undefined || typeof value.sortBy === "string") &&
        ["asc", "desc"].includes(value.sortDirection as string) &&
        typeof value.globalSearch === "string"
      );
    case "summary":
      return true;
    case "markdown":
      return typeof value.content === "string";
    case "boxplot":
      return (
        ["tukey", "minmax", "stdDev"].includes(value.whiskerType as string) &&
        typeof value.showOutliers === "boolean" &&
        typeof value.violinOverlay === "boolean" &&
        (value.showObservations === undefined ||
          typeof value.showObservations === "boolean") &&
        ["median", "label"].includes(value.sortBy as string) &&
        isFiniteNumber(value.violinBandwidth) &&
        typeof value.autoBandwidth === "boolean" &&
        isRecord(value.styles) &&
        typeof value.styles.boxFill === "string" &&
        typeof value.styles.boxStroke === "string" &&
        isFiniteNumber(value.styles.boxStrokeWidth) &&
        typeof value.styles.medianStroke === "string" &&
        isFiniteNumber(value.styles.medianStrokeWidth) &&
        typeof value.styles.whiskerStroke === "string" &&
        isFiniteNumber(value.styles.whiskerStrokeWidth) &&
        isFiniteNumber(value.styles.outlierSize) &&
        typeof value.styles.outlierStroke === "string" &&
        typeof value.styles.outlierFill === "string"
      );
    case "color-legend":
      return (
        isStringArray(value.fields) &&
        isFiniteNumber(value.numericalBreakpoints) &&
        typeof value.wrap === "boolean"
      );
    case "sankey":
      return (
        isStringArray(value.stages) &&
        ["count", "sum"].includes(value.aggregation as string) &&
        (value.measureField === undefined ||
          typeof value.measureField === "string") &&
        ["omit", "show"].includes(value.missingStages as string) &&
        isFiniteNumber(value.maxNodesPerStage) &&
        ["value", "label"].includes(value.nodeOrder as string) &&
        ["first", "source", "none"].includes(value.flowColor as string)
      );
    case "hierarchy":
      return (
        isStringArray(value.levels) &&
        ["count", "sum"].includes(value.aggregation as string) &&
        (value.measureField === undefined ||
          typeof value.measureField === "string") &&
        ["omit", "show"].includes(value.missingLevels as string) &&
        ["treemap", "icicle", "sunburst"].includes(
          value.arrangement as string
        ) &&
        (value.colorBy === undefined ||
          ["branch", "level", "none"].includes(value.colorBy as string)) &&
        (value.focus === undefined ||
          (Array.isArray(value.focus) && value.focus.every(isDatum)))
      );
    case "parallel-coordinates":
      return (
        Array.isArray(value.axes) &&
        value.axes.every(
          (axis) =>
            isRecord(axis) &&
            typeof axis.field === "string" &&
            typeof axis.inverted === "boolean"
        ) &&
        isFiniteNumber(value.lineOpacity) &&
        isFiniteNumber(value.lineWidth)
      );
    case "scatter-matrix":
      return (
        isStringArray(value.fields) &&
        isMatrixCells(value.lower) &&
        isMatrixCells(value.upper) &&
        isRecord(value.diagonal) &&
        typeof value.diagonal.continuous === "string" &&
        typeof value.diagonal.categorical === "string" &&
        (value.pointSize === undefined || isFiniteNumber(value.pointSize)) &&
        (value.pointOpacity === undefined ||
          isFiniteNumber(value.pointOpacity)) &&
        (value.jitter === undefined || isFiniteNumber(value.jitter)) &&
        (value.correlation === undefined ||
          ["pearson", "spearman", "both"].includes(
            value.correlation as string
          )) &&
        (value.pairOrder === undefined ||
          ["fields", "spearman", "pearson", "difference"].includes(
            value.pairOrder as string
          ))
      );
    case "map":
      return (
        ["point", "region"].includes(value.mode as string) &&
        (value.mode !== "region" ||
          (typeof value.geometryAssetId === "string" &&
            typeof value.regionField === "string" &&
            typeof value.featureKey === "string" &&
            ["count", "sum", "average"].includes(value.aggregation as string) &&
            (value.aggregation === "count" ||
              typeof value.measureField === "string") &&
            typeof value.showRegionLabels === "boolean" &&
            isFiniteNumber(value.outlineWidth) &&
            value.outlineWidth >= 0 &&
            value.outlineWidth <= 4)) &&
        typeof value.latitudeField === "string" &&
        typeof value.longitudeField === "string" &&
        (value.labelField === undefined ||
          typeof value.labelField === "string") &&
        (value.sizeField === undefined ||
          typeof value.sizeField === "string") &&
        ["equal-earth", "equirectangular"].includes(
          value.projection as string
        ) &&
        (value.showMarks === undefined ||
          typeof value.showMarks === "boolean") &&
        (value.clusterPoints === undefined ||
          typeof value.clusterPoints === "boolean") &&
        (value.showLabels === undefined ||
          typeof value.showLabels === "boolean") &&
        (value.referenceAssetId === undefined ||
          typeof value.referenceAssetId === "string") &&
        (value.basemap === undefined ||
          ["auto", "outline", "none"].includes(value.basemap as string)) &&
        isFiniteNumber(value.pointRadius) &&
        value.pointRadius >= 2 &&
        value.pointRadius <= 32 &&
        isFiniteNumber(value.pointOpacity) &&
        value.pointOpacity >= 0.1 &&
        value.pointOpacity <= 1 &&
        (value.view === undefined ||
          (isRecord(value.view) &&
            Array.isArray(value.view.center) &&
            value.view.center.length === 2 &&
            value.view.center.every(isFiniteNumber) &&
            Math.abs(value.view.center[0]!) <= 180 &&
            Math.abs(value.view.center[1]!) <= 90 &&
            isFiniteNumber(value.view.zoom) &&
            value.view.zoom >= 1 &&
            value.view.zoom <= SAVED_MAX_ZOOM))
      );
    case "composition":
      return isCompositionDefinition(value.composition);
    case "funnel":
      return (
        typeof value.entityField === "string" &&
        typeof value.timeField === "string" &&
        Array.isArray(value.steps) &&
        value.steps.every(
          (step) =>
            step === null ||
            ["string", "number", "boolean"].includes(typeof step)
        ) &&
        (value.windowDays === undefined ||
          (isFiniteNumber(value.windowDays) && value.windowDays > 0))
      );
    case "timeline":
      return (
        typeof value.startField === "string" &&
        typeof value.endField === "string"
      );
    case "retention":
      return (
        typeof value.entityField === "string" &&
        typeof value.timeField === "string" &&
        ["day", "week", "month"].includes(value.period as string) &&
        Number.isInteger(value.periods) &&
        (value.periods as number) >= 1 &&
        (value.activityEvents === undefined ||
          (Array.isArray(value.activityEvents) &&
            value.activityEvents.every(
              (item) =>
                item === null ||
                ["string", "number", "boolean"].includes(typeof item)
            ))) &&
        (value.selectedCell === undefined ||
          typeof value.selectedCell === "string" ||
          (Array.isArray(value.selectedCell) &&
            value.selectedCell.every((id) => typeof id === "string")))
      );
    case "joint-missingness":
      return (
        Array.isArray(value.fields) &&
        value.fields.every((field) => typeof field === "string") &&
        new Set(value.fields).size === value.fields.length &&
        (value.groupField === undefined ||
          typeof value.groupField === "string") &&
        (value.sort === undefined || value.sort === "fields") &&
        (value.eligibility === undefined ||
          (isRecord(value.eligibility) &&
            (value.eligibility.requirement === "present" ||
              value.eligibility.requirement === "finite") &&
            Array.isArray(value.eligibility.fields) &&
            value.eligibility.fields.every(
              (field) =>
                typeof field === "string" &&
                (value.fields as unknown[]).includes(field)
            ))) &&
        // One own selection: patterns or input rows, not both.
        (value.filters as unknown[]).filter(
          (filter) =>
            isRecord(filter) &&
            (filter.type === "missingness-pattern" ||
              filter.type === "missingness-inputs")
        ).length <= 1
      );
    case "donut":
      return (
        (value.aggregation === "count" || value.aggregation === "sum") &&
        (value.measureField === undefined ||
          typeof value.measureField === "string") &&
        (value.aggregation === "count" || Boolean(value.measureField)) &&
        (value.topN === undefined ||
          (Number.isInteger(value.topN) && (value.topN as number) > 0))
      );
    case "waterfall":
      return (
        (value.mode === "bridge" || value.mode === "accumulate") &&
        (value.startValue === undefined || isFiniteNumber(value.startValue)) &&
        (value.aggregation === "sum" || value.aggregation === "count") &&
        (value.measureField === undefined ||
          typeof value.measureField === "string") &&
        (value.parentField === undefined ||
          typeof value.parentField === "string") &&
        Array.isArray(value.states) &&
        value.states.length === 2 &&
        value.states.every(
          (state) =>
            isRecord(state) &&
            typeof state.label === "string" &&
            (state.measureField === undefined ||
              typeof state.measureField === "string") &&
            Array.isArray(state.filters) &&
            state.filters.every(isFilter)
        )
      );
    case "metric-card":
      return (
        isAggregation(value.aggregation) &&
        (value.measureField === undefined ||
          typeof value.measureField === "string") &&
        (value.trendField === undefined ||
          typeof value.trendField === "string") &&
        (value.aggregation === "count" || Boolean(value.measureField))
      );
    case "calendar":
      return (
        isAggregation(value.aggregation) &&
        (value.measureField === undefined ||
          typeof value.measureField === "string") &&
        ["monday", "sunday"].includes(value.weekStart as string) &&
        (value.year === undefined || isFiniteNumber(value.year))
      );
    case "heatmap":
      return (
        typeof value.columnField === "string" &&
        isAggregation(value.aggregation) &&
        (value.measureField === undefined ||
          typeof value.measureField === "string") &&
        isFiniteNumber(value.maxCategories) &&
        (value.maxColumns === undefined || isFiniteNumber(value.maxColumns)) &&
        ["count", "label", "data"].includes(value.sortBy as string) &&
        (value.columnSortBy === undefined ||
          ["count", "label", "data"].includes(value.columnSortBy as string)) &&
        (value.columnInterval === undefined ||
          ["year", "month", "week", "day"].includes(
            value.columnInterval as string
          )) &&
        (value.colorDomain === undefined ||
          (isRecord(value.colorDomain) &&
            (value.colorDomain.min === undefined ||
              isFiniteNumber(value.colorDomain.min)) &&
            (value.colorDomain.max === undefined ||
              isFiniteNumber(value.colorDomain.max)) &&
            (value.colorDomain.transform === undefined ||
              value.colorDomain.transform === "sqrt"))) &&
        typeof value.showValues === "boolean"
      );
    case "ecdf":
      return (
        ["below", "above"].includes(value.direction as string) &&
        typeof value.logX === "boolean" &&
        typeof value.showQuantiles === "boolean" &&
        typeof value.showOverall === "boolean"
      );
    case "line":
      return (
        (value.time === undefined ||
          (isRecord(value.time) &&
            (value.time.display === undefined ||
              ["line", "area", "stacked-area"].includes(
                value.time.display as string
              )) &&
            isAggregation(value.time.aggregation) &&
            (value.time.display !== "stacked-area" ||
              isAdditiveAggregation(value.time.aggregation)) &&
            ["day", "week", "month", "year"].includes(
              value.time.interval as string
            ) &&
            ["monday", "sunday"].includes(value.time.weekStart as string) &&
            (value.time.aggregation === "count" ||
              (typeof value.time.measureField === "string" &&
                Boolean(value.time.measureField))) &&
            (value.time.splitField === undefined ||
              typeof value.time.splitField === "string") &&
            ["gap", "zero"].includes(value.time.missingPeriods as string) &&
            (isAdditiveAggregation(value.time.aggregation) ||
              value.time.missingPeriods === "gap"))) &&
        typeof value.xField === "string" &&
        isStringArray(value.seriesField) &&
        isRecord(value.seriesSettings) &&
        Object.values(value.seriesSettings).every(isSeriesSettings) &&
        isRecord(value.styles) &&
        ["linear", "monotoneX", "step"].includes(
          value.styles.curveType as string
        ) &&
        typeof value.showXGrid === "boolean" &&
        typeof value.showYGrid === "boolean" &&
        typeof value.showLegend === "boolean" &&
        ["top", "right", "bottom", "left"].includes(
          value.legendPosition as string
        )
      );
    case "3d-scatter":
      return (
        typeof value.xField === "string" &&
        typeof value.yField === "string" &&
        typeof value.zField === "string" &&
        (value.sizeField === undefined ||
          typeof value.sizeField === "string") &&
        isVector3(value.cameraPosition) &&
        isVector3(value.cameraTarget) &&
        isFiniteNumber(value.pointSize) &&
        isFiniteNumber(value.pointOpacity) &&
        typeof value.showGrid === "boolean" &&
        typeof value.showAxes === "boolean" &&
        isAxis(value.xAxis, true) &&
        isAxis(value.yAxis, true) &&
        isAxis(value.zAxis, true)
      );
    default:
      return false;
  }
}

function isMatrixCells(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.numeric === "string" &&
    typeof value.mixed === "string" &&
    typeof value.categorical === "string"
  );
}

function isColorScale(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (typeof value.id !== "string" || typeof value.name !== "string") {
    return false;
  }
  if (value.type === "numerical") {
    return (
      typeof value.palette === "string" &&
      isFiniteNumber(value.min) &&
      isFiniteNumber(value.max)
    );
  }
  return (
    value.type === "categorical" &&
    Array.isArray(value.palette) &&
    value.palette.every((color) => typeof color === "string") &&
    Array.isArray(value.mapping) &&
    value.mapping.every(
      (entry) =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "string" &&
        typeof entry[1] === "string"
    )
  );
}

export function validateSavedData(data: unknown): data is SavedDataStructure {
  if (!isRecord(data)) {
    return false;
  }

  const { charts, calculations, gridSettings, metadata, colorScales } = data;

  if (
    !Array.isArray(charts) ||
    !charts.every(isChart) ||
    !Array.isArray(calculations) ||
    !calculations.every(
      (calculation) =>
        isRecord(calculation) &&
        typeof calculation.resultColumnName === "string" &&
        typeof calculation.expression === "string"
    ) ||
    !Array.isArray(colorScales) ||
    !colorScales.every(isColorScale) ||
    !isRecord(metadata) ||
    !isRecord(gridSettings)
  ) {
    return false;
  }

  if (
    typeof metadata.name !== "string" ||
    !isFiniteNumber(metadata.version) ||
    typeof metadata.createdAt !== "string" ||
    typeof metadata.modifiedAt !== "string"
  ) {
    return false;
  }

  if (
    !isFiniteNumber(gridSettings.columnCount) ||
    !isFiniteNumber(gridSettings.rowHeight) ||
    !isFiniteNumber(gridSettings.containerPadding) ||
    typeof gridSettings.showBackgroundMarkers !== "boolean"
  ) {
    return false;
  }

  if (data.theme !== undefined && !isSavedTheme(data.theme)) return false;

  if (
    data.findings !== undefined &&
    (!Array.isArray(data.findings) ||
      !data.findings.every(isFindingDefinition) ||
      new Set(data.findings.map((item) => item.id)).size !==
        data.findings.length)
  )
    return false;

  if (
    data.geometryAssets !== undefined &&
    (!Array.isArray(data.geometryAssets) ||
      !data.geometryAssets.every(isGeometryAsset) ||
      new Set(data.geometryAssets.map((asset) => asset.id)).size !==
        data.geometryAssets.length)
  )
    return false;

  if (
    charts.some(
      (chart) =>
        chart.type === "map" &&
        chart.mode === "region" &&
        chart.geometryAssetId &&
        // Supplied boundaries come from the app; a missing set shows in the chart.
        !chart.geometryAssetId.startsWith(BOUNDARY_PREFIX) &&
        !(data.geometryAssets as { id: string }[] | undefined)?.some(
          (asset) => asset.id === chart.geometryAssetId
        )
    )
  )
    return false;

  if (data.rowsSettings !== undefined) {
    const rowsSettings = data.rowsSettings;
    if (
      !isRecord(rowsSettings) ||
      !Array.isArray(rowsSettings.columns) ||
      !rowsSettings.columns.every((column) => {
        if (!isRecord(column)) {
          return false;
        }
        return (
          typeof column.id === "string" &&
          typeof column.field === "string" &&
          (column.width === undefined || isFiniteNumber(column.width))
        );
      }) ||
      (rowsSettings.sortBy !== undefined &&
        typeof rowsSettings.sortBy !== "string") ||
      !["asc", "desc"].includes(rowsSettings.sortDirection as string) ||
      !Array.isArray(rowsSettings.filters) ||
      !rowsSettings.filters.every(isFilter) ||
      typeof rowsSettings.globalSearch !== "string"
    ) {
      return false;
    }
  }

  // One workspace filter per field.
  if (
    data.workspaceFilters !== undefined &&
    (!Array.isArray(data.workspaceFilters) ||
      !data.workspaceFilters.every(isFilter) ||
      new Set(
        (data.workspaceFilters as { field: string }[]).map(
          (filter) => filter.field
        )
      ).size !== data.workspaceFilters.length)
  ) {
    return false;
  }

  if (
    data.fieldSettings !== undefined &&
    (!isRecord(data.fieldSettings) ||
      !Object.values(data.fieldSettings).every(isFieldSettings))
  ) {
    return false;
  }

  if (
    data.aggregates !== undefined &&
    (!Array.isArray(data.aggregates) ||
      !data.aggregates.every(isAggregateSpec) ||
      new Set(data.aggregates.map((aggregate) => aggregate.id)).size !==
        data.aggregates.length)
  ) {
    return false;
  }

  const aggregateIds = new Set(
    (data.aggregates ?? []).map((aggregate) => aggregate.id)
  );
  const nonAdditiveIds = new Set(
    (data.aggregates ?? [])
      .filter((aggregate) => !isAdditiveSpec(aggregate))
      .map((aggregate) => aggregate.id)
  );
  if (
    (data.charts as unknown[]).some(
      (chart: unknown) =>
        isRecord(chart) &&
        ((chart.aggregateId !== undefined &&
          !aggregateIds.has(chart.aggregateId as string)) ||
          (chart.type === "bar" &&
            chart.seriesField &&
            ["stacked", "percent"].includes(chart.seriesLayout as string) &&
            nonAdditiveIds.has(chart.aggregateId as string)))
    )
  ) {
    return false;
  }

  return true;
}

function isSavedRow(value: unknown): value is SavedRow {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (item) =>
        item === null ||
        item === undefined ||
        typeof item === "string" ||
        typeof item === "boolean" ||
        typeof item === "number"
    )
  );
}

export function validateSavedAnalysis(
  data: unknown
): data is SavedAnalysisStructure {
  const specialValuesValid =
    isRecord(data) &&
    (data.specialValues === undefined ||
      (isRecord(data.specialValues) &&
        Object.entries(data.specialValues).every(([key, value]) => {
          if (
            !["undefined", "NaN", "Infinity", "-Infinity"].includes(
              value as string
            )
          ) {
            return false;
          }
          try {
            const path = JSON.parse(key) as unknown;
            return (
              Array.isArray(path) &&
              path.length === 2 &&
              Number.isInteger(path[0]) &&
              (path[0] as number) >= 0 &&
              Array.isArray(data.data) &&
              (path[0] as number) < data.data.length &&
              typeof path[1] === "string"
            );
          } catch {
            return false;
          }
        })));
  return (
    isRecord(data) &&
    data.format === "exploreda-analysis" &&
    data.version === 1 &&
    Array.isArray(data.data) &&
    data.data.every(isSavedRow) &&
    specialValuesValid &&
    validateSavedData(data.settings)
  );
}

export function validateSavedAnalysisForData(
  analysis: SavedAnalysisStructure
): boolean {
  try {
    const { dataWithIds } = initializeData(analysis.data);
    new CalculationManager(
      dataWithIds,
      analysis.settings.calculations.map(
        ({ resultColumnName, expression }) => ({
          resultColumnName,
          expression: parseExpression(expression),
        })
      )
    );
    return true;
  } catch {
    return false;
  }
}

export function migrateDataVersion(
  data: SavedDataStructure
): SavedDataStructure {
  // Currently we only have version 1, so no migration needed
  // This function will be expanded when we add new versions
  return data;
}

export async function saveRawDataToClipboard(data: unknown): Promise<void> {
  try {
    const jsonString = JSON.stringify(data);
    await navigator.clipboard.writeText(jsonString);
  } catch {
    throw new Error("Failed to save raw data to clipboard");
  }
}
