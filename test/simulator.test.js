/**
 * FILE: test/simulator.test.js
 * PURPOSE: Unit tests for corridor fleet data, the traffic fleet engine, the ambulance engine and
 *          SimulationCoordinator. Uses a fake publisher that records calls (no Kafka).
 * CONNECTS TO: src/domain/corridorData.js, src/simulation/AmbulanceEngine.js,
 *              src/simulation/TrafficFleetEngine.js, src/simulation/SimulationCoordinator.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ROAD_USERS, isCorridorSegment } from '../src/domain/corridorData.js';
import { AmbulanceEngine } from '../src/simulation/AmbulanceEngine.js';
import { TrafficFleetEngine } from '../src/simulation/TrafficFleetEngine.js';
import { SimulationCoordinator } from '../src/simulation/SimulationCoordinator.js';

/** Expected named users, hardcoded from clearpath/src/data/corridorData.ts lines 128-139. */
const NAMED_USERS = [
  ['USR-201', 'SEG-01', 0.62, 8, 'CORRIDOR'],
  ['USR-202', 'SEG-02', 0.25, 0, 'CORRIDOR'],
  ['USR-203', 'SEG-02', 0.5, 0, 'CORRIDOR'],
  ['USR-204', 'SEG-02', 0.82, 0, 'CORRIDOR'],
  ['USR-205', 'SEG-03', 0.3, 12, 'CORRIDOR'],
  ['USR-206', 'SEG-03', 0.72, 0, 'CORRIDOR'],
  ['USR-207', 'SEG-04', 0.35, 10, 'CORRIDOR'],
  ['USR-208', 'SEG-04', 0.7, 6, 'CORRIDOR'],
  ['USR-215', 'CROSS-01', 0.2, 18, 'CROSS'],
  ['USR-216', 'CROSS-02', 0.75, 14, 'CROSS'],
  ['USR-217', 'CROSS-03', 0.15, 20, 'CROSS'],
  ['USR-218', 'CROSS-04', 0.85, 16, 'CROSS'],
];

const CROSS_SEGMENTS = ['CROSS-01', 'CROSS-02', 'CROSS-03', 'CROSS-04'];
const SNAPSHOT_KEYS = [
  'heading_deg',
  'latitude',
  'longitude',
  'segment_id',
  'speed_kmh',
  'timestamp',
  'user_id',
];

/** Fake publisher that records every publish call (no Kafka). */
function createFakePublisher() {
  const rec = {
    telemetry: [],
    roadUsers: [],
    junctions: [],
    publishTelemetry(payload) {
      rec.telemetry.push(payload);
    },
    publishRoadUsers(batch) {
      rec.roadUsers.push(batch);
    },
    publishJunctions(batch) {
      rec.junctions.push(batch);
    },
  };
  return rec;
}

/** Coordinator with a fresh fake publisher, real engines and a 1000 ms interval. */
function createCoordinator() {
  const publisher = createFakePublisher();
  const ambulance = new AmbulanceEngine();
  const fleet = new TrafficFleetEngine();
  const coordinator = new SimulationCoordinator({
    publisher,
    ambulance,
    fleet,
    intervalMs: 1000,
  });
  return { coordinator, publisher, ambulance, fleet };
}

describe('corridor fleet data', () => {
  it('contains 220 unique road users with no vehicle_type or data_online keys', () => {
    assert.equal(ROAD_USERS.length, 220);
    const ids = new Set(ROAD_USERS.map((u) => u.user_id));
    assert.equal(ids.size, 220);
    for (const def of ROAD_USERS) {
      assert.equal('vehicle_type' in def, false, def.user_id);
      assert.equal('data_online' in def, false, def.user_id);
    }
  });

  it('fleet counts() reports 220 total, 145 in corridor and 75 off route', () => {
    const fleet = new TrafficFleetEngine();
    assert.deepEqual(fleet.counts(), { total: 220, inCorridor: 145, offRoute: 75 });
  });

  for (const [id, seg, t, speed, kind] of NAMED_USERS) {
    it(`preserves named user ${id} (${seg}, t ${t}, ${speed} km/h, ${kind})`, () => {
      const def = ROAD_USERS.find((u) => u.user_id === id);
      assert.ok(def, `${id} missing from ROAD_USERS`);
      assert.equal(def.segment_id, seg);
      assert.equal(def.t, t);
      assert.equal(def.speed_kmh, speed);
      assert.equal(def.kind, kind);
    });
  }

  it('every segment_id is a corridor segment or one of CROSS-01..CROSS-04', () => {
    for (const def of ROAD_USERS) {
      const ok = isCorridorSegment(def.segment_id) || CROSS_SEGMENTS.includes(def.segment_id);
      assert.ok(ok, `${def.user_id} has unknown segment ${def.segment_id}`);
    }
  });
});

describe('traffic fleet snapshot', () => {
  it('returns 220 entries with exactly the expected keys and integer heading in [0,360)', () => {
    const snap = new TrafficFleetEngine().snapshot('2026-01-01T00:00:00.000Z');
    assert.equal(snap.length, 220);
    for (const entry of snap) {
      assert.deepEqual(Object.keys(entry).sort(), SNAPSHOT_KEYS);
      assert.ok(Number.isInteger(entry.heading_deg), entry.user_id);
      assert.ok(entry.heading_deg >= 0 && entry.heading_deg < 360, entry.user_id);
    }
  });

  it('stationary users keep their coordinates after advance while moving users change', () => {
    const fleet = new TrafficFleetEngine();
    const before = fleet.snapshot('2026-01-01T00:00:00.000Z');
    fleet.advance(5);
    const after = fleet.snapshot('2026-01-01T00:00:05.000Z');

    let movedCount = 0;
    before.forEach((b, i) => {
      const a = after[i];
      if (b.speed_kmh === 0) {
        assert.equal(a.latitude, b.latitude, `${b.user_id} latitude moved`);
        assert.equal(a.longitude, b.longitude, `${b.user_id} longitude moved`);
      } else if (a.latitude !== b.latitude || a.longitude !== b.longitude) {
        movedCount += 1;
      }
    });
    assert.ok(movedCount > 0, 'no moving user changed position');
  });

  it('reset() restores the initial coordinates exactly after advance', () => {
    const fleet = new TrafficFleetEngine();
    const initial = fleet.snapshot('2026-01-01T00:00:00.000Z');
    fleet.advance(30);
    fleet.reset();
    const restored = fleet.snapshot('2026-01-01T00:00:00.000Z');
    assert.deepEqual(
      restored.map((e) => [e.latitude, e.longitude]),
      initial.map((e) => [e.latitude, e.longitude]),
    );
  });
});

describe('ambulance engine controls and movement', () => {
  it('setSpeed(0) pauses and sets speedKmh to 0', () => {
    const amb = new AmbulanceEngine();
    amb.setSpeed(0);
    const c = amb.controls();
    assert.equal(c.paused, true);
    assert.equal(c.speedKmh, 0);
  });

  it('setSpeed(5) clamps to 20 km/h and resumes', () => {
    const amb = new AmbulanceEngine();
    amb.setSpeed(0);
    amb.setSpeed(5);
    const c = amb.controls();
    assert.equal(c.speedKmh, 20);
    assert.equal(c.paused, false);
  });

  it('setSpeed(999) clamps to 70 km/h', () => {
    const amb = new AmbulanceEngine();
    amb.setSpeed(999);
    assert.equal(amb.controls().speedKmh, 70);
  });

  it('setSpeed(30) after a pause resumes at 30 km/h', () => {
    const amb = new AmbulanceEngine();
    amb.setSpeed(0);
    amb.setSpeed(30);
    const c = amb.controls();
    assert.equal(c.paused, false);
    assert.equal(c.speedKmh, 30);
  });

  it('moves along the route when emergency is active and speed is 42 km/h', async () => {
    const amb = new AmbulanceEngine();
    const start = amb.snapshot();
    amb.setEmergency(true);
    amb.setSpeed(42);
    await amb.advance(10);
    const end = amb.snapshot();
    assert.ok(
      end.latitude !== start.latitude || end.longitude !== start.longitude,
      'ambulance did not move',
    );
  });

  it('does not move when speed is 0 (paused)', async () => {
    const amb = new AmbulanceEngine();
    amb.setEmergency(true);
    amb.setSpeed(0);
    const start = amb.snapshot();
    await amb.advance(10);
    const end = amb.snapshot();
    assert.equal(end.latitude, start.latitude);
    assert.equal(end.longitude, start.longitude);
  });
});

describe('ambulance GPS override', () => {
  const GPS_BODY = {
    latitude: 12.94,
    longitude: 77.63,
    speed_kmh: 30,
    heading_deg: 90,
    source_id: 'BROWSER-GPS',
    accuracy_m: 5,
    timestamp: '2026-01-01T00:00:00Z',
  };

  it('setGpsOverride() replaces lat/lng, heading and speed; extra keys do not throw', () => {
    const amb = new AmbulanceEngine();
    amb.setGpsOverride(GPS_BODY);
    const snap = amb.snapshot();
    assert.equal(snap.latitude, 12.94);
    assert.equal(snap.longitude, 77.63);
    assert.equal(snap.heading_deg, 90);
    assert.equal(snap.speed_kmh, 30);
  });

  it('clearGpsOverride() returns the snapshot to route coordinates', () => {
    const amb = new AmbulanceEngine();
    amb.setGpsOverride(GPS_BODY);
    amb.clearGpsOverride();
    assert.notEqual(amb.snapshot().latitude, 12.94);
  });
});

describe('SimulationCoordinator', () => {
  it('tick() x5 publishes telemetry 5 times, road users twice, junctions once', async () => {
    const { coordinator, publisher } = createCoordinator();
    for (let i = 0; i < 5; i += 1) {
      await coordinator.tick();
    }
    assert.equal(publisher.telemetry.length, 5);
    assert.equal(publisher.roadUsers.length, 2);
    assert.equal(publisher.junctions.length, 1);
    assert.equal(publisher.roadUsers[0].length, 220);
  });

  it('clearJunction(JNC-02) returns LANE_CLEARED and publishes one junction; unknown id returns null', async () => {
    const { coordinator, publisher } = createCoordinator();
    const result = await coordinator.clearJunction('JNC-02', 'OFFICER-7');
    assert.equal(result.officer_status, 'LANE_CLEARED');
    assert.equal(result.cleared_by, 'OFFICER-7');
    assert.equal(publisher.junctions.length, 1);
    assert.equal(publisher.junctions[0].length, 1);

    const missing = await coordinator.clearJunction('JNC-99', 'x');
    assert.equal(missing, null);
    assert.equal(publisher.junctions.length, 1, 'unknown junction must not publish');
  });

  it('reset() after clearing a junction restores PENDING and publishes telemetry, road users and junctions once each', async () => {
    const { coordinator, publisher } = createCoordinator();
    await coordinator.clearJunction('JNC-02', 'OFFICER-7');
    const before = {
      t: publisher.telemetry.length,
      r: publisher.roadUsers.length,
      j: publisher.junctions.length,
    };
    await coordinator.reset();
    assert.equal(publisher.telemetry.length - before.t, 1);
    assert.equal(publisher.roadUsers.length - before.r, 1);
    assert.equal(publisher.junctions.length - before.j, 1);
    const lastJunctions = publisher.junctions[publisher.junctions.length - 1];
    const jnc02 = lastJunctions.find((j) => JSON.stringify(j).includes('JNC-02'));
    assert.ok(jnc02, 'JNC-02 missing from junction batch');
    assert.equal(jnc02.officer_status, 'PENDING');
  });

  it('health() reports status ok, 220 road users, 145 in corridor and 75 off route', () => {
    const { coordinator } = createCoordinator();
    const h = coordinator.health();
    assert.equal(h.status, 'ok');
    assert.equal(h.totalRoadUsers, 220);
    assert.equal(h.inCorridorCount, 145);
    assert.equal(h.offRouteCount, 75);
  });
});
