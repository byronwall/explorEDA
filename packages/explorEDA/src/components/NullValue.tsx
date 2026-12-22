/**
 * Marks a missing cell with a small monospace "null", centered in its column,
 * so an empty value never reads as a zero, a dash, or a blank string.
 */
export function NullValue() {
  return (
    <span className="eda-null">
      <span aria-hidden="true">null</span>
      <span className="sr-only">Missing</span>
    </span>
  );
}
