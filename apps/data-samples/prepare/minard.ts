// Prepares the tables behind Minard's 1869 map of the Russian campaign from
// the HistData package: troop path, cities, and retreat temperatures.
//
//   node --experimental-strip-types prepare/minard.ts [--cache <dir>]
//
// Writes apps/demo/public/daily-viz/projects/minard/data/*.csv and
// manifest.json.

import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  cachedDownload,
  readRdaFrame,
  sha256,
  writeCsv,
  type Row,
} from "./lib.ts";

const PACKAGE_URL =
  "https://cran.r-project.org/src/contrib/HistData_1.1.1.tar.gz";

const root = path.resolve(import.meta.dirname, "../../..");
const outDir = path.join(
  root,
  "apps/demo/public/daily-viz/projects/minard/data"
);
const cacheArg = process.argv.indexOf("--cache");
const cacheDir =
  cacheArg > 0
    ? path.resolve(process.argv[cacheArg + 1]!)
    : path.join(root, "tmp/data-cache/minard");

const archive = await cachedDownload(PACKAGE_URL, cacheDir);
const unpacked = path.join(cacheDir, "src");
mkdirSync(unpacked, { recursive: true });
execFileSync("tar", ["xzf", archive, "-C", unpacked]);
const data = (name: string) =>
  readRdaFrame(path.join(unpacked, "HistData/data", `${name}.RData`)).rows;

const troops: Row[] = data("Minard.troops").map((row, index) => ({
  ...row,
  order: index + 1,
}));
const cities = data("Minard.cities");
const temperature = data("Minard.temp");

const range = (rows: Row[], field: string) => {
  const values = rows.map((row) => row[field] as number);
  return [Math.min(...values), Math.max(...values)];
};
const groups = [
  ...new Set(troops.map((row) => `${row.group} ${row.direction}`)),
];
const audit = {
  troops: troops.length,
  cities: cities.length,
  temperatures: temperature.length,
  troopPaths: Object.fromEntries(
    groups.map((key) => [
      key,
      troops.filter((row) => `${row.group} ${row.direction}` === key).length,
    ])
  ),
  survivors: range(troops, "survivors"),
  temp: range(temperature, "temp"),
  missingTemperatureDates: temperature.filter((row) => row.date === null)
    .length,
  duplicateCities: cities.length - new Set(cities.map((row) => row.city)).size,
};

const files = [
  writeCsv(
    path.join(outDir, "troops.csv"),
    ["group", "direction", "long", "lat", "survivors", "order"],
    troops
  ),
  writeCsv(path.join(outDir, "cities.csv"), ["city", "long", "lat"], cities),
  writeCsv(
    path.join(outDir, "temperature.csv"),
    ["long", "temp", "days", "date"],
    temperature
  ),
];
const manifest = {
  dataset: "Minard's map of the 1812 Russian campaign",
  source: {
    name: "HistData",
    version: "1.1.1",
    url: PACKAGE_URL,
    retrieved: statSync(archive).mtime.toISOString().slice(0, 10),
    sha256: sha256(archive),
    license: "GPL",
    credit:
      "Michael Friendly and others, HistData. Tables originally given by Lee Wilkinson with The Grammar of Graphics.",
  },
  preparation: [
    "Values are as packaged. direction: A is advance, R is retreat.",
    "order: row position in Minard.troops.",
    "temp: degrees Réaumur on Minard's graphic; the package documentation gives no unit.",
  ],
  files,
  audit,
};
writeFileSync(
  path.join(outDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);
console.log(JSON.stringify({ files, audit }, null, 2));
