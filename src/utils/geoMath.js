/*
 * FILE: src/utils/geoMath.js
 * PURPOSE: Pure geodesy helpers (haversine, bearing, local ENU offsets, heading projection,
 *          point interpolation) and the Polyline class used for along-route distance math.
 *          Ported from ClearPath/src/lib/geo.ts; numeric behaviour is kept identical.
 * CONNECTS TO: src/domain/corridorData.js (builds ROUTE, JUNCTION_S, CROSS_ROADS from Polyline).
 */

/** Mean Earth radius in metres (same value as geo.ts). */
const R = 6371000;

/** @param {number} d Degrees. @returns {number} Radians. */
const toRad = (d) => (d * Math.PI) / 180;

/** @param {number} r Radians. @returns {number} Degrees. */
const toDeg = (r) => (r * 180) / Math.PI;

/**
 * Great-circle distance between two points.
 * @param {[number, number]} a [lat, lng] in degrees.
 * @param {[number, number]} b [lat, lng] in degrees.
 * @returns {number} Distance in metres.
 */
export function haversineMeters(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * Initial compass bearing from a to b.
 * @param {[number, number]} a [lat, lng] in degrees.
 * @param {[number, number]} b [lat, lng] in degrees.
 * @returns {number} Bearing in degrees, 0..360 (0 = north, clockwise).
 */
export function bearingDeg(a, b) {
  const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]));
  const x =
    Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
    Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Local east/north offset of b relative to a. Equirectangular, which is accurate enough
 * at corridor scale (a few km) and much cheaper than trigonometry per point.
 * @param {[number, number]} a Origin [lat, lng].
 * @param {[number, number]} b Target [lat, lng].
 * @returns {[number, number]} [east, north] in metres.
 */
export function enuOffset(a, b) {
  const east = toRad(b[1] - a[1]) * R * Math.cos(toRad((a[0] + b[0]) / 2));
  const north = toRad(b[0] - a[0]) * R;
  return [east, north];
}

/**
 * Dot product of the heading unit vector with the vector from origin to target.
 * Negative means the target lies behind the heading.
 * @param {[number, number]} origin Reference point [lat, lng].
 * @param {number} headingDeg Compass heading in degrees.
 * @param {[number, number]} target Point [lat, lng] to test.
 * @returns {number} Signed projection in metres.
 */
export function headingDot(origin, headingDeg, target) {
  const [e, n] = enuOffset(origin, target);
  const h = toRad(headingDeg);
  return e * Math.sin(h) + n * Math.cos(h);
}

/**
 * Linear lat/lng interpolation between a and b. t is clamped to [0, 1] so callers can
 * pass overshooting progress values without extrapolating past the endpoints.
 * @param {[number, number]} a Start [lat, lng].
 * @param {[number, number]} b End [lat, lng].
 * @param {number} t Fraction along the straight line.
 * @returns {[number, number]} Interpolated [lat, lng].
 */
export function interpolatePoint(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/**
 * Point `meters` away from `point` along compass bearing `headingDeg`.
 * @param {[number, number]} point Start [lat, lng].
 * @param {number} headingDeg Compass bearing in degrees.
 * @param {number} meters Distance in metres (negative moves backwards).
 * @returns {[number, number]} New [lat, lng].
 */
export function advanceCoordinate(point, headingDeg, meters) {
  const h = toRad(headingDeg);
  const dn = meters * Math.cos(h);
  const de = meters * Math.sin(h);
  return [point[0] + toDeg(dn / R), point[1] + toDeg(de / (R * Math.cos(toRad(point[0]))))];
}

/**
 * Ordered list of lat/lng points with cumulative along-line distances.
 * All distance arguments are metres from the first point and are clamped to [0, length].
 */
export class Polyline {
  /** @param {[number, number][]} pts Ordered [lat, lng] vertices. */
  constructor(pts) {
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + haversineMeters(pts[i - 1], pts[i]));
    this.length = this.cum[this.cum.length - 1];
  }

  /**
   * Index of the leg (1-based vertex index of its end) that contains distance s.
   * @param {number} s Along-line distance in metres.
   * @returns {number} Vertex index i such that cum[i-1] < s <= cum[i] (clamped to the last leg).
   */
  #legAt(s) {
    const c = Math.max(0, Math.min(this.length, s));
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < c) i++;
    return i;
  }

  /**
   * Interpolated point at along-line distance s.
   * @param {number} s Along-line distance in metres (clamped).
   * @returns {[number, number]} [lat, lng].
   */
  pointAt(s) {
    const c = Math.max(0, Math.min(this.length, s));
    const i = this.#legAt(c);
    const a = this.pts[i - 1];
    const b = this.pts[i];
    // `|| 1` guards zero-length legs (duplicate vertices) against division by zero.
    const seg = this.cum[i] - this.cum[i - 1] || 1;
    const t = (c - this.cum[i - 1]) / seg;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  /**
   * Compass bearing of the leg containing distance s.
   * @param {number} s Along-line distance in metres.
   * @returns {number} Bearing in degrees, 0..360.
   */
  headingAt(s) {
    const i = this.#legAt(s);
    return bearingDeg(this.pts[i - 1], this.pts[i]);
  }

  /**
   * Along-line distance of the closest projection of p.
   * @param {[number, number]} p Point [lat, lng].
   * @returns {number} Distance in metres from the first point.
   */
  project(p) {
    return this.locate(p).s;
  }

  /**
   * Closest projection of p onto the polyline.
   * @param {[number, number]} p Point [lat, lng].
   * @returns {{ s: number, offset: number }} s = along-line metres; offset = signed metres
   *   (positive = left of direction of travel, negative = right).
   */
  locate(p) {
    let best = 0;
    let bestOff = 0;
    let bestD = Infinity;
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1];
      const b = this.pts[i];
      const [bx, by] = enuOffset(a, b);
      const [px, py] = enuOffset(a, p);
      // `|| 1` avoids NaN when the leg has zero length.
      const len2 = bx * bx + by * by || 1;
      const t = Math.max(0, Math.min(1, (px * bx + py * by) / len2));
      const dx = px - bx * t;
      const dy = py - by * t;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = this.cum[i - 1] + (this.cum[i] - this.cum[i - 1]) * t;
        const cross = bx * py - by * px; // z of (b x p): > 0 when p is left of a->b
        bestOff = Math.sign(cross) * Math.sqrt(d);
      }
    }
    return { s: best, offset: bestOff };
  }
}
