// Prepares one ordinary weekday of observed Red, Orange, and Blue line train
// stops from MBTA LAMP, with station names, order, and distances from GTFS.
//
//   node --experimental-strip-types prepare/mbta.ts [--cache <dir>]
//
// Writes apps/demo/public/daily-viz/projects/mbta/data/train-stops.csv,
// stations.csv, and manifest.json. The GTFS URL always serves the current
// schedule, so a fresh download can need a new SHAPE_DATE.

import { execFileSync } from "node:child_process";
import {
  createReadStream,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { cachedDownload, readCsv, sha256, writeCsv, type Row } from "./lib.ts";
import { round } from "./stats.ts";

const FEED_URL = "https://cdn.mbta.com/MBTA_GTFS.zip";
const LICENSE_URL =
  "https://www.mass.gov/files/documents/2017/10/27/develop_license_agree_0.pdf";
// Observed trains: Monday, 2 February 2026.
const OBSERVED_DATE = "2026-02-02";
const LAMP_PAGE = "https://performancedata.mbta.com/";
const LAMP_URL = `${LAMP_PAGE}lamp/subway-on-time-performance-v1/${OBSERVED_DATE}-subway-on-time-performance-v1.parquet`;
// A weekday of the current feed, used only for station order and track shapes.
const SHAPE_DATE = "20270113";
const SERVICE_START = 5 * 3600;
const LINES = ["Red", "Orange", "Blue"];
/** The end each line is measured from. */
const ORIGINS: Record<string, string> = {
  Red: "Alewife",
  Orange: "Oak Grove",
  Blue: "Bowdoin",
};
const BRANCHES = ["Ashmont", "Braintree"];

const root = path.resolve(import.meta.dirname, "../../..");
const outDir = path.join(root, "apps/demo/public/daily-viz/projects/mbta/data");
const cacheArg = process.argv.indexOf("--cache");
const cacheDir =
  cacheArg > 0
    ? path.resolve(process.argv[cacheArg + 1]!)
    : path.join(root, "tmp/data-cache/mbta");

const archive = await cachedDownload(FEED_URL, cacheDir);
const gtfs = path.join(cacheDir, "gtfs");
mkdirSync(gtfs, { recursive: true });
const NAMES = [
  "feed_info",
  "calendar",
  "calendar_dates",
  "trips",
  "stop_times",
  "stops",
  "shapes",
].map((name) => `${name}.txt`);
execFileSync("unzip", ["-o", "-q", archive, ...NAMES, "-d", gtfs]);
const table = (name: string) =>
  readCsv(readFileSync(path.join(gtfs, `${name}.txt`), "utf8"));

// --- Service for the date: calendar, then calendar_dates exceptions. -------

const feed = table("feed_info")[0]!;
if (SHAPE_DATE < feed.feed_start_date! || SHAPE_DATE > feed.feed_end_date!) {
  throw new Error(`${SHAPE_DATE} is outside the feed's validity`);
}
const iso = `${SHAPE_DATE.slice(0, 4)}-${SHAPE_DATE.slice(4, 6)}-${SHAPE_DATE.slice(6)}`;
const weekday = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
][new Date(`${iso}T00:00:00Z`).getUTCDay()]!;
const services = new Set(
  table("calendar")
    .filter(
      (row) =>
        row[weekday] === "1" &&
        row.start_date! <= SHAPE_DATE &&
        row.end_date! >= SHAPE_DATE
    )
    .map((row) => row.service_id!)
);
for (const row of table("calendar_dates")) {
  if (row.date !== SHAPE_DATE) {
    continue;
  }
  if (row.exception_type === "1") {
    services.add(row.service_id!);
  } else {
    services.delete(row.service_id!);
  }
}

const trips = new Map(
  table("trips")
    .filter(
      (row) => LINES.includes(row.route_id!) && services.has(row.service_id!)
    )
    .map((row) => [row.trip_id!, row])
);

// --- Stop times are large, so read them line by line. -----------------------

const calls = new Map<string, Record<string, string>[]>();
let header: string | undefined;
for await (const line of createInterface({
  input: createReadStream(path.join(gtfs, "stop_times.txt")),
  crlfDelay: Infinity,
})) {
  if (header === undefined) {
    header = line;
    continue;
  }
  const id = line.slice(0, line.indexOf(",")).replaceAll('"', "");
  if (!trips.has(id)) {
    continue;
  }
  const list = calls.get(id) ?? [];
  list.push(readCsv(`${header}\n${line}`)[0]!);
  calls.set(id, list);
}

const stops = new Map(table("stops").map((row) => [row.stop_id!, row]));
/** The parent station of a platform. */
const station = (stopId: string) =>
  stops.get(stops.get(stopId)!.parent_station!)!;
const scheduled = [...trips.values()].map((trip) => {
  const list = calls
    .get(trip.trip_id!)!
    .sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence))
    .map((call) => ({ name: station(call.stop_id!).stop_name! }));
  const branch =
    trip.route_id === "Red"
      ? BRANCHES.find((name) => list.some((call) => call.name === name))!
      : "";
  return { trip, branch, list };
});

// --- Stations and distance along the line. ----------------------------------

type Point = { lat: number; lon: number };
const METERS_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;
const meters = (a: Point, b: Point) => {
  const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) * Math.PI) / 360);
  return Math.hypot(x, b.lat - a.lat) * METERS_PER_DEGREE;
};
/** Distance along `shape` of the point on it nearest to `stop`. */
function along(shape: Point[], stop: Point) {
  const scale = Math.cos((stop.lat * Math.PI) / 180);
  let start = 0;
  let best = { offset: Infinity, at: 0 };
  for (let i = 1; i < shape.length; i++) {
    const a = shape[i - 1]!;
    const b = shape[i]!;
    const dx = (b.lon - a.lon) * scale;
    const dy = b.lat - a.lat;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((stop.lon - a.lon) * scale * dx + (stop.lat - a.lat) * dy) /
          (dx * dx + dy * dy || 1)
      )
    );
    const offset = meters(stop, {
      lat: a.lat + t * (b.lat - a.lat),
      lon: a.lon + t * (b.lon - a.lon),
    });
    const length = meters(a, b);
    if (offset < best.offset) {
      best = { offset, at: start + t * length };
    }
    start += length;
  }
  return best;
}

const shapes = new Map<string, Array<Point & { order: number }>>();
const wanted = new Set(scheduled.map(({ trip }) => trip.shape_id!));
for (const row of table("shapes")) {
  if (!wanted.has(row.shape_id!)) {
    continue;
  }
  const list = shapes.get(row.shape_id!) ?? [];
  list.push({
    lat: Number(row.shape_pt_lat),
    lon: Number(row.shape_pt_lon),
    order: Number(row.shape_pt_sequence),
  });
  shapes.set(row.shape_id!, list);
}
for (const list of shapes.values()) {
  list.sort((a, b) => a.order - b.order);
}

const parents = new Map(
  [...stops.values()]
    .filter((row) => row.location_type === "1")
    .map((row) => [row.stop_name!, row])
);
const stations: Row[] = [];
let largestOffset = 0;
for (const line of LINES) {
  // One full-length run from the origin end for each branch.
  for (const branch of line === "Red" ? BRANCHES : [""]) {
    const run = scheduled
      .filter(
        (item) =>
          item.trip.route_id === line &&
          item.branch === branch &&
          item.list[0]!.name === ORIGINS[line]
      )
      .sort((a, b) => b.list.length - a.list.length)[0]!;
    const shape = shapes.get(run.trip.shape_id!)!;
    let first = 0;
    let previous = -1;
    run.list.forEach(({ name }, index) => {
      const stop = parents.get(name)!;
      const point = {
        lat: Number(stop.stop_lat),
        lon: Number(stop.stop_lon),
      };
      const { at, offset } = along(shape, point);
      if (index === 0) {
        first = at;
      }
      if (at <= previous) {
        throw new Error(`${line} ${name} is out of order`);
      }
      previous = at;
      largestOffset = Math.max(largestOffset, offset);
      const branchOnly =
        line === "Red" &&
        index > run.list.findIndex((call) => call.name === "JFK/UMass");
      // The trunk is shared, so the first branch already listed it.
      if (branch === BRANCHES[1] && !branchOnly) {
        return;
      }
      stations.push({
        line,
        branch: branchOnly ? branch : "",
        station: name,
        order: index + 1,
        km: round((at - first) / 1000, 3),
        lat: point.lat,
        lon: point.lon,
      });
    });
  }
}

// Each station's place on one shared axis: the Red Line to Ashmont, then its
// Braintree branch, then Blue from Wonderland and Orange from Oak Grove. Every
// station is one step from the next, and so is every panel.
const placed = (line: string, branch?: string) =>
  stations.filter(
    (row) =>
      row.line === line &&
      (branch === undefined || (row.branch === "Braintree") === (branch !== ""))
  );
const axis = [
  ...placed("Red", ""),
  ...placed("Red", "Braintree"),
  ...placed("Blue").reverse(),
  ...placed("Orange"),
];
const position = new Map<string, number>();
axis.forEach((row, index) => {
  row.position = index;
  position.set(`${row.line}|${row.station}`, index);
});
// --- Observed train stops from LAMP. ----------------------------------------

type Event = {
  trip_id: string;
  route_id: string;
  branch_route_id: string | null;
  direction: string;
  stop_id: string;
  stop_sequence: number;
  stop_timestamp: bigint | null;
  move_timestamp: bigint | null;
};
// hyparquet is a dependency of the library package, so resolve it from there.
const library = createRequire(
  path.join(root, "packages/explorEDA/package.json")
);
const load = (file: string) => import(pathToFileURL(file).href);
const { asyncBufferFromFile, parquetReadObjects } = await load(
  path.join(path.dirname(library.resolve("hyparquet")), "node.js")
);
const { compressors } = await load(library.resolve("hyparquet-compressors"));
const parquet = await cachedDownload(LAMP_URL, path.join(cacheDir, "lamp"));
const events: Event[] = (
  await parquetReadObjects({
    file: await asyncBufferFromFile(parquet),
    compressors,
  })
).filter((row: Event) => LINES.includes(row.route_id));

/** Epoch seconds of the service day's midnight in Boston. */
const noon = Date.parse(`${OBSERVED_DATE}T12:00:00Z`);
const offsetHours =
  Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hourCycle: "h23",
      hour: "numeric",
    }).format(noon)
  ) - 12;
const midnight =
  Date.parse(`${OBSERVED_DATE}T00:00:00Z`) / 1000 - offsetHours * 3600;

/** The longest run of calls, in stop order, whose times keep increasing. */
function inOrder<T extends { time: number }>(calls: T[]) {
  const runs: T[][] = [];
  for (const call of calls) {
    const before = runs
      .filter((run) => run.at(-1)!.time < call.time)
      .sort((a, b) => b.length - a.length)[0];
    runs.push([...(before ?? []), call]);
  }
  return runs.sort((a, b) => b.length - a.length)[0] ?? [];
}

const dropped = {
  noObservedArrival: 0,
  outOfTimeOrder: 0,
  tripsUnderTwoStops: 0,
  stopsOfThoseTrips: 0,
  tripsBeforeServiceStart: 0,
  stopsOfEarlyTrips: 0,
};
let checked = 0;
let monotonic = 0;
let firstByDeparture = 0;
let firstByArrival = 0;
const observed = [...Map.groupBy(events, (row) => row.trip_id).values()]
  .map((rows) => {
    rows.sort((a, b) => a.stop_sequence - b.stop_sequence);
    // A trip's first arrival includes its layover, so the first stop takes its
    // departure: the next stop's move time. Later stops take their arrival.
    const departure = rows[1]?.move_timestamp ?? null;
    const timed = rows.flatMap((row, index) => {
      const departs = index === 0 && departure !== null;
      const stamp = departs ? departure : row.stop_timestamp;
      return stamp === null
        ? []
        : [
            {
              name: station(row.stop_id).stop_name!,
              time: Number(stamp) - midnight,
              departs,
            },
          ];
    });
    dropped.noObservedArrival += rows.length - timed.length;
    const list = inOrder(timed);
    if (timed.length > 1) {
      checked++;
      if (list.length === timed.length) {
        monotonic++;
      }
    }
    dropped.outOfTimeOrder += timed.length - list.length;
    const branches = new Set(rows.flatMap((row) => row.branch_route_id ?? []));
    if (branches.size > 1) {
      throw new Error(`${rows[0]!.trip_id} has two branches`);
    }
    const [branchRoute] = branches;
    const branch =
      branchRoute === "Red-A"
        ? "Ashmont"
        : branchRoute === "Red-B"
          ? "Braintree"
          : "";
    return { row: rows[0]!, branch, list };
  })
  .filter(({ list }) => {
    if (list.length < 2) {
      dropped.tripsUnderTwoStops++;
      dropped.stopsOfThoseTrips += list.length;
      return false;
    }
    if (list[0]!.time < SERVICE_START) {
      dropped.tripsBeforeServiceStart++;
      dropped.stopsOfEarlyTrips += list.length;
      return false;
    }
    return true;
  })
  .sort(
    (a, b) =>
      a.list[0]!.time - b.list[0]!.time ||
      a.row.trip_id.localeCompare(b.row.trip_id)
  );

/** Seconds after service-day midnight as a local date and time without a zone. */
const clockTime = (seconds: number) =>
  new Date(
    Date.parse(`${OBSERVED_DATE}T00:00:00Z`) + Math.round(seconds) * 1000
  )
    .toISOString()
    .slice(0, 19)
    .replace("T", " ");

const trainStops: Row[] = observed.flatMap(({ row, branch, list }, index) =>
  list.map((call, order) => {
    const at = position.get(`${row.route_id}|${call.name}`);
    if (at === undefined) {
      throw new Error(`${row.route_id} has no station ${call.name}`);
    }
    if (order === 0) {
      if (call.departs) {
        firstByDeparture++;
      } else {
        firstByArrival++;
      }
    }
    return {
      trip: `t${String(index + 1).padStart(4, "0")}`,
      line: row.route_id,
      branch,
      direction: row.direction,
      station: call.name,
      stop_order: order + 1,
      hours: round(call.time / 3600, 4),
      time: clockTime(call.time),
      position: at,
    };
  })
);

// --- Audits, tables, and manifest. ------------------------------------------

const count = (line: string, key = "trip") =>
  new Set(trainStops.filter((row) => row.line === line).map((row) => row[key]))
    .size;
const hours = trainStops.map((row) => Number(row.hours));
const audit = {
  lampRows: events.length,
  trips: observed.length,
  tripsPerLine: Object.fromEntries(LINES.map((line) => [line, count(line)])),
  stationsPerLine: Object.fromEntries(
    LINES.map((line) => [line, count(line, "station")])
  ),
  lineKm: Object.fromEntries(
    LINES.map((line) => [
      line,
      Math.max(
        ...stations.filter((r) => r.line === line).map((r) => Number(r.km))
      ),
    ])
  ),
  dropped,
  firstStopsTimedByDeparture: firstByDeparture,
  firstStopsTimedByArrival: firstByArrival,
  shareOfTripsMonotonicAsRecorded: round(monotonic / checked, 4),
  firstHours: Math.min(...hours),
  lastHours: Math.max(...hours),
  largestStationToShapeMeters: round(largestOffset, 1),
};

const files = [
  writeCsv(
    path.join(outDir, "train-stops.csv"),
    Object.keys(trainStops[0]!),
    trainStops
  ),
  writeCsv(
    path.join(outDir, "stations.csv"),
    Object.keys(stations[0]!),
    stations
  ),
];
// Each run of track once, for a map: the Braintree branch starts at the fork.
const fork = stations.find((row) => row.station === "JFK/UMass")!;
const track = [
  [
    "Red to Ashmont",
    stations.filter((r) => r.line === "Red" && r.branch !== "Braintree"),
  ],
  [
    "Red to Braintree",
    [fork, ...stations.filter((r) => r.branch === "Braintree")],
  ],
  ["Orange", stations.filter((r) => r.line === "Orange")],
  ["Blue", stations.filter((r) => r.line === "Blue")],
] as const;
files.push(
  writeCsv(
    path.join(outDir, "track.csv"),
    ["run", "order", "line", "station", "lat", "lon"],
    track.flatMap(([run, rows]) =>
      rows.map(({ line, station, lat, lon }, index) => ({
        run,
        order: index + 1,
        line,
        station,
        lat,
        lon,
      }))
    )
  )
);
const retrieved = (file: string) =>
  statSync(file).mtime.toISOString().slice(0, 10);
const manifest = {
  dataset: `Observed MBTA Red, Orange, and Blue line train stops, ${OBSERVED_DATE}`,
  sources: [
    {
      name: "MBTA LAMP subway on-time performance",
      use: "train-stops.csv",
      url: LAMP_URL,
      page: LAMP_PAGE,
      retrieved: retrieved(parquet),
      sha256: sha256(parquet),
      license:
        'The page says the data is "publicly available for any and all to use"; MassDOT Developers License Agreement.',
      licenseUrl: LICENSE_URL,
      credit: "Massachusetts Bay Transportation Authority and MassDOT.",
    },
    {
      name: "MBTA GTFS",
      use: "station names, order, distance, and coordinates",
      version: feed.feed_version,
      url: FEED_URL,
      retrieved: retrieved(archive),
      sha256: sha256(archive),
      license: "MassDOT Developers License Agreement",
      licenseUrl: LICENSE_URL,
      credit: "Massachusetts Bay Transportation Authority and MassDOT.",
    },
  ],
  preparation: [
    "Routes Red, Orange, and Blue; Mattapan is excluded. Trips with at least 2 observed stops, first seen at or after 05:00.",
    "hours: decimal hours after service-day midnight in America/New_York, so it can pass 24. Nothing is filled from the schedule.",
    "time: the same moment as a local date and time with no zone. track: each run of track once, with the Braintree branch from the fork at JFK/UMass.",
    "A trip's first stop is timed by its departure, the next stop's observed move_timestamp (its own stop_timestamp if that is missing), because its arrival includes the layover.",
    "Every other stop is timed by its arrival, stop_timestamp (first stopped status, or LAMP's last arrival prediction when there is none). A stop without one is dropped: its move_timestamp is the departure from the previous stop.",
    "A stop whose time breaks the trip's stop order is left out, keeping the longest increasing run.",
    "trip: LAMP trip_id, including added trips, renumbered in order of first time. stop_order: position among the trip's kept stops. branch: from branch_route_id; blank for Red trips never seen south of JFK/UMass.",
    "stations: order and km from Alewife, Oak Grove, or Bowdoin. Both Red branches continue the count after JFK/UMass.",
    "position: station count on one shared axis that lays the panels side by side: Alewife to Ashmont, North Quincy to Braintree, Wonderland to Bowdoin, Oak Grove to Forest Hills.",
    "km: distance along the trip shape from shapes.txt (summed segment lengths, each station projected to its nearest point); shape_dist_traveled is empty.",
  ],
  files,
  audit,
};
writeFileSync(
  path.join(outDir, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`
);
console.log(JSON.stringify({ files, audit }, null, 2));
