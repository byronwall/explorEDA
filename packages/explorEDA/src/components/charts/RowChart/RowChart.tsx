import { GUIDE_DESCRIPTION } from "../Axis/axisPlan";
import {
  SMALL_SAMPLE,
  aggregationLabel,
  isAdditiveSpec,
  poolAggregateRows,
  type AggregateResult,
} from "@/lib/aggregates";
import {
  rateIsFraction,
  resolveValueFormat,
  shareProblem,
  significant,
  valueFormatters,
} from "../valueFormat";
import { useThemeColors } from "@/hooks/useDisplayColorScales";
import {
  annotationSlot,
  categoryText,
  scaleFrame,
} from "../annotations/ChartAnnotations";
import { useAxisTypography } from "../chartTypography";
import {
  categoryEqual,
  categoryIncludes,
  categoryLabel,
} from "@/lib/categories";
import {
  boundedDomain,
  hasAxisBounds,
  hiddenByBounds,
} from "../Axis/axisBounds";
import { numericScale } from "../Axis/numericScale";
import { ChartMessage, NO_MATCHING_ROWS } from "../ChartMessage";
import { BaseChartProps, RowChartSettings } from "@/types/ChartTypes";

import { useColorScales } from "@/hooks/useColorScales";
import { applyFilter } from "@/hooks/applyFilter";
import { useDataLayer } from "@/providers/DataLayerProvider";
import { datum, Filter, ValueFilter } from "@/types/FilterTypes";
import { scaleBand } from "d3-scale";
import { useId, useMemo, useState } from "react";
import { useGetColumnData } from "../useGetColumnData";
import { BaseChart } from "../BaseChart";
import { getChartAxisFields, getChartAxisLabel } from "../chartAccessibility";
import { useGetAllIds, useGetLiveIds } from "../useGetLiveData";
import {
  formatFieldValue as formatValue,
  hasFieldDisplayFormat,
} from "@/lib/fieldSettings";

import {
  planRowCategories,
  planRowSummary,
  type RowCategory,
  type RowSummaryPlan,
} from "./rowChartPlan";
import {
  useChartTraceApi,
  useTraceRevision,
  useTraceSource,
} from "../trace/ChartTraceScope";
import type { TraceSource } from "../trace/traceTypes";
import type { RowTrace } from "./RowTraceBody";
import { ChartReadout } from "../ChartReadout";

type RowChartProps = BaseChartProps<RowChartSettings>;

/** The smallest row, in pixels, that Top N compresses to before it gives way. */
const TOP_N_ROW_FLOOR = 12;

/** Each group's value, for statistics such as rule x=mean. */
const summaryValues = (summary: AggregateResult) =>
  summary.rows.flatMap((row) => (row.value === undefined ? [] : [row.value]));

export function RowChart({
  settings,
  width,
  height,
  facetIds,
  facetKey,
}: RowChartProps) {
  const column = useGetColumnData(settings.field);
  const liveIds = useGetLiveIds(settings, facetIds);
  const owner = useId();
  const api = useChartTraceApi();
  const revision = useTraceRevision(settings);
  const chartHeight = Math.max(40, height - 32);

  const { getColorForValue } = useColorScales();

  const updateChart = useDataLayer((s) => s.updateChart);
  const formatFieldValue = useDataLayer((s) => s.formatFieldValue);
  const getFieldLabel = useDataLayer((s) => s.getFieldLabel);
  const fieldSettings = useDataLayer((s) => s.fieldSettings);
  const [hovered, setHovered] = useState<string | null>(null);

  // A grouped summary ranks its value instead of the row count. Its context
  // comes from every row; the bars show rows that pass other filters.
  const allIds = useGetAllIds(settings);
  const aggregates = useDataLayer((s) => s.aggregates);
  const nonce = useDataLayer((s) => s.nonce);
  const getAggregateResult = useDataLayer((s) => s.getAggregateResult);
  const spec = settings.aggregateId
    ? aggregates.find((item) => item.id === settings.aggregateId)
    : undefined;
  const summaryMismatch = settings.aggregateId
    ? !spec
      ? "This chart's grouped summary no longer exists."
      : spec.groupField !== settings.field
        ? `${spec.name} groups by ${getFieldLabel(spec.groupField)}, not ${getFieldLabel(settings.field)}.`
        : undefined
    : undefined;
  const summarized = Boolean(spec) && !summaryMismatch;
  const allSummary = useMemo(() => {
    void nonce;
    void fieldSettings;
    return summarized && settings.aggregateId
      ? getAggregateResult(settings.aggregateId, allIds)
      : undefined;
  }, [
    summarized,
    settings.aggregateId,
    getAggregateResult,
    allIds,
    aggregates,
    fieldSettings,
    nonce,
  ]);
  const liveSummary = useMemo(() => {
    void nonce;
    void fieldSettings;
    return summarized && settings.aggregateId
      ? getAggregateResult(settings.aggregateId, liveIds)
      : undefined;
  }, [
    summarized,
    settings.aggregateId,
    getAggregateResult,
    liveIds,
    aggregates,
    fieldSettings,
    nonce,
  ]);
  const measureField =
    spec && spec.aggregation !== "count" ? spec.measureField : undefined;
  const rate = summarized && spec?.denominatorField ? spec : undefined;
  // Shares divide counts or sums by their total; rates and averages have none.
  const share = Boolean(settings.share) && (!spec || isAdditiveSpec(spec));
  const valueFormat = resolveValueFormat(
    { ...settings, share },
    Boolean(rate && allSummary && rateIsFraction(allSummary.rows))
  );
  const formatters = valueFormat
    ? valueFormatters(valueFormat, settings.valueDecimals)
    : undefined;
  // Rates and averages keep 3 significant digits, so 0.685 and 0.694 differ.
  const precise =
    rate ||
    (spec?.aggregation === "average" &&
      measureField &&
      !hasFieldDisplayFormat(fieldSettings[measureField]));
  // A short label rounds under 0.005 to "0", which reads as no value. The
  // lower bound leaves the float noise of a sum that cancels as zero.
  const tiny = (value: number) =>
    Math.abs(value) >= 1e-9 &&
    Math.abs(value) < 0.005 &&
    (!measureField || !hasFieldDisplayFormat(fieldSettings[measureField]));
  /** A value in the measure's own units, never as a share. */
  const formatUnits = (value: number | undefined) =>
    value === undefined
      ? "—"
      : formatters && !share
        ? formatters.label(value)
        : precise || tiny(value)
          ? significant(value)
          : measureField
            ? formatValue(
                measureField,
                value,
                // Zero reads as $0 beside $20K, not $0.00, as on vertical bars.
                value === 0
                  ? { ...fieldSettings[measureField], precision: 0 }
                  : fieldSettings[measureField],
                { compact: true }
              )
            : value.toLocaleString();
  /** A value as the bars draw it: a share when Share is on. */
  const formatMeasure = (value: number | undefined) =>
    value !== undefined && formatters
      ? formatters.label(value)
      : formatUnits(value);
  const missingText = (rows: number) =>
    rows === 0 ? "No rows" : "Unavailable";
  const valueText = (count: number | undefined, rows: number) =>
    count === undefined ? missingText(rows) : formatMeasure(count);
  const unitsText = (count: number | undefined, rows: number) =>
    count === undefined ? missingText(rows) : formatUnits(count);
  const aggregationText = spec
    ? `${
        spec.aggregation === "count"
          ? "Count of rows"
          : spec.denominatorField
            ? `Sum of ${getFieldLabel(spec.measureField ?? "")} ÷ sum of ${getFieldLabel(spec.denominatorField)}`
            : `${aggregationLabel(spec.aggregation)} of ${getFieldLabel(spec.measureField ?? "")}`
      }${spec.entityField ? `, once per ${getFieldLabel(spec.entityField)}` : ""}`
    : "";

  const valueFilter = settings.filters.find(
    (f: Filter): f is ValueFilter =>
      f.type === "value" && f.field === settings.field
  );
  const filterValues = valueFilter?.values ?? [];

  const handleBarClick = (label: datum) => {
    const newValues = categoryIncludes(filterValues, label)
      ? filterValues.filter((f) => !categoryEqual(f, label))
      : [...filterValues, label];

    // Create new filters array with updated value filter
    const newFilters = settings.filters.filter(
      (f) => f.type !== "value" || f.field !== settings.field
    );

    if (newValues.length > 0) {
      newFilters.push({
        type: "value",
        field: settings.field,
        values: newValues,
      });
    }

    updateChart(settings.id, {
      filters: newFilters,
    });
  };
  const handleOtherClick = (members: typeof plan.categories) => {
    const values = members.map((item) => item.value);
    const allSelected = values.every((value) =>
      categoryIncludes(filterValues, value)
    );
    const next = allSelected
      ? filterValues.filter(
          (value) => !values.some((member) => categoryEqual(value, member))
        )
      : [
          ...filterValues.filter(
            (value) => !values.some((member) => categoryEqual(value, member))
          ),
          ...values,
        ];
    const filters = settings.filters.filter(
      (filter) => filter.type !== "value" || filter.field !== settings.field
    );
    if (next.length)
      filters.push({ type: "value", field: settings.field, values: next });
    updateChart(settings.id, { filters });
  };

  // Chart dimensions
  const baseMargin = settings.margin;

  const available =
    chartHeight - baseMargin.top - Math.max(baseMargin.bottom, 42);
  // Top N rows may compress below the minimum height, but not below this.
  const floorRows = Math.max(2, Math.floor(available / TOP_N_ROW_FLOOR));
  // Facets share one order, so their rows hold while filtering.
  const follows = !settings.keepOrder && !facetIds;
  // The selection as it stood when the rows other charts leave last changed.
  const [held, setHeld] = useState({ liveIds, selected: filterValues });
  if (
    held.liveIds !== liveIds &&
    (held.liveIds.length !== liveIds.length ||
      held.liveIds.some((id, index) => id !== liveIds[index]))
  )
    setHeld({ liveIds, selected: filterValues });
  else if (held.selected.length) {
    // A cleared value is forgotten, so selecting it again moves no row.
    const current = new Set(filterValues.map((value) => value ?? null));
    const selected = held.selected.filter((value) =>
      current.has(value ?? null)
    );
    if (selected.length < held.selected.length) setHeld({ ...held, selected });
  }
  // Top N keeps the same row count at every usable size; unset shows every
  // category. Both compress rows to the floor before the rest fold.
  const maxRows = settings.topN
    ? Math.min(settings.topN + 1, floorRows)
    : floorRows;
  const plan = useMemo((): RowSummaryPlan => {
    const follow = follows ? { selected: held.selected } : undefined;
    if (liveSummary && allSummary)
      return planRowSummary(liveSummary, allSummary, maxRows, follow);
    // Context bars count the rows the chart's own filter keeps, so a chart
    // limited to 2023 is not measured against every year.
    return planRowCategories(
      column,
      liveIds,
      maxRows,
      settings.localFilters?.length ? allIds : undefined,
      follow
    );
  }, [
    column,
    liveIds,
    liveSummary,
    allSummary,
    maxRows,
    settings.localFilters,
    follows,
    held,
    allIds,
  ]);
  // The rows as drawn without other filters. Following filters swaps the
  // rows, and these hold the axis, the share total, and Other's label room.
  const home = useMemo(() => {
    if (!follows) return;
    const rows: RowSummaryPlan = allSummary
      ? planRowSummary(allSummary, allSummary, maxRows)
      : planRowCategories(
          column,
          allIds,
          maxRows,
          settings.localFilters?.length ? allIds : undefined
        );
    const totals = rows.visible.map((item) => item.total);
    // A summary pools Other, so an ID shared by two members counts once.
    if (rows.otherSummary) totals.push(rows.otherSummary.total);
    else if (rows.other.length)
      totals.push(rows.other.reduce((sum, item) => sum + (item.total ?? 0), 0));
    const groups = [
      ...rows.visible.map((item) => [item]),
      ...(rows.other.length ? [rows.other] : []),
    ];
    return { totals, groups, otherCount: rows.other.length };
  }, [follows, allSummary, column, allIds, maxRows, settings.localFilters]);
  const labelOf = useMemo(() => {
    const formatted = hasFieldDisplayFormat(fieldSettings[settings.field]);
    return (value: datum) =>
      value != null && formatted
        ? formatFieldValue(settings.field, value)
        : categoryLabel(value);
  }, [fieldSettings, settings.field, formatFieldValue]);
  const counted = useMemo(
    () => [
      ...plan.visible.map((item) => ({
        ...item,
        label: labelOf(item.value),
        count: summarized ? item.current : item.sourceIds.length,
        rows: item.sourceIds.length,
        n: item.live?.sampleSize,
        other: false,
        members: [item],
      })),
      ...(plan.other.length
        ? [
            {
              key: "__other",
              value: undefined,
              label: `+${plan.other.length} more`,
              count: plan.otherSummary
                ? plan.otherSummary.current
                : plan.other.reduce(
                    (sum, item) => sum + item.sourceIds.length,
                    0
                  ),
              total: plan.otherSummary
                ? plan.otherSummary.total
                : plan.other.reduce((sum, item) => sum + (item.total ?? 0), 0),
              rows: plan.other.reduce(
                (sum, item) => sum + item.sourceIds.length,
                0
              ),
              n: undefined,
              other: true,
              members: plan.other,
            },
          ]
        : []),
    ],
    [plan, summarized, labelOf]
  );
  // A share is a category's own value over the sum of every category's own
  // value, those other filters hide too; a group's share is the sum of its
  // members'. Shares then add up under any grouping, and a category keeps its
  // share when Other regroups around it. An unknown part leaves the whole
  // unknown.
  const shareOf = useMemo(() => {
    if (!share) return;
    const liveOf = (item: RowCategory) =>
      summarized ? item.current : item.sourceIds.length;
    const totalOf = (item: RowCategory) => item.total;
    const sum = (
      items: readonly RowCategory[],
      value: (item: RowCategory) => number | undefined
    ) => {
      let total = 0;
      for (const item of items) {
        const part = value(item);
        if (part === undefined) return undefined;
        total += part;
      }
      return total;
    };
    const every = [...plan.categories, ...plan.empty];
    // Beside a negative part, such as refunds, the others pass 100%.
    const problem = shareProblem(
      every.map((item) => ({ label: labelOf(item.value), value: liveOf(item) }))
    );
    const live = problem ? undefined : sum(every, liveOf);
    const all = every.some((item) => (totalOf(item) ?? 0) < 0)
      ? undefined
      : sum(every, totalOf);
    const part = (value: number | undefined, whole: number | undefined) =>
      value === undefined || !whole ? undefined : value / whole;
    return {
      problem,
      live: (members: readonly RowCategory[]) =>
        part(sum(members, liveOf), live),
      all: (members: readonly RowCategory[]) =>
        part(sum(members, totalOf), all),
    };
  }, [share, plan, summarized, labelOf]);
  const displayCounts = useMemo(
    () =>
      shareOf
        ? counted.map((item) => ({
            ...item,
            count: shareOf.live(item.members),
            total: shareOf.all(item.members),
          }))
        : counted,
    [counted, shareOf]
  );
  const source = useMemo((): TraceSource => {
    const currentRevision = `${revision.split(":")[0]}:${settings.field}:${settings.aggregateId ?? ""}:${chartHeight}:${plan.other.length}:${plan.categories.map((item) => item.sourceIds.join(",")).join(";")}`;
    return {
      role: "chart",
      revision: currentRevision,
      resolve: (kind, id) => {
        if (kind !== "row-category") return;
        const categories =
          id === "__other"
            ? plan.other
            : plan.categories.filter((item) => item.key === id);
        if (!categories.length) return;
        const other = id === "__other";
        let summary: RowTrace["summary"];
        if (summarized && spec) {
          const live = categories.flatMap((item) =>
            item.live ? [item.live] : []
          );
          const rows = categories.reduce(
            (sum, item) => sum + item.sourceIds.length,
            0
          );
          const pooled = other
            ? live.length
              ? poolAggregateRows(live, spec)
              : undefined
            : live[0];
          const current = other
            ? plan.otherSummary?.current
            : categories[0]!.current;
          const total = other ? plan.otherSummary?.total : categories[0]!.total;
          summary = {
            name: spec.name,
            aggregation: aggregationText,
            // A share reads as the bar draws it; its raw value reads apart.
            value: valueText(
              shareOf ? shareOf.live(categories) : current,
              rows
            ),
            allRows: valueText(shareOf ? shareOf.all(categories) : total, 1),
            raw: shareOf
              ? {
                  value: unitsText(current, rows),
                  allRows: unitsText(total, 1),
                }
              : undefined,
            row: {
              id,
              groupValue: other ? undefined : categories[0]!.value,
              groupLabel: other ? "Other categories" : categories[0]!.label,
              value: current,
              rowCount: pooled?.rowCount ?? 0,
              contributors: pooled?.contributors ?? [],
            },
            memberValues: Object.fromEntries(
              categories.map((item) => {
                const rows = item.sourceIds.length;
                return [
                  item.key,
                  shareOf
                    ? `${valueText(shareOf.live([item]), rows)} · ${unitsText(item.current, rows)}`
                    : valueText(item.current, rows),
                ];
              })
            ),
          };
        }
        return {
          kind: "row-category",
          id,
          revision: currentRevision,
          owner,
          chartId: settings.id,
          field: settings.field,
          other,
          categories,
          summary,
        };
      },
      findRow: (id) => {
        const category = plan.categories.find((item) =>
          item.sourceIds.includes(id)
        );
        return category && { kind: "row-category", id: category.key };
      },
      targets: () => [
        ...(plan.other.length
          ? [{ kind: "row-category", id: "__other", label: "Other categories" }]
          : []),
        ...plan.categories.map((item) => ({
          kind: "row-category",
          id: item.key,
          label: item.label,
        })),
      ],
    };
  }, [
    revision,
    settings.field,
    settings.id,
    settings.filters,
    chartHeight,
    plan,
    owner,
    summarized,
    spec,
    shareOf,
  ]);
  useTraceSource(owner, source);
  const inspect = (key: string) => api?.inspect(owner, "row-category", key);

  const typography = useAxisTypography();
  const themeColors = useThemeColors();
  const yLabels = displayCounts.map((d) => d.label);
  const axisFields = getChartAxisFields(settings);
  const measureLabel =
    summarized && spec
      ? spec.denominatorField
        ? `${getFieldLabel(spec.measureField ?? "")} ÷ ${getFieldLabel(spec.denominatorField)}`
        : measureField
          ? getFieldLabel(measureField)
          : "Count"
      : "Rows";
  const xAxisLabel = settings.xAxisLabel
    ? settings.xAxisLabel
    : share
      ? `Share of ${measureLabel === "Count" ? "rows" : measureLabel.toLowerCase()}`
      : summarized && spec
        ? measureLabel
        : getChartAxisLabel(axisFields.x, settings.xAxisLabel, getFieldLabel);
  const tickSize = settings.yAxis.tickFontSize ?? typography.tickSize;
  // Category names claim their measured width, never less than the estimate.
  // Following filters swaps which categories show, so the room covers every
  // category's name and the plot holds its place.
  const longestLabels = useMemo(
    () =>
      [...plan.categories, ...plan.empty]
        .map((item) => labelOf(item.value))
        .sort((a, b) => b.length - a.length)
        .slice(0, 12),
    [plan, labelOf]
  );
  const requestedLabelMargin = Math.max(
    baseMargin.left,
    ...[
      ...yLabels,
      ...(follows ? longestLabels : []),
      ...(home?.otherCount ? [`+${home.otherCount} more`] : []),
    ].map(
      (label) =>
        Math.max(
          label.length * tickSize * 0.7,
          typography.measure(label, tickSize)
        ) + 24
    )
  );
  const typeGrowth =
    Math.max(0, (settings.xAxis.tickFontSize ?? typography.tickSize) - 10) +
    (xAxisLabel ? Math.max(0, typography.labelSize - 11) : 0);
  const minPlotWidth = Math.min(
    80,
    Math.max(0, width - baseMargin.left - baseMargin.right)
  );
  const maxLabelMargin = Math.max(0, width - baseMargin.right - minPlotWidth);
  const labelMargin = Math.min(requestedLabelMargin, maxLabelMargin);
  const margin = {
    ...baseMargin,
    left: Math.min(labelMargin, width * 0.42),
    right: Math.max(baseMargin.right, 48),
    bottom: Math.max(baseMargin.bottom, (xAxisLabel ? 42 : 26) + typeGrowth),
  };
  // Rows left out by other filters keep their room, so bar height and the
  // X axis hold still while filtering.
  const slots = Math.max(
    displayCounts.length,
    Math.min(plan.categories.length + plan.empty.length, maxRows)
  );
  // Few categories keep their bar height, so the X axis rises to sit under
  // the last bar instead of leaving a gap above it.
  const bandHeight = Math.min(
    chartHeight - margin.top - margin.bottom,
    slots * Math.max(settings.minRowHeight, settings.maxRowHeight)
  );
  const axisRise = Math.max(
    0,
    chartHeight - margin.top - margin.bottom - Math.max(0, bandHeight)
  );
  margin.bottom += axisRise;
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = chartHeight - margin.top - margin.bottom;
  const chartSettings = { ...settings, margin };

  // A chart set to fit the filtered rows draws no all-rows context, which
  // would set the axis again.
  const fitted = settings.scaleTo === "filtered";
  const context = !facetIds && !fitted;
  // Create scales with synchronized limits if in a facet
  // Labels of bars left of zero sit past the bar's end, so the plot keeps
  // room for the widest one, as the right margin does for positive labels.
  const negativeLabelRoom = Math.max(
    0,
    ...displayCounts
      .filter((d) => (d.count ?? 0) < 0)
      .map((d) => typography.measure(formatMeasure(d.count), 11) + 10)
  );
  const xScale = useMemo(() => {
    // The axis also covers the rows drawn without other filters, so one value
    // keeps one length.
    const held =
      fitted || !home
        ? []
        : shareOf
          ? home.groups.map((group) => shareOf.all(group))
          : home.totals;
    const values = [
      ...held,
      ...displayCounts.flatMap((d) => [
        // A regrouped Other's all-rows bar may run past the axis, which holds.
        fitted || (home && d.other) ? undefined : d.total,
        d.count,
      ]),
    ].filter(
      (value): value is number => value !== undefined && Number.isFinite(value)
    );
    // Signed measures extend left of zero; zero always stays on the axis.
    let minValue = Math.min(0, ...values);
    let maxValue = Math.max(
      // Whole counts span at least one row; a fitted share fits its bars.
      summarized || (share && fitted)
        ? minValue < 0
          ? 0
          : Number.MIN_VALUE
        : 1,
      ...values
    );
    // Every value zero still needs an axis with ticks.
    if (maxValue - minValue < Number.EPSILON) maxValue = minValue + 1;
    if (negativeLabelRoom > 0 && innerWidth > negativeLabelRoom * 2) {
      minValue -=
        (negativeLabelRoom / (innerWidth - negativeLabelRoom)) *
        (maxValue - minValue);
    }

    const scale = numericScale(settings.xAxis)
      .domain(boundedDomain([minValue, maxValue], settings.xAxis))
      .range([0, innerWidth]);
    // Bounds draw exactly as entered.
    return hasAxisBounds(settings.xAxis) ? scale : scale.nice();
  }, [
    displayCounts,
    innerWidth,
    settings.xAxis,
    home,
    share,
    shareOf,
    fitted,
    summarized,
    negativeLabelRoom,
  ]);

  const yScale = useMemo(() => {
    return scaleBand()
      .domain(displayCounts.map((d) => d.key))
      .range([
        0,
        // A band scale with this padding spans its rows plus 0.3 of one.
        (innerHeight * (displayCounts.length + 0.3)) / (slots + 0.3),
      ])
      .padding(0.3);
  }, [displayCounts, innerHeight, slots]);

  const problem = summaryMismatch ?? shareOf?.problem;
  if (problem || displayCounts.length === 0) {
    return (
      <ChartMessage width={width} height={height}>
        {problem ??
          (settings.field
            ? NO_MATCHING_ROWS
            : "Choose a field in chart settings.")}
      </ChartMessage>
    );
  }

  const yLabelsByKey = new Map(
    displayCounts.map((item) => [item.key, item.label])
  );
  const fieldLabel = getFieldLabel(settings.field);
  const hoveredItem = displayCounts.find((item) => item.key === hovered);
  const hoveredRows = counted.find((item) => item.key === hovered);
  // A rate or average over a few rows looks as solid as one over many.
  const small = (n: number | undefined) => n !== undefined && n < SMALL_SAMPLE;
  const liveRows = liveIds.length;
  // A Top N that hides the tail offers to clear it when every category fits.
  const categoryCount = plan.visible.length + plan.other.length;
  const showAll =
    plan.other.length > 0 &&
    !facetIds &&
    settings.topN &&
    categoryCount <= floorRows
      ? categoryCount
      : undefined;
  // The folded row names its members on hover.
  const otherNames = (members: { value: unknown }[]) =>
    members.length > 8
      ? `${members
          .slice(0, 8)
          .map((item) => categoryLabel(item.value as datum))
          .join(", ")}, and ${members.length - 8} more`
      : members.map((item) => categoryLabel(item.value as datum)).join(", ");
  // A bar runs from zero to its value, on either side.
  const zero = xScale(0);
  const span = (value: number | undefined) => {
    const end = xScale(value ?? 0);
    return { x: Math.min(zero, end), width: Math.abs(end - zero) };
  };
  // The all-row value draws as a faint bar behind a part of it, such as a
  // filtered count or sum. An average, max, or min, or a value the faint bar would hide,
  // marks it with a tick instead.
  const contextAsTick = (count: number | undefined, total: number) =>
    (spec !== undefined && !isAdditiveSpec(spec)) ||
    !(
      count === undefined ||
      count === 0 ||
      (Math.sign(count) === Math.sign(total) &&
        Math.abs(count) < Math.abs(total))
    );

  // Show all sits in the chart, on the Other categories row, after its value.
  const otherRow = displayCounts.find((item) => item.key === "__other");
  const showAllPlace = (item: NonNullable<typeof otherRow>) => {
    const total = context ? (item.total ?? 0) : 0;
    const end = xScale(Math.max(item.count ?? 0, total, 0));
    const label = valueText(item.count, item.rows).length * 6.5;
    const top = margin.top + yScale(item.key)! + yScale.bandwidth() / 2;
    const left = margin.left + end + 5 + label + 8;
    return left + 80 <= width ? { top, left } : { top, right: 4 };
  };

  return (
    <div className="relative" style={{ width, height }}>
      {hoveredItem && (
        <ChartReadout fallbackClassName="eda-chart-readout-inline">
          <span className="eda-readout-item">
            <span>{fieldLabel}</span>
            <b>
              {hoveredItem.other
                ? otherNames(hoveredItem.members)
                : hoveredItem.label}
            </b>
          </span>
          {summarized && spec ? (
            <>
              <span className="eda-readout-item">
                <span>{spec.name}</span>
                <b>{valueText(hoveredItem.count, hoveredItem.rows)}</b>
              </span>
              {hoveredItem.n !== undefined && (
                <span className="eda-readout-item">
                  <span>n</span>
                  <b>{hoveredItem.n.toLocaleString()}</b>
                </span>
              )}
              <span className="eda-readout-item">
                <span>All rows</span>
                <b>{valueText(hoveredItem.total, 1)}</b>
              </span>
              <span className="eda-readout-item">
                <span>Rows</span>
                <b>{hoveredItem.rows.toLocaleString()}</b>
              </span>
            </>
          ) : (
            <span className="eda-readout-item">
              <span>Rows</span>
              <b>
                {(hoveredRows?.count ?? 0).toLocaleString()} of{" "}
                {(hoveredRows?.total ?? 0).toLocaleString()}
              </b>
            </span>
          )}
          {!summarized && liveRows > 0 && (
            <span className="eda-readout-item">
              <span>Share</span>
              <b>
                {((hoveredRows?.count ?? 0) / liveRows).toLocaleString(
                  "en-US",
                  {
                    style: "percent",
                    maximumFractionDigits: 1,
                  }
                )}
              </b>
            </span>
          )}
        </ChartReadout>
      )}
      <BaseChart
        width={width}
        height={chartHeight}
        footer={axisRise}
        hidden={{
          x: hiddenByBounds(
            settings.xAxis,
            xScale.domain() as [number, number],
            displayCounts.flatMap((item) =>
              item.count === undefined ? [] : [item.count]
            ),
            ["bar", "bars"],
            true
          ),
        }}
        xScale={xScale}
        yScale={yScale}
        annotations={annotationSlot(settings, {
          ...scaleFrame(xScale, yScale, { x: settings.xAxis.scaleType }),
          facetKey,
          // A grouped summary's x axis is its measure, one value per group.
          axisValues: allSummary &&
            liveSummary && {
              x: {
                all: summaryValues(allSummary),
                filtered: summaryValues(liveSummary),
              },
            },
          // A row sums its category's rows; a note attaches at its bar end.
          category: ({ value }) => {
            const item = displayCounts.find(
              (row) => !row.other && categoryText(row.value) === value
            );
            const at =
              item &&
              (item.count ??
                (settings.scaleTo === "filtered" ? undefined : item.total));
            return item && at !== undefined
              ? {
                  x: xScale(at),
                  y: yScale(item.key)! + yScale.bandwidth() / 2,
                  selected: true,
                }
              : undefined;
          },
        })}
        settings={chartSettings}
        onClearPlot={() => updateChart(settings.id, { filters: [] })}
        xTickFormatter={
          // A fitted axis of tiny values would round every tick to 0.
          tiny(Math.max(...xScale.domain().map(Math.abs))) &&
          valueFormat !== "percent" &&
          settings.valueDecimals === undefined
            ? (value) =>
                typeof value === "number" ? significant(value) : value
            : formatters
              ? (value) =>
                  typeof value === "number" ? formatters.tick(value) : value
              : undefined
        }
        yTickFormatter={(value) =>
          yLabelsByKey.get(String(value)) ?? String(value)
        }
        overlay={
          <g pointerEvents="none">
            {" "}
            {/* Count labels */}
            {displayCounts.map(({ key, count, rows, total }) => {
              const left = (count ?? 0) < 0;
              // Past the tick when it sits beyond the bar's end.
              const tick =
                context &&
                total !== undefined &&
                total !== (count ?? 0) &&
                contextAsTick(count, total);
              const edge =
                tick && (left ? total < (count ?? 0) : total > (count ?? 0))
                  ? total
                  : (count ?? 0);
              return (
                <text
                  key={key}
                  x={left ? xScale(edge) - 5 : xScale(edge) + 5}
                  y={yScale(key)! + yScale.bandwidth() / 2}
                  dominantBaseline="middle"
                  textAnchor={left ? "end" : "start"}
                  className="fill-foreground"
                  fontSize={11}
                >
                  {valueText(count, rows)}
                </text>
              );
            })}
          </g>
        }
      >
        <g className="select-none">
          {context &&
            displayCounts.map((item) =>
              item.total !== undefined &&
              item.total !== (item.count ?? 0) &&
              !contextAsTick(item.count, item.total) ? (
                <rect
                  key={`${item.key}:total`}
                  {...span(item.total)}
                  y={yScale(item.key)}
                  height={yScale.bandwidth()}
                  rx={2}
                  pointerEvents="none"
                  aria-hidden="true"
                  style={{
                    fill: item.other
                      ? "var(--muted-foreground)"
                      : getColorForValue(
                          settings.colorScaleId,
                          item.value,
                          themeColors.mark
                        ),
                    fillOpacity: "var(--eda-flow-context)",
                  }}
                />
              ) : null
            )}
          {/* Bars */}
          {zero > 0 && (
            <line
              x1={zero}
              x2={zero}
              y1={0}
              y2={innerHeight}
              className="stroke-muted-foreground"
              strokeWidth={1}
              pointerEvents="none"
              aria-hidden="true"
            />
          )}
          {displayCounts.map(
            ({ key, label, value, count, rows, n, other, members }) => {
              let isFiltered = true;
              if (valueFilter) {
                isFiltered = members.some((item) =>
                  applyFilter(item.value, valueFilter)
                );
              }

              const color =
                valueFilter && !isFiltered
                  ? "rgb(156 163 175)" // gray-400 for filtered out points
                  : getColorForValue(
                      settings.colorScaleId,
                      value,
                      themeColors.mark
                    );

              const bar = span(count);
              const barHeight = yScale.bandwidth();

              if (barHeight < 1) {
                return null;
              }

              return (
                <rect
                  key={key}
                  x={bar.x}
                  y={yScale(key)}
                  width={bar.width}
                  rx={2}
                  role="button"
                  tabIndex={0}
                  aria-description={GUIDE_DESCRIPTION}
                  aria-label={
                    summarized && spec
                      ? `${other ? "Other categories" : label}, ${spec.name}: ${valueText(count, rows)}`
                      : `${other ? "Other categories" : label}: ${rows.toLocaleString()} rows`
                  }
                  aria-pressed={
                    other
                      ? members.every((item) =>
                          categoryIncludes(filterValues, item.value)
                        )
                        ? true
                        : members.some((item) =>
                              categoryIncludes(filterValues, item.value)
                            )
                          ? "mixed"
                          : false
                      : categoryIncludes(filterValues, value)
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      if (event.altKey) inspect(key);
                      else if (other) handleOtherClick(members);
                      else handleBarClick(value);
                    }
                  }}
                  onPointerEnter={() => setHovered(key)}
                  onPointerLeave={() => setHovered(null)}
                  onFocus={() => setHovered(key)}
                  onBlur={() => setHovered(null)}
                  height={barHeight}
                  className={`chart-mark ${
                    other ? "fill-muted/80 hover:fill-muted" : "cursor-pointer"
                  }`}
                  style={{
                    fill: color,
                    opacity:
                      valueFilter && !isFiltered ? 0.3 : small(n) ? 0.4 : 1,
                  }}
                  onClick={(event) => {
                    if (event.altKey) inspect(key);
                    else if (other) handleOtherClick(members);
                    else handleBarClick(value);
                  }}
                />
              );
            }
          )}
        </g>
        {context && (
          <g pointerEvents="none" aria-hidden="true">
            {displayCounts.map((item) =>
              item.total !== undefined &&
              item.total !== (item.count ?? 0) &&
              contextAsTick(item.count, item.total) ? (
                <line
                  key={`${item.key}:total`}
                  x1={xScale(item.total)}
                  x2={xScale(item.total)}
                  y1={yScale(item.key)! - 2}
                  y2={yScale(item.key)! + yScale.bandwidth() + 2}
                  className="stroke-foreground"
                  strokeWidth={2}
                  strokeLinecap="round"
                />
              ) : null
            )}
          </g>
        )}
      </BaseChart>
      {showAll && otherRow && (
        <button
          type="button"
          className="eda-row-show-all absolute -translate-y-1/2 whitespace-nowrap rounded-sm bg-background/90 px-1 text-xs text-primary hover:underline"
          style={showAllPlace(otherRow)}
          data-export="omit"
          aria-label={`Show all ${showAll} categories`}
          onClick={() => updateChart(settings.id, { topN: undefined })}
        >
          Show all {showAll}
        </button>
      )}
    </div>
  );
}
