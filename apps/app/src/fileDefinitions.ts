import type { SavedDataStructure, SharedDefinitions } from "exploreda";

/**
 * What every view of an analysis file shares: calculations, color scales,
 * field settings, and grouped summaries. The file holds them once; each
 * view's workspace holds the ones it was opened with.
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

type ListKey = "calculations" | "colorScales" | "aggregates";
// Calculations are known by name; scales and summaries by ID.
const LISTS: { key: ListKey; id: (item: object) => string }[] = [
  {
    key: "calculations",
    id: (item) => (item as { resultColumnName: string }).resultColumnName,
  },
  { key: "colorScales", id: (item) => (item as { id: string }).id },
  { key: "aggregates", id: (item) => (item as { id: string }).id },
];

/**
 * The file's definitions after a view saves. The view changes only what its
 * workspace was opened with: it replaces or removes those items and adds new
 * ones. Items it never held, such as a sibling's after this view's charts
 * started over, stay as they are.
 */
export function afterSave(
  file: Definitions,
  opened: Definitions,
  saved: Definitions
): Definitions {
  const next: Definitions = { ...file };
  for (const { key, id } of LISTS) {
    const had = new Set((opened[key] ?? []).map(id));
    const now = new Map((saved[key] ?? []).map((item) => [id(item), item]));
    const kept = (file[key] ?? []).flatMap((item) => {
      const replaced = now.get(id(item));
      if (replaced) {
        now.delete(id(item));
        return [replaced];
      }
      return had.has(id(item)) ? [] : [item];
    });
    (next as Record<ListKey, unknown[]>)[key] = [...kept, ...now.values()];
  }
  const fields = { ...file.fieldSettings };
  for (const field of Object.keys(opened.fieldSettings ?? {})) {
    if (!saved.fieldSettings?.[field]) delete fields[field];
  }
  for (const [field, value] of Object.entries(saved.fieldSettings ?? {})) {
    // A field this view never held keeps what it doesn't change.
    fields[field] = opened.fieldSettings?.[field]
      ? value
      : { ...fields[field], ...value };
  }
  next.fieldSettings = fields;
  return next;
}

/**
 * A view's settings with the file's current version of each definition it
 * holds. One the file no longer has, such as one deleted in a sibling, is
 * gone; one it never held stays out.
 */
export function withFileDefinitions(
  settings: SavedDataStructure,
  file: Definitions
): SavedDataStructure {
  const next = { ...settings };
  for (const { key, id } of LISTS) {
    const current = new Map((file[key] ?? []).map((item) => [id(item), item]));
    (next as Record<ListKey, unknown[]>)[key] = (settings[key] ?? []).flatMap(
      (item) => {
        const found = current.get(id(item));
        return found ? [found] : [];
      }
    );
  }
  next.fieldSettings = Object.fromEntries(
    Object.keys(settings.fieldSettings ?? {})
      .filter((field) => file.fieldSettings?.[field])
      .map((field) => [field, file.fieldSettings![field]!])
  );
  return next;
}
