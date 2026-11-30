import { EMPTY_VIEW_SETTINGS, type SavedDataStructure } from "exploreda";
import { expect, it } from "vitest";
import { fileDefinitionsOf } from "./fileDefinitions";

const calc = (name: string, expression: string) => ({
  resultColumnName: name,
  expression,
});

it("reads a file's definitions from every view", () => {
  // Each view reads only the calculation its query can run.
  const orders: SavedDataStructure = {
    ...EMPTY_VIEW_SETTINGS,
    calculations: [calc("doubled", '["orders.amount"] * 2')],
  };
  const products: SavedDataStructure = {
    ...EMPTY_VIEW_SETTINGS,
    calculations: [calc("pricey", '["products.price"] > 20')],
  };
  expect(
    fileDefinitionsOf([orders, products]).calculations!.map(
      (item) => item.resultColumnName
    )
  ).toEqual(["doubled", "pricey"]);
});
