import type { SavedDataStructure } from "exploreda";
import { describe, expect, it } from "vitest";
import {
  afterSave,
  definitionsOf,
  withFileDefinitions,
  type Definitions,
} from "./fileDefinitions";

const calc = (name: string, expression: string) => ({
  resultColumnName: name,
  expression,
});
const settings = (defs: Definitions) =>
  ({
    charts: [],
    calculations: [],
    colorScales: [],
    fieldSettings: {},
    aggregates: [],
    ...defs,
  }) as unknown as SavedDataStructure;

describe("file definitions", () => {
  it("lets a view change only the definitions it opened with", () => {
    const amount = { label: "Amount", unit: "USD", precision: 2 };
    let file: Definitions = {
      calculations: [calc("doubled", "amount * 2"), calc("big", "amount > 9")],
      fieldSettings: { amount } as Definitions["fieldSettings"],
    };
    // A view whose charts started over opened with nothing. It saves a new
    // calculation and a label, and holds none of its sibling's.
    const fresh = settings({
      calculations: [calc("half", "amount / 2")],
      fieldSettings: {
        amount: { label: "Total" },
      } as Definitions["fieldSettings"],
    });
    file = afterSave(file, {}, definitionsOf(fresh));
    expect(file.calculations!.map((item) => item.resultColumnName)).toEqual([
      "doubled",
      "big",
      "half",
    ]);
    expect(file.fieldSettings!.amount).toEqual({ ...amount, label: "Total" });

    // The sibling, which opened with every definition, deletes "big".
    const sibling = withFileDefinitions(
      settings({ calculations: [calc("doubled", ""), calc("big", "")] }),
      file
    );
    file = afterSave(file, definitionsOf(sibling), {
      ...definitionsOf(sibling),
      calculations: [calc("doubled", "amount * 2")],
    });
    expect(file.calculations!.map((item) => item.resultColumnName)).toEqual([
      "doubled",
      "half",
    ]);

    // The fresh view opens again and saves; "big" stays deleted.
    const reopened = withFileDefinitions(fresh, file);
    file = afterSave(file, definitionsOf(reopened), definitionsOf(reopened));
    expect(file.calculations!.map((item) => item.resultColumnName)).toEqual([
      "doubled",
      "half",
    ]);
  });
});
