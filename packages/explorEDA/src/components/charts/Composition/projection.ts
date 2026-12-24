import {
  geoAlbers,
  geoArea,
  geoEqualEarth,
  geoEquirectangular,
  geoGraticule,
  geoMercator,
  geoOrthographic,
  geoPath,
  geoStereographic,
  type GeoPermissibleObjects,
  type GeoProjection,
} from "d3-geo";
import type { FrameProjection } from "./compositionTypes";
import type { Bounds } from "./resolveComposition";

type Position = [number, number];

/** A frame whose x and y are longitude and latitude. */
export interface GeoFrame {
  /** Where a longitude and latitude land, or undefined when out of view. */
  place: (longitude: number, latitude: number) => Position | undefined;
  /** Lines or one closed ring as SVG path data, cut where the map ends. */
  line: (runs: Position[][]) => string;
  ring: (run: Position[]) => string;
  /** Meridians and parallels every so many degrees. */
  graticule: (step: number) => string;
  /** One parallel (y) or meridian (x), for rules. */
  guide: (axis: "x" | "y", value: number) => string;
}

const PROJECTIONS: Record<FrameProjection["type"], () => GeoProjection> = {
  mercator: geoMercator,
  equirectangular: geoEquirectangular,
  equalEarth: geoEqualEarth,
  albers: geoAlbers,
  stereographic: geoStereographic,
  orthographic: geoOrthographic,
};

/** How far from its center a round projection reaches before it stops making sense. */
const AZIMUTHAL = { stereographic: 160, orthographic: 90 };

const SAMPLES = 24;

/**
 * Fits a projection so the longitude and latitude box of a frame's scales
 * fills the frame. The scales own the view, so it holds still while
 * filtering, and fixed limits on them crop the map.
 */
export function geoFrame(
  settings: FrameProjection,
  longitudes: [number, number],
  latitudes: [number, number],
  frame: Bounds
): GeoFrame {
  const projection = PROJECTIONS[settings.type]();
  const [turn = 0, tilt = 0, roll = 0] = settings.rotate ?? [];
  if (settings.rotate || settings.type !== "albers")
    projection.rotate([turn, tilt, roll]);
  if (settings.type !== "albers") projection.center([0, 0]);
  const bound = (value: number, limit: number) =>
    Math.max(-limit, Math.min(limit, value));
  const box: Position[] = [];
  for (let i = 0; i <= SAMPLES; i += 1)
    for (let j = 0; j <= SAMPLES; j += 1)
      box.push([
        longitudes[0] + ((longitudes[1] - longitudes[0]) * i) / SAMPLES,
        bound(
          latitudes[0] + ((latitudes[1] - latitudes[0]) * j) / SAMPLES,
          // Mercator runs to infinity at the poles.
          settings.type === "mercator" ? 85 : 90
        ),
      ]);
  // The scales set the view; the frame's edge cuts what lies past it.
  if (settings.type === "stereographic" || settings.type === "orthographic")
    projection.clipAngle(AZIMUTHAL[settings.type]);
  projection.scale(100).translate([0, 0]).precision(0.3);
  const limit = projection.clipAngle();
  // A point is in view when its angle from the center is within the limit,
  // read from the cosine because a dense mark asks once per row.
  const toRadians = Math.PI / 180;
  const nearest = limit ? Math.cos(limit * toRadians + 1e-6) : -Infinity;
  const [sinCenter, cosCenter] = [
    Math.sin(-tilt * toRadians),
    Math.cos(-tilt * toRadians),
  ];
  const seen = ([longitude, latitude]: Position) =>
    !limit ||
    sinCenter * Math.sin(latitude * toRadians) +
      cosCenter *
        Math.cos(latitude * toRadians) *
        Math.cos((longitude + turn) * toRadians) >=
      nearest;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of box) {
    const at = seen(point) ? projection(point) : null;
    if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) continue;
    left = Math.min(left, at[0]);
    right = Math.max(right, at[0]);
    top = Math.min(top, at[1]);
    bottom = Math.max(bottom, at[1]);
  }
  const width = right - left;
  const height = bottom - top;
  const fit =
    width > 0 || height > 0
      ? Math.min(
          width > 0 ? frame.width / width : Infinity,
          height > 0 ? frame.height / height : Infinity
        )
      : 1;
  projection
    .scale(100 * fit)
    .translate([
      frame.x + frame.width / 2 - (fit * (left + right)) / 2,
      frame.y + frame.height / 2 - (fit * (top + bottom)) / 2,
    ])
    .clipExtent([
      [frame.x - 2, frame.y - 2],
      [frame.x + frame.width + 2, frame.y + frame.height + 2],
    ]);
  const path = geoPath(projection).digits(2);
  const draw = (shape: GeoPermissibleObjects) => path(shape) ?? "";
  return {
    place: (longitude, latitude) => {
      const point: Position = [longitude, latitude];
      const at = seen(point) ? projection(point) : null;
      return at && Number.isFinite(at[0]) && Number.isFinite(at[1])
        ? [at[0], at[1]]
        : undefined;
    },
    line: (runs) => draw({ type: "MultiLineString", coordinates: runs }),
    ring: (run) => {
      const ring = [...run];
      const [first, last] = [ring[0]!, ring[ring.length - 1]!];
      if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first);
      const shape = { type: "Polygon" as const, coordinates: [ring] };
      // A ring wound the other way would mean the rest of the globe.
      if (geoArea(shape) > 2 * Math.PI) ring.reverse();
      return draw(shape);
    },
    graticule: (step) =>
      draw(
        geoGraticule()
          .step([step, step])
          .extentMinor([
            [-180, -90 + step],
            [180 + 1e-6, 90 - step + 1e-6],
          ])
          .extentMajor([
            [-180, -90],
            [180 + 1e-6, 90 + 1e-6],
          ])()
      ),
    guide: (axis, value) => {
      const steps = Array.from({ length: 121 }, (_, index) => index / 120);
      return draw({
        type: "LineString",
        coordinates: steps.map((share) =>
          axis === "y"
            ? [-180 + 360 * share, value]
            : [value, -90 + 180 * share]
        ),
      });
    },
  };
}
