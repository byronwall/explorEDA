import { createContext, useContext, type ReactNode } from "react";
import type {
  AnalysisField,
  AnalysisResultRow,
  AnalysisStep,
  SourceDefinition,
} from "@/types/AnalysisProject";
import type { SavedDataStructure } from "@/types/SavedDataStructure";
import type { ExpandedTable, RelatedTable } from "./project/relatedFields";

/**
 * What a chart inside `ExplorEdaProject` can learn about its rows: where each
 * field came from, and which query result row each runtime `__ID` stands for.
 * A plain `ExplorEda` has no provider, so every reader must accept undefined.
 */
export interface AnalysisChartContextValue {
  fields: AnalysisField[];
  sources: SourceDefinition[];
  steps: AnalysisStep[];
  /** Query result rows, indexed by the runtime `__ID` the charts use. */
  resultRows: readonly AnalysisResultRow[];
  /** Opens the query flow on the result rows behind a traced mark. */
  onOpenQueryFlow?: (rowKeys: string[]) => void;
  /** Fields of related tables the field pickers offer. Unset when read-only. */
  related?: RelatedFieldsContext;
  /**
   * Charts of the project's other views. A calculation they read can't be
   * renamed or deleted from this view.
   */
  otherCharts?: SavedDataStructure["charts"];
  /** Calculation names this view can't take, such as a sibling view's. */
  takenNames?: string[];
}

export interface RelatedFieldsContext {
  lookups: RelatedTable[];
  expands: ExpandedTable[];
  /**
   * Adds a lookup to the view's query and resolves with the new field's id
   * once the query has run, or undefined when it could not.
   */
  addField: (
    relationshipId: string,
    fieldId: string
  ) => Promise<string | undefined>;
  /** Opens a new view with one row per related record. */
  openExpanded?: (relationshipId: string) => void;
}

const Context = createContext<AnalysisChartContextValue | undefined>(undefined);

export function AnalysisChartContextProvider({
  value,
  children,
}: {
  value: AnalysisChartContextValue;
  children: ReactNode;
}) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAnalysisChartContext() {
  return useContext(Context);
}
