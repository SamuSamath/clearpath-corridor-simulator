/*
 * FILE: src/simulation/TrafficFleetEngine.js
 * PURPOSE: Moves the road-user fleet (corridor users looping inside their segment, cross-road users
 *          bouncing along their cross road) and emits RoadUserState snapshots in roster order.
 * CONNECTS TO: src/domain/corridorData.js (ROAD_USERS, ROUTE, SEGMENT_RANGE, CROSS_ROADS);
 *              src/simulation/SimulationCoordinator.js (drives advance(), snapshot(), counts()).
 */
import { CROSS_ROADS, ROAD_USERS, ROUTE, SEGMENT_RANGE } from '../domain/corridorData.js';

/** Metres per second for a speed given in km/h. */
const KMH_TO_MPS = 1 / 3.6;
/** Decimal places kept for latitude and longitude. */
const COORD_DECIMALS = 6;
/** Decimal places kept for speed. */
const SPEED_DECIMALS = 1;

/**
 * Rounds a number to a fixed number of decimal places, returned as a number.
 * @param {number} x Value to round.
 * @param {number} decimals Decimal places.
 * @returns {number} Rounded value.
 */
const roundTo = (x, decimals) => Number(x.toFixed(decimals));

/**
 * Builds the mutable simulation record for one road-user definition.
 * Corridor users start at fraction t of their segment; cross users at fraction t of their cross road.
 * @param {object} def RoadUserDef from corridorData.
 * @returns {object} Record with position, direction and the geometry it moves along.
 */
function buildRecord(def) {
  const base = { user_id: def.user_id, kind: def.kind, segment_id: def.segment_id, speedKmh: def.speed_kmh, dir: 1 };
  if (def.kind === 'CORRIDOR') {
    const range = SEGMENT_RANGE[def.segment_id];
    if (!range) throw new Error(`Unknown corridor segment for ${def.user_id}: ${def.segment_id}`);
    const [segStart, segEnd] = range;
    const initialPos = segStart + (segEnd - segStart) * def.t;
    return { ...base, segStart, segEnd, cross: null, pos: initialPos, initialPos };
  }
  const cross = CROSS_ROADS[def.segment_id];
  if (!cross) throw new Error(`Unknown cross road for ${def.user_id}: ${def.segment_id}`);
  const initialPos = cross.length * def.t;
  return { ...base, segStart: 0, segEnd: cross.length, cross, pos: initialPos, initialPos };
}

/**
 * Advances a corridor user by one step, looping back to its segment start past the segment end.
 * Looping keeps each vehicle on its brief-assigned segment.
 * @param {object} r Record to advance (mutated).
 * @param {number} metres Distance to travel in metres.
 */
function advanceCorridor(r, metres) {
  r.pos += metres;
  if (r.pos >= r.segEnd) r.pos = r.segStart;
}

/**
 * Advances a cross-road user by one step, bouncing at both ends of its cross road.
 * @param {object} r Record to advance (mutated).
 * @param {number} metres Distance to travel in metres.
 */
function advanceCross(r, metres) {
  r.pos += r.dir * metres;
  if (r.pos >= r.segEnd) {
    r.pos = r.segEnd;
    r.dir = -1;
  }
  if (r.pos <= 0) {
    r.pos = 0;
    r.dir = 1;
  }
}

/**
 * Point and compass heading of a record at its current position.
 * Cross users face the opposite way while travelling backwards along their road.
 * @param {object} r Record to locate.
 * @returns {{ point: [number, number], heading: number }} Position and raw heading in degrees.
 */
function locate(r) {
  if (!r.cross) return { point: ROUTE.pointAt(r.pos), heading: ROUTE.headingAt(r.pos) };
  const reverse = r.dir === -1 ? 180 : 0;
  return { point: r.cross.pointAt(r.pos), heading: (r.cross.headingAt(r.pos) + reverse) % 360 };
}

/**
 * Simulated road-user fleet. Each record is advanced independently; snapshot() is a read-only view.
 */
export class TrafficFleetEngine {
  /**
   * @param {object[]} [defs=ROAD_USERS] Road-user definitions to simulate.
   */
  constructor(defs = ROAD_USERS) {
    this.defs = defs;
    this.records = defs.map(buildRecord);
  }

  /**
   * Moves every vehicle forward by its own speed over the given time. Zero-speed vehicles stay put.
   * @param {number} seconds Elapsed simulated time in seconds.
   */
  advance(seconds) {
    for (const r of this.records) {
      const metres = r.speedKmh * KMH_TO_MPS * seconds;
      if (r.cross) advanceCross(r, metres);
      else advanceCorridor(r, metres);
    }
  }

  /** Restores every vehicle to its initial position and heading, as at construction. */
  reset() {
    for (const r of this.records) {
      r.pos = r.initialPos;
      r.dir = 1;
    }
  }

  /**
   * RoadUserState for every vehicle, in roster order.
   * @param {string} timestampIso ISO-8601 timestamp applied to every entry.
   * @returns {object[]} Array of { user_id, latitude, longitude, speed_kmh, heading_deg, segment_id, timestamp }.
   */
  snapshot(timestampIso) {
    return this.records.map((r) => {
      const { point, heading } = locate(r);
      return {
        user_id: r.user_id,
        latitude: roundTo(point[0], COORD_DECIMALS),
        longitude: roundTo(point[1], COORD_DECIMALS),
        speed_kmh: roundTo(r.speedKmh, SPEED_DECIMALS),
        heading_deg: normaliseHeading(heading),
        segment_id: r.segment_id,
        timestamp: timestampIso,
      };
    });
  }

  /**
   * Fleet size breakdown by kind, computed from the definitions.
   * @returns {{ total: number, inCorridor: number, offRoute: number }} Integer counts.
   */
  counts() {
    const total = this.defs.length;
    const inCorridor = this.defs.filter((d) => d.kind === 'CORRIDOR').length;
    return { total, inCorridor, offRoute: total - inCorridor };
  }
}

/**
 * Rounds a heading and wraps it into [0, 360). Rounding can produce 360, which must become 0.
 * @param {number} deg Heading in degrees, any value.
 * @returns {number} Integer heading in [0, 360).
 */
function normaliseHeading(deg) {
  return ((Math.round(deg) % 360) + 360) % 360;
}
