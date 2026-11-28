/*
 * FILE: src/simulation/AmbulanceEngine.js
 * PURPOSE: Kinematic state of the ambulance on ROUTE_ID: along-route progress, speed clamp,
 *          pause, emergency flag and optional GPS override. Produces AmbulanceTelemetry snapshots.
 * CONNECTS TO: src/domain/corridorData.js (ROUTE, JUNCTIONS, JUNCTION_S, segmentAt, ids);
 *              src/simulation/SimulationCoordinator.js (drives advance() and snapshot()).
 */
import { randomUUID } from 'node:crypto';
import {
  AMBULANCE_ID,
  JUNCTIONS,
  JUNCTION_S,
  ROUTE,
  ROUTE_ID,
  segmentAt,
} from '../domain/corridorData.js';

/** Speed the ambulance starts at and returns to on reset (km/h). */
const DEFAULT_SPEED_KMH = 42;
/** Lower bound of a non-zero speed command (km/h). */
const MIN_SPEED_KMH = 20;
/** Upper bound of a non-zero speed command (km/h). */
const MAX_SPEED_KMH = 70;
/** Junctions this many metres or less ahead of the ambulance are treated as already passed. */
const UPCOMING_MARGIN_M = 1;

/**
 * Clamps a number into [lo, hi].
 * @param {number} v Value to clamp.
 * @param {number} lo Lower bound.
 * @param {number} hi Upper bound.
 * @returns {number} Clamped value.
 */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Rounds a coordinate to 6 decimal places (about 0.1 m).
 * @param {number} x Coordinate in degrees.
 * @returns {number} Rounded coordinate.
 */
const round6 = (x) => Number(x.toFixed(6));

/**
 * Simulated ambulance moving along ROUTE. Progress only advances while an emergency is active,
 * the ambulance is not paused and no GPS override is supplied.
 */
export class AmbulanceEngine {
  /** Creates an ambulance at the start of the route in its default state. */
  constructor() {
    this.s = 0;
    this.speedKmh = DEFAULT_SPEED_KMH;
    this.paused = false;
    this.emergencyActive = false;
    this.gpsOverride = null;
  }

  /**
   * Sets whether the emergency (lights and siren) is active.
   * @param {boolean} active Emergency flag.
   */
  setEmergency(active) {
    this.emergencyActive = Boolean(active);
  }

  /**
   * Sets the speed command. Zero pauses the ambulance; any other value unpauses it and is clamped.
   * @param {number} kmh Requested speed in km/h.
   */
  setSpeed(kmh) {
    if (kmh === 0) {
      this.paused = true;
      this.speedKmh = 0;
      return;
    }
    this.paused = false;
    this.speedKmh = clamp(kmh, MIN_SPEED_KMH, MAX_SPEED_KMH);
  }

  /**
   * Replaces the position with an external GPS fix. Extra body keys are ignored on purpose so
   * that transport metadata (source_id, accuracy_m, timestamp) never reaches the engine state.
   * @param {{ latitude: number, longitude: number, speed_kmh?: number, heading_deg?: number }} body Validated fix.
   */
  setGpsOverride(body) {
    this.gpsOverride = {
      latitude: body.latitude,
      longitude: body.longitude,
      speedKmh: body.speed_kmh ?? 0,
      headingDeg: body.heading_deg ?? null,
    };
  }

  /** Drops the GPS override so route simulation resumes from the current progress. */
  clearGpsOverride() {
    this.gpsOverride = null;
  }

  /**
   * Moves the ambulance forward along the route. Frozen while paused, inactive or overridden.
   * @param {number} seconds Elapsed simulated time in seconds.
   */
  advance(seconds) {
    if (!this.emergencyActive || this.paused || this.gpsOverride !== null) return;
    if (this.s >= ROUTE.length) return;
    this.s = Math.min(ROUTE.length, this.s + (this.speedKmh / 3.6) * seconds);
  }

  /**
   * Plain snapshot of the control state, used by the health endpoint.
   * @returns {{ emergencyActive: boolean, paused: boolean, speedKmh: number }} Control state.
   */
  controls() {
    return { emergencyActive: this.emergencyActive, paused: this.paused, speedKmh: this.speedKmh };
  }

  /** Restores the default state: start of route, default speed, no pause, no emergency, no override. */
  reset() {
    this.s = 0;
    this.speedKmh = DEFAULT_SPEED_KMH;
    this.paused = false;
    this.emergencyActive = false;
    this.gpsOverride = null;
  }

  /**
   * Builds an AmbulanceTelemetry event for the current state.
   * @returns {object} Telemetry payload with a fresh event_id and ISO timestamp.
   */
  snapshot() {
    const pos = this.gpsOverride ? this.#overridePosition() : this.#routePosition();
    return {
      event_id: randomUUID(),
      ambulance_id: AMBULANCE_ID,
      route_id: ROUTE_ID,
      latitude: round6(pos.latitude),
      longitude: round6(pos.longitude),
      speed_kmh: pos.speedKmh,
      heading_deg: pos.headingDeg,
      emergency_active: this.emergencyActive,
      current_segment_id: pos.segmentId,
      upcoming_junctions: this.#upcomingJunctions(pos.sUsed),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Position derived from the internal route progress s (no GPS override).
   * @returns {{ latitude: number, longitude: number, speedKmh: number, headingDeg: number, segmentId: string, sUsed: number }}
   */
  #routePosition() {
    const [latitude, longitude] = ROUTE.pointAt(this.s);
    const moving = this.emergencyActive && !this.paused;
    return {
      latitude,
      longitude,
      speedKmh: moving ? this.speedKmh : 0,
      headingDeg: Math.round(ROUTE.headingAt(this.s)) % 360,
      segmentId: segmentAt(this.s),
      sUsed: this.s,
    };
  }

  /**
   * Position taken from the GPS override, projected onto ROUTE for segment and junction lookup.
   * @returns {{ latitude: number, longitude: number, speedKmh: number, headingDeg: number, segmentId: string, sUsed: number }}
   */
  #overridePosition() {
    const { latitude, longitude, speedKmh, headingDeg } = this.gpsOverride;
    const sProj = ROUTE.project([latitude, longitude]);
    return {
      latitude,
      longitude,
      speedKmh,
      // The caller's heading wins; the route bearing at the projected point is the fallback.
      headingDeg: headingDeg ?? Math.round(ROUTE.headingAt(sProj)) % 360,
      segmentId: segmentAt(sProj),
      sUsed: sProj,
    };
  }

  /**
   * Junction ids still ahead of the ambulance, in JUNCTIONS order.
   * @param {number} sUsed Along-route metres of the ambulance (route or projected).
   * @returns {string[]} Upcoming junction ids.
   */
  #upcomingJunctions(sUsed) {
    return JUNCTIONS.filter((j) => JUNCTION_S[j.junction_id] > sUsed + UPCOMING_MARGIN_M).map(
      (j) => j.junction_id,
    );
  }
}
