/*
 * FILE: src/simulation/SimulationCoordinator.js
 * PURPOSE: Runs the simulation clock. Each tick advances the ambulance and fleet, then publishes
 *          telemetry every tick, road users every 2nd tick and junction state every 5th tick.
 *          Owns the per-junction officer status and all emergency/speed/GPS/reset commands.
 * CONNECTS TO: src/simulation/AmbulanceEngine.js and TrafficFleetEngine.js (injected);
 *              src/domain/corridorData.js (JUNCTIONS). The publisher is injected and is the only I/O path.
 */
import { JUNCTIONS } from '../domain/corridorData.js';

/** Publish road users on every Nth tick. */
const ROAD_USER_EVERY_N_TICKS = 2;
/** Publish junction state on every Nth tick. */
const JUNCTION_EVERY_N_TICKS = 5;

/**
 * Fresh officer status for a junction that has not been cleared.
 * @returns {{ officer_status: string, cleared_by: string | null }} Initial status.
 */
const pendingStatus = () => ({ officer_status: 'PENDING', cleared_by: null });

/**
 * Drives the simulation clock and publishes every output through the injected publisher.
 */
export class SimulationCoordinator {
  /**
   * @param {object} options
   * @param {{ publishTelemetry: Function, publishRoadUsers: Function, publishJunctions: Function }} options.publisher
   *   Output sink. Every method returns a Promise.
   * @param {{ advance: Function, snapshot: Function, setEmergency: Function, setSpeed: Function,
   *           setGpsOverride: Function, reset: Function, controls: Function }} options.ambulance
   *   An AmbulanceEngine.
   * @param {{ advance: Function, snapshot: Function, reset: Function, counts: Function }} options.fleet
   *   A TrafficFleetEngine.
   * @param {number} [options.intervalMs=1000] Tick period in milliseconds.
   */
  constructor({ publisher, ambulance, fleet, intervalMs = 1000 }) {
    this.publisher = publisher;
    this.ambulance = ambulance;
    this.fleet = fleet;
    this.intervalMs = intervalMs;
    this.tickCount = 0;
    this.timer = null;
    this.junctionStatus = new Map();
    this.resetJunctionStatus();
  }

  /**
   * Publishes the junction batch once, then starts the periodic tick. Calling it while running is a no-op.
   * @returns {Promise<void>} Resolves after the initial junction publish.
   */
  async start() {
    if (this.timer) return;
    await this.publisher.publishJunctions(this.junctionEvents());
    // Re-check after the await: a concurrent start() may have set the timer meanwhile.
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => console.error('[simulator] tick failed:', err.message));
    }, this.intervalMs);
  }

  /** Stops the periodic tick. Safe to call when not running. */
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * One simulation step: advance the models, then publish on the cadence described in the file header.
   * @returns {Promise<void>} Resolves when all due publishes have completed.
   */
  async tick() {
    this.tickCount += 1;
    const seconds = this.intervalMs / 1000;
    this.ambulance.advance(seconds);
    this.fleet.advance(seconds);
    const ts = new Date().toISOString();
    await this.publisher.publishTelemetry(this.ambulance.snapshot());
    if (this.tickCount % ROAD_USER_EVERY_N_TICKS === 0) {
      await this.publisher.publishRoadUsers(this.fleet.snapshot(ts));
    }
    if (this.tickCount % JUNCTION_EVERY_N_TICKS === 0) {
      await this.publisher.publishJunctions(this.junctionEvents());
    }
  }

  /**
   * Sets the emergency flag and publishes telemetry straight away so the change is not delayed by a tick.
   * @param {boolean} active Emergency flag.
   * @returns {Promise<void>}
   */
  async setEmergency(active) {
    this.ambulance.setEmergency(active);
    await this.publisher.publishTelemetry(this.ambulance.snapshot());
  }

  /**
   * Sets the speed command. Nothing is published; the next tick carries the change.
   * @param {number} kmh Requested speed in km/h.
   */
  setSpeed(kmh) {
    this.ambulance.setSpeed(kmh);
  }

  /**
   * Replaces the ambulance position with a GPS fix. Nothing is published; the next tick carries it.
   * @param {object} body Validated GPS body (see AmbulanceEngine.setGpsOverride).
   */
  setGpsOverride(body) {
    this.ambulance.setGpsOverride(body);
  }

  /**
   * Resets the ambulance, fleet and junction officer status, then publishes all three outputs now.
   * @returns {Promise<void>}
   */
  async reset() {
    this.ambulance.reset();
    this.fleet.reset();
    this.resetJunctionStatus();
    const ts = new Date().toISOString();
    await this.publisher.publishTelemetry(this.ambulance.snapshot());
    await this.publisher.publishRoadUsers(this.fleet.snapshot(ts));
    await this.publisher.publishJunctions(this.junctionEvents());
  }

  /**
   * Whether the id names one of the known junctions.
   * @param {string} junctionId Junction id, e.g. 'JNC-02'.
   * @returns {boolean}
   */
  hasJunction(junctionId) {
    return this.junctionStatus.has(junctionId);
  }

  /**
   * Marks a junction as LANE_CLEARED by an officer and publishes that junction's event.
   * @param {string} junctionId Junction id.
   * @param {string} [clearedBy] Officer identifier; stored as null when omitted.
   * @returns {Promise<object | null>} The published junction event, or null for an unknown junction.
   */
  async clearJunction(junctionId, clearedBy) {
    if (!this.hasJunction(junctionId)) return null;
    const status = this.junctionStatus.get(junctionId);
    status.officer_status = 'LANE_CLEARED';
    status.cleared_by = clearedBy ?? null;
    const event = this.junctionEvents().find((e) => e.junction_id === junctionId);
    await this.publisher.publishJunctions([event]);
    return event;
  }

  /**
   * Health summary for the /health endpoint. Combines control state with fleet counts.
   * @returns {object} Status object including a fresh ambulance snapshot.
   */
  health() {
    const controls = this.ambulance.controls();
    const counts = this.fleet.counts();
    return {
      status: 'ok',
      totalRoadUsers: counts.total,
      inCorridorCount: counts.inCorridor,
      offRouteCount: counts.offRoute,
      emergency_active: controls.emergencyActive,
      paused: controls.paused,
      speed_kmh: controls.speedKmh,
      ambulance: this.ambulance.snapshot(),
    };
  }

  /**
   * JunctionState for all junctions in JUNCTIONS order, using the current officer status.
   * @returns {object[]} Array of junction events, each stamped with the current time.
   */
  junctionEvents() {
    const timestamp = new Date().toISOString();
    return JUNCTIONS.map((j) => {
      const status = this.junctionStatus.get(j.junction_id);
      return {
        junction_id: j.junction_id,
        junction_name: j.junction_name,
        latitude: j.position[0],
        longitude: j.position[1],
        approach_arm: j.approach_arm,
        congestion_level: j.congestion_level,
        officer_status: status.officer_status,
        cleared_by: status.cleared_by,
        timestamp,
      };
    });
  }

  /** Sets every junction back to PENDING with no officer recorded. */
  resetJunctionStatus() {
    this.junctionStatus = new Map(JUNCTIONS.map((j) => [j.junction_id, pendingStatus()]));
  }
}
