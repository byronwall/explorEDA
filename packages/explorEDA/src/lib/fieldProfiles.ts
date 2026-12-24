import { datum } from "@/types/ChartTypes";
import {
  DataType,
  detectColumnType,
} from "@/components/SummaryTable/utils/dataTypeDetection";
import {
  calculateColumnStatistics,
  calculateValueStatistics,
  ColumnStatistics,
} from "@/components/SummaryTable/utils/statisticsCalculator";

export type NumericStatistics = NonNullable<ColumnStatistics["statistics"]>;
export type CategoryStatistics = NonNullable<ColumnStatistics["categories"]>;

export interface FieldProfile extends ColumnStatistics {
  name: string;
  dataType: DataType;
}

/**
 * Column data whose type is declared rather than read from its values,
 * such as a recode() result: its categories stay categories even when the
 * text looks like numbers.
 */
export const declaredColumnTypes = new WeakMap<object, DataType>();

export function buildFieldProfile(
  name: string,
  columnData: Record<number, datum>,
  typeOverride?: DataType
): FieldProfile {
  return {
    name,
    ...calculateColumnStatistics(
      columnData,
      typeOverride ??
        declaredColumnTypes.get(columnData) ??
        detectColumnType(columnData)
    ),
  };
}

/** A profile of a list of values whose type is already known. */
export function buildValuesProfile(
  name: string,
  values: readonly datum[],
  dataType: DataType
): FieldProfile {
  return { name, ...calculateValueStatistics(values, dataType) };
}

/**
 * The rows a field's missing filter selects: rows without a value, plus blank
 * text, which a non-numeric field also keeps as its own category.
 */
export function missingRowCount(profile: FieldProfile): number {
  return profile.nullCount + (profile.blankCount ?? 0);
}

/** What a missing count counts, such as "3 missing, 2 of them blank text". */
export function missingCountLabel(profile: FieldProfile): string {
  const count = missingRowCount(profile).toLocaleString();
  const blank = profile.blankCount ?? 0;
  return blank > 0
    ? `${count} missing, ${blank.toLocaleString()} of them blank text`
    : `${count} missing`;
}

export function emptyFieldProfile(profile: FieldProfile): FieldProfile {
  return {
    name: profile.name,
    dataType: profile.dataType,
    totalCount: 0,
    uniqueCount: 0,
    nullCount: 0,
    statistics: undefined,
    categories: profile.categories
      ? { topValues: [], distribution: [] }
      : undefined,
  };
}

/** Every field in the rows, after `fieldNames`, without the row id. */
function rowFieldNames(
  rows: Array<Record<string, datum>>,
  fieldNames: Iterable<string>
): string[] {
  const fields = new Set(fieldNames);
  for (const row of rows) {
    // Faster than Object.keys, which makes an array for each row.
    for (const field in row) if (field !== "__ID") fields.add(field);
  }
  return Array.from(fields);
}

/** Each field's type alone, which costs much less than its profile. */
export function rowsFieldTypes(
  rows: Array<Record<string, datum>>,
  typeOverrides: Record<string, DataType> = {},
  fieldNames: Iterable<string> = []
): Record<string, DataType> {
  return Object.fromEntries(
    rowFieldNames(rows, fieldNames).map((name) => [
      name,
      typeOverrides[name] ?? detectColumnType(rows.map((row) => row[name])),
    ])
  );
}

/** One field's profile, read from the rows. */
export function buildRowsFieldProfile(
  rows: Array<Record<string, datum>>,
  name: string,
  typeOverride?: DataType
): FieldProfile {
  const columnData: Record<number, datum> = {};
  rows.forEach((row, index) => {
    columnData[index] = row[name];
  });
  return buildFieldProfile(name, columnData, typeOverride);
}

/**
 * A profile that reads its column the first time something asks for more
 * than its name. Every read, `in` check, and spread sees the full profile.
 */
function lazyFieldProfile(name: string, build: () => FieldProfile) {
  const target = { name } as FieldProfile;
  let built = false;
  const full = () => {
    if (!built) {
      built = true;
      Object.assign(target, build());
    }
    return target;
  };
  return new Proxy(target, {
    get: (_, key) => (key === "name" ? name : Reflect.get(full(), key)),
    has: (_, key) => Reflect.has(full(), key),
    ownKeys: () => Reflect.ownKeys(full()),
    getOwnPropertyDescriptor: (_, key) =>
      Reflect.getOwnPropertyDescriptor(full(), key),
  });
}

/**
 * A profile of each field in the rows. With `lazy`, each profile reads its
 * column only when first used, so fields nothing reads cost no time.
 */
export function buildFieldProfiles(
  rows: Array<Record<string, datum>>,
  typeOverrides: Record<string, DataType> = {},
  fieldNames: Iterable<string> = [],
  lazy = false
): FieldProfile[] {
  return rowFieldNames(rows, fieldNames).map((name) => {
    const build = () => buildRowsFieldProfile(rows, name, typeOverrides[name]);
    return lazy ? lazyFieldProfile(name, build) : build();
  });
}
