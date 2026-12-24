import { stepSize } from "./axisLines";
import { PROJECTIONS, type CompositionDefinition } from "./compositionTypes";

type Value = Record<string, unknown>;

const isRecord = (value: unknown): value is Value =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isString = (value: unknown): value is string => typeof value === "string";

function isPlaced(value: Value) {
  return (
    isString(value.id) &&
    value.id.length > 0 &&
    isString(value.name) &&
    isNumber(value.x) &&
    isNumber(value.y)
  );
}

const optional = (value: unknown, check: (value: unknown) => boolean) =>
  value === undefined || check(value);
const isBoolean = (value: unknown) => typeof value === "boolean";

function isTextStyle(value: Value) {
  return (
    optional(value.font, isString) &&
    optional(value.italic, isBoolean) &&
    optional(value.tracking, isNumber) &&
    optional(value.align, (item) => oneOf(item, ["start", "middle", "end"]))
  );
}

/** Rows picked by a field's values. */
function isRowTest(value: unknown) {
  return isRecord(value) && isString(value.field) && isString(value.values);
}

function isTextElement(value: Value) {
  return (
    isTextStyle(value) &&
    ["title", "subtitle", "note"].includes(value.role as string) &&
    isString(value.text) &&
    isNumber(value.width) &&
    value.width > 0 &&
    isNumber(value.fontSize) &&
    value.fontSize > 0 &&
    [400, 600, 700].includes(value.fontWeight as number) &&
    isString(value.color)
  );
}

const oneOf = (value: unknown, options: readonly unknown[]) =>
  options.includes(value);

function isFocus(value: unknown) {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  return (
    value.kind === "repeat" ||
    (value.kind === "values" && isString(value.values))
  );
}

function isMark(value: unknown) {
  if (!isRecord(value) || !isString(value.id) || !isString(value.name))
    return false;
  if (!optional(value.where, isRowTest)) return false;
  if (value.type === "point")
    return (
      (value.valueField === undefined || isString(value.valueField)) &&
      (value.valueScaleId === undefined || isString(value.valueScaleId)) &&
      (value.frameId === undefined || isString(value.frameId)) &&
      isString(value.xScaleId) &&
      (value.yScaleId === undefined || isString(value.yScaleId)) &&
      (value.colorField === undefined || isString(value.colorField)) &&
      (value.colors === undefined ||
        (Array.isArray(value.colors) && value.colors.every(isString))) &&
      (value.orderField === undefined || isString(value.orderField)) &&
      isNumber(value.radius) &&
      value.radius >= 0 &&
      optional(value.shape, (item) => oneOf(item, ["circle", "cell"])) &&
      optional(value.opacity, isShare) &&
      optional(value.drop, (item) => oneOf(item, SIDES)) &&
      optional(value.labelSize, (item) => isNumber(item) && item > 0) &&
      optional(value.labelItalic, isBoolean) &&
      optional(value.labelRotate, isNumber) &&
      optional(value.labelDx, isNumber) &&
      optional(value.labelDy, isNumber) &&
      optional(value.labelColor, isString) &&
      optional(value.labelHalo, isBoolean) &&
      optional(value.dropWidth, (item) => isNumber(item) && item > 0) &&
      optional(value.raster, isBoolean) &&
      optional(value.blend, (item) => item === "add") &&
      optional(value.glow, (item) => isNumber(item) && item >= 0) &&
      isString(value.fill) &&
      (value.labelField === undefined || isString(value.labelField)) &&
      isNumber(value.labelEvery) &&
      value.labelEvery >= 0 &&
      (value.labelValues === undefined || isString(value.labelValues)) &&
      (value.sizeField === undefined || isString(value.sizeField)) &&
      (value.minRadius === undefined ||
        (isNumber(value.minRadius) && value.minRadius > 0)) &&
      (value.show === undefined ||
        oneOf(value.show, ["all", "first", "last", "min", "max"])) &&
      (value.seriesField === undefined || isString(value.seriesField)) &&
      isFocus(value.focus) &&
      (value.mutedFill === undefined || isString(value.mutedFill)) &&
      (value.rank === undefined || oneOf(value.rank, ["desc", "asc"])) &&
      (value.spread === undefined || value.spread === "swarm") &&
      (value.population === undefined ||
        oneOf(value.population, ["repeat", "composition"]))
    );
  if (value.type === "span")
    return (
      (value.frameId === undefined || isString(value.frameId)) &&
      isString(value.xScaleId) &&
      (value.yScaleId === undefined || isString(value.yScaleId)) &&
      isString(value.startField) &&
      isString(value.endField) &&
      typeof value.openEnd === "boolean" &&
      isString(value.fill) &&
      (value.colorField === undefined || isString(value.colorField)) &&
      (value.colors === undefined ||
        (Array.isArray(value.colors) && value.colors.every(isString))) &&
      (value.labelField === undefined || isString(value.labelField)) &&
      isNumber(value.labelMinWidth) &&
      value.labelMinWidth >= 0 &&
      isNumber(value.inset) &&
      value.inset >= 0
    );
  if (value.type === "bar")
    return (
      oneOf(value.aggregation, ["count", "sum", "average"]) &&
      (value.aggregation === "count" || isString(value.measureField)) &&
      (value.categoryField === undefined || isString(value.categoryField)) &&
      (value.mirror === undefined || isString(value.mirror)) &&
      oneOf(value.order, ["label", "total"]) &&
      Array.isArray(value.colors) &&
      value.colors.length > 0 &&
      value.colors.every(isString) &&
      (value.max === undefined || (isNumber(value.max) && value.max > 0)) &&
      isNumber(value.inset) &&
      value.inset >= 0 &&
      isNumber(value.labelMinWidth) &&
      value.labelMinWidth >= 0
    );
  if (value.type === "waterfall")
    return (
      oneOf(value.mode, ["bridge", "accumulate"]) &&
      oneOf(value.aggregation, ["sum", "count"]) &&
      (value.aggregation === "count" || isString(value.measureField)) &&
      isString(value.stepField) &&
      (value.parentField === undefined || isString(value.parentField)) &&
      Array.isArray(value.states) &&
      value.states.length === 2 &&
      value.states.every(
        (state) =>
          isRecord(state) &&
          isString(state.label) &&
          (state.measureField === undefined || isString(state.measureField)) &&
          Array.isArray(state.filters) &&
          state.filters.every(
            (filter) =>
              isRecord(filter) &&
              isString(filter.type) &&
              isString(filter.field)
          )
      ) &&
      (value.startValue === undefined || isNumber(value.startValue)) &&
      isString(value.up) &&
      isString(value.down) &&
      isString(value.total) &&
      isNumber(value.labelWidth) &&
      value.labelWidth >= 0
    );
  if (value.type === "donut")
    return (
      isString(value.categoryField) &&
      oneOf(value.aggregation, ["count", "sum"]) &&
      (value.aggregation === "count" || isString(value.measureField)) &&
      (value.topN === undefined ||
        (Number.isInteger(value.topN) && (value.topN as number) > 0)) &&
      oneOf(value.order, ["label", "total"]) &&
      Array.isArray(value.colors) &&
      value.colors.length > 0 &&
      value.colors.every(isString) &&
      isNumber(value.hole) &&
      (value.hole as number) >= 0 &&
      (value.hole as number) <= 0.9 &&
      typeof value.showTotal === "boolean"
    );
  if (value.type === "waffle")
    return (
      isString(value.categoryField) &&
      isNumber(value.each) &&
      value.each >= 1 &&
      typeof value.normalize === "boolean" &&
      isNumber(value.columns) &&
      value.columns >= 1 &&
      isNumber(value.gap) &&
      value.gap >= 0 &&
      oneOf(value.from, ["top", "bottom"]) &&
      oneOf(value.order, ["label", "total"]) &&
      Array.isArray(value.colors) &&
      value.colors.length > 0 &&
      value.colors.every(isString) &&
      (value.xScaleId === undefined || isString(value.xScaleId))
    );
  if (value.type === "horizon")
    return (
      isString(value.xScaleId) &&
      isString(value.field) &&
      isString(value.orderField) &&
      oneOf(value.baseline, ["zero", "first", "mean"]) &&
      typeof value.relative === "boolean" &&
      isNumber(value.bands) &&
      value.bands >= 1 &&
      value.bands <= 10 &&
      oneOf(value.domain, ["shared", "instance"]) &&
      isString(value.positive) &&
      isString(value.negative)
    );
  if (value.type === "density")
    return (
      isString(value.xScaleId) &&
      (value.bandwidth === undefined ||
        (isNumber(value.bandwidth) && value.bandwidth > 0)) &&
      oneOf(value.height, ["shared", "instance"]) &&
      isString(value.fill) &&
      isNumber(value.opacity) &&
      value.opacity > 0 &&
      value.opacity <= 1 &&
      (value.stroke === undefined || isString(value.stroke)) &&
      (value.colorScaleId === undefined || isString(value.colorScaleId))
    );
  if (value.type === "stack")
    return (
      isString(value.categoryField) &&
      oneOf(value.aggregation, ["count", "sum"]) &&
      (value.aggregation === "count" || isString(value.measureField)) &&
      typeof value.normalize === "boolean" &&
      oneOf(value.order, ["label", "total", "first"]) &&
      Array.isArray(value.colors) &&
      value.colors.length > 0 &&
      value.colors.every(isString) &&
      isNumber(value.labelMinHeight) &&
      isNumber(value.inset) &&
      (value.labelContent === undefined ||
        oneOf(value.labelContent, ["both", "share"])) &&
      (value.direction === undefined ||
        oneOf(value.direction, ["up", "across"])) &&
      (value.connect === undefined || typeof value.connect === "boolean") &&
      (value.texture === undefined || oneOf(value.texture, ["hand"])) &&
      (value.xScaleId === undefined || isString(value.xScaleId)) &&
      (value.baseline === undefined ||
        oneOf(value.baseline, ["zero", "center", "wiggle"])) &&
      (value.curve === undefined || oneOf(value.curve, ["linear", "smooth"]))
    );
  if (value.type === "summary")
    return (
      isString(value.groupField) &&
      isString(value.measureField) &&
      isString(value.yScaleId) &&
      (value.valueScaleId === undefined || isString(value.valueScaleId)) &&
      isString(value.fill) &&
      isNumber(value.opacity) &&
      value.opacity > 0 &&
      value.opacity <= 1 &&
      (value.parts === undefined ||
        (isRecord(value.parts) &&
          typeof value.parts.band === "boolean" &&
          typeof value.parts.line === "boolean" &&
          typeof value.parts.points === "boolean"))
    );
  if (value.type === "band")
    return (
      (value.frameId === undefined || isString(value.frameId)) &&
      isString(value.xScaleId) &&
      isString(value.yScaleId) &&
      isString(value.orderField) &&
      isString(value.lowerField) &&
      isString(value.upperField) &&
      isString(value.fill) &&
      isNumber(value.opacity) &&
      value.opacity > 0 &&
      value.opacity <= 1
    );
  if (value.type === "path")
    return (
      (value.valueField === undefined || isString(value.valueField)) &&
      (value.valueScaleId === undefined || isString(value.valueScaleId)) &&
      (value.frameId === undefined || isString(value.frameId)) &&
      isString(value.xScaleId) &&
      (value.yScaleId === undefined || isString(value.yScaleId)) &&
      isString(value.orderField) &&
      isString(value.stroke) &&
      isNumber(value.strokeWidth) &&
      value.strokeWidth > 0 &&
      (value.seriesField === undefined || isString(value.seriesField)) &&
      isFocus(value.focus) &&
      (value.mutedStroke === undefined || isString(value.mutedStroke)) &&
      (value.population === undefined ||
        oneOf(value.population, ["repeat", "composition"])) &&
      (value.labels === undefined ||
        oneOf(value.labels, ["none", "start", "end", "both"])) &&
      (value.labelValue === undefined ||
        typeof value.labelValue === "boolean") &&
      (value.colorField === undefined || isString(value.colorField)) &&
      (value.colors === undefined ||
        (Array.isArray(value.colors) && value.colors.every(isString))) &&
      (value.curve === undefined || oneOf(value.curve, ["linear", "smooth"])) &&
      (value.rank === undefined || oneOf(value.rank, ["desc", "asc"])) &&
      optional(value.close, isBoolean) &&
      optional(value.fill, isString) &&
      optional(value.widthField, isString) &&
      optional(value.minWidth, (item) => isNumber(item) && item >= 0) &&
      optional(value.colorPer, (item) => item === "row") &&
      optional(value.opacity, isShare)
    );
  // Marks saved before mark types existed have none; they are strips.
  return (
    (value.type === undefined || value.type === "strip") &&
    oneOf(value.shape, ["rect", "circle"]) &&
    isString(value.positionScaleId) &&
    isString(value.valueScaleId) &&
    oneOf(value.aggregation, ["count", "sum", "average"]) &&
    (value.aggregation === "count" || isString(value.measureField)) &&
    oneOf(value.encoding, ["color", "size", "height"]) &&
    isString(value.fill) &&
    isNumber(value.inset) &&
    (value.missing === undefined || isString(value.missing)) &&
    (value.valueLabels === undefined ||
      typeof value.valueLabels === "boolean") &&
    (value.missingLabel === undefined || isString(value.missingLabel))
  );
}

function isWindow(value: unknown) {
  if (value === undefined) return true;
  return (
    isRecord(value) &&
    isString(value.field) &&
    (value.min === undefined || isString(value.min)) &&
    (value.max === undefined || isString(value.max))
  );
}

function isInset(value: unknown) {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isNumber(value.x) &&
    isNumber(value.y) &&
    isNumber(value.width) &&
    value.width > 0 &&
    isNumber(value.height) &&
    value.height > 0 &&
    isWindow(value.window) &&
    typeof value.axis === "boolean" &&
    (value.background === undefined || isString(value.background)) &&
    (value.outline === undefined || typeof value.outline === "boolean")
  );
}

const SIDES = ["top", "bottom", "left", "right"];

const isShare = (value: unknown) => isNumber(value) && value >= 0 && value <= 1;

function isProjection(value: unknown) {
  return (
    isRecord(value) &&
    oneOf(value.type, [...PROJECTIONS]) &&
    optional(
      value.rotate,
      (item) =>
        Array.isArray(item) &&
        item.length > 0 &&
        item.length <= 3 &&
        item.every(isNumber)
    ) &&
    optional(value.graticule, (item) => isNumber(item) && item > 0) &&
    optional(value.graticuleColor, isString)
  );
}

function isAxisLine(value: unknown) {
  const texts = (item: unknown) => Array.isArray(item) && item.every(isString);
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.scaleId) &&
    oneOf(value.side, SIDES) &&
    optional(value.title, isString) &&
    optional(value.ticks, (item) => oneOf(item, ["auto", "none", "data"])) &&
    optional(
      value.values,
      (item) => Array.isArray(item) && item.every(isNumber)
    ) &&
    optional(value.labels, texts) &&
    optional(value.step, (item) => stepSize(item as string) !== undefined) &&
    optional(value.labelField, isString) &&
    optional(value.labelValues, isString) &&
    optional(value.where, isRowTest) &&
    optional(value.rotate, isNumber) &&
    optional(value.grid, isBoolean) &&
    optional(value.gridColor, isString) &&
    optional(value.color, isString) &&
    optional(value.fontSize, (item) => isNumber(item) && item > 0) &&
    optional(value.offset, isNumber) &&
    optional(value.tick, (item) => isNumber(item) && item >= 0)
  );
}

function isValueSign(value: unknown) {
  return (
    isRecord(value) &&
    isString(value.prefix) &&
    isString(value.suffix) &&
    isString(value.color)
  );
}

function isUnitElement(value: Value) {
  const { frame, label, repeat, marks } = value;
  const insets = value.insets;
  if (
    insets !== undefined &&
    !(
      Array.isArray(insets) &&
      insets.every(isInset) &&
      new Set(insets.map((inset) => (inset as Value).id)).size === insets.length
    )
  )
    return false;
  if (!isWindow(value.window) || !optional(value.where, isRowTest))
    return false;
  if (
    !optional(
      value.axes,
      (axes) =>
        Array.isArray(axes) &&
        axes.every(isAxisLine) &&
        new Set(axes.map((axis) => axis.id)).size === axes.length
    ) ||
    !optional(value.projection, isProjection) ||
    !optional(value.outline, isString) ||
    !optional(value.background, isString)
  )
    return false;
  return (
    isRecord(frame) &&
    isNumber(frame.width) &&
    frame.width > 0 &&
    isNumber(frame.height) &&
    frame.height > 0 &&
    isRecord(label) &&
    typeof label.show === "boolean" &&
    isNumber(label.width) &&
    isNumber(label.fontSize) &&
    optional(label.color, isString) &&
    optional(label.fontWeight, (item) => oneOf(item, [400, 600, 700])) &&
    optional(label.align, (item) => oneOf(item, ["start", "end"])) &&
    (label.valueCalcId === undefined || isString(label.valueCalcId)) &&
    (label.every === undefined ||
      (isNumber(label.every) && label.every >= 1)) &&
    (label.valueSigns === undefined ||
      (isRecord(label.valueSigns) &&
        isValueSign(label.valueSigns.positive) &&
        isValueSign(label.valueSigns.negative))) &&
    (label.valueColumn === undefined ||
      (isRecord(label.valueColumn) &&
        isNumber(label.valueColumn.width) &&
        label.valueColumn.width > 0 &&
        (label.valueColumn.header === undefined ||
          isString(label.valueColumn.header)) &&
        (label.valueColumn.fill === undefined ||
          isString(label.valueColumn.fill)))) &&
    typeof value.axis === "boolean" &&
    (value.axisTitles === undefined ||
      (isRecord(value.axisTitles) &&
        (value.axisTitles.x === undefined || isString(value.axisTitles.x)) &&
        (value.axisTitles.y === undefined || isString(value.axisTitles.y)))) &&
    Array.isArray(marks) &&
    marks.every(isMark) &&
    isRecord(repeat) &&
    (repeat.field === undefined || isString(repeat.field)) &&
    oneOf(repeat.arrangement, ["rows", "columns", "grid", "tiles"]) &&
    (repeat.tileField === undefined || isString(repeat.tileField)) &&
    isNumber(repeat.columns) &&
    repeat.columns >= 1 &&
    isNumber(repeat.gap) &&
    oneOf(repeat.order, ["count", "label", "value"]) &&
    (repeat.orderCalcId === undefined || isString(repeat.orderCalcId)) &&
    (repeat.weightCalcId === undefined || isString(repeat.weightCalcId)) &&
    (repeat.direction === undefined ||
      oneOf(repeat.direction, ["asc", "desc"])) &&
    isNumber(repeat.limit) &&
    repeat.limit >= 1 &&
    (repeat.skip === undefined || isString(repeat.skip))
  );
}

function isScale(value: unknown) {
  if (!isRecord(value) || !isString(value.id) || !isString(value.name))
    return false;
  if (!oneOf(value.domain, ["shared", "instance"])) return false;
  if (value.kind === "position")
    return (
      isString(value.field) &&
      (value.interval === undefined ||
        oneOf(value.interval, ["day", "week", "month", "year"]))
    );
  if (value.kind === "numeric")
    return (
      isString(value.field) &&
      typeof value.zero === "boolean" &&
      typeof value.nice === "boolean" &&
      (value.min === undefined || isNumber(value.min)) &&
      (value.max === undefined || isNumber(value.max)) &&
      (value.transform === undefined ||
        oneOf(value.transform, ["linear", "log"])) &&
      (value.ticks === undefined ||
        oneOf(value.ticks, ["auto", "ends", "none"])) &&
      optional(value.reverse, isBoolean)
    );
  return (
    value.kind === "value" &&
    oneOf(value.transform, ["linear", "sqrt", "log"]) &&
    Array.isArray(value.colors) &&
    value.colors.length >= 2 &&
    value.colors.every(isString) &&
    (value.stops === undefined ||
      (Array.isArray(value.stops) &&
        value.stops.length === value.colors.length &&
        value.stops.every(
          (stop: unknown) => isNumber(stop) && stop >= 0 && stop <= 1
        ))) &&
    optional(value.min, isNumber) &&
    // Flat classes: ascending edges, one color more than edges, and no ramp.
    optional(
      value.breaks,
      (breaks) =>
        Array.isArray(breaks) &&
        breaks.length + 1 === (value.colors as unknown[]).length &&
        breaks.every(
          (edge, index) =>
            isNumber(edge) && (index === 0 || edge > breaks[index - 1])
        ) &&
        value.stops === undefined &&
        value.center === undefined
    ) &&
    (value.center === undefined || isString(value.center)) &&
    (value.max === undefined || (isNumber(value.max) && value.max > 0))
  );
}

function isOverride(value: unknown) {
  return (
    isRecord(value) &&
    isString(value.unitId) &&
    isString(value.instanceKey) &&
    isNumber(value.dx) &&
    isNumber(value.dy) &&
    (value.accent === undefined || isString(value.accent)) &&
    (value.opacity === undefined ||
      (isNumber(value.opacity) &&
        value.opacity >= 0.1 &&
        value.opacity <= 1)) &&
    (value.emphasize === undefined || typeof value.emphasize === "boolean")
  );
}

function isCalculation(value: unknown) {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    oneOf(value.aggregation, [
      "count",
      "sum",
      "average",
      "min",
      "max",
      "first",
      "last",
      "change",
      "difference",
    ]) &&
    (value.field === undefined || isString(value.field)) &&
    (value.orderField === undefined || isString(value.orderField)) &&
    oneOf(value.population, ["repeat", "composition"]) &&
    oneOf(value.filters, ["follow", "ignore"])
  );
}

function isGuideElement(value: Value) {
  const guide = value.value;
  return (
    isString(value.unitId) &&
    isString(value.label) &&
    isString(value.color) &&
    (value.axis === undefined || oneOf(value.axis, ["x", "y"])) &&
    (value.shade === undefined ||
      oneOf(value.shade, ["none", "after", "before"])) &&
    (value.repeats === undefined || isString(value.repeats)) &&
    isRecord(guide) &&
    ((guide.kind === "constant" && isString(guide.value)) ||
      (guide.kind === "calc" && isString(guide.calcId)))
  );
}

function isAnchor(value: unknown) {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "page":
      return true;
    case "frame":
      return (
        isString(value.unitId) &&
        isString(value.instanceKey) &&
        isNumber(value.fx) &&
        isNumber(value.fy)
      );
    case "data":
      return (
        isString(value.unitId) &&
        isString(value.instanceKey) &&
        isString(value.markId) &&
        oneOf(value.pick, ["max", "min", "first", "last", "at"]) &&
        (value.at === undefined || isString(value.at))
      );
    default:
      return false;
  }
}

function isAnnotationElement(value: Value) {
  return (
    isString(value.text) &&
    isTextStyle(value) &&
    optional(value.fontWeight, (item) => oneOf(item, [400, 600, 700])) &&
    isAnchor(value.anchor) &&
    isNumber(value.fontSize) &&
    value.fontSize > 0 &&
    isString(value.color) &&
    typeof value.leader === "boolean"
  );
}

function isElement(value: unknown) {
  if (!isRecord(value) || !isPlaced(value)) return false;
  switch (value.kind) {
    case "text":
      return isTextElement(value);
    case "unit":
      return isUnitElement(value);
    case "guide":
      return isGuideElement(value);
    case "annotation":
      return isAnnotationElement(value);
    case "legend":
      return (
        isString(value.unitId) &&
        isString(value.markId) &&
        (value.scaleId === undefined || isString(value.scaleId)) &&
        oneOf(value.direction, ["row", "column"]) &&
        isNumber(value.fontSize) &&
        value.fontSize > 0 &&
        isString(value.color) &&
        (value.width === undefined ||
          (isNumber(value.width) && value.width > 0)) &&
        optional(
          value.labels,
          (labels) => Array.isArray(labels) && labels.every(isString)
        ) &&
        (value.items === undefined ||
          (Array.isArray(value.items) &&
            value.items.every(
              (item) =>
                isRecord(item) &&
                isString(item.markId) &&
                isString(item.label) &&
                (item.part === undefined ||
                  oneOf(item.part, [
                    "main",
                    "muted",
                    "band",
                    "median",
                    "missing",
                  ]))
            )))
      );
    default:
      return false;
  }
}

/** Checks a saved composition before it restores. */
export function isCompositionDefinition(
  value: unknown
): value is CompositionDefinition {
  if (!isRecord(value) || !isRecord(value.artboard)) return false;
  const {
    artboard,
    elements,
    scales = [],
    calculations = [],
    overrides = [],
  } = value;
  // Every mark must point at a scale of the right kind.
  const kinds = new Map(
    Array.isArray(scales)
      ? scales.map((scale) => [(scale as Value).id, (scale as Value).kind])
      : []
  );
  const marksResolve =
    Array.isArray(elements) &&
    elements.every(
      (element) =>
        !isRecord(element) ||
        element.kind !== "unit" ||
        !Array.isArray(element.marks) ||
        element.marks.every(
          (mark) =>
            isRecord(mark) &&
            (mark.type === "density" || mark.type === "horizon"
              ? kinds.get(mark.xScaleId) === "numeric"
              : mark.type === "waffle" ||
                  mark.type === "bar" ||
                  mark.type === "waterfall" ||
                  mark.type === "donut"
                ? true
                : mark.type === "stack"
                  ? mark.xScaleId === undefined ||
                    kinds.get(mark.xScaleId) === "numeric"
                  : mark.type === "summary"
                    ? kinds.get(mark.yScaleId) === "numeric" &&
                      (mark.valueScaleId === undefined ||
                        kinds.get(mark.valueScaleId) === "value")
                    : mark.type === "point" ||
                        mark.type === "path" ||
                        mark.type === "span"
                      ? kinds.get(mark.xScaleId) === "numeric" &&
                        (mark.yScaleId === undefined ||
                          kinds.get(mark.yScaleId) === "numeric")
                      : mark.type === "band"
                        ? kinds.get(mark.xScaleId) === "numeric" &&
                          kinds.get(mark.yScaleId) === "numeric"
                        : kinds.get(mark.positionScaleId) === "position" &&
                          kinds.get(mark.valueScaleId) === "value")
        )
    );
  // An axis names a numeric scale, or a position scale along x.
  const axesResolve =
    Array.isArray(elements) &&
    elements.every(
      (element) =>
        !isRecord(element) ||
        !Array.isArray(element.axes) ||
        element.axes.every((axis) => {
          const kind = isRecord(axis) ? kinds.get(axis.scaleId) : undefined;
          return (
            kind === "numeric" ||
            (kind === "position" && oneOf(axis.side, ["top", "bottom"]))
          );
        })
    );
  return (
    Array.isArray(overrides) &&
    overrides.every(isOverride) &&
    Array.isArray(calculations) &&
    calculations.every(isCalculation) &&
    Array.isArray(scales) &&
    scales.every(isScale) &&
    new Set(scales.map((scale) => (scale as Value).id)).size ===
      scales.length &&
    marksResolve &&
    axesResolve &&
    isNumber(artboard.width) &&
    artboard.width > 0 &&
    isNumber(artboard.height) &&
    artboard.height > 0 &&
    isString(artboard.background) &&
    optional(artboard.font, isString) &&
    Array.isArray(elements) &&
    elements.every(isElement) &&
    new Set(elements.map((element) => (element as Value).id)).size ===
      elements.length
  );
}
