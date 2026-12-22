import { useChartDefinition } from "@/charts/registry";
import { IdType, useDataLayer } from "@/providers/DataLayerProvider";
import { ChartSettings } from "@/types/ChartTypes";
import { ChartKeys } from "./ChartKeys";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

interface ChartRendererProps {
  settings: ChartSettings;
  width: number;
  height: number;
  facetIds?: IdType[];
  /** The facet panel being drawn, by its facet values. */
  facetKey?: string;
  toolbarTarget?: HTMLElement | null;
  onSettingsChange?: (settings: Partial<ChartSettings>) => void;
}

export function ChartRenderer({
  settings,
  width,
  height,
  facetIds,
  facetKey,
  toolbarTarget,
  onSettingsChange,
}: ChartRendererProps) {
  const getColumnNames = useDataLayer((state) => state.getColumnNames);
  const definition = useChartDefinition(settings.type);
  const ChartComponent = definition.component;
  const columnNames = getColumnNames();

  const missingFields =
    settings.type === "pivot"
      ? [
          ...settings.rowFields,
          settings.columnField,
          ...settings.valueFields.map((valueField) => valueField.field),
        ].filter(
          (field, index, fields) =>
            field &&
            !columnNames.includes(field) &&
            fields.indexOf(field) === index
        )
      : [];

  if (missingFields.length > 0) {
    return (
      <Alert className="m-4" role="alert">
        <AlertTitle>Pivot table needs updated fields</AlertTitle>
        <AlertDescription>
          The current data does not include: {missingFields.join(", ")}. Update
          this chart&apos;s settings or load data with these fields.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <ChartKeys>
      <ChartComponent
        settings={settings}
        width={width}
        height={height}
        facetIds={facetIds}
        facetKey={facetKey}
        toolbarTarget={toolbarTarget}
        onSettingsChange={onSettingsChange}
      />
    </ChartKeys>
  );
}
