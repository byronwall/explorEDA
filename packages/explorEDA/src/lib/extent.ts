/**
 * The smallest and largest value, found with a loop. `Math.min(...values)`
 * throws "Maximum call stack size exceeded" past about 125,000 values, so use
 * this for anything as long as the rows. It answers like `Math.min` and
 * `Math.max`: `[Infinity, -Infinity]` when empty, NaN if any value is NaN.
 */
export function minMax(values: Iterable<number>): [min: number, max: number] {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return [min, max];
}

/** `target.push(...items)` for items as long as the rows, which overflows the stack. */
export function pushAll<T>(target: T[], items: Iterable<T>) {
  for (const item of items) target.push(item);
}
