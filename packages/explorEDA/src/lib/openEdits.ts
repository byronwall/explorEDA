import { flushSync } from "react-dom";

/** Each reports one part of the page's open edit, if it has one. */
const reporters = new Set<() => void>();

/** Adds a reporter for as long as its component is mounted. */
export function onReportOpenEdits(report: () => void) {
  reporters.add(report);
  return () => {
    reporters.delete(report);
  };
}

/**
 * Reports edits that are still open, as an edit is reported when it ends:
 * a typed axis limit whose editor is open, or notebook text still being
 * typed. The editors stay open. A host calls this before it replaces what a
 * workspace or a notebook shows, such as after its file changed, because an
 * editor that closes with its workspace reports too late to be kept.
 */
export function reportOpenEdits() {
  // One at a time, so each starts from what the one before it changed, and
  // the next key press finds the host's settings current.
  for (const report of [...reporters]) flushSync(report);
}
