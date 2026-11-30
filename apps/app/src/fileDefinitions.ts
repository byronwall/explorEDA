import type { SavedDataStructure, SharedDefinitions } from "exploreda";

/**
 * What every view of an analysis file shares: calculations, color scales,
 * field settings, and grouped summaries. The file holds them once. Each view
 * opens with all of them, and its workspace holds unrun the ones its rows
 * can't run, so a view's save is the file's whole set.
 */
export type Definitions = Partial<SharedDefinitions>;

export const definitionsOf = ({
  calculations,
  colorScales,
  fieldSettings,
  aggregates,
}: SavedDataStructure): Definitions => ({
  calculations,
  colorScales,
  fieldSettings,
  aggregates,
});

/** A view's settings with its file's definitions. */
export const withDefinitions = (
  settings: SavedDataStructure,
  file: Definitions
): SavedDataStructure => ({
  ...settings,
  calculations: file.calculations ?? [],
  colorScales: file.colorScales ?? [],
  fieldSettings: file.fieldSettings ?? {},
  aggregates: file.aggregates ?? [],
});

const merge = <T>(
  first: T[] = [],
  second: T[] = [],
  id: (item: T) => string
) => {
  const ids = new Set(first.map(id));
  return [...first, ...second.filter((item) => !ids.has(id(item)))];
};

/**
 * A file's definitions as its views read them. Each view reads only those
 * its rows can run, so the file has every view's.
 */
export function fileDefinitionsOf(views: SavedDataStructure[]): Definitions {
  return views.reduce<Definitions>(
    (file, settings) => ({
      calculations: merge(
        file.calculations,
        settings.calculations,
        (item) => item.resultColumnName
      ),
      colorScales: merge(
        file.colorScales,
        settings.colorScales,
        (item) => item.id
      ),
      aggregates: merge(
        file.aggregates,
        settings.aggregates,
        (item) => item.id
      ),
      fieldSettings: { ...settings.fieldSettings, ...file.fieldSettings },
    }),
    {}
  );
}
