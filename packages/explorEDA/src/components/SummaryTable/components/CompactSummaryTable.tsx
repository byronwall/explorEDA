import type { CSSProperties } from "react";
import { CalculatedFieldBadge } from "@/components/calculations/CalculatedFieldBadge";
import { Button } from "@/components/ui/button";
import { ArrowDown, ArrowUp, ArrowUpDown, Settings2 } from "lucide-react";
import { FieldMetadata } from "@/components/FieldMetadata";
import { ChartActions } from "./ChartActions";
import { FieldInspector } from "./FieldInspector";
import {
  summarizeField,
  type FieldSummary,
  type SparkFilter,
} from "./FieldDistribution";
import { useDataLayer } from "@/providers/DataLayerProvider";
import { useFieldFilter } from "@/hooks/useFieldFilter";
import {
  type FieldProfile,
  missingCountLabel,
  missingRowCount,
} from "@/lib/fieldProfiles";
import type { datum } from "@/types/ChartTypes";
import { ActionTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { getChartSummary } from "../../charts/chartAccessibility";
import type { SummaryTableSettings } from "../../charts/SummaryTable/definition";

export type SummarySortColumn = "name" | "uniqueCount" | "nullCount";
export type SummarySort = {
  column: SummarySortColumn | null;
  direction: "asc" | "desc";
};

interface CompactSummaryTableProps {
  data: FieldProfile[];
  onSort: (column: SummarySortColumn) => void;
  sort?: SummarySort;
  settings: SummaryTableSettings;
}

const MAX_TRACK = 16;
const width = (values: Array<string | undefined>) =>
  Math.min(
    MAX_TRACK,
    Math.max(0, ...values.map((value) => value?.length ?? 0))
  );

/**
 * Size the reading tracks from the longest value in each, so ranges, medians,
 * and shares line up down the table instead of following each row's text.
 */
function readingColumns(summaries: Array<FieldSummary | undefined>) {
  const present = summaries.filter(
    (summary): summary is FieldSummary => summary !== undefined
  );
  const measuredLow = width(present.map((summary) => summary.low));
  const high = width(present.map((summary) => summary.high));
  const label = width(present.map((summary) => summary.label));
  // Top values span the range tracks and truncate past them. A table of only
  // text fields gives the label its own width.
  const low = measuredLow === 0 && high === 0 ? label : measuredLow;
  return {
    "--eda-summary-low": `${low}ch`,
    "--eda-summary-high": `${high}ch`,
    // The width a range needs on one line; narrower cells stack its bounds.
    "--eda-summary-range": `${high === 0 ? low : low + 2 + high}ch`,
    "--eda-summary-stat-label": `${width(present.map((summary) => summary.statLabel))}ch`,
    "--eda-summary-stat": `${width(present.map((summary) => summary.stat))}ch`,
  } as CSSProperties;
}

function SortHeader({
  column,
  label,
  sort,
  onSort,
  className,
}: {
  column: SummarySortColumn;
  label: string;
  sort?: SummarySort;
  onSort: (column: SummarySortColumn) => void;
  className?: string;
}) {
  const active = sort?.column === column;
  const Icon = !active
    ? ArrowUpDown
    : sort.direction === "asc"
      ? ArrowUp
      : ArrowDown;
  return (
    <th
      scope="col"
      className={className}
      aria-sort={
        active
          ? sort.direction === "asc"
            ? "ascending"
            : "descending"
          : "none"
      }
    >
      <button
        type="button"
        className="eda-summary-sort"
        data-active={active || undefined}
        onClick={() => onSort(column)}
      >
        <span>{label}</span>
        <Icon aria-hidden="true" />
      </button>
    </th>
  );
}

export function CompactSummaryTable({
  data,
  onSort,
  sort,
  settings,
}: CompactSummaryTableProps) {
  const formatValue = useDataLayer((state) => state.formatFieldValue);
  const getFieldLabel = useDataLayer((state) => state.getFieldLabel);
  const label = getFieldLabel ?? ((field: string) => field);
  // A sparkline click or brush replaces the field's filter; the same filter
  // again clears it.
  const { filterFor, toggleFilter } = useFieldFilter(settings);
  // Without selections, as in a read-only preview, a filter does nothing, so
  // counts and marks show without a control.
  const filters = useDataLayer((state) => state.selections !== false);
  const rows = data.map((profile) => ({
    profile,
    summary: summarizeField(
      profile,
      (value) => formatValue(profile.name, value as datum),
      label(profile.name),
      filters
        ? (filter: SparkFilter) =>
            toggleFilter(
              profile.name,
              filter,
              filter.type === "value" ? "add" : "only"
            )
        : undefined,
      filterFor(profile.name)
    ),
  }));
  return (
    <table
      className="eda-summary-table"
      style={readingColumns(rows.map((row) => row.summary))}
    >
      <caption className="sr-only">{getChartSummary(settings)}</caption>
      <colgroup>
        <col className="eda-summary-col-field" />
        <col className="eda-summary-col-count" />
        <col className="eda-summary-col-count" />
        <col />
        <col className="eda-summary-col-actions" />
      </colgroup>
      <thead>
        <tr>
          <SortHeader column="name" label="Field" sort={sort} onSort={onSort} />
          <SortHeader
            column="uniqueCount"
            label="Distinct"
            sort={sort}
            onSort={onSort}
            className="eda-summary-num"
          />
          <SortHeader
            column="nullCount"
            label="Missing"
            sort={sort}
            onSort={onSort}
            className="eda-summary-num"
          />
          <th scope="col">Values</th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ profile, summary }) => {
          const fieldLabel = label(profile.name);
          const missingRows = missingRowCount(profile);
          const missingShare =
            profile.totalCount > 0 ? missingRows / profile.totalCount : 0;
          const shareText =
            missingShare < 0.01 ? "<1%" : `${Math.round(missingShare * 100)}%`;
          const missingCount = (
            <>
              {missingRows.toLocaleString()}{" "}
              <span className="eda-summary-share-label">{shareText}</span>
            </>
          );
          const active = filterFor(profile.name);
          const missingOnly =
            active?.type === "value" &&
            active.values.length === 1 &&
            active.values[0] == null;
          return (
            <tr key={profile.name}>
              <th scope="row" className="eda-summary-field">
                <span className="flex min-w-0 items-center gap-1.5">
                  <FieldMetadata
                    profile={profile}
                    label={fieldLabel}
                    compact
                    showDetail={false}
                    className="min-w-0"
                  />
                  <CalculatedFieldBadge field={profile.name} />
                </span>
              </th>
              <td className="eda-summary-num">
                {profile.uniqueCount.toLocaleString()}
              </td>
              <td
                className={cn(
                  "eda-summary-num",
                  missingRows > 0 && "eda-summary-missing"
                )}
              >
                {missingRows > 0 && !filters ? (
                  <>
                    <span aria-hidden="true">{missingCount}</span>
                    <span className="sr-only">
                      {missingCountLabel(profile)}
                    </span>
                  </>
                ) : missingRows > 0 ? (
                  <ActionTooltip
                    content={`${missingCountLabel(profile)}. ${
                      missingOnly
                        ? `Stop showing only rows missing ${fieldLabel}`
                        : `Show only rows missing ${fieldLabel}`
                    }`}
                  >
                    <button
                      type="button"
                      className="eda-summary-missing-filter"
                      aria-pressed={missingOnly}
                      // Starts with the count and share that the button shows.
                      aria-label={`${missingCountLabel(profile).replace(" ", ` ${shareText} `)}. Show only rows missing ${fieldLabel}`}
                      onClick={() =>
                        toggleFilter(profile.name, {
                          type: "value",
                          values: [null],
                        })
                      }
                    >
                      {missingCount}
                    </button>
                  </ActionTooltip>
                ) : (
                  <>
                    <span aria-hidden="true" className="text-muted-foreground">
                      –
                    </span>
                    <span className="sr-only">None</span>
                  </>
                )}
              </td>
              <td className="eda-summary-values">
                {summary ? (
                  <div className="eda-summary-profile">
                    {summary.graphic}
                    <span className="sr-only">{summary.description}</span>
                    <span aria-hidden="true" className="eda-summary-reading">
                      <span className="eda-summary-range">
                        {summary.label !== undefined ? (
                          <span className="eda-summary-label">
                            {summary.label}
                          </span>
                        ) : (
                          <>
                            <span className="eda-summary-low">
                              <span className="eda-summary-bound">
                                {summary.low}
                              </span>
                              {summary.high !== undefined && (
                                <span className="eda-summary-sep">–</span>
                              )}
                            </span>
                            {summary.high !== undefined && (
                              <span className="eda-summary-high">
                                <span className="eda-summary-bound">
                                  {summary.high}
                                </span>
                              </span>
                            )}
                          </>
                        )}
                      </span>
                      {summary.stat !== undefined && (
                        <span className="eda-summary-stat-group">
                          <span className="eda-summary-stat-label">
                            {summary.statLabel}
                          </span>
                          <span className="eda-summary-stat">
                            {summary.stat}
                          </span>
                        </span>
                      )}
                    </span>
                  </div>
                ) : (
                  <span className="text-muted-foreground">
                    {profile.totalCount === 0
                      ? "No rows in the current filter"
                      : "No values"}
                  </span>
                )}
              </td>
              <td className="eda-summary-actions-cell">
                <div className="eda-summary-actions">
                  <FieldInspector field={profile.name}>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Inspect ${fieldLabel}`}
                    >
                      <Settings2 />
                    </Button>
                  </FieldInspector>
                  <ChartActions
                    columnName={profile.name}
                    dataType={profile.dataType}
                  />
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
