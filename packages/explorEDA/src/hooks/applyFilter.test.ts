import { describe, expect, it } from "vitest";
import { applyFilter } from "./applyFilter";

describe("applyFilter", () => {
  it("applies inclusive numeric ranges to numbers and numeric strings", () => {
    const filter = { type: "range" as const, field: "value", min: 2, max: 3 };
    expect(applyFilter(2, filter)).toBe(true);
    expect(applyFilter("3", filter)).toBe(true);
    expect(applyFilter(4, filter)).toBe(false);
  });

  it("matches selected values and treats null as the missing bucket", () => {
    const filter = {
      type: "value" as const,
      field: "value",
      values: ["a", null],
    };
    expect(applyFilter("a", filter)).toBe(true);
    expect(applyFilter(null, filter)).toBe(true);
    expect(applyFilter(undefined, filter)).toBe(true);
    expect(applyFilter("b", filter)).toBe(false);
  });

  it("finds true and false for a filter saved as their text", () => {
    const text = { type: "value" as const, field: "value", values: ["TRUE"] };
    expect(applyFilter(true, text)).toBe(true);
    expect(applyFilter(false, text)).toBe(false);
    expect(applyFilter("true", text)).toBe(false);
  });

  it("matches blank text when the missing bucket is selected", () => {
    const missing = { type: "value" as const, field: "value", values: [null] };
    expect(applyFilter("", missing)).toBe(true);
    expect(applyFilter("  ", missing)).toBe(true);
    expect(applyFilter(0, missing)).toBe(false);
    expect(applyFilter("", { ...missing, values: ["a"] })).toBe(false);
  });

  it("uses SameValueZero for selected values while keeping missing values grouped", () => {
    const filter = {
      type: "value" as const,
      field: "value",
      values: [NaN, Infinity, 0, null],
    };
    expect(applyFilter(NaN, filter)).toBe(true);
    expect(applyFilter(Infinity, filter)).toBe(true);
    expect(applyFilter(-Infinity, filter)).toBe(false);
    expect(applyFilter(-0, filter)).toBe(true);
    expect(applyFilter(undefined, filter)).toBe(true);
  });

  it("applies text operators", () => {
    const filter = {
      type: "text" as const,
      field: "value",
      operator: "startsWith" as const,
      value: "al",
    };
    expect(applyFilter("ALPHA", filter)).toBe(true);
    expect(applyFilter("beta", filter)).toBe(false);
  });

  it("matches text filters against the text of any present value", () => {
    const contains = (value: string) => ({
      type: "text" as const,
      field: "value",
      operator: "contains" as const,
      value,
    });
    expect(applyFilter(1, contains("1"))).toBe(true);
    expect(applyFilter(12.5, contains("2."))).toBe(true);
    expect(applyFilter(true, contains("tru"))).toBe(true);
    expect(applyFilter(2, contains("1"))).toBe(false);
    expect(applyFilter(null, contains(""))).toBe(false);
    expect(applyFilter("  ", contains(""))).toBe(false);
  });

  it("applies inclusive ISO date ranges", () => {
    const filter = {
      type: "date-range" as const,
      field: "created",
      min: "2026-01-01",
      max: "2026-01-01",
    };
    expect(applyFilter("2026-01-01T12:00:00Z", filter)).toBe(true);
    expect(applyFilter("2025-12-31T23:59:59Z", filter)).toBe(false);
    expect(applyFilter("not a date", filter)).toBe(false);
    expect(applyFilter("2026-01-01T23:30:00", filter)).toBe(true);
    expect(applyFilter("2026-01-02T00:30:00+02:00", filter)).toBe(true);
  });

  it("covers the whole period a date-only bound names", () => {
    const months = {
      type: "date-range" as const,
      field: "created",
      min: "2024-01",
      max: "2024-06",
    };
    expect(applyFilter("2024-06-15", months)).toBe(true);
    expect(applyFilter("2024-06-30T23:00:00Z", months)).toBe(true);
    expect(applyFilter("2024-07-01", months)).toBe(false);
    const slashes = { ...months, min: "01/01/2024", max: "06/30/2024" };
    expect(applyFilter("2024-06-30T12:00:00Z", slashes)).toBe(true);
    expect(applyFilter("2024-07-01T00:00:00Z", slashes)).toBe(false);
  });
});
