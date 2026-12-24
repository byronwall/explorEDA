import {
  isDateText,
  isMissingValue,
  isNumericValue,
  parseBoolean,
} from "@/lib/valueParsing";
import { datum } from "@/types/ChartTypes";

export type DataType = "numeric" | "categorical" | "datetime" | "boolean";

export function detectColumnType(columnData: {
  [key: number]: datum;
}): DataType {
  // Each type stays possible until a value rules it out.
  let present = false;
  let isBoolean = true;
  // Numbers, or text that converts without change. "0012" and integers past
  // 2^53 stay text, so identifiers keep their digits.
  let isNumeric = true;
  let isDate = true;
  for (const value of Object.values(columnData)) {
    // Missing values (null, undefined, blank strings) say nothing about type.
    if (isMissingValue(value)) continue;
    present = true;
    isBoolean &&= parseBoolean(value) !== undefined;
    isNumeric &&= isNumericValue(value);
    isDate &&= typeof value === "string" && isDateText(value);
    if (!isBoolean && !isNumeric && !isDate) return "categorical";
  }
  if (!present) return "categorical";
  if (isBoolean) return "boolean";
  if (isNumeric) return "numeric";
  return isDate ? "datetime" : "categorical";
}
