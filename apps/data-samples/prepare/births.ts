// Prepares mean US births for each calendar date, 1994-2014, from the
// FiveThirtyEight births tables (CDC NCHS and Social Security Administration).
//
//   node --experimental-strip-types prepare/births.ts [--cache <dir>]
//
// Writes apps/demo/public/daily-viz/projects/births/data/birthdays.csv and
// manifest.json.

import { readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cachedDownload, readCsv, sha256, writeCsv, type Row } from "./lib.ts";
import { round } from "./stats.ts";

const BASE =
  "https://raw.githubusercontent.com/fivethirtyeight/data/master/births";
// CDC covers 2000-2003 too; SSA supplies those years, so none counts twice.
const SOURCES = [
  { file: "US_births_1994-2003_CDC_NCHS.csv", from: 1994, to: 1999 },
  { file: "US_births_2000-2014_SSA.csv", from: 2000, to: 2014 },
];

const root = path.resolve(import.meta.dirname, "../../..");
const outDir = path.join(
  root,
  "apps/demo/public/daily-viz/projects/births/data"
);
const cacheArg = process.argv.indexOf("--cache");
const cacheDir =
  cacheArg > 0
    ? path.resolve(process.argv[cacheArg + 1]!)
    : path.join(root, "tmp/data-cache/births");

const dates = new Map<
  string,
  { month: number; day: number; births: number[] }
>();
const seen = new Set<string>();
const sources = [];
for (const { file, from, to } of SOURCES) {
  const url = `${BASE}/${file}`;
  const cached = await cachedDownload(url, cacheDir);
  const rows = readCsv(readFileSync(cached, "utf8"));
  let used = 0;
  for (const row of rows) {
    const year = Number(row.year);
    if (year < from || year > to) {
      continue;
    }
    const month = Number(row.month);
    const day = Number(row.date_of_month);
    const births = Number(row.births);
    const date = `${year}-${month}-${day}`;
    if (!(births > 0) || seen.has(date)) {
      throw new Error(`Bad row: ${date}`);
    }
    seen.add(date);
    const key = `${month}-${day}`;
    const entry = dates.get(key) ?? { month, day, births: [] };
    entry.births.push(births);
    dates.set(key, entry);
    used++;
  }
  sources.push({
    url,
    retrieved: statSync(cached).mtime.toISOString().slice(0, 10),
    sha256: sha256(cached),
    rows: rows.length,
    rowsUsed: used,
    years: `${from}-${to}`,
  });
}

const monthName = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC",
});
// Newspaper style: the short months keep their names.
const MONTHS =
  "Jan. Feb. March April May June July Aug. Sept. Oct. Nov. Dec.".split(" ");
const means = [...dates.values()]
  .map((entry) => ({
    ...entry,
    mean: entry.births.reduce((a, b) => a + b, 0) / entry.births.length,
  }))
  .sort((a, b) => a.month - b.month || a.day - b.day);
const ranked = [...means].sort((a, b) => b.mean - a.mean);
const rows: Row[] = means.map((entry) => ({
  month: entry.month,
  month_short: MONTHS[entry.month - 1]!,
  month_name: monthName.format(Date.UTC(2000, entry.month - 1, 1)),
  day: entry.day,
  births_per_day: round(entry.mean, 2),
  years: entry.births.length,
  rank: ranked.indexOf(entry) + 1,
}));

const label = (row: Row) =>
  `${row.month_name} ${row.day}: ${row.births_per_day} (n=${row.years})`;
const byRank = [...rows].sort((a, b) => Number(a.rank) - Number(b.rank));
const audit = {
  calendarDates: rows.length,
  daysCounted: seen.size,
  expectedDays: (Date.UTC(2015, 0, 1) - Date.UTC(1994, 0, 1)) / 86_400_000,
  totalBirths: means.reduce(
    (sum, entry) => sum + entry.births.reduce((a, b) => a + b, 0),
    0
  ),
  datesWith21Years: rows.filter((row) => row.years === 21).length,
  february29Years: rows.find((row) => row.month === 2 && row.day === 29)!.years,
  highest: byRank.slice(0, 10).map(label),
  lowest: byRank.slice(-10).reverse().map(label),
};
if (audit.calendarDates !== 366 || audit.daysCounted !== audit.expectedDays) {
  throw new Error("Calendar coverage is incomplete");
}

const files = [
  writeCsv(path.join(outDir, "birthdays.csv"), Object.keys(rows[0]!), rows),
];
const manifest = {
  dataset: "Mean US births by calendar date, 1994-2014",
  source: {
    name: "FiveThirtyEight births",
    license: "CC BY 4.0",
    credit:
      "FiveThirtyEight, from CDC National Center for Health Statistics (1994-1999) and Social Security Administration (2000-2014) counts.",
    inputs: sources,
  },
  preparation: [
    "CDC NCHS rows for 1994-1999 and SSA rows for 2000-2014; CDC 2000-2003 is left out.",
    "births_per_day: mean births on the calendar date over the years it occurred.",
    "rank: 1 is the most births per day.",
  ],
  files,
  audit,
};
writeFileSync(
  path.join(outDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);
console.log(JSON.stringify({ files, audit }, null, 2));
