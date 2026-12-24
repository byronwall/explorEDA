// Prepares the hurricane track Daily family from NOAA IBTrACS v04r01, and a
// world land outline from Natural Earth to draw the tracks over.
//
//   node --experimental-strip-types prepare/hurricanes.ts [--cache <dir>]
//
// The first run caches both sources in <cache>/hurricanes. IBTrACS is revised
// often, so delete the cached file to take a new revision.

import { createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { cachedDownload, sha256, writeCsv, type Row } from "./lib.ts";

const TRACKS_URL =
  "https://www.ncei.noaa.gov/data/international-best-track-archive-for-climate-stewardship-ibtracs/v04r01/access/csv/ibtracs.ALL.list.v04r01.csv";
const LAND_URL =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson";
const FIRST_SEASON = 1851;
const MAX_BYTES = 5_000_000;

const root = path.resolve(import.meta.dirname, "../../..");
const outDir = path.join(
  root,
  "apps/demo/public/daily-viz/projects/hurricanes/data"
);
const cacheArg = process.argv.indexOf("--cache");
const cacheDir = path.join(
  cacheArg > 0
    ? path.resolve(process.argv[cacheArg + 1]!)
    : path.join(root, "tmp/data-cache"),
  "hurricanes"
);
mkdirSync(cacheDir, { recursive: true });

// The track file is too large to hold in memory, so it is streamed to disk.
const tracksFile = path.join(cacheDir, path.basename(TRACKS_URL));
if (!existsSync(tracksFile)) {
  const response = await fetch(TRACKS_URL);
  if (!response.ok || !response.body) {
    throw new Error(`${TRACKS_URL}: ${response.status}`);
  }
  await pipeline(
    Readable.fromWeb(response.body as never),
    createWriteStream(`${tracksFile}.part`)
  );
  renameSync(`${tracksFile}.part`, tracksFile);
}

type Fix = { hour: number; lon: number; lat: number; wind: number | null };
type Storm = {
  sid: string;
  name: string;
  season: number;
  basin: string;
  provisional: boolean;
  first: string;
  last: string;
  fixes: Fix[];
};

const round1 = (value: number) => Math.round(value * 10) / 10;
const wrap = (lon: number) =>
  lon > 180 ? lon - 360 : lon < -180 ? lon + 360 : lon;

const storms = new Map<string, Storm>();
const sourceSids = new Set<string>();
const trackTypes: Record<string, number> = {};
const windSource = { usa: 0, wmo: 0, blank: 0 };
let columns: Record<string, number> | undefined;
let lines = 0;
let wrapped = 0;
const hash = createHash("sha256");
const input = createReadStream(tracksFile);
input.on("data", (chunk) => hash.update(chunk));
for await (const line of createInterface({ input, crlfDelay: Infinity })) {
  lines++;
  if (line.includes('"')) throw new Error(`Quoted field on line ${lines}`);
  const cells = line.split(",");
  if (!columns) {
    columns = Object.fromEntries(cells.map((name, index) => [name, index]));
    for (const name of [
      "SID",
      "SEASON",
      "BASIN",
      "NAME",
      "ISO_TIME",
      "LAT",
      "LON",
      "TRACK_TYPE",
      "USA_WIND",
      "WMO_WIND",
    ]) {
      if (!(name in columns)) throw new Error(`Missing column ${name}`);
    }
    continue;
  }
  if (lines === 2) continue; // units
  const cell = (name: string) => cells[columns![name]!]!.trim();
  const season = Number(cell("SEASON"));
  if (season < FIRST_SEASON) continue;
  const sid = cell("SID");
  sourceSids.add(sid);
  const type = cell("TRACK_TYPE");
  trackTypes[type] = (trackTypes[type] ?? 0) + 1;
  // Recent storms are "PROVISIONAL" rather than "main"; they are not spurs.
  if (/spur/i.test(type)) continue;
  const time = cell("ISO_TIME");
  const [date, clock] = time.split(" ") as [string, string];
  const hour = Number(clock.slice(0, 2));
  if (hour % 6 !== 0 || clock.slice(2) !== ":00:00") continue;
  const lon = Number(cell("LON"));
  const lat = Number(cell("LAT"));
  if (cell("LON") === "" || cell("LAT") === "") {
    throw new Error(`No position on line ${lines}`);
  }
  if (Math.abs(lon) > 180) wrapped++;
  const usa = cell("USA_WIND");
  const wmo = cell("WMO_WIND");
  const wind = usa !== "" ? Number(usa) : wmo !== "" ? Number(wmo) : null;
  windSource[usa !== "" ? "usa" : wmo !== "" ? "wmo" : "blank"]++;
  let storm = storms.get(sid);
  if (!storm) {
    storm = {
      sid,
      name: cell("NAME"),
      season,
      basin: cell("BASIN"),
      provisional: type !== "main",
      first: date,
      last: date,
      fixes: [],
    };
    storms.set(sid, storm);
  }
  if (date < storm.first) storm.first = date;
  if (date > storm.last) storm.last = date;
  storm.fixes.push({ hour, lon: round1(wrap(lon)), lat: round1(lat), wind });
}
const tracksSha = hash.digest("hex");

const ordered = [...storms.values()].sort(
  (a, b) => a.first.localeCompare(b.first) || a.sid.localeCompare(b.sid)
);

// A storm with no 00 or 12 UTC fix keeps its 06/18 fixes, so none is dropped.
const thin = (fixes: Fix[]) => {
  const kept = fixes.filter((fix) => fix.hour % 12 === 0);
  return kept.length ? kept : fixes;
};
function fixRows(withSeason: boolean, twelveHourly: boolean) {
  const rows: Row[] = [];
  ordered.forEach((storm, index) => {
    (twelveHourly ? thin(storm.fixes) : storm.fixes).forEach((fix, order) => {
      rows.push({
        storm: index + 1,
        ...(withSeason ? { season: storm.season } : {}),
        order: order + 1,
        lon: fix.lon,
        lat: fix.lat,
        wind: fix.wind,
      });
    });
  });
  return rows;
}

// Smallest loss first: repeated season text, then every other fix.
const attempts = [
  { withSeason: true, twelveHourly: false },
  { withSeason: false, twelveHourly: false },
  { withSeason: true, twelveHourly: true },
  { withSeason: false, twelveHourly: true },
];
const sizes: Array<{
  columns: string;
  interval: string;
  rows: number;
  bytes: number;
}> = [];
let fixesFile: ReturnType<typeof writeCsv> | undefined;
let chosen = attempts[0]!;
for (const attempt of attempts) {
  const rows = fixRows(attempt.withSeason, attempt.twelveHourly);
  const names = Object.keys(rows[0]!);
  fixesFile = writeCsv(path.join(outDir, "fixes.csv"), names, rows);
  chosen = attempt;
  sizes.push({
    columns: names.join(","),
    interval: attempt.twelveHourly ? "12-hourly" : "6-hourly",
    rows: rows.length,
    bytes: fixesFile.bytes,
  });
  if (fixesFile.bytes <= MAX_BYTES) break;
}

const maxWind = (storm: Storm) =>
  storm.fixes.reduce<number | null>(
    (max, fix) =>
      fix.wind === null
        ? max
        : max === null
          ? fix.wind
          : Math.max(max, fix.wind),
    null
  );
const stormRows: Row[] = ordered.map((storm, index) => ({
  storm: index + 1,
  name: storm.name,
  season: storm.season,
  basin: storm.basin,
  max_wind: maxWind(storm),
  fixes: (chosen.twelveHourly ? thin(storm.fixes) : storm.fixes).length,
}));
const stormsFile = writeCsv(
  path.join(outDir, "storms.csv"),
  Object.keys(stormRows[0]!),
  stormRows
);

// Six-hourly fixes with a recorded wind, counted by season and category.
const categoryOf = (wind: number) =>
  wind >= 137
    ? 5
    : wind >= 113
      ? 4
      : wind >= 96
        ? 3
        : wind >= 83
          ? 2
          : wind >= 64
            ? 1
            : 0;
const seasonCounts = new Map<number, number[]>();
for (const storm of ordered) {
  const counts = seasonCounts.get(storm.season) ?? [0, 0, 0, 0, 0, 0];
  for (const fix of storm.fixes) {
    if (fix.wind !== null) counts[categoryOf(fix.wind)]!++;
  }
  seasonCounts.set(storm.season, counts);
}
const seasons = [...seasonCounts].sort((a, b) => a[0] - b[0]);
const seasonsFile = writeCsv(
  path.join(outDir, "seasons.csv"),
  ["season", "storm_fixes", "hurricane_fixes"],
  seasons.map(([season, counts]) => ({
    season,
    storm_fixes: counts[0]!,
    hurricane_fixes: counts.slice(1).reduce((sum, count) => sum + count, 0),
  }))
);
const strengthFile = writeCsv(
  path.join(outDir, "strength.csv"),
  ["season", "category", "fixes"],
  seasons.flatMap(([season, counts]) =>
    counts.flatMap((fixes, category) =>
      fixes ? [{ season, category, fixes }] : []
    )
  )
);

// --- Land outline ------------------------------------------------------------

const landSource = await cachedDownload(LAND_URL, cacheDir);
const land = JSON.parse(readFileSync(landSource, "utf8")) as {
  features: Array<{
    geometry: { type: string; coordinates: unknown };
  }>;
};
const landRows: Row[] = [];
let ring = 0;
for (const { geometry } of land.features) {
  if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") {
    throw new Error(`Unexpected geometry ${geometry.type}`);
  }
  const polygons = (
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
  ) as number[][][][];
  for (const polygon of polygons) {
    for (const points of polygon) {
      ring++;
      points.forEach(([lon, lat], order) => {
        landRows.push({
          ring,
          order: order + 1,
          lon: Math.round(lon! * 100) / 100,
          lat: Math.round(lat! * 100) / 100,
        });
      });
    }
  }
}
const landFile = writeCsv(
  path.join(outDir, "land.csv"),
  ["ring", "order", "lon", "lat"],
  landRows
);

// --- Audits ------------------------------------------------------------------

const perBasin: Record<string, number> = {};
for (const storm of ordered) {
  perBasin[storm.basin] = (perBasin[storm.basin] ?? 0) + 1;
}
let crossingStorms = 0;
let crossings = 0;
for (const storm of ordered) {
  const jumps = storm.fixes.filter(
    (fix, i) => i > 0 && Math.abs(fix.lon - storm.fixes[i - 1]!.lon) > 180
  ).length;
  crossings += jumps;
  if (jumps) crossingStorms++;
}
const audit = {
  sourceLines: lines,
  stormsInSourceFromFirstSeason: sourceSids.size,
  storms: ordered.length,
  stormsWithoutSynopticFix: sourceSids.size - ordered.length,
  provisionalStorms: ordered.filter((storm) => storm.provisional).length,
  sourceRowsByTrackType: trackTypes,
  seasons: {
    first: Math.min(...ordered.map((storm) => storm.season)),
    last: Math.max(...ordered.map((storm) => storm.season)),
  },
  firstDate: ordered[0]!.first,
  lastDate: ordered.reduce((a, s) => (s.last > a ? s.last : a), ""),
  stormsPerBasin: perBasin,
  sixHourlyFixes: windSource.usa + windSource.wmo + windSource.blank,
  windFromSixHourlyFixes: windSource,
  writtenBlankWind: fixRows(false, chosen.twelveHourly).filter(
    (row) => row.wind === null
  ).length,
  stormsWithoutWind: stormRows.filter((row) => row.max_wind === null).length,
  longitude: {
    sourceValuesOutside180: wrapped,
    antimeridianCrossings: crossings,
    stormsCrossing: crossingStorms,
  },
  strongest: [...stormRows]
    .filter((row) => row.max_wind !== null)
    .sort((a, b) => (b.max_wind as number) - (a.max_wind as number))
    .slice(0, 10)
    .map(({ storm, name, season, basin, max_wind }) => ({
      storm,
      name,
      season,
      basin,
      max_wind,
    })),
  fixesSizeAttempts: sizes,
  landRings: ring,
};

const manifest = {
  dataset: "Tropical cyclone tracks since the 1851 season",
  sources: [
    {
      name: "NOAA NCEI IBTrACS v04r01, all basins",
      url: TRACKS_URL,
      sha256: tracksSha,
      retrieved: statSync(tracksFile).mtime.toISOString(),
      license:
        "U.S. government (NOAA) data; the download folder states no license text.",
      credit:
        "Knapp et al. (2010), IBTrACS, doi:10.25921/82ty-9e16, NOAA National Centers for Environmental Information.",
    },
    {
      name: "Natural Earth 1:110m land",
      url: LAND_URL,
      sha256: sha256(landSource),
      retrieved: statSync(landSource).mtime.toISOString(),
      license: "Public domain (Natural Earth)",
      credit: "Made with Natural Earth.",
    },
  ],
  preparation: [
    `Seasons from ${FIRST_SEASON}; spur tracks excluded; main and provisional tracks kept.`,
    "Only fixes at exactly 00, 06, 12, or 18 UTC.",
    chosen.twelveHourly
      ? "fixes.csv holds 00 and 12 UTC fixes; a storm with neither keeps its 06/18 fixes."
      : "fixes.csv holds every 6-hourly fix.",
    "wind: USA_WIND in knots, else WMO_WIND, else blank. Agencies average over different periods (US 1 minute; most WMO centres 10 minutes), so values are not strictly comparable.",
    "basin and name: from the storm's first kept fix. max_wind: over all 6-hourly fixes. fixes: rows in fixes.csv.",
    "seasons.csv and strength.csv: 6-hourly fixes with a recorded wind, counted by season. storm_fixes are under 64 knots, hurricane_fixes 64 and over. category: 0 under 64 knots, then the Saffir-Simpson categories 1 to 5.",
    "lon: -180 to 180. Tracks that cross the antimeridian jump between the two edges.",
  ],
  files: [fixesFile!, stormsFile, seasonsFile, strengthFile, landFile],
  audit,
};
writeFileSync(
  path.join(outDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);
console.log(JSON.stringify({ files: manifest.files, audit }, null, 2));
