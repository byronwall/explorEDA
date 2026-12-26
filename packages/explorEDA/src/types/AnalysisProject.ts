import type { AggregateAggregation } from "@/lib/aggregates";
import type { SavedDataStructure } from "./SavedDataStructure";
import type { datum } from "./ChartTypes";

export type AnalysisScalar = string | number | boolean | null | undefined;
export type AnalysisSourceRow = Record<string, datum>;

export interface FieldDefinition {
  id: string;
  name: string;
  type?: "string" | "number" | "boolean" | "date" | "unknown";
}

export interface SourceDefinition {
  id: string;
  name: string;
  glyph: string;
  entityKey: string;
  /**
   * The row number `sourceFromRows` adds to a table with no key. While it is
   * the key, a saved selection names each row by its content, since a row's
   * number changes when the file's order does.
   */
  rowNumberField?: string;
  fields: FieldDefinition[];
}

export interface RelationshipDefinition {
  id: string;
  name: string;
  from: { sourceId: string; fieldId: string };
  to: { sourceId: string; fieldId: string };
  cardinality: "many-to-one" | "one-to-one" | "one-to-many" | "many-to-many";
}

export interface SourceStep {
  id: string;
  kind: "source";
  sourceId: string;
}

export interface LookupStep {
  id: string;
  kind: "lookup";
  inputStepId: string;
  relationshipId: string;
  as: string;
  inputFieldId?: string;
}

export interface ExpandStep {
  id: string;
  kind: "expand";
  inputStepId: string;
  relationshipId: string;
  as: string;
  inputFieldId?: string;
  /** Keep one parent row when the related table has no match. */
  keepUnmatched?: boolean;
}

export interface CalculateStep {
  id: string;
  kind: "calculate";
  inputStepId: string;
  fieldId: string;
  label: string;
  expression: string;
}

export type AnalysisFilterOperator =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "is-null"
  | "is-not-null";

export interface FilterStep {
  id: string;
  kind: "filter";
  inputStepId: string;
  fieldId: string;
  operator: AnalysisFilterOperator;
  value?: AnalysisScalar;
  parameterId?: string;
}

export interface AggregateMeasure {
  id: string;
  label: string;
  operation: AggregateAggregation;
  fieldId?: string;
  /**
   * Reduce repeated values once per entity. When one entity's rows disagree
   * on the measure, the whole result is unavailable, measured counts included.
   */
  entityFieldId?: string;
}

export interface AggregateStep {
  id: string;
  kind: "aggregate";
  inputStepId: string;
  groupBy: string[];
  measures: AggregateMeasure[];
}

/**
 * Stacks another source's rows under the rows so far. Its fields fill the
 * fields of the same name from the first source; `field` names each row's
 * source.
 */
export interface AppendStep {
  id: string;
  kind: "append";
  inputStepId: string;
  sourceId: string;
  /** The field that holds each row's source ID, such as `source`. */
  field: string;
  /**
   * The input source's field to the appended source's field that fills it,
   * for fields whose names differ, such as `cs_bill_customer_sk` to
   * `ws_bill_customer_sk`. Fields not named here line up by name.
   */
  match?: Record<string, string>;
  /**
   * Also keep the fields only the appended source has, such as `cities.city`.
   * They are blank on every other source's rows.
   */
  keepFields?: boolean;
}

export type AnalysisStep =
  | SourceStep
  | LookupStep
  | ExpandStep
  | CalculateStep
  | FilterStep
  | AggregateStep
  | AppendStep;

export interface AnalysisQuery {
  id: string;
  name: string;
  glyph: string;
  frameLabel: string;
  steps: AnalysisStep[];
  outputStepId: string;
}

export interface AnalysisParameter {
  id: string;
  name: string;
  type: "string" | "number" | "boolean" | "date";
  required?: boolean;
  /** Pick the value from a source's records: its entity key, labeled by another field. */
  options?: { sourceId: string; labelFieldId?: string };
}

export interface AnalysisProject {
  id: string;
  version: 1;
  sources: SourceDefinition[];
  relationships: RelationshipDefinition[];
  queries: AnalysisQuery[];
  parameters?: AnalysisParameter[];
}

export interface AnalysisView {
  id: string;
  name: string;
  queryId: string;
  bindings?: Record<string, AnalysisScalar>;
  settings?: SavedDataStructure;
  inspection?: { stepId?: string; mode?: "summary" | "full"; rowKey?: string };
  selectedRowKeys?: string[];
}

export interface AnalysisField {
  id: string;
  name: string;
  type?: FieldDefinition["type"];
  origin: { sourceId: string; fieldId: string } | { stepId: string };
}

export interface AnalysisSourceReference {
  sourceId: string;
  rowKey: string;
  entityKey?: AnalysisScalar;
}

export interface AnalysisMeasureContributor {
  rowKey: string;
  input: AnalysisScalar;
  sourceRows: AnalysisSourceReference[];
  included: boolean;
  exclusionReason?: string;
}

export interface AnalysisResultRow {
  key: string;
  values: Record<string, AnalysisScalar>;
  data: Record<string, datum>;
  sourceRows: AnalysisSourceReference[];
  contributors: AnalysisSourceReference[];
  measureContributors?: Record<string, AnalysisMeasureContributor[]>;
}

export interface AnalysisDiagnostic {
  code:
    | "missing-source"
    | "missing-key"
    | "duplicate-key"
    | "ambiguous-lookup"
    | "missing-lookup"
    | "invalid-query"
    | "calculation-error"
    | "missing-parameter"
    | "conflicting-entity-measure"
    | "unknown-field";
  message: string;
  stepId?: string;
  sourceId?: string;
  rowKey?: string;
  fieldId?: string;
  value?: AnalysisScalar;
}

export interface AnalysisStage {
  stepId: string;
  kind: AnalysisStep["kind"];
  inputCount: number;
  outputCount: number;
  excludedCount: number;
  rowUnit: string;
  condition?: string;
  fields: AnalysisField[];
  rows: AnalysisResultRow[];
}

export interface AnalysisEvaluation {
  queryId: string;
  revision: string;
  fields: AnalysisField[];
  rows: AnalysisResultRow[];
  stages: AnalysisStage[];
  diagnostics: AnalysisDiagnostic[];
  counts: {
    source: number;
    output: number;
    available: number;
    excluded: number;
  };
}
