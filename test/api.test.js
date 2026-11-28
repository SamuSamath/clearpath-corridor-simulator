/**
 * FILE: test/api.test.js
 * PURPOSE: HTTP tests for the control API built by createControlApp(). Runs the real
 *          SimulationCoordinator with real engines and a fake publisher (no Kafka).
 * CONNECTS TO: src/api/ControlHttpServer.js, src/simulation/SimulationCoordinator.js,
 *              src/simulation/AmbulanceEngine.js, src/simulation/TrafficFleetEngine.js
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createControlApp } from '../src/api/ControlHttpServer.js';
import { SimulationCoordinator } from '../src/simulation/SimulationCoordinator.js';
import { AmbulanceEngine } from '../src/simulation/AmbulanceEngine.js';
import { TrafficFleetEngine } from '../src/simulation/TrafficFleetEngine.js';

let server;
let baseUrl;
let coordinator;
let publisher;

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

/**
 * Sends a JSON request to the running app.
 * @param {string} method
 * @param {string} path
 * @param {object} [body] Sent as JSON when provided.
 * @returns {Promise<{status: number, body: any}>}
 */
async function call(method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(async () => {
  publisher = createFakePublisher();
  coordinator = new SimulationCoordinator({
    publisher,
    ambulance: new AmbulanceEngine(),
    fleet: new TrafficFleetEngine(),
    intervalMs: 1000,
  });
  const app = createControlApp(coordinator);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('GET /health', () => {
  it('returns 200 with 220 road users, 145 in corridor and 75 off route', async () => {
    const res = await call('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.totalRoadUsers, 220);
    assert.equal(res.body.inCorridorCount, 145);
    assert.equal(res.body.offRouteCount, 75);
  });
});

describe('POST /api/sim/speed', () => {
  it('speed 0 pauses the ambulance and /health reflects paused true', async () => {
    const res = await call('POST', '/api/sim/speed', { speed_kmh: 0 });
    assert.equal(res.status, 200);
    assert.equal(res.body.paused, true);
    const health = await call('GET', '/health');
    assert.equal(health.body.paused, true);
  });

  it('speed 15 resumes clamped to 20 and speed 90 clamps to 70', async () => {
    await call('POST', '/api/sim/speed', { speed_kmh: 0 });
    const low = await call('POST', '/api/sim/speed', { speed_kmh: 15 });
    assert.equal(low.status, 200);
    assert.equal((await call('GET', '/health')).body.speed_kmh, 20);

    const high = await call('POST', '/api/sim/speed', { speed_kmh: 90 });
    assert.equal(high.status, 200);
    assert.equal((await call('GET', '/health')).body.speed_kmh, 70);
  });

  it('non-numeric speed_kmh returns 400', async () => {
    const res = await call('POST', '/api/sim/speed', { speed_kmh: 'fast' });
    assert.equal(res.status, 400);
  });
});

describe('POST /api/emergency', () => {
  it('active true returns 200 with emergency_active true', async () => {
    const res = await call('POST', '/api/emergency', { active: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.emergency_active, true);
  });

  it('non-boolean active returns 400', async () => {
    const res = await call('POST', '/api/emergency', { active: 'yes' });
    assert.equal(res.status, 400);
  });
});

describe('POST /api/gps/live', () => {
  it('valid fix returns ok and the next telemetry publish carries the GPS coordinates', async () => {
    const res = await call('POST', '/api/gps/live', {
      latitude: 12.94,
      longitude: 77.63,
      source_id: 'BROWSER-GPS',
      accuracy_m: 5,
      timestamp: '2026-01-01T00:00:00Z',
      speed_kmh: 20,
      heading_deg: 45,
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);

    await coordinator.tick();
    const last = publisher.telemetry[publisher.telemetry.length - 1];
    assert.equal(last.latitude, 12.94);
    assert.equal(last.longitude, 77.63);
  });

  it('non-numeric latitude returns 400', async () => {
    const res = await call('POST', '/api/gps/live', { latitude: 'x' });
    assert.equal(res.status, 400);
  });
});

describe('POST /api/junction/:id/clear', () => {
  it('JNC-02 with cleared_by returns LANE_CLEARED and the cleared_by value', async () => {
    const res = await call('POST', '/api/junction/JNC-02/clear', { cleared_by: 'OFFICER-7' });
    assert.equal(res.status, 200);
    assert.equal(res.body.junction.officer_status, 'LANE_CLEARED');
    assert.equal(res.body.junction.cleared_by, 'OFFICER-7');
  });

  it('unknown junction JNC-99 returns 404', async () => {
    const res = await call('POST', '/api/junction/JNC-99/clear', { cleared_by: 'x' });
    assert.equal(res.status, 404);
  });

  it('JNC-03 with no request body returns 200', async () => {
    const res = await call('POST', '/api/junction/JNC-03/clear');
    assert.equal(res.status, 200);
  });
});

describe('POST /api/sim/reset', () => {
  it('returns ok and publishes telemetry, road users and junctions from the reset', async () => {
    const before = {
      t: publisher.telemetry.length,
      r: publisher.roadUsers.length,
      j: publisher.junctions.length,
    };
    const res = await call('POST', '/api/sim/reset');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(publisher.telemetry.length - before.t, 1);
    assert.equal(publisher.roadUsers.length - before.r, 1);
    assert.equal(publisher.junctions.length - before.j, 1);
  });
});
