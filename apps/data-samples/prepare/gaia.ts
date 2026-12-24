// Prepares the Gaia Daily family: star counts on a colour / absolute magnitude
// grid (a Hertzsprung-Russell diagram) from the ESA Gaia DR2 archive.
//
//   node --experimental-strip-types prepare/gaia.ts [--cache <dir>]
//
// The archive counts the stars; no per-star rows are downloaded. The query is
// run in parallax slices to stay inside the anonymous time limit, and each
// slice is cached in <cache>/gaia, so a rerun resumes where it stopped.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { cachedDownload, readCsv, sha256, writeCsv } from "./lib.ts";

const TAP_URL = "https://gea.esac.esa.int/tap-server/tap/sync";
const ORIGINAL_URL =
  "https://www.esa.int/ESA_Multimedia/Images/2018/04/Gaia_s_Hertzsprung-Russell_diagram";
const LICENSE_URL = "https://www.cosmos.esa.int/web/gaia-users/license";

// DR2, the release the ESA image uses. The quality cuts are those of
// Babusiaux et al. (2018); the excess factor bounds are defined for DR2.
const CUTS = [
  "parallax_over_error > 10",
  "phot_g_mean_flux_over_error > 50",
  "phot_rp_mean_flux_over_error > 20",
  "phot_bp_mean_flux_over_error > 20",
  "phot_bp_rp_excess_factor < 1.3+0.06*power(bp_rp,2)",
  "phot_bp_rp_excess_factor > 1.0+0.015*power(bp_rp,2)",
  "visibility_periods_used > 8",
  "astrometric_chi2_al/(astrometric_n_good_obs_al-5) < 1.44*greatest(1,exp(-0.4*(phot_g_mean_mag-19.5)))",
].join(" AND ");
// Parallax in mas. 3 mas is 333 pc and gives about as many stars as the
// original, which reaches further but keeps only low-extinction directions.
const EDGES = [
  3,
  3.05,
  3.1,
  3.15,
  3.2,
  3.26,
  3.32,
  3.39,
  3.46,
  3.54,
  3.62,
  3.71,
  3.8,
  3.9,
  4,
  4.12,
  4.25,
  4.4,
  4.55,
  4.75,
  5,
  5.3,
  5.65,
  6.1,
  6.7,
  7.5,
  9,
  11,
  15,
  30,
  Infinity,
];
// The server bins at the written grid. Binning finer makes a slice exceed the
// sync endpoint's row cap, which cuts the result off without an error.
const BASE = { color: 0.0125, magnitude: 0.025 };
const ROW_CAP = 50_000;
const COLOR = { min: -1, max: 5.5 };
const MAGNITUDE = { min: -5, max: 17.5 };
// Written cell sizes in base steps, finest first.
const GRIDS = [
  [1, 1],
  [2, 2],
] as const;
const MAX_ROWS = 120_000;
const MAX_BYTES = 2_000_000;

const query = (where: string) =>
  `SELECT floor((bp_rp-(${COLOR.min}))/${BASE.color}) AS ci, ` +
  `floor((phot_g_mean_mag+5*log10(parallax/100)-(${MAGNITUDE.min}))/${BASE.magnitude}) AS mi, ` +
  `count(*) AS stars FROM gaiadr2.gaia_source WHERE ${where} AND ${CUTS} GROUP BY ci, mi`;

const root = path.resolve(import.meta.dirname, "../../..");
const outDir = path.join(root, "apps/demo/public/daily-viz/projects/gaia/data");
const cacheArg = process.argv.indexOf("--cache");
const cacheDir = path.join(
  cacheArg > 0
    ? path.resolve(process.argv[cacheArg + 1]!)
    : path.join(root, "tmp/data-cache"),
  "gaia"
);
mkdirSync(cacheDir, { recursive: true });

const slices: Array<{ where: string; file: string }> = [];

/** Fetches one slice; a slice the archive cannot finish is split in two. */
async function fetchSlice(low: number, high: number): Promise<void> {
  const where =
    high === Infinity
      ? `parallax > ${low}`
      : `parallax > ${low} AND parallax <= ${high}`;
  const file = path.join(cacheDir, `slice-${low}-${high}.csv`);
  if (!existsSync(file)) {
    const started = Date.now();
    let problem = "";
    try {
      const response = await fetch(TAP_URL, {
        method: "POST",
        body: new URLSearchParams({
          REQUEST: "doQuery",
          LANG: "ADQL",
          FORMAT: "csv",
          QUERY: query(where),
        }),
      });
      // A refusal is not something to work around.
      if ([401, 403, 429].includes(response.status)) {
        throw new Error(`Archive refused: ${response.status}`);
      }
      const text = await response.text();
      if (response.ok && text.startsWith("ci,mi,stars")) {
        writeFileSync(`${file}.part`, text);
        renameSync(`${file}.part`, file);
      } else {
        problem = `${response.status} ${text.slice(0, 300)}`;
      }
    } catch (error) {
      if (String(error).includes("refused:")) throw error;
      problem = String(error);
    }
    console.log(
      `${where}: ${problem ? "failed" : "ok"} in ${Math.round((Date.now() - started) / 1000)} s`
    );
    if (problem) {
      const top = high === Infinity ? low * 2 : high;
      if (top - low < 0.005) throw new Error(problem);
      const middle = Number(((low + top) / 2).toFixed(4));
      await fetchSlice(low, middle);
      await fetchSlice(middle, high);
      return;
    }
  }
  slices.push({ where, file });
}

for (let i = 0; i + 1 < EDGES.length; i++) {
  await fetchSlice(EDGES[i]!, EDGES[i + 1]!);
}

const base: Array<[number, number, number]> = [];
for (const { where, file } of slices) {
  const rows = readCsv(readFileSync(file, "utf8"));
  if (rows.length >= ROW_CAP) {
    throw new Error(`${where} reached the row cap, so it is incomplete`);
  }
  for (const row of rows) {
    base.push([Number(row.ci), Number(row.mi), Number(row.stars)]);
  }
}

const colorCells = Math.round((COLOR.max - COLOR.min) / BASE.color);
const magnitudeCells = Math.round(
  (MAGNITUDE.max - MAGNITUDE.min) / BASE.magnitude
);
let totalStars = 0;
let outsideGrid = 0;
let whiteDwarfRegion = 0;
for (const [ci, mi, stars] of base) {
  totalStars += stars;
  if (ci < 0 || ci >= colorCells || mi < 0 || mi >= magnitudeCells) {
    outsideGrid += stars;
  }
  const color = COLOR.min + (ci + 0.5) * BASE.color;
  const magnitude = MAGNITUDE.min + (mi + 0.5) * BASE.magnitude;
  if (magnitude > 10 && color < 1.5) whiteDwarfRegion += stars;
}

const outFile = path.join(outDir, "stars.csv");
const tried: Array<{ grid: string; rows: number; bytes: number }> = [];
let written: ReturnType<typeof writeCsv> | undefined;
let cells: Array<{ color: number; magnitude: number; stars: number }> = [];
let grid = { color: 0, magnitude: 0 };
for (const [across, down] of GRIDS) {
  const counts = new Map<string, number>();
  for (const [ci, mi, stars] of base) {
    if (ci < 0 || ci >= colorCells || mi < 0 || mi >= magnitudeCells) continue;
    const key = `${Math.floor(ci / across)},${Math.floor(mi / down)}`;
    counts.set(key, (counts.get(key) ?? 0) + stars);
  }
  grid = {
    color: Number((across * BASE.color).toFixed(4)),
    magnitude: Number((down * BASE.magnitude).toFixed(4)),
  };
  cells = [...counts]
    .map(([key, stars]) => {
      const [x, y] = key.split(",").map(Number) as [number, number];
      return {
        color: Number((COLOR.min + (x + 0.5) * grid.color).toFixed(5)),
        magnitude: Number(
          (MAGNITUDE.min + (y + 0.5) * grid.magnitude).toFixed(4)
        ),
        stars,
      };
    })
    .sort((a, b) => a.color - b.color || a.magnitude - b.magnitude);
  written = writeCsv(outFile, ["color", "magnitude", "stars"], cells);
  tried.push({
    grid: `${grid.color} x ${grid.magnitude}`,
    rows: written.rows,
    bytes: written.bytes,
  });
  if (written.rows <= MAX_ROWS && written.bytes <= MAX_BYTES) break;
}

// Where the temperature, luminosity, and type marks fall comes from a published
// table of mean dwarf stars, interpolated between its rows. Rows without a
// Gaia colour or magnitude, such as O stars, give no mark.
const DWARFS_URL =
  "https://www.pas.rochester.edu/~emamajek/EEM_dwarf_UBVIJHK_colors_Teff.txt";
const dwarfFile = await cachedDownload(DWARFS_URL, cacheDir);
const dwarfLines = readFileSync(dwarfFile, "utf8").split("\n");
const heads = dwarfLines.find((line) => line.startsWith("#SpT"))!;
const columns = heads.slice(1).trim().split(/\s+/);
const dwarfs = dwarfLines
  .filter((line) => /^[OBAFGKM][\d.]+V\s/.test(line))
  .map((line) => {
    const cells = line.trim().split(/\s+/);
    const at = (name: string) => Number(cells[columns.indexOf(name)]);
    return {
      type: cells[0]!,
      logT: at("logT"),
      logL: at("logL"),
      color: at("Bp-Rp"),
      magnitude: at("M_G"),
    };
  });
type Dwarf = (typeof dwarfs)[number];
const markAt = (
  from: "logT" | "logL",
  to: "color" | "magnitude",
  value: number
) => {
  const known = dwarfs.filter(
    (row: Dwarf) => Number.isFinite(row[from]) && Number.isFinite(row[to])
  );
  for (let i = 1; i < known.length; i++) {
    const [a, b] = [known[i - 1]!, known[i]!];
    if (value <= a[from] && value >= b[from] && a[from] !== b[from]) {
      const share = (a[from] - value) / (a[from] - b[from]);
      return Math.round((a[to] + share * (b[to] - a[to])) * 1000) / 1000;
    }
  }
  return null;
};
const marks = {
  temperature: Object.fromEntries(
    [30000, 10000, 7000, 5000, 4000, 3000].map((kelvin) => [
      kelvin,
      markAt("logT", "color", Math.log10(kelvin)),
    ])
  ),
  luminosity: Object.fromEntries(
    [10000, 1000, 100, 10, 1, 0.1, 0.01, 0.001].map((suns) => [
      suns,
      markAt("logL", "magnitude", Math.log10(suns)),
    ])
  ),
  typeStarts: Object.fromEntries(
    ["B0V", "A0V", "F0V", "G0V", "K0V", "M0V"].map((type) => {
      const color = dwarfs.find((row) => row.type === type)!.color;
      return [type, Number.isFinite(color) ? color : null];
    })
  ),
  bluest: dwarfs.find((row) => Number.isFinite(row.color)),
  reddest: dwarfs.findLast((row) => Number.isFinite(row.color)),
};

const densest = cells.reduce((a, b) => (b.stars > a.stars ? b : a));
const audit = {
  totalStars,
  starsInGrid: totalStars - outsideGrid,
  starsOutsideGrid: outsideGrid,
  occupiedCells: cells.length,
  maxCount: densest.stars,
  densestCell: densest,
  whiteDwarfRegionStars: whiteDwarfRegion,
  cellSize: grid,
  gridAttempts: tried,
  querySlices: slices.length,
  marks,
};

const manifest = {
  dataset: "Gaia DR2 colour and absolute magnitude star counts",
  source: {
    name: "ESA Gaia archive, gaiadr2.gaia_source",
    url: TAP_URL,
    query: query("parallax > 3"),
    slices: slices.map(({ where, file }) => ({
      where,
      sha256: sha256(file),
      retrieved: statSync(file).mtime.toISOString(),
    })),
    license: "CC BY-NC 3.0 IGO (Gaia data)",
    licenseUrl: LICENSE_URL,
    credit: "ESA/Gaia/DPAC",
  },
  scales: {
    name: "A Modern Mean Dwarf Stellar Color and Effective Temperature Sequence, version 2022.04.16",
    url: DWARFS_URL,
    sha256: sha256(dwarfFile),
    credit: "Eric Mamajek; Pecaut and Mamajek (2013), ApJS 208, 9.",
    use: "places the temperature, luminosity, and stellar type marks in audit.marks",
  },
  original: {
    url: ORIGINAL_URL,
    stars: "More than four million",
    selection: "Stars within five thousand light-years, Gaia DR2",
    imageLicense: "CC BY-SA 3.0 IGO or ESA Standard Licence",
  },
  preparation: [
    "Quality cuts follow Babusiaux et al. (2018): parallax and photometry signal to noise, BP/RP excess factor, visibility periods, and astrometric chi-square.",
    "parallax > 3 mas (within 333 pc) replaces the original's wider, low-extinction selection; no extinction map is applied.",
    "color: BP-RP bin centre. magnitude: absolute G, phot_g_mean_mag + 5*log10(parallax/100), bin centre. stars: count.",
    `Stars outside colour ${COLOR.min} to ${COLOR.max} or magnitude ${MAGNITUDE.min} to ${MAGNITUDE.max} are not written.`,
  ],
  files: [written!],
  audit,
};
writeFileSync(
  path.join(outDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);
console.log(JSON.stringify({ files: manifest.files, audit }, null, 2));
