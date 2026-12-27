import { isGeometryAsset, type GeometryAsset } from "@/lib/geometryAssets";
import type { FindingDefinition } from "@/lib/notebook/findings";
import {
  resolveThemeId,
  type WorkspaceTheme,
  type WorkspaceThemeId,
} from "@/lib/themes";
import { adoptThemePalette, normalizeColorScale } from "@/lib/themePalettes";
import { getChartFields } from "@/components/charts/chartAccessibility";
import { chartRegistry, getChartDefinition } from "@/charts/registry";
import {
  CrossfilterWrapper,
  LiveItem,
  LiveItemMap,
} from "@/hooks/CrossfilterWrapper";
import {
  CalculationDefinition,
  CalculationManager,
} from "@/lib/calculations/CalculationState";
import { parseExpression } from "@/lib/calculations/parser/semantics";
import {
  FieldProfile,
  buildFieldProfiles,
  buildRowsFieldProfile,
  declaredColumnTypes,
} from "@/lib/fieldProfiles";
import { isRecodeExpression } from "@/lib/calculations/recode";
import type { DataType } from "@/components/SummaryTable/utils/dataTypeDetection";
import {
  AggregateResult,
  AggregateSpec,
  calculateGroupedAggregate,
  isAggregation,
} from "@/lib/aggregates";
import { isMissingValue, parseBoolean } from "@/lib/valueParsing";
import {
  convertFilterValues,
  holdsBooleans,
  readSavedBooleans,
} from "@/lib/booleanText";
import { detectColumnType } from "@/components/SummaryTable/utils/dataTypeDetection";
import {
  applyFieldSettings,
  buildConversionPreview,
  convertFieldValue,
  convertsValues,
  FieldSettings,
  FieldSettingsMap,
  formatFieldValue as formatValue,
  getFieldSettingsError,
  getFieldLabel as resolveFieldLabel,
  sameConversion,
} from "@/lib/fieldSettings";
import { ChartLayout, ChartSettings, datum } from "@/types/ChartTypes";
import type { Filter } from "@/types/FilterTypes";
import { ColorScaleType } from "@/types/ColorScaleTypes";
import {
  GridSettings,
  SavedChartSettings,
  SavedRowsSettings,
  SerializedColorScale,
  ViewMetadata,
} from "@/types/SavedDataTypes";
import {
  SavedAnalysisStructure,
  SavedCalculation,
  SavedDataStructure,
  SavedRow,
} from "@/types/SavedDataStructure";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { onLocatorReady } from "@/lib/boundaries/locate";
import { onReportOpenEdits } from "@/lib/openEdits";
import "@/lib/boundaries/regionFunction";
import { createStore, useStore } from "zustand";
import isEqual from "react-fast-compare";
import { compactChartLayouts } from "@/utils/compactChartLayouts";
import { IdType, initializeData } from "./lib/dataLayerState";
import { carryRowSelections } from "./lib/carryRowSelections";
import { toast } from "sonner";
import {
  declaredDataTypes,
  type DeclaredFieldType,
} from "@/lib/declaredFieldTypes";

type DatumObject = { [key: string]: datum };
export type { DatumObject };
export type { IdType } from "./lib/dataLayerState";

/** Declared field types, then any type a field's settings choose. */
function typeOverrides(
  settings: FieldSettingsMap,
  fieldTypes?: Record<string, DeclaredFieldType>
): Record<string, DataType> {
  return {
    ...declaredDataTypes(fieldTypes),
    ...Object.fromEntries(
      Object.entries(settings)
        .filter(([, value]) => value.type)
        .map(([field, value]) => [field, value.type as DataType])
    ),
  };
}

/**
 * The rows with their field settings applied, and one profile per field.
 * A field keeps its raw profile unless its values are converted, by a setting
 * or from true and false text in a boolean field; only those fields are
 * profiled again, from the converted values.
 */
function profileRows<T extends DatumObject>(
  rawData: T[],
  fieldSettings: FieldSettingsMap,
  fieldTypes: Record<string, DeclaredFieldType> | undefined,
  fieldNames: Iterable<string>
): { runtimeData: T[]; fieldProfiles: FieldProfile[] } {
  const overrides = typeOverrides(fieldSettings, fieldTypes);
  const rawProfiles = buildFieldProfiles(rawData, overrides, fieldNames);
  const converted = new Set(
    Object.keys(fieldSettings).filter((field) =>
      convertsValues(fieldSettings[field])
    )
  );
  // A profile reads its whole column once asked for its type, so only a
  // field whose first value reads as true or false is asked.
  const booleanText = rawProfiles
    .filter((profile) => {
      const { name } = profile;
      const first = rawData.find((row) => !isMissingValue(row[name]));
      return (
        first !== undefined &&
        parseBoolean(first[name]) !== undefined &&
        !converted.has(name) &&
        rawData.some((row) => typeof row[name] === "string") &&
        profile.dataType === "boolean"
      );
    })
    .map((profile) => profile.name);
  if (converted.size + booleanText.length === 0) {
    return { runtimeData: rawData, fieldProfiles: rawProfiles };
  }
  const inferredTypes = Object.fromEntries(
    rawProfiles
      .filter((profile) => converted.has(profile.name))
      .map((profile) => [profile.name, profile.dataType])
  );
  const runtimeData = applyFieldSettings(rawData, fieldSettings, inferredTypes);
  for (const row of runtimeData as DatumObject[]) {
    // "TRUE" and true are one value, as in an imported file.
    for (const field of booleanText) {
      if (field in row) row[field] = parseBoolean(row[field]) ?? row[field];
    }
  }
  booleanText.forEach((field) => converted.add(field));
  return {
    runtimeData,
    fieldProfiles: rawProfiles.map((profile) =>
      converted.has(profile.name)
        ? buildRowsFieldProfile(
            runtimeData,
            profile.name,
            overrides[profile.name]
          )
        : profile
    ),
  };
}

/**
 * Whether each field holds booleans that saved text such as "TRUE" can name.
 * A categorical field never does, so its spellings stay apart.
 */
function booleanFields(
  fieldProfiles: FieldProfile[],
  getColumn: (field: string) => Record<IdType, datum>
) {
  return (field: string) => {
    const column = getColumn(field);
    return (
      holdsBooleans(Object.values(column)) &&
      (fieldProfiles.find((profile) => profile.name === field)?.dataType ??
        detectColumnType(column)) === "boolean"
    );
  };
}

function validateFieldSettings(settings: FieldSettingsMap) {
  for (const [field, value] of Object.entries(settings)) {
    const error = getFieldSettingsError(value);
    if (error) {
      throw new Error(`Invalid settings for ${field}: ${error}`);
    }
  }
}

/**
 * Chart settings that change only how a chart looks, never which rows it
 * holds. An edit limited to these keys keeps every chart's live items, so no
 * other chart redraws. A key belongs here only if no chart type's filter or
 * population reads it; `displayOnlyKeys.test.tsx` checks that for every
 * registered type, and needs a sample value for each key.
 */
export const DISPLAY_ONLY_KEYS: ReadonlySet<keyof ChartSettings> = new Set<
  keyof ChartSettings
>([
  "title",
  "subtitle",
  "note",
  "style",
  "composition",
  "scaleTo",
] as (keyof ChartSettings)[]);

const toVector3 = ({ x, y, z }: { x: number; y: number; z: number }) => ({
  x,
  y,
  z,
  toArray: () => [x, y, z],
  clone: () => toVector3({ x, y, z }),
});

function toRuntimeChart(chart: SavedChartSettings): ChartSettings {
  if (chart.type !== "3d-scatter") {
    return chart as ChartSettings;
  }

  return {
    ...chart,
    cameraPosition: toVector3(chart.cameraPosition),
    cameraTarget: toVector3(chart.cameraTarget),
  } as ChartSettings;
}

function toSavedChart(chart: ChartSettings): SavedChartSettings {
  if (chart.type !== "3d-scatter") {
    return chart as SavedChartSettings;
  }

  return {
    ...chart,
    cameraPosition: {
      x: chart.cameraPosition.x,
      y: chart.cameraPosition.y,
      z: chart.cameraPosition.z,
    },
    cameraTarget: {
      x: chart.cameraTarget.x,
      y: chart.cameraTarget.y,
      z: chart.cameraTarget.z,
    },
  } as SavedChartSettings;
}

function toRuntimeCalculations(
  calculations: SavedCalculation[]
): CalculationDefinition[] {
  return calculations.map(({ resultColumnName, expression }) => ({
    resultColumnName,
    expression: parseExpression(expression),
  }));
}

function toSavedCalculations(
  calculations: CalculationDefinition[]
): SavedCalculation[] {
  return calculations.map(({ resultColumnName, expression }) => ({
    resultColumnName,
    expression: expression.rawInput,
  }));
}

function validateAggregateState(
  aggregates: AggregateSpec[],
  charts: SavedChartSettings[] | ChartSettings[],
  fieldNames?: Iterable<string>
) {
  const ids = new Set<string>();
  const availableFields = fieldNames ? new Set(fieldNames) : undefined;
  for (const aggregate of aggregates) {
    if (
      !aggregate.id ||
      !aggregate.name.trim() ||
      !aggregate.groupField.trim() ||
      !isAggregation(aggregate.aggregation) ||
      (aggregate.aggregation !== "count" && !aggregate.measureField?.trim()) ||
      (aggregate.denominatorField !== undefined &&
        (aggregate.aggregation !== "sum" || !aggregate.denominatorField.trim()))
    ) {
      throw new Error("Invalid grouped summary definition");
    }
    if (
      availableFields &&
      aggregate.denominatorField &&
      !availableFields.has(aggregate.denominatorField)
    ) {
      throw new Error(
        `Grouped summary ${aggregate.name} references missing field ${aggregate.denominatorField}`
      );
    }
    if (
      availableFields &&
      aggregate.entityField &&
      !availableFields.has(aggregate.entityField)
    ) {
      throw new Error(
        `Grouped summary ${aggregate.name} references missing entity field ${aggregate.entityField}`
      );
    }
    if (availableFields && !availableFields.has(aggregate.groupField)) {
      throw new Error(
        `Grouped summary ${aggregate.name} references missing group field ${aggregate.groupField}`
      );
    }
    if (
      availableFields &&
      aggregate.measureField &&
      !availableFields.has(aggregate.measureField)
    ) {
      throw new Error(
        `Grouped summary ${aggregate.name} references missing measure field ${aggregate.measureField}`
      );
    }
    if (ids.has(aggregate.id)) {
      throw new Error(`Duplicate grouped summary id: ${aggregate.id}`);
    }
    ids.add(aggregate.id);
  }
  for (const chart of charts) {
    const aggregateId = (chart as ChartSettings & { aggregateId?: unknown })
      .aggregateId;
    if (
      aggregateId !== undefined &&
      (typeof aggregateId !== "string" || !ids.has(aggregateId))
    ) {
      throw new Error(
        `Chart references missing grouped summary: ${String(aggregateId)}`
      );
    }
  }
}

function getDefaultRowsSettings(
  fields: string[],
  calculationNames: string[] = []
): SavedRowsSettings {
  const allFields = [
    ...fields,
    ...calculationNames.filter((field) => !fields.includes(field)),
  ];
  return {
    columns: allFields.map((field) => ({ id: field, field })),
    sortDirection: "asc",
    filters: [],
    globalSearch: "",
  };
}

function getSavedStateFingerprint(savedData: SavedDataStructure): string {
  return JSON.stringify(
    {
      ...savedData,
      metadata: {
        ...savedData.metadata,
        modifiedAt: "",
      },
    },
    (_key, value: unknown) => {
      if (value === undefined) {
        return { __exploreda_fingerprint: "undefined" };
      }
      if (typeof value === "number" && !Number.isFinite(value)) {
        return {
          __exploreda_fingerprint: Number.isNaN(value)
            ? "NaN"
            : value === Infinity
              ? "Infinity"
              : "-Infinity",
        };
      }
      return value;
    }
  );
}

// Props and State interfaces
interface DataLayerProps<T extends DatumObject> {
  data?: T[];
  fieldNames?: string[];
  /** Field types the data's source declares. Field settings take precedence. */
  fieldTypes?: Record<string, DeclaredFieldType>;
  charts?: ChartSettings[];
  savedData?: SavedDataStructure;
  onStateChange?: (
    state: SavedDataStructure,
    /** `held` when an in-place edit was still open. */
    change: { source: StateChangeSource; held: boolean }
  ) => void;
  /**
   * Keeps each chart's clicks and brushes to that chart, as a notebook
   * does. Workspace filters still narrow every chart.
   */
  localSelections?: boolean;
  /**
   * False turns chart clicks and brushes off: `updateChart` drops the
   * `filters` a chart writes. Standalone charts show hover only.
   */
  selections?: boolean;
  /**
   * The settings as the workspace holds them once `savedData` is applied,
   * at mount and after each restore. Edits reported to `onStateChange`
   * start from these.
   */
  onSavedDataApplied?: (state: SavedDataStructure) => void;
}

// Add ID to the data type
export type HasId = { __ID: IdType };

/**
 * Who made a reported change: a person, through a control or a chart, or a
 * chart filling in its own defaults, such as a line chart's series colors.
 * A restore from the host's `savedData` never reports.
 */
export type StateChangeSource = "person" | "defaults";

export interface DataLayerState<T extends DatumObject>
  extends DataLayerProps<T> {
  rawData: T[];
  data: (T & HasId)[];
  fieldProfiles: FieldProfile[];
  emptyColumn: Record<IdType, datum>;
  fileName: string | undefined;
  setData: (data: T[], fileName?: string, useDefaults?: boolean) => void;
  fieldSettings: FieldSettingsMap;
  aggregates: AggregateSpec[];
  geometryAssets: GeometryAsset[];
  /** Notebook findings from the notebook's text; empty elsewhere. */
  findings: FindingDefinition[];
  /** Saved workspace theme. Undefined draws Compact. */
  theme: WorkspaceTheme | undefined;
  setTheme: (id: WorkspaceThemeId) => void;
  /** Whether the workspace draws on a dark surface. Not saved. */
  darkMode: boolean;
  setDarkMode: (dark: boolean) => void;
  addGeometryAsset: (asset: GeometryAsset) => void;
  addAggregate: (spec: Omit<AggregateSpec, "id">) => AggregateSpec;
  updateAggregate: (
    id: string,
    updates: Partial<Omit<AggregateSpec, "id">>
  ) => void;
  removeAggregate: (id: string) => void;
  getAggregate: (id: string) => AggregateSpec | undefined;
  getAggregateResult: (
    id: string,
    sourceIds?: IdType[]
  ) => AggregateResult | undefined;
  updateFieldSettings: (
    field: string,
    settings: Partial<FieldSettings>
  ) => void;
  getFieldLabel: (field: string) => string;
  formatFieldValue: (field: string, value: datum) => string;
  getFieldConversionPreview: (
    field: string,
    settings?: FieldSettings
  ) => ReturnType<typeof buildConversionPreview>;

  liveItems: LiveItemMap;

  // Chart state
  charts: ChartSettings[];
  /** Adds a chart, and moves others out of its way in the same change. */
  addChart: (
    chart: Omit<ChartSettings, "id">,
    moved?: Record<string, ChartLayout>
  ) => void;
  removeChart: (chart: ChartSettings) => void;
  removeAllCharts: () => void;
  updateChart: (id: string, settings: Partial<ChartSettings>) => void;
  updateChartLayouts: (layouts: Record<string, ChartLayout>) => void;
  /**
   * Open in-place edits. While one is open, `onStateChange` waits, so a typed
   * title or a dragged axis reaches the host as one change when it ends.
   */
  stateChangeHolds: number;
  /** Starts a held edit. Call the returned release once the edit ends. */
  holdStateChanges: () => () => void;
  /**
   * Runs a write a chart makes on its own, such as filling in a default it
   * needs. The change it makes reports as `defaults`, not as an edit.
   */
  fillDefaults: (write: () => void) => void;
  /** True while a `fillDefaults` write runs. */
  fillingDefaults: () => boolean;

  // Color scale state
  colorScales: ColorScaleType[];
  addColorScale: (scale: Omit<ColorScaleType, "id">) => ColorScaleType;
  removeColorScale: (id: string) => void;
  updateColorScale: (id: string, updates: Partial<ColorScaleType>) => void;

  /**
   * Linked filters no chart owns, at most one per field. They narrow every
   * chart, the row count, and Rows.
   */
  workspaceFilters: Filter[];
  /** Sets or replaces the field's workspace filter; no filter removes it. */
  setWorkspaceFilter: (field: string, filter?: Filter) => void;

  // Filter state (placeholder)
  clearAllFilters: () => void;
  filterReset: number;
  clearFilter: (chart: ChartSettings) => void;

  crossfilterWrapper: CrossfilterWrapper<T & HasId>;
  nonce: number;
  getLiveItems: (chart: ChartSettings) => LiveItem | undefined;

  // data and key functions
  getColumnData: (field: string | undefined) => Record<IdType, datum>;
  getColumnNames: () => string[];
  columnCache: Record<string, Record<IdType, datum>>;

  // Calculation state
  calculationManager: CalculationManager<T>;
  calculations: CalculationDefinition[];
  addCalculation: (
    calculation: Omit<CalculationDefinition, "id">
  ) => Promise<CalculationDefinition>;
  removeCalculation: (resultColumnName: string) => void;
  updateCalculation: (
    resultColumnName: string,
    newCalculation: CalculationDefinition
  ) => void;
  /** Recompute every calculation, such as after boundaries finish loading. */
  rerunCalculations: () => void;

  calcColumnCache: Record<string, Record<IdType, datum> | undefined>;

  // Grid settings
  gridSettings: GridSettings;
  updateGridSettings: (settings: Partial<GridSettings>) => void;
  rowsSettings: SavedRowsSettings;
  updateRowsSettings: (settings: Partial<SavedRowsSettings>) => void;
  metadata: ViewMetadata;

  // Save/Restore functionality
  saveToStructure: () => SavedDataStructure;
  restoreFromStructure: (savedData: SavedDataStructure) => void;
  saveAnalysisToStructure: () => SavedAnalysisStructure;
  restoreAnalysisFromStructure: (savedData: SavedAnalysisStructure) => void;
}

// Store type
type DataLayerStore<T extends DatumObject> = ReturnType<
  typeof createDataLayerStore<T>
>;

function getDataAndCrossfilterWrapper<T extends DatumObject>(
  data: T[],
  fieldGetter?: (name: string) => Record<IdType, datum>,
  charts?: ChartSettings[],
  localSelections = false,
  /** Fields the rows are known to have, even when none holds a value. */
  fieldNames: Iterable<string> = []
): Partial<DataLayerState<T>> {
  const { dataWithIds, emptyColumn } = initializeData(data);
  const newCrossFilter = new CrossfilterWrapper<T & HasId>(
    dataWithIds,
    (d) => d.__ID
  );
  newCrossFilter.localSelections = localSelections;

  if (fieldGetter) {
    newCrossFilter.setFieldGetter(fieldGetter);
  }

  if (charts) {
    charts.forEach((chart) => {
      newCrossFilter.addChart(chart);
    });
  }

  return {
    data: dataWithIds,
    emptyColumn,
    crossfilterWrapper: newCrossFilter,
    charts: charts ?? [],
    colorScales: [],
    calculationManager: new CalculationManager<T>(dataWithIds, [], fieldNames),
    calculations: [],
  };
}

function createDefaultWorkspaceCharts(
  fieldProfiles: FieldProfile[]
): ChartSettings[] {
  if (fieldProfiles.length === 0) {
    return [];
  }

  // About one 100 px grid row per three fields, plus the title and header,
  // so a short dataset doesn't open on a mostly empty summary.
  const rows = Math.min(
    6,
    Math.max(3, Math.ceil((90 + 36 * fieldProfiles.length) / 100))
  );
  const summary = chartRegistry.has("summary")
    ? getChartDefinition("summary").createDefaultSettings({
        x: 0,
        y: 0,
        w: 5,
        h: rows,
      })
    : undefined;
  // Rows open in their own drawer, so the grid starts with the summary only.
  return summary ? [summary] : [];
}

// Store creator
const getInitialStoreState = <T extends DatumObject>(
  initProps?: Partial<DataLayerProps<T>>
): Required<
  Pick<
    DataLayerState<T>,
    | "rawData"
    | "fieldNames"
    | "fieldTypes"
    | "data"
    | "fieldProfiles"
    | "emptyColumn"
    | "crossfilterWrapper"
    | "calculationManager"
    | "calculations"
    | "charts"
    | "colorScales"
    | "gridSettings"
    | "columnCache"
    | "calcColumnCache"
    | "nonce"
    | "fileName"
    | "rowsSettings"
    | "workspaceFilters"
    | "metadata"
    | "fieldSettings"
    | "aggregates"
    | "geometryAssets"
    | "theme"
    | "findings"
  >
> => {
  const rawData = initProps?.data ?? [];
  const fieldNames = initProps?.fieldNames ?? [];
  const fieldTypes = initProps?.fieldTypes ?? {};
  const fieldSettings = initProps?.savedData?.fieldSettings ?? {};
  validateFieldSettings(fieldSettings);
  const { runtimeData, fieldProfiles } = profileRows(
    rawData,
    fieldSettings,
    fieldTypes,
    fieldNames
  );
  const {
    data: initData,
    emptyColumn: initialEmptyColumn,
    crossfilterWrapper,
    calculationManager: ogCalculationManager,
  } = getDataAndCrossfilterWrapper(
    runtimeData,
    undefined,
    undefined,
    initProps?.localSelections,
    fieldNames
  );

  if (!crossfilterWrapper || !initData || !ogCalculationManager) {
    throw new Error(
      "Data, crossfilterWrapper, or calculationManager not found"
    );
  }

  // Initialize with saved data if provided
  if (initProps?.savedData) {
    const savedData = initProps.savedData;

    // Restore calculations
    ogCalculationManager.setCalculations(
      toRuntimeCalculations(savedData.calculations)
    );
    const newCalculations = ogCalculationManager.getCalculations();
    validateAggregateState(savedData.aggregates ?? [], savedData.charts, [
      ...fieldProfiles.map((profile) => profile.name),
      ...newCalculations.map((calculation) => calculation.resultColumnName),
    ]);

    // Restore color scales with proper Map objects
    const restoredColorScales: ColorScaleType[] = savedData.colorScales.map(
      (scale) => {
        if (scale.type === "categorical") {
          return adoptThemePalette({
            ...scale,
            mapping: new Map(scale.mapping),
          });
        }
        return scale;
      }
    );

    return {
      rawData,
      fieldNames,
      fieldTypes,
      data: initData,
      fieldProfiles,
      emptyColumn: initialEmptyColumn!,
      crossfilterWrapper,
      calculationManager: ogCalculationManager,
      calculations: newCalculations,
      charts: savedData.charts.map(toRuntimeChart),
      colorScales: restoredColorScales,
      gridSettings: savedData.gridSettings,
      rowsSettings:
        savedData.rowsSettings ??
        getDefaultRowsSettings(
          fieldProfiles.map((profile) => profile.name),
          newCalculations.map((calculation) => calculation.resultColumnName)
        ),
      workspaceFilters: savedData.workspaceFilters ?? [],
      metadata: savedData.metadata,
      columnCache: {},
      calcColumnCache: {},
      nonce: 0,
      fileName: undefined,
      fieldSettings,
      aggregates: savedData.aggregates ?? [],
      geometryAssets: savedData.geometryAssets ?? [],
      theme: savedData.theme,
      findings: savedData.findings ?? [],
    };
  }

  // Return default state if no saved data
  return {
    rawData,
    fieldNames,
    fieldTypes,
    data: initData,
    fieldProfiles,
    emptyColumn: initialEmptyColumn!,
    crossfilterWrapper,
    calculationManager: ogCalculationManager,
    calculations: [],
    charts: initProps?.charts ?? createDefaultWorkspaceCharts(fieldProfiles),
    colorScales: [],
    gridSettings: {
      columnCount: 12,
      rowHeight: 100,
      containerPadding: 10,
      showBackgroundMarkers: true,
    },
    rowsSettings: getDefaultRowsSettings(
      fieldProfiles.map((profile) => profile.name)
    ),
    workspaceFilters: [],
    metadata: {
      name: "Untitled",
      version: 1,
      createdAt: new Date().toISOString(),
      modifiedAt: new Date().toISOString(),
    },
    columnCache: {},
    calcColumnCache: {},
    nonce: 0,
    fileName: undefined,
    fieldSettings,
    aggregates: [],
    geometryAssets: [],
    theme: undefined,
    findings: [],
  };
};

const createDataLayerStore = <T extends DatumObject>(
  initProps?: Partial<DataLayerProps<T>>
) => {
  const initialState = getInitialStoreState(initProps);
  const { crossfilterWrapper } = initialState;

  if (!crossfilterWrapper) {
    throw new Error("crossfilterWrapper not found in initial state");
  }

  const store = createStore<DataLayerState<T>>()((set, get) => {
    /** The theme and mode charts draw colors in. */
    const colorContext = () => ({
      themeId: resolveThemeId(get().theme),
      dark: get().darkMode,
    });
    // Not store state: the report subscriber reads it during the write.
    let filling = 0;
    return {
      ...initialState,
      localSelections: initProps?.localSelections ?? false,
      selections: initProps?.selections ?? true,
      liveItems: {},
      filterReset: 0,
      stateChangeHolds: 0,
      fillDefaults: (write) => {
        filling++;
        try {
          write();
        } finally {
          filling--;
        }
      },
      fillingDefaults: () => filling > 0,
      holdStateChanges: () => {
        set((state) => ({ stateChangeHolds: state.stateChangeHolds + 1 }));
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          set((state) => ({
            stateChangeHolds: Math.max(0, state.stateChangeHolds - 1),
          }));
        };
      },
      setData: (rawData, fileName, useDefaults = true) => {
        const fieldNames = get().fieldNames ?? [];
        const { runtimeData, fieldProfiles } = profileRows(
          rawData,
          {},
          get().fieldTypes,
          fieldNames
        );
        // Get fresh crossfilter and data with IDs
        const {
          data: newData,
          emptyColumn: newEmptyColumn,
          crossfilterWrapper: newCrossfilter,
          calculationManager: newCalculationManager,
        } = getDataAndCrossfilterWrapper(
          runtimeData,
          get().getColumnData,
          undefined,
          get().localSelections,
          fieldNames
        );

        if (
          !newData ||
          !newEmptyColumn ||
          !newCrossfilter ||
          !newCalculationManager
        ) {
          throw new Error("Failed to reset data layer");
        }

        const charts = useDefaults
          ? createDefaultWorkspaceCharts(fieldProfiles)
          : [];
        charts.forEach((chart) => newCrossfilter.addChart(chart));

        // Reset everything to initial state
        set({
          rawData,
          data: newData,
          fieldProfiles,
          emptyColumn: newEmptyColumn,
          fileName,
          crossfilterWrapper: newCrossfilter,
          calculationManager: newCalculationManager,
          calculations: [],
          charts,
          colorScales: [],
          rowsSettings: getDefaultRowsSettings(
            fieldProfiles.map((profile) => profile.name)
          ),
          workspaceFilters: [],
          liveItems: newCrossfilter.getAllData(),
          columnCache: {},
          calcColumnCache: {},
          fieldSettings: {},
          aggregates: [],
          geometryAssets: [],
          findings: [],
          nonce: get().nonce + 1,
          filterReset: get().filterReset + 1,
        });
      },

      // Compact is the default, so choosing it saves no theme at all.
      setTheme: (id) => set({ theme: id === "compact" ? undefined : { id } }),
      darkMode: false,
      setDarkMode: (darkMode) => set({ darkMode }),

      addGeometryAsset: (asset) => {
        if (!isGeometryAsset(asset))
          throw new Error(
            "Use a GeoJSON collection with valid polygon coordinates and closed rings."
          );
        set((state) => ({
          geometryAssets: [
            ...state.geometryAssets.filter((item) => item.id !== asset.id),
            asset,
          ],
        }));
      },

      updateFieldSettings: (field, updates) => {
        const current = get().fieldSettings[field] ?? {};
        const nextFieldSettings = { ...current, ...updates };
        const settingsError = getFieldSettingsError(nextFieldSettings);
        if (settingsError) {
          throw new Error(settingsError);
        }
        const nextFieldSettingsMap = { ...get().fieldSettings };
        if (Object.keys(nextFieldSettings).length === 0) {
          delete nextFieldSettingsMap[field];
        } else {
          nextFieldSettingsMap[field] = nextFieldSettings;
        }

        const typeChanged = !sameConversion(current, nextFieldSettings);
        if (!typeChanged) {
          set((state) => ({
            fieldSettings: nextFieldSettingsMap,
            nonce: state.nonce + 1,
          }));
          return;
        }

        const { runtimeData: runtimeRows, fieldProfiles } = profileRows(
          get().rawData,
          nextFieldSettingsMap,
          get().fieldTypes,
          get().fieldNames ?? []
        );
        const nextData = initializeData(runtimeRows);
        const nextCrossfilter = new CrossfilterWrapper<T & HasId>(
          nextData.dataWithIds,
          (row) => row.__ID
        );
        nextCrossfilter.localSelections = get().localSelections ?? false;
        const before = get().getColumnData(field);
        const nextCharts = get().charts.map((chart) => ({
          ...chart,
          // A chart's own rows stay the same rows under the new type.
          ...(chart.localFilters && {
            localFilters: chart.localFilters.map((filter) =>
              filter.field === field && filter.type === "value"
                ? {
                    ...filter,
                    values: convertFilterValues(
                      filter.values,
                      nextData.dataWithIds.map((row) => before[row.__ID]),
                      nextData.dataWithIds.map((row) => row[field])
                    ),
                  }
                : filter
            ),
          }),
          filters: chart.filters.filter((filter) => filter.field !== field),
          facet:
            typeChanged &&
            (chart.facet.rowVariable === field ||
              (chart.facet.type === "grid" &&
                chart.facet.columnVariable === field))
              ? { ...chart.facet, visibleFacetIds: undefined }
              : chart.facet,
        })) as ChartSettings[];
        nextCharts.forEach((chart) => nextCrossfilter.addChart(chart));
        // A new type reads the field's values differently, so its filters go.
        const nextWorkspaceFilters = get().workspaceFilters.filter(
          (filter) => filter.field !== field
        );
        const nextManager = new CalculationManager(
          nextData.dataWithIds,
          get().calculations,
          get().fieldNames
        );
        set((state) => ({
          fieldSettings: nextFieldSettingsMap,
          data: nextData.dataWithIds,
          emptyColumn: nextData.emptyColumn,
          fieldProfiles,
          crossfilterWrapper: nextCrossfilter,
          calculationManager: nextManager,
          charts: nextCharts,
          rowsSettings: {
            ...state.rowsSettings,
            filters: state.rowsSettings.filters.filter(
              (filter) => filter.field !== field
            ),
          },
          workspaceFilters: nextWorkspaceFilters,
          columnCache: {},
          calcColumnCache: {},
          liveItems: {},
          nonce: state.nonce + 1,
          filterReset: state.filterReset + 1,
        }));
        nextCrossfilter.setFieldGetter(get().getColumnData);
        nextCharts.forEach((chart) =>
          nextCrossfilter.updateChartFilters(chart)
        );
        nextCrossfilter.setWorkspaceFilters(nextWorkspaceFilters);
        set({ liveItems: nextCrossfilter.getAllData() });
      },

      getFieldLabel: (field) =>
        resolveFieldLabel(field, get().fieldSettings[field]),

      formatFieldValue: (field, value) =>
        formatValue(field, value, get().fieldSettings[field]),

      getFieldConversionPreview: (field, previewSettings) => {
        const rawRows = get().rawData;
        // An Automatic type reads as the declared type, as it does on Apply.
        const rawProfile = buildFieldProfiles(
          rawRows,
          typeOverrides({}, get().fieldTypes)
        ).find((profile) => profile.name === field);
        return buildConversionPreview(
          field,
          rawRows,
          previewSettings ?? get().fieldSettings[field],
          rawProfile?.dataType ?? "categorical"
        );
      },

      addAggregate: (spec) => {
        if (!spec.name.trim() || !spec.groupField.trim()) {
          throw new Error("Bar aggregates need a name and group field");
        }
        if (spec.aggregation !== "count" && !spec.measureField?.trim()) {
          throw new Error(`${spec.aggregation} requires a measure field`);
        }
        validateAggregateState(
          [{ ...spec, id: "new" }],
          [],
          get().getColumnNames()
        );
        const aggregate = { ...spec, id: crypto.randomUUID() };
        set((state) => ({
          aggregates: [...state.aggregates, aggregate],
          nonce: state.nonce + 1,
        }));
        return aggregate;
      },

      updateAggregate: (id, updates) => {
        const current = get().aggregates.find(
          (aggregate) => aggregate.id === id
        );
        if (!current) {
          throw new Error("Grouped summary was not found");
        }
        const next = { ...current, ...updates };
        if (!next.name.trim() || !next.groupField.trim()) {
          throw new Error("Bar aggregates need a name and group field");
        }
        if (next.aggregation !== "count" && !next.measureField?.trim()) {
          throw new Error(`${next.aggregation} requires a measure field`);
        }
        validateAggregateState([next], [], get().getColumnNames());
        set((state) => ({
          aggregates: state.aggregates.map((aggregate) =>
            aggregate.id === id ? next : aggregate
          ),
          nonce: state.nonce + 1,
        }));
      },

      removeAggregate: (id) => {
        const aggregate = get().aggregates.find((item) => item.id === id);
        if (!aggregate) {
          return;
        }
        if (
          get().charts.some(
            (chart) =>
              (chart as ChartSettings & { aggregateId?: string })
                .aggregateId === id
          )
        ) {
          throw new Error(
            `Remove charts using ${aggregate.name} before deleting the grouped summary`
          );
        }
        set((state) => ({
          aggregates: state.aggregates.filter((item) => item.id !== id),
          nonce: state.nonce + 1,
        }));
      },

      getAggregate: (id) => get().aggregates.find((item) => item.id === id),

      getAggregateResult: (id, sourceIds) => {
        const spec = get().aggregates.find((item) => item.id === id);
        if (!spec) {
          return undefined;
        }
        const ids = sourceIds ?? get().crossfilterWrapper.getFilteredRowIds();
        const groupData = get().getColumnData(spec.groupField);
        const measureData = spec.measureField
          ? get().getColumnData(spec.measureField)
          : undefined;
        const entityData = spec.entityField
          ? get().getColumnData(spec.entityField)
          : undefined;
        const denominatorData = spec.denominatorField
          ? get().getColumnData(spec.denominatorField)
          : undefined;
        const rawRows = get().rawData as Array<Record<string, datum>>;
        const rawInputs: Record<number, datum> = {};
        const exclusionReasons: Record<number, string> = {};
        const calculationField = get().calculations.some(
          (calculation) => calculation.resultColumnName === spec.measureField
        );
        const measureProfile = get().fieldProfiles.find(
          (profile) => profile.name === spec.measureField
        );
        const measureSettings = spec.measureField
          ? (get().fieldSettings[spec.measureField] ?? {})
          : {};
        const rows = ids.map((sourceId) => ({
          __ID: sourceId,
          [spec.groupField]: groupData[sourceId],
          ...(spec.measureField
            ? {
                [spec.measureField]: measureData?.[sourceId],
              }
            : {}),
          ...(spec.entityField
            ? { [spec.entityField]: entityData?.[sourceId] }
            : {}),
          ...(spec.denominatorField
            ? { [spec.denominatorField]: denominatorData?.[sourceId] }
            : {}),
        }));
        if (spec.measureField) {
          ids.forEach((sourceId) => {
            const rawValue = rawRows[sourceId]?.[spec.measureField!];
            if (!calculationField) {
              rawInputs[sourceId] = rawValue;
              const conversion = convertFieldValue(
                rawValue,
                measureSettings.type ??
                  measureProfile?.dataType ??
                  "categorical",
                measureSettings
              );
              if (conversion.error) {
                exclusionReasons[sourceId] =
                  `Conversion failed: ${conversion.error}`;
              }
            }
          });
        }
        return calculateGroupedAggregate(
          rows,
          spec,
          rawInputs,
          exclusionReasons
        );
      },

      addChart: (chartSettings, moved = {}) => {
        const { crossfilterWrapper } = get();
        const newChart = {
          ...chartSettings,
          id: crypto.randomUUID(),
        } as ChartSettings;

        crossfilterWrapper.addChart(newChart);
        set((state) => ({
          charts: [
            ...state.charts.map((chart) =>
              // A chart can be named after a column such as "constructor".
              Object.hasOwn(moved, chart.id)
                ? { ...chart, layout: moved[chart.id]! }
                : chart
            ),
            newChart,
          ],
          liveItems: crossfilterWrapper.getAllData(),
        }));
      },

      removeChart: (chart) => {
        const { crossfilterWrapper } = get();
        crossfilterWrapper.removeChart(chart);
        set((state) => ({
          charts: compactChartLayouts(
            state.charts.filter((ogChart) => ogChart.id !== chart.id)
          ),
          liveItems: crossfilterWrapper.getAllData(),
        }));
      },

      removeAllCharts: () => {
        const { crossfilterWrapper } = get();
        crossfilterWrapper.removeAllCharts();
        set({ charts: [], liveItems: crossfilterWrapper.getAllData() });
      },

      updateChart: (id, update) => {
        const { crossfilterWrapper } = get();
        let settings = update;
        if (initProps?.selections === false && "filters" in update) {
          const { filters: _filters, ...rest } = update;
          if (Object.keys(rest).length === 0) {
            return;
          }
          settings = rest;
        }

        const chart = get().charts.find((chart) => chart.id === id);

        if (!chart) {
          return;
        }

        // A new type replaces the chart; the old type's settings would not
        // reopen from the file. It starts with no filters, because with
        // selections off the update above carries none.
        const retyped =
          settings.type !== undefined && settings.type !== chart.type;
        const updatedChart = {
          ...(retyped ? { filters: [] } : chart),
          ...settings,
          id,
        } as ChartSettings;
        crossfilterWrapper.updateChart(updatedChart);
        // Text, style, and composition edits leave every chart's rows as they
        // were. Keeping the live items skips a redraw of every other chart.
        const rowsUnchanged = (Object.keys(settings) as (keyof ChartSettings)[])
          .filter((key) => !isEqual(chart[key], updatedChart[key]))
          .every((key) => DISPLAY_ONLY_KEYS.has(key));
        set((state) => ({
          charts: state.charts.map((chart) =>
            chart.id === id ? updatedChart : chart
          ),
          ...(rowsUnchanged
            ? {}
            : { liveItems: crossfilterWrapper.getAllData() }),
        }));
      },

      updateChartLayouts: (layouts) => {
        set((state) => ({
          charts: state.charts.map((chart) => {
            const layout = layouts[chart.id];
            return layout ? { ...chart, layout } : chart;
          }),
        }));
      },

      addColorScale: (scale: Omit<ColorScaleType, "id">) => {
        const newScale = {
          ...normalizeColorScale(
            scale,
            (scale as { paletteId?: string }).paletteId,
            colorContext()
          ),
          id: crypto.randomUUID(),
        } as ColorScaleType;

        set((state) => ({
          colorScales: [...state.colorScales, newScale],
        }));

        return newScale;
      },

      removeColorScale: (id: string) => {
        set((state) => ({
          colorScales: state.colorScales.filter((scale) => scale.id !== id),
        }));
      },

      updateColorScale: (id: string, updates: Partial<ColorScaleType>) => {
        set((state) => ({
          colorScales: state.colorScales.map((scale) => {
            if (scale.id !== id) return scale;
            const next = { ...scale, ...updates } as ColorScaleType;
            // Editors show themed colors; they save as palette slots.
            return normalizeColorScale(
              next,
              next.type === "categorical" ? next.paletteId : undefined,
              colorContext()
            );
          }),
        }));
      },

      clearAllFilters: () => {
        const { charts, crossfilterWrapper } = get();

        const newCharts = charts.map((chart) => ({
          ...chart,
          filters: [],
          ...(chart.type === "data-table" ? { globalSearch: "" } : {}),
        })) as ChartSettings[];

        for (const chart of newCharts) {
          crossfilterWrapper.updateChart(chart);
        }
        crossfilterWrapper.setWorkspaceFilters([]);

        // Update all live items in a single update
        set((state) => ({
          charts: newCharts,
          workspaceFilters: [],
          rowsSettings: {
            ...state.rowsSettings,
            filters: [],
            globalSearch: "",
          },
          liveItems: crossfilterWrapper.getAllData(),
          filterReset: state.filterReset + 1,
        }));
      },

      setWorkspaceFilter: (field, filter) => {
        const { crossfilterWrapper, workspaceFilters } = get();
        const index = workspaceFilters.findIndex(
          (item) => item.field === field
        );
        const current = index === -1 ? undefined : workspaceFilters[index];
        if (isEqual(current, filter)) return;
        // Editing keeps the filter's place in the list; a new one goes last.
        const next = filter
          ? index === -1
            ? [...workspaceFilters, { ...filter, field }]
            : workspaceFilters.map((item, i) =>
                i === index ? { ...filter, field } : item
              )
          : workspaceFilters.filter((item) => item.field !== field);
        crossfilterWrapper.setWorkspaceFilters(next);
        set({
          workspaceFilters: next,
          liveItems: crossfilterWrapper.getAllData(),
        });
      },

      clearFilter: (chart) => {
        const { updateChart } = get();
        updateChart(chart.id, { filters: [] });
      },

      getLiveItems: (chart) => {
        const { liveItems } = get();

        const liveItemsForChart = liveItems[chart.id] ?? undefined;

        return liveItemsForChart;
      },

      getColumnNames() {
        const { fieldProfiles, calculations, fieldNames = [] } = get();
        const baseColumns = fieldProfiles.map((profile) => profile.name);

        const calcFields = calculations.map((calc) => calc.resultColumnName);

        return [...new Set([...fieldNames, ...baseColumns, ...calcFields])];
      },

      getColumnData(field: string | undefined) {
        const {
          columnCache,
          data,
          calcColumnCache,
          calculations,
          emptyColumn,
          calculationManager,
        } = get();

        if (!field) {
          return emptyColumn;
        }

        if (Object.hasOwn(columnCache, field)) {
          return columnCache[field] as Record<string, datum>;
        }

        const calculation = calculations.find(
          (calc) => calc.resultColumnName === field
        );

        if (calculation) {
          if (Object.hasOwn(calcColumnCache, field)) {
            return calcColumnCache[field] as Record<string, datum>;
          }

          // Calculate the column and its dependencies.
          const resultMap = calculationManager.executeCalculation(calculation);

          // convert to Record<IdType, datum>
          const columnData: { [key: IdType]: datum } = {};
          resultMap.forEach((value, key) => {
            columnData[key] = value;
          });
          if (isRecodeExpression(calculation.expression)) {
            declaredColumnTypes.set(columnData, "categorical");
          }

          // Caches are read through getters; nonce carries visible data changes.
          Object.defineProperty(calcColumnCache, field, {
            value: columnData,
            enumerable: true,
            configurable: true,
          });

          return columnData;
        }

        // check if field is in the data -- if not, return all undefined
        // do not add to column cache
        if (!data.some((row) => field in row)) {
          return emptyColumn;
        }

        // Otherwise, it's a regular column
        const columnData: { [key: IdType]: datum } = {};
        data.forEach((row) => {
          columnData[row.__ID] = row[field];
        });

        Object.defineProperty(columnCache, field, {
          value: columnData,
          enumerable: true,
          configurable: true,
        });

        return columnData;
      },

      // Calculation management
      addCalculation: async (calculation) => {
        get().calculationManager.addCalculation(calculation);
        refreshCalculations();
        return calculation;
      },

      removeCalculation: (name) => {
        assertUnusedCalculation(name);
        get().calculationManager.removeCalculation(name);
        refreshCalculations();
      },

      updateCalculation: (name, calculation) => {
        if (name !== calculation.resultColumnName) {
          assertUnusedCalculation(name);
        }
        get().calculationManager.updateCalculation(name, calculation);
        refreshCalculations();
      },

      rerunCalculations: () => {
        const manager = get().calculationManager;
        if (!manager.getCalculations().length) return;
        manager.setCalculations(manager.getCalculations());
        refreshCalculations();
      },

      updateGridSettings: (settings) => {
        set((state) => ({
          gridSettings: {
            ...state.gridSettings,
            ...settings,
          },
        }));
      },

      updateRowsSettings: (settings) => {
        set((state) => ({
          rowsSettings: { ...state.rowsSettings, ...settings },
        }));
      },

      // Save/Restore functionality
      saveToStructure: () => {
        const state = get();

        // Convert Map objects in colorScales to arrays for serialization
        const serializedColorScales: SerializedColorScale[] =
          state.colorScales.map((scale) => {
            if (scale.type === "categorical") {
              return {
                ...scale,
                mapping: Array.from(scale.mapping.entries()),
              };
            }
            return scale;
          });

        return {
          charts: state.charts.map(toSavedChart),
          calculations: toSavedCalculations(state.calculations),
          gridSettings: state.gridSettings,
          metadata: {
            ...state.metadata,
            modifiedAt: new Date().toISOString(),
          },
          colorScales: serializedColorScales,
          rowsSettings: state.rowsSettings,
          ...(state.workspaceFilters.length
            ? { workspaceFilters: state.workspaceFilters }
            : {}),
          fieldSettings: state.fieldSettings,
          aggregates: state.aggregates,
          geometryAssets: state.geometryAssets,
          ...(state.theme ? { theme: state.theme } : {}),
          ...(state.findings.length ? { findings: state.findings } : {}),
        };
      },

      restoreFromStructure: (savedData: SavedDataStructure) => {
        const data = get().rawData;
        get().restoreAnalysisFromStructure({
          format: "exploreda-analysis",
          version: 1,
          data,
          settings: savedData,
        });
      },
      saveAnalysisToStructure: () => {
        const state = get();
        return {
          format: "exploreda-analysis",
          version: 1,
          data: state.rawData as SavedRow[],
          settings: state.saveToStructure(),
        };
      },
      restoreAnalysisFromStructure: (savedData) => {
        const rawData = savedData.data as T[];
        const fieldSettings = savedData.settings.fieldSettings ?? {};
        validateFieldSettings(fieldSettings);
        const { runtimeData, fieldProfiles } = profileRows(
          rawData,
          fieldSettings,
          get().fieldTypes,
          get().fieldNames ?? []
        );
        const next = getDataAndCrossfilterWrapper(
          runtimeData,
          undefined,
          undefined,
          get().localSelections,
          get().fieldNames
        );
        const nextData = next.data;
        const nextCrossfilter = next.crossfilterWrapper;
        const nextEmptyColumn = next.emptyColumn;
        if (
          !nextData ||
          !nextCrossfilter ||
          !nextEmptyColumn ||
          !next.calculationManager
        ) {
          throw new Error("Failed to restore analysis rows");
        }
        const calculations = toRuntimeCalculations(
          savedData.settings.calculations
        );
        const calculationManager = new CalculationManager(
          nextData,
          calculations,
          get().fieldNames
        );
        validateAggregateState(
          savedData.settings.aggregates ?? [],
          savedData.settings.charts,
          [
            ...fieldProfiles.map((profile) => profile.name),
            ...calculations.map((calculation) => calculation.resultColumnName),
          ]
        );
        const buildRestoredColumn = (field: string): Record<IdType, datum> => {
          const calculation = calculations.find(
            (item) => item.resultColumnName === field
          );
          if (calculation) {
            const values: Record<IdType, datum> = {};
            calculationManager
              .executeCalculation(calculation)
              .forEach((value, id) => (values[id] = value));
            return values;
          }
          if (!nextData.some((row) => field in row)) {
            return nextEmptyColumn;
          }
          return Object.fromEntries(
            nextData.map((row) => [row.__ID, row[field]])
          ) as Record<IdType, datum>;
        };
        // Filters ask for a column once per chart; build each one once.
        const restoredColumns = new Map<string, Record<IdType, datum>>();
        const fieldGetter = (field: string): Record<IdType, datum> => {
          const cached = restoredColumns.get(field);
          if (cached) return cached;
          const column = buildRestoredColumn(field);
          restoredColumns.set(field, column);
          return column;
        };
        nextCrossfilter.setFieldGetter(fieldGetter);
        const settings = readSavedBooleans(
          savedData.settings,
          booleanFields(fieldProfiles, fieldGetter)
        );
        const charts = settings.charts.map(toRuntimeChart);
        charts.forEach((chart) => nextCrossfilter.addChart(chart));
        const workspaceFilters = settings.workspaceFilters ?? [];
        nextCrossfilter.setWorkspaceFilters(workspaceFilters);
        const colorScales: ColorScaleType[] =
          savedData.settings.colorScales.map((scale) =>
            scale.type === "categorical"
              ? adoptThemePalette({ ...scale, mapping: new Map(scale.mapping) })
              : scale
          );
        set((state) => ({
          rawData,
          data: nextData,
          fieldProfiles,
          emptyColumn: nextEmptyColumn,
          fileName: undefined,
          crossfilterWrapper: nextCrossfilter,
          calculationManager,
          calculations: calculationManager.getCalculations(),
          charts,
          colorScales,
          gridSettings: savedData.settings.gridSettings,
          rowsSettings:
            settings.rowsSettings ??
            getDefaultRowsSettings(
              fieldProfiles.map((profile) => profile.name),
              calculations.map((calculation) => calculation.resultColumnName)
            ),
          workspaceFilters,
          metadata: savedData.settings.metadata,
          liveItems: nextCrossfilter.getAllData(),
          columnCache: {},
          calcColumnCache: {},
          nonce: state.nonce + 1,
          filterReset: state.filterReset + 1,
          fieldSettings,
          aggregates: savedData.settings.aggregates ?? [],
          geometryAssets: savedData.settings.geometryAssets ?? [],
          theme: savedData.settings.theme,
          findings: savedData.settings.findings ?? [],
        }));
        nextCrossfilter.setFieldGetter(get().getColumnData);
      },
    };
  });

  function assertUnusedCalculation(name: string) {
    const { charts, aggregates, workspaceFilters } = store.getState();
    if (workspaceFilters.some((filter) => filter.field === name)) {
      throw new Error(
        `Remove the workspace filter on ${name} before renaming or deleting it`
      );
    }
    if (
      aggregates.some(
        (aggregate) =>
          aggregate.groupField === name || aggregate.measureField === name
      )
    ) {
      throw new Error(
        `Remove ${name} from its grouped summaries before renaming or deleting it`
      );
    }
    if (
      charts.some(
        (chart) =>
          getChartFields(chart).includes(name) ||
          chart.filters.some((filter) => filter.field === name) ||
          chart.facet.rowVariable === name ||
          (chart.facet.type === "grid" && chart.facet.columnVariable === name)
      )
    ) {
      throw new Error(
        `Remove ${name} from its charts and colors before renaming or deleting it`
      );
    }
  }

  function refreshCalculations() {
    const { calculationManager, crossfilterWrapper, charts, workspaceFilters } =
      store.getState();
    const previousCalculations = store.getState().calculations;
    const calculations = calculationManager.getCalculations();
    const previousNames = new Set(
      previousCalculations.map((calculation) => calculation.resultColumnName)
    );
    const nextNames = new Set(
      calculations.map((calculation) => calculation.resultColumnName)
    );
    const addedNames = calculations
      .map((calculation) => calculation.resultColumnName)
      .filter((name) => !previousNames.has(name));
    store.setState((state) => ({
      calculations,
      calcColumnCache: {},
      rowsSettings: {
        ...state.rowsSettings,
        columns: [
          ...state.rowsSettings.columns.filter(
            (column) =>
              !previousNames.has(column.field) || nextNames.has(column.field)
          ),
          ...addedNames
            .filter(
              (name) =>
                !state.rowsSettings.columns.some(
                  (column) => column.field === name
                )
            )
            .map((name) => ({ id: name, field: name })),
        ],
      },
    }));
    charts.forEach((chart) => crossfilterWrapper.updateChartFilters(chart));
    crossfilterWrapper.setWorkspaceFilters(workspaceFilters, true);
    store.setState((state) => ({
      liveItems: crossfilterWrapper.getAllData(),
      nonce: state.nonce + 1,
    }));
  }

  // this stuff is done down here because we need the store methods to exist
  // before plumbing them into the crossfilter wrapper
  // not ideal... but it works.

  // this madness passes the column getter back into the crossfilter wrapper
  // this ensures that crossfilter has access to calculated fields
  crossfilterWrapper.setFieldGetter(store.getState().getColumnData);

  store.setState(
    (state) =>
      readSavedBooleans(
        {
          charts: state.charts as SavedChartSettings[],
          rowsSettings: state.rowsSettings,
          workspaceFilters: state.workspaceFilters,
        },
        booleanFields(state.fieldProfiles, state.getColumnData)
      ) as Partial<DataLayerState<T>>
  );

  // add the initial charts to crossfilter
  store.getState().charts.forEach((chart) => {
    crossfilterWrapper.addChart(chart);
  });
  crossfilterWrapper.setWorkspaceFilters(store.getState().workspaceFilters);

  // set the live items
  store.setState({ liveItems: crossfilterWrapper.getAllData() });

  return store;
};

// Create context
export const DataLayerContext = createContext<unknown>(null);

// Provider wrapper
type DataLayerProviderProps<T extends DatumObject> = React.PropsWithChildren<
  DataLayerProps<T>
>;

export function DataLayerProvider<T extends DatumObject>({
  children,
  ...props
}: DataLayerProviderProps<T>) {
  const storeRef = useRef<DataLayerStore<T> | null>(null);
  const propsRef = useRef(props);
  // The rows `savedData` arrived with. Its row positions point into these.
  const savedRowsRef = useRef(props.data);
  const onStateChangeRef = useRef(props.onStateChange);
  const onAppliedRef = useRef(props.onSavedDataApplied);
  onAppliedRef.current = props.onSavedDataApplied;
  const suppressStateChangeRef = useRef(false);
  const savedStateFingerprintRef = useRef<string | undefined>(undefined);
  // The last state the store reached, reported or held, and whether a
  // person changed it since the last report.
  const seenFingerprintRef = useRef<string | undefined>(undefined);
  const personChangedRef = useRef(false);
  onStateChangeRef.current = props.onStateChange;
  const nextData = props.data;
  const nextFieldNames = props.fieldNames;
  const nextFieldTypes = props.fieldTypes;
  const nextSavedData = props.savedData;
  if (!storeRef.current) {
    storeRef.current = createDataLayerStore<T>(props);
  }
  // The host's newest settings, which the effect below then puts in the store.
  const incomingRef = useRef(nextSavedData);
  useLayoutEffect(() => {
    incomingRef.current = nextSavedData;
  }, [nextSavedData]);

  useEffect(() => {
    const store = storeRef.current!;
    const previousProps = propsRef.current;
    const fieldNamesChanged =
      previousProps.fieldNames !== nextFieldNames ||
      previousProps.fieldTypes !== nextFieldTypes;
    const dataChanged = previousProps.data !== nextData || fieldNamesChanged;
    const savedDataChanged = previousProps.savedData !== nextSavedData;

    suppressStateChangeRef.current = true;
    try {
      if (dataChanged) {
        if (fieldNamesChanged) {
          store.setState({
            fieldNames: nextFieldNames ?? [],
            fieldTypes: nextFieldTypes ?? {},
          });
        }
        store.getState().setData(nextData ?? [], undefined, !nextSavedData);
        if (nextSavedData) {
          // The same settings over new rows: their row positions were taken
          // in the rows they arrived with, so move them to those records.
          const { settings, dropped } = savedDataChanged
            ? { settings: nextSavedData, dropped: 0 }
            : carryRowSelections(
                nextSavedData,
                savedRowsRef.current ?? [],
                nextData ?? []
              );
          store.getState().restoreFromStructure(settings);
          if (dropped) {
            toast(
              "A row selection was cleared. Its rows are no longer all in the data.",
              { id: "row-selection-cleared" }
            );
          }
        }
      } else if (savedDataChanged) {
        if (!nextSavedData) {
          store.getState().setData(store.getState().rawData);
        } else if (
          // A controlled host passes back what onStateChange just reported.
          // Restoring it would rebuild every row and chart for no change.
          getSavedStateFingerprint(
            readSavedBooleans(
              nextSavedData,
              booleanFields(
                store.getState().fieldProfiles,
                store.getState().getColumnData
              )
            )
          ) !== getSavedStateFingerprint(store.getState().saveToStructure())
        ) {
          store.getState().restoreFromStructure(nextSavedData);
        }
      }
    } finally {
      suppressStateChangeRef.current = false;
      const applied = store.getState().saveToStructure();
      savedStateFingerprintRef.current = getSavedStateFingerprint(applied);
      // A restore replaces what a person changed, so nothing is pending.
      seenFingerprintRef.current = savedStateFingerprintRef.current;
      personChangedRef.current = false;
      if (dataChanged || savedDataChanged) {
        onAppliedRef.current?.(applied);
      }
    }

    if (savedDataChanged) {
      savedRowsRef.current = nextData;
    }
    propsRef.current = {
      data: nextData,
      fieldNames: nextFieldNames,
      fieldTypes: nextFieldTypes,
      savedData: nextSavedData,
    };
  }, [nextData, nextFieldNames, nextFieldTypes, nextSavedData]);

  // region() reports "loading" until its boundaries arrive.
  useEffect(
    () =>
      onLocatorReady(() => storeRef.current!.getState().rerunCalculations()),
    []
  );

  useEffect(() => {
    const store = storeRef.current!;
    const applied = store.getState().saveToStructure();
    savedStateFingerprintRef.current = getSavedStateFingerprint(applied);
    seenFingerprintRef.current = savedStateFingerprintRef.current;
    onAppliedRef.current?.(applied);

    const report = (state: DataLayerState<T>, now = false) => {
      // An editor the host closed while it set new settings ends its edit
      // before they arrive. The old ones must not go back over them.
      if (incomingRef.current !== propsRef.current.savedData) return;
      const savedData = state.saveToStructure();
      const nextFingerprint = getSavedStateFingerprint(savedData);
      // Note who made each change as it lands, also during a held edit:
      // the write is still running, so `fillingDefaults` names it. A host
      // restore clears the mark when it ends.
      if (nextFingerprint !== seenFingerprintRef.current) {
        seenFingerprintRef.current = nextFingerprint;
        if (!state.fillingDefaults()) personChangedRef.current = true;
      }
      // A held edit reports when its last hold is released, or when the
      // host asks for it.
      const held = state.stateChangeHolds > 0;
      if (held && !now) return;
      const source: StateChangeSource = personChangedRef.current
        ? "person"
        : "defaults";
      personChangedRef.current = false;

      if (nextFingerprint === savedStateFingerprintRef.current) {
        return;
      }

      savedStateFingerprintRef.current = nextFingerprint;
      if (!suppressStateChangeRef.current) {
        onStateChangeRef.current?.(savedData, { source, held });
      }
    };
    const reportHeld = () => {
      const state = store.getState();
      if (state.stateChangeHolds > 0) report(state, true);
    };
    const stop = store.subscribe((state) => report(state));
    const stopAsking = onReportOpenEdits(reportHeld);
    return () => {
      stop();
      stopAsking();
      // The host removed the workspace during a held edit, such as text
      // still being typed. The field's own release comes too late to report.
      reportHeld();
    };
  }, []);

  return (
    <DataLayerContext.Provider value={storeRef.current}>
      {children}
    </DataLayerContext.Provider>
  );
}

// Custom hook that mimics the hook returned by `create`
export function useDataLayer<T extends DatumObject, U>(
  selector: (state: DataLayerState<T>) => U
): U {
  const store = useContext(DataLayerContext) as DataLayerStore<T> | null;
  if (!store) {
    throw new Error("Missing DataLayerContext.Provider in the tree");
  }
  return useStore(store, selector);
}

/**
 * Reads the current state when an action runs, without subscribing. A hook
 * that needs the chart list only to act on it uses this, so it does not
 * re-render every chart whenever any chart changes.
 */
export function useDataLayerSnapshot<
  T extends DatumObject,
>(): () => DataLayerState<T> {
  const store = useContext(DataLayerContext) as DataLayerStore<T> | null;
  if (!store) {
    throw new Error("Missing DataLayerContext.Provider in the tree");
  }
  return store.getState;
}

const NO_STORE = createStore<Partial<DataLayerState<DatumObject>>>()(
  () => ({})
);

/**
 * Reads the data layer where one may be missing, such as a chart part drawn
 * on its own. Without a provider the selector sees an empty state.
 */
export function useOptionalDataLayer<U>(
  selector: (state: Partial<DataLayerState<DatumObject>>) => U
): U {
  const store =
    (useContext(DataLayerContext) as typeof NO_STORE | null) ?? NO_STORE;
  return useStore(store, selector);
}
