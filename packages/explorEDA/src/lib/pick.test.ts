import { describe, expect, it } from "vitest";
import type { datum, Filter } from "@/types/FilterTypes";
import { applyFilter } from "@/hooks/applyFilter";
import { pickMark, pickRows } from "./pick";

const value = (field: string, ...values: datum[]): Filter => ({
  type: "value",
  field,
  values,
});
/** The rows of a small table that pass every filter, as `category region`. */
const rows = (filters: Filter[]) =>
  ["Home", "Outdoors"].flatMap((category) =>
    ["East", "North"]
      .filter((region) =>
        filters.every(
          (filter) =>
            filter.type === "value" &&
            filter.values.includes(
              filter.field === "category" ? category : region
            )
        )
      )
      .map((region) => `${category} ${region}`)
  );

describe("pickMark", () => {
  const home = [value("category", "Home")];
  const outdoors = [value("category", "Outdoors")];
  const homeEast = [value("category", "Home"), value("region", "East")];
  const homeNorth = [value("category", "Home"), value("region", "North")];
  const outdoorsNorth = [
    value("category", "Outdoors"),
    value("region", "North"),
  ];

  it("adds a second value and takes either one out again", () => {
    const both = pickMark(pickMark([], home), outdoors);
    expect(both).toEqual([value("category", "Home", "Outdoors")]);
    expect(pickMark(both, home)).toEqual(outdoors);
    expect(pickMark(home, home)).toEqual([]);
  });

  it("completes a part-picked group before it clears the group", () => {
    const group = [value("category", "Home", "Outdoors")];
    const full = pickMark(home, group);
    expect(full).toEqual(group);
    expect(pickMark(full, group)).toEqual([]);
  });

  it("replaces the pick with `only`, and clears it on the same mark", () => {
    expect(pickMark(homeEast, outdoorsNorth, "only")).toEqual(outdoorsNorth);
    expect(pickMark(homeEast, homeEast, "only")).toEqual([]);
    expect(
      pickMark([value("category", "Home", "Outdoors")], home, "only")
    ).toEqual(home);
  });

  it("joins marks of two fields, and undoes the last one", () => {
    const row = pickMark(homeEast, homeNorth);
    expect(rows(row)).toEqual(["Home East", "Home North"]);
    expect(pickMark(row, homeNorth)).toEqual(homeEast);
    const grid = pickMark(homeEast, outdoorsNorth);
    expect(rows(grid)).toHaveLength(4);
    expect(pickMark(grid, outdoorsNorth)).toEqual(homeEast);
  });

  it("starts over when the pick covers other fields than the mark", () => {
    expect(pickMark(home, homeNorth)).toEqual(homeNorth);
  });

  it("keeps other fields' filters and typed text", () => {
    const text: Filter = {
      type: "text",
      field: "category",
      operator: "contains",
      value: "o",
    };
    expect(pickMark([value("channel", "Web"), text], home)).toEqual([
      value("channel", "Web"),
      text,
      ...home,
    ]);
  });

  it("adds and removes missing-value patterns, whatever their field order", () => {
    const pattern = (...patterns: string[][]): Filter => ({
      type: "missingness-pattern",
      field: "__ID",
      patterns,
    });
    const both = pickMark([pattern(["a", "b"])], [pattern([])]);
    expect(both).toEqual([pattern(["a", "b"], [])]);
    expect(pickMark(both, [pattern(["b", "a"])])).toEqual([pattern([])]);
    expect(
      pickMark(
        [{ type: "missingness-inputs", field: "__ID", side: "admitted" }],
        [pattern([])]
      )
    ).toEqual([pattern([])]);
  });

  it("keeps 1 and its text apart, and treats missing values as one", () => {
    expect(pickMark([value("size", 1)], [value("size", "1")])).toEqual([
      value("size", 1, "1"),
    ]);
    expect(pickMark([value("size", null)], [value("size", undefined)])).toEqual(
      []
    );
  });

  const range = (min?: number, max?: number, ends = {}): Filter => ({
    type: "range",
    field: "days",
    min,
    max,
    ...ends,
  });
  const keeps = (filters: Filter[]) =>
    [0, 1, 2, 3, 4, 5].filter((n) => filters.every((f) => applyFilter(n, f)));

  it("stretches a range over what lies between, and keeps open ends", () => {
    const first = [range(1, 2, { maxExclusive: true })];
    const far = pickMark(first, [range(4, 5, { maxExclusive: true })]);
    expect(keeps(far)).toEqual([1, 2, 3, 4]);
    // A bin inside the range changes nothing; the whole range clears.
    expect(pickMark(far, first)).toEqual(far);
    expect(pickMark(far, far)).toEqual([]);
    // The last bin holds its upper edge, so a tie keeps the value there.
    expect(
      keeps(pickMark([range(3, 5, { maxExclusive: true })], [range(5, 5)]))
    ).toEqual([3, 4, 5]);
    // A tail past the last edge joins as an open end, from either side.
    const tail = [range(4, undefined, { minExclusive: true })];
    expect(keeps(pickMark(first, tail))).toEqual([1, 2, 3, 4, 5]);
    expect(keeps(pickMark(tail, first))).toEqual([1, 2, 3, 4, 5]);
    // Both open tails cover every row, missing values too, so nothing is picked.
    expect(pickMark([range(undefined, 1)], tail)).toEqual([]);
  });

  it("replaces a brush and every other filter with a clicked record", () => {
    expect(pickRows([range(1, 2), ...home], [7], "only")).toEqual([
      value("__ID", 7),
    ]);
    const typed: Filter = {
      type: "text",
      field: "room",
      operator: "contains",
      value: "Atlas",
    };
    expect(pickRows([typed], [7], "add")).toEqual([value("__ID", 7)]);
    const two = pickRows([value("__ID", 7)], [9], "add");
    expect(two).toEqual([value("__ID", 7, 9)]);
    expect(pickRows(two, [7], "add")).toEqual([value("__ID", 9)]);
  });
});
