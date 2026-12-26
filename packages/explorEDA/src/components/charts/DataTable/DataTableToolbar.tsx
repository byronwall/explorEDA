import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Columns3, Download, Search, X } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useDataLayer } from "@/providers/DataLayerProvider";
import { DataTableSettings } from "./definition";
import { DataTableRow, getFilteredRows, tableFieldTypes } from "./filteredRows";
import { ActionTooltip } from "@/components/ui/tooltip";
import { FieldPicker } from "@/components/FieldList/FieldPicker";
import { pickColumns } from "./columnOps";

interface DataTableToolbarProps {
  settings: DataTableSettings;
  rows?: DataTableRow[];
  onSettingsChange?: (settings: Partial<DataTableSettings>) => void;
  compact?: boolean;
  localFilters?: boolean;
}

export function DataTableToolbar({
  settings,
  rows,
  onSettingsChange,
  compact = false,
  localFilters = false,
}: DataTableToolbarProps) {
  const updateChart = useDataLayer((state) => state.updateChart);
  const data = useDataLayer((state) => state.data);
  const liveItems = useDataLayer((state) => state.getLiveItems(settings));
  const fieldProfiles = useDataLayer((state) => state.fieldProfiles);

  const filteredData =
    rows ??
    getFilteredRows(data, liveItems, settings, tableFieldTypes(fieldProfiles));
  const handleSearch = (globalSearch: string) => {
    if (onSettingsChange) onSettingsChange({ globalSearch });
    else updateChart(settings.id, { globalSearch });
  };

  const handleExport = () => {
    const csvContent = toTableCsv(
      filteredData,
      settings.columns.map((column) => column.field)
    );
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `table-export-${new Date().toISOString()}.csv`
    );
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const search = (
    <div className="eda-table-search relative min-w-0">
      <Input
        className="h-8 text-xs"
        placeholder="Search this table…"
        aria-label="Search table"
        value={settings.globalSearch}
        onChange={(event) => handleSearch(event.target.value)}
      />
      {settings.globalSearch && (
        <Button
          variant="ghost"
          size="icon"
          className="absolute right-0 top-0 h-8 w-8"
          aria-label="Clear table search"
          onClick={() => handleSearch("")}
        >
          <X className="h-3 w-3" />
        </Button>
      )}
    </div>
  );

  return (
    <div
      className={compact ? "eda-table-toolbar-compact" : "eda-table-toolbar"}
    >
      {!compact && search}
      {localFilters && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="eda-columns-trigger"
              aria-label={`Columns ${settings.columns.length}: choose visible columns`}
            >
              <Columns3 className="h-3.5 w-3.5" /> Columns{" "}
              <span className="tabular-nums">{settings.columns.length}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            aria-label="Visible columns"
            className="eda-field-picker-popover"
          >
            <FieldPicker
              heading="Visible columns"
              selected={settings.columns.map((column) => column.field)}
              onChange={(fields) =>
                onSettingsChange?.({
                  columns: pickColumns(settings.columns, fields),
                })
              }
            />
          </PopoverContent>
        </Popover>
      )}
      <span
        className="ml-auto whitespace-nowrap text-right text-muted-foreground tabular-nums"
        // Room for the unfiltered count, so a filter moves nothing beside it.
        style={{
          minWidth: `${Math.max(data.length, filteredData.length).toLocaleString().length + 5}ch`,
        }}
        aria-live="polite"
      >
        {filteredData.length.toLocaleString()}{" "}
        {filteredData.length === 1 ? "row" : "rows"}
      </span>

      {compact && (
        <Popover>
          <ActionTooltip content="Search rows">
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={
                  settings.globalSearch
                    ? `Search rows: ${settings.globalSearch}`
                    : "Search rows"
                }
                className={
                  settings.globalSearch ? "text-primary bg-accent" : ""
                }
              >
                <Search className="h-3.5 w-3.5" />
              </Button>
            </PopoverTrigger>
          </ActionTooltip>
          <PopoverContent
            align="end"
            className="eda-table-search-popover w-64 p-2"
          >
            {search}
          </PopoverContent>
        </Popover>
      )}
      <ActionTooltip content="Export rows as CSV">
        <Button
          variant="ghost"
          size="icon"
          onClick={handleExport}
          aria-label="Export rows as CSV"
        >
          <Download className="h-3.5 w-3.5" />
        </Button>
      </ActionTooltip>
    </div>
  );
}

export function toTableCsv(rows: DataTableRow[], fields: string[]): string {
  const cell = (value: unknown) => {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [
    fields.map(cell).join(","),
    ...rows.map((row) => fields.map((field) => cell(row[field])).join(",")),
  ].join("\n");
}
