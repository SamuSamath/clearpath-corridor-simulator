/*
 * FILE: src/domain/corridorData.js
 * PURPOSE: Static BLR-CORRIDOR-01 geometry (4 segments, 4 junctions, 4 cross roads) and the
 *          deterministic 220-user road-user roster. Ported from ClearPath/src/data/corridorData.ts;
 *          the 12 named users are verbatim, the other 208 are generated with a fixed seed.
 * CONNECTS TO: src/utils/geoMath.js (Polyline); consumed by the simulator feed in src/.
 */
import { Polyline } from '../utils/geoMath.js';

/** Route identifier for the Koramangala -> Indiranagar corridor. */
export const ROUTE_ID = 'BLR-CORRIDOR-01';

/** Ambulance vehicle identifier used by the telemetry feed. */
export const AMBULANCE_ID = 'AMB-101';

/** Corridor segments in route order. Waypoints are [lat, lng]; each segment ends at its junction. */
export const SEGMENTS = [
  { segment_id: 'SEG-01', junction_id: 'JNC-01', waypoints: [[12.9332, 77.6228], [12.9342, 77.6248], [12.9352, 77.6268]] },
  { segment_id: 'SEG-02', junction_id: 'JNC-02', waypoints: [[12.9371, 77.6279], [12.939, 77.629], [12.941, 77.6301]] },
  { segment_id: 'SEG-03', junction_id: 'JNC-03', waypoints: [[12.9475, 77.6328], [12.954, 77.6355], [12.9606, 77.6382]] },
  { segment_id: 'SEG-04', junction_id: 'JNC-04', waypoints: [[12.9668, 77.6391], [12.973, 77.64], [12.9784, 77.6408]] },
];

/**
 * Signalised junctions. approach_arm values are carried over from the source file, whose
 * comment flags them as unconfirmed guesses; treat them as provisional until the brief is re-checked.
 */
export const JUNCTIONS = [
  {
    junction_id: 'JNC-01',
    junction_name: 'Sony World Signal',
    approach_arm: 'SOUTH_WEST_TO_NORTH_EAST',
    congestion_level: 'MODERATE',
    position: [12.9352, 77.6268],
    segment_id: 'SEG-01',
    cross_segment_id: 'CROSS-01',
    cross_road_coords: [[12.937, 77.6242], [12.9334, 77.6294]],
  },
  {
    junction_id: 'JNC-02',
    junction_name: 'Ejipura Main Signal',
    approach_arm: 'SOUTH_TO_NORTH',
    congestion_level: 'HIGH',
    position: [12.941, 77.6301],
    segment_id: 'SEG-02',
    cross_segment_id: 'CROSS-02',
    cross_road_coords: [[12.9422, 77.6272], [12.9398, 77.633]],
  },
  {
    junction_id: 'JNC-03',
    junction_name: 'Domlur Signal & Flyover Ramp',
    approach_arm: 'SOUTH_TO_NORTH',
    congestion_level: 'HIGH',
    position: [12.9606, 77.6382],
    segment_id: 'SEG-03',
    cross_segment_id: 'CROSS-03',
    cross_road_coords: [[12.9614, 77.6345], [12.9598, 77.6419]],
  },
  {
    junction_id: 'JNC-04',
    junction_name: '100ft Rd & CMH Rd Junction',
    approach_arm: 'SOUTH_TO_NORTH',
    congestion_level: 'MODERATE',
    position: [12.9784, 77.6408],
    segment_id: 'SEG-04',
    cross_segment_id: 'CROSS-04',
    cross_road_coords: [[12.9788, 77.6372], [12.978, 77.6444]],
  },
];

/** Full corridor as one polyline; segment i occupies vertices 3i..3i+2. */
export const ROUTE = new Polyline(SEGMENTS.flatMap((s) => s.waypoints));

/** Along-route metres where each segment starts (its first waypoint). */
const SEGMENT_START = Object.fromEntries(SEGMENTS.map((s, i) => [s.segment_id, ROUTE.cum[i * 3]]));

/** Along-route [start, end] metres of each corridor segment; segments are contiguous. */
export const SEGMENT_RANGE = Object.fromEntries(
  SEGMENTS.map((s, i) => [s.segment_id, [ROUTE.cum[i * 3], ROUTE.cum[i * 3 + 2]]]),
);

/** Along-route metres of each junction, found by projecting its position onto ROUTE. */
export const JUNCTION_S = Object.fromEntries(JUNCTIONS.map((j) => [j.junction_id, ROUTE.project(j.position)]));

/** Cross-road polylines keyed by cross segment id (CROSS-01..CROSS-04). */
export const CROSS_ROADS = Object.fromEntries(
  JUNCTIONS.map((j) => [j.cross_segment_id, new Polyline(j.cross_road_coords)]),
);

/** Junction lookup by junction_id. */
export const JUNCTION_BY_ID = Object.fromEntries(JUNCTIONS.map((j) => [j.junction_id, j]));

/**
 * Returns the corridor segment id that contains along-route distance s.
 * Distances before the first segment map to SEG-01.
 * @param {number} s Along-route distance in metres.
 * @returns {string} Segment id, e.g. 'SEG-02'.
 */
export function segmentAt(s) {
  let id = SEGMENTS[0].segment_id;
  for (const seg of SEGMENTS) if (s >= SEGMENT_START[seg.segment_id]) id = seg.segment_id;
  return id;
}

/**
 * True when segmentId names one of the corridor segments (SEG-01..SEG-04).
 * @param {string | undefined} segmentId Segment id to test.
 * @returns {boolean}
 */
export function isCorridorSegment(segmentId) {
  return Object.hasOwn(SEGMENT_RANGE, segmentId);
}

// ---- Road users ----

/**
 * @typedef {Object} RoadUserDef
 * @property {string} user_id Unique id, e.g. 'USR-201'.
 * @property {'CORRIDOR' | 'CROSS'} kind CORRIDOR = on a SEG-xx; CROSS = off-route on a CROSS-xx.
 * @property {string} segment_id SEG-01..04 or CROSS-01..04.
 * @property {number} t Fraction 0..1 along the segment (corridor) or cross road.
 * @property {number} speed_kmh Current speed; 0 = stationary.
 */

/** The 12 hand-placed users from the brief, copied verbatim (same order as the source). */
const NAMED_USERS = [
  { user_id: 'USR-201', kind: 'CORRIDOR', segment_id: 'SEG-01', t: 0.62, speed_kmh: 8 },
  { user_id: 'USR-202', kind: 'CORRIDOR', segment_id: 'SEG-02', t: 0.25, speed_kmh: 0 },
  { user_id: 'USR-203', kind: 'CORRIDOR', segment_id: 'SEG-02', t: 0.5, speed_kmh: 0 },
  { user_id: 'USR-204', kind: 'CORRIDOR', segment_id: 'SEG-02', t: 0.82, speed_kmh: 0 },
  { user_id: 'USR-205', kind: 'CORRIDOR', segment_id: 'SEG-03', t: 0.3, speed_kmh: 12 },
  { user_id: 'USR-206', kind: 'CORRIDOR', segment_id: 'SEG-03', t: 0.72, speed_kmh: 0 },
  { user_id: 'USR-207', kind: 'CORRIDOR', segment_id: 'SEG-04', t: 0.35, speed_kmh: 10 },
  { user_id: 'USR-208', kind: 'CORRIDOR', segment_id: 'SEG-04', t: 0.7, speed_kmh: 6 },
  { user_id: 'USR-215', kind: 'CROSS', segment_id: 'CROSS-01', t: 0.2, speed_kmh: 18 },
  { user_id: 'USR-216', kind: 'CROSS', segment_id: 'CROSS-02', t: 0.75, speed_kmh: 14 },
  { user_id: 'USR-217', kind: 'CROSS', segment_id: 'CROSS-03', t: 0.15, speed_kmh: 20 },
  { user_id: 'USR-218', kind: 'CROSS', segment_id: 'CROSS-04', t: 0.85, speed_kmh: 16 },
];

/** Fixed seed so the generated roster is identical on every run (no Math.random, no Date). */
const PRNG_SEED = 0x2c1e5a7;
const GENERATED_TOTAL = 208;
const GENERATED_CROSS = 71; // 137 corridor + 71 cross = 208
const CORRIDOR_SEGMENT_IDS = ['SEG-01', 'SEG-02', 'SEG-03', 'SEG-04'];
const CROSS_SEGMENT_IDS = ['CROSS-01', 'CROSS-02', 'CROSS-03', 'CROSS-04'];
/** Segments whose queue sits ahead of a junction at the segment end (JNC-02, JNC-03). */
const QUEUED_SEGMENTS = new Set(['SEG-02', 'SEG-03']);

/**
 * mulberry32: small, fast, deterministic PRNG. Returns floats in [0, 1).
 * @param {number} seed 32-bit seed.
 * @returns {() => number} Next-value function.
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {number} x @returns {number} x rounded to one decimal place. */
const round1 = (x) => Math.round(x * 10) / 10;

/**
 * IDs for generated users: USR-209..214 then USR-219..420 (USR-201..208 and USR-215..218 are named).
 * @returns {string[]} 208 ids in order.
 */
function generatedUserIds() {
  const ids = [];
  for (let n = 209; n <= 214; n++) ids.push(`USR-${n}`);
  for (let n = 219; n <= 420; n++) ids.push(`USR-${n}`);
  return ids;
}

/**
 * Builds one corridor user. Queued users on SEG-02/03 are stopped at t in [0.6, 0.95];
 * everyone else moves at 8..25 km/h anywhere on the segment.
 * @param {string} userId User id.
 * @param {string} segmentId SEG-01..SEG-04.
 * @param {() => number} rng Seeded PRNG.
 * @returns {RoadUserDef} Corridor user.
 */
function buildCorridorUser(userId, segmentId, rng) {
  if (QUEUED_SEGMENTS.has(segmentId) && rng() < 0.5) {
    return { user_id: userId, kind: 'CORRIDOR', segment_id: segmentId, t: 0.6 + rng() * 0.35, speed_kmh: 0 };
  }
  const t = rng();
  return { user_id: userId, kind: 'CORRIDOR', segment_id: segmentId, t, speed_kmh: round1(8 + rng() * 17) };
}

/**
 * Builds the 208 generated users. Kinds are interleaved by a floor-ratio rule so exactly
 * 71 are CROSS, and segments rotate round-robin so the load is spread evenly.
 * @returns {RoadUserDef[]} Generated users in ID order.
 */
function buildGeneratedUsers() {
  const rng = mulberry32(PRNG_SEED);
  const ids = generatedUserIds();
  let corridorIdx = 0;
  let crossIdx = 0;
  return ids.map((userId, k) => {
    const isCross =
      Math.floor(((k + 1) * GENERATED_CROSS) / GENERATED_TOTAL) >
      Math.floor((k * GENERATED_CROSS) / GENERATED_TOTAL);
    if (isCross) {
      const segmentId = CROSS_SEGMENT_IDS[crossIdx % 4];
      crossIdx++;
      return { user_id: userId, kind: 'CROSS', segment_id: segmentId, t: rng(), speed_kmh: round1(rng() * 28) };
    }
    const segmentId = CORRIDOR_SEGMENT_IDS[corridorIdx % 4];
    corridorIdx++;
    return buildCorridorUser(userId, segmentId, rng);
  });
}

/** Full road-user roster: 12 named users followed by 208 generated users (220 total). */
export const ROAD_USERS = [...NAMED_USERS, ...buildGeneratedUsers()];

/** Road-user lookup by user_id. */
export const ROAD_USER_BY_ID = Object.fromEntries(ROAD_USERS.map((u) => [u.user_id, u]));
