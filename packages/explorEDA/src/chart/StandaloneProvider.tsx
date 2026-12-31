import { chartRegistry } from "@/charts/registry";
import { ChartErrorBoundary } from "./ChartErrorBoundary";
import { registerHint } from "./imports";
import { allRegistered, typeLoading, typeStatus } from "./typeLoading";
import { ChartEditableContext } from "@/components/charts/chartEditable";
import { settingsFieldUsage } from "@/components/project/settingsCompatibility";
import {
  DataLayerProvider,
  type DatumObject,
  type StateChangeSource,
} from "@/providers/DataLayerProvider";
import type { ChartSettings } from "@/types/ChartTypes";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  configKey,
  shortConfig,
  sortedText,
  textToSavedData,
  toSavedData,
  type ChartConfig,
} from "./config";

export interface StandaloneProps {
  /** The rows to draw, one object per row. */
  data: DatumObject[];
  /**
   * The chart type and any settings that differ from its defaults, or one
   * chart's Dashboard text, such as `"scatter x=Price y=Rating"`.
   */
  config: ChartConfig | string;
  /**
   * Called with the short config after each edit: the type, its main field,
   * and the settings that differ from defaults. Passing it turns editing
   * on. The chart is controlled: an edit shows only once the host passes the
   * new config back as `config`.
   */
  onConfigChange?: (config: ChartConfig) => void;
  /**
   * The fields that settings offer. Fields the config already uses stay
   * available. Without it, settings offer every field in `data`.
   */
  fields?: string[];
}

/**
 * `data`, or the array it replaced when both hold the same row objects in
 * the same order. A parent that derives its rows on each render, such as
 * with `rows.filter(...)`, then keeps the chart's data layer. Rows are
 * compared by identity, not content.
 */
function useSameRows(data: DatumObject[]) {
  const kept = useRef(data);
  const prior = kept.current;
  if (
    prior !== data &&
    (prior.length !== data.length || data.some((row, i) => row !== prior[i]))
  ) {
    kept.current = data;
  }
  return kept.current;
}

/** What to add when a page draws a type it never registered. */
function unregistered(type: string): ReactNode {
  const hint = registerHint(type);
  return hint ? (
    <>
      The {type} chart isn&apos;t registered. Add:
      <code className="eda-standalone-error-code">{hint}</code>
    </>
  ) : (
    `"${type}" isn't a chart type.`
  );
}

/**
 * Loads the chart types a config needs, when `exploreda/chart` loads them on
 * demand: its own type, or every type for Dashboard text, which can name
 * any. False until they arrive.
 */
function useTypesReady(config: ChartConfig | string) {
  const need =
    typeof config === "string"
      ? typeLoading.loadAll && !allRegistered()
        ? "all"
        : undefined
      : typeStatus(config.type) === "loading"
        ? config.type
        : undefined;
  const [, setArrived] = useState(0);
  useEffect(() => {
    if (!need) return;
    let live = true;
    const done = () => live && setArrived((count) => count + 1);
    const loading =
      need === "all" ? typeLoading.loadAll!() : typeLoading.load!(need);
    loading.then(done, done);
    return () => {
      live = false;
    };
  }, [need]);
  return !need;
}

/**
 * Rows with only the offered fields and the fields the settings read: the
 * chart's own, its filters, facets, notes, grouped summaries, and the
 * fields its calculations read.
 */
function useOfferedRows(
  data: DatumObject[],
  savedData: SavedDataStructure,
  fields: string[] | undefined
) {
  const calculated = new Set(
    savedData.calculations.map((calculation) => calculation.resultColumnName)
  );
  const used = fields
    ? settingsFieldUsage(savedData)
        .uses.map((use) => use.field)
        .filter((field) => !calculated.has(field))
    : [];
  const keep = fields ? [...new Set([...fields, ...used])] : undefined;
  // Field lists arrive as new arrays on each render; key on their content.
  const key = keep?.join("\u0000");
  return useMemo(
    () =>
      key === undefined
        ? data
        : data.map((row) =>
            Object.fromEntries(key.split("\u0000").map((f) => [f, row[f]]))
          ),
    [data, key]
  );
}

type ProviderProps = StandaloneProps & {
  chartId: string;
  /** Shown while this config's chart types load. */
  fallback?: ReactNode;
  children: ReactNode;
};

/**
 * One chart's own data layer, kept in step with a controlled config. Each
 * standalone chart and settings panel has one, so nothing filters across
 * charts and clicks select nothing.
 */
export function StandaloneProvider(props: ProviderProps) {
  const data = useSameRows(props.data);
  return (
    <ChartErrorBoundary resetKey={configKey(props.config)} rows={data}>
      <StandaloneContent {...props} data={data} />
    </ChartErrorBoundary>
  );
}

function StandaloneContent({
  data,
  config,
  onConfigChange,
  fields,
  chartId,
  fallback = null,
  children,
}: ProviderProps) {
  const ready = useTypesReady(config);
  // A restore from `config` happens when its value changes, or when the
  // host declines an edit by not passing it back. A parent that re-renders
  // with an equal config, such as an inline object, restores nothing.
  const [declined, setDeclined] = useState(0);
  const { savedData, error } = useMemo(
    () =>
      typeof config === "string"
        ? textToSavedData(config, data, chartId)
        : chartRegistry.has(config.type)
          ? { savedData: toSavedData(config, chartId), error: undefined }
          : {
              savedData: { ...toSavedData(config, chartId), charts: [] },
              error: unregistered(config.type),
            },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      configKey(config),
      chartId,
      declined,
      ready,
      typeof config === "string" ? data : undefined,
    ]
  );
  const shown = savedData.charts[0] as ChartSettings | undefined;
  const rows = useOfferedRows(data, savedData, fields);

  // The config the chart shows, as text. Read in render so an edit's echo
  // is recognized as soon as the host passes it back.
  const current = useRef("");
  current.current = shown
    ? sortedText(shortConfig(shown, savedData.aggregates))
    : "";
  // What the chart reached on its own for that config, such as a line chart
  // with its series colors filled in. A person's change that ends there,
  // such as a new color scale, changes nothing the host stored.
  const settled = useRef({ config: "", text: "" });
  const onChange = useRef(onConfigChange);
  onChange.current = onConfigChange;

  // Only a person's change is an edit. A default the chart fills in, such
  // as a line chart's series colors, is not; the data layer names which.
  const onStateChange = (
    state: SavedDataStructure,
    { source }: { source: StateChangeSource }
  ) => {
    const chart = state.charts[0];
    if (!chart) return;
    const next = shortConfig(chart as ChartSettings, state.aggregates);
    const text = sortedText(next);
    // Kept also while editing is off, so a host that turns it on later
    // does not get the fill with the first edit.
    if (source === "defaults") {
      settled.current = { config: current.current, text };
      return;
    }
    if (!onChange.current || text === current.current) return;
    if (
      settled.current.config === current.current &&
      text === settled.current.text
    ) {
      return;
    }
    onChange.current(next);
    // Controlled: unless the host passed the edit back, show `config`.
    setTimeout(() => {
      if (current.current !== text) setDeclined((n) => n + 1);
    });
  };

  if (!ready) return fallback;
  if (error) {
    return (
      <div className="eda-standalone eda-standalone-error" role="alert">
        {error}
      </div>
    );
  }

  return (
    <DataLayerProvider
      data={rows}
      savedData={savedData}
      selections={false}
      onStateChange={onStateChange}
    >
      <ChartEditableContext.Provider value={Boolean(onConfigChange)}>
        {children}
      </ChartEditableContext.Provider>
    </DataLayerProvider>
  );
}
