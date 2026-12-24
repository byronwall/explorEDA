import { describe, expect, it } from "vitest";
import type { datum, Filter } from "@/types/FilterTypes";
import { pickMark } from "./pick";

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
});
