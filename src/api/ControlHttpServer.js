/**
 * FILE: src/api/ControlHttpServer.js
 * PURPOSE: Express control API for the simulator (health, emergency, speed, reset, junction clear, live GPS).
 * CONNECTS TO: src/index.js (mounts and listens), src/simulation/SimulationCoordinator.js (all state changes go through it)
 */
import cors from 'cors';
import express from 'express';

/**
 * True only for finite JS numbers. Numeric strings are rejected on purpose so
 * clients must send JSON numbers.
 * @param {unknown} value
 * @returns {boolean}
 */
function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Sends a 400 response with a single error message.
 * @param {import('express').Response} res
 * @param {string} message
 * @returns {import('express').Response}
 */
function badRequest(res, message) {
  return res.status(400).json({ error: message });
}

/**
 * Registers health and simulation control routes.
 * @param {import('express').Express} app
 * @param {object} coordinator SimulationCoordinator instance.
 */
function registerSimRoutes(app, coordinator) {
  app.get('/health', (req, res) => {
    res.json(coordinator.health());
  });

  app.post('/api/emergency', async (req, res) => {
    const body = req.body ?? {};
    if (typeof body.active !== 'boolean') return badRequest(res, 'active must be a boolean');
    await coordinator.setEmergency(body.active);
    res.json({ ok: true, emergency_active: body.active });
  });

  app.post('/api/sim/speed', async (req, res) => {
    const body = req.body ?? {};
    if (!isFiniteNumber(body.speed_kmh)) return badRequest(res, 'speed_kmh must be a number');
    await coordinator.setSpeed(body.speed_kmh);
    // Read back from health() so the response reflects the state the coordinator actually holds.
    const { paused, speed_kmh: speedKmh } = coordinator.health();
    res.json({ ok: true, paused, speed_kmh: speedKmh });
  });

  app.post('/api/sim/reset', async (req, res) => {
    await coordinator.reset();
    res.json({ ok: true });
  });
}

/**
 * Registers junction-clear and live GPS override routes.
 * @param {import('express').Express} app
 * @param {object} coordinator SimulationCoordinator instance.
 */
function registerFieldRoutes(app, coordinator) {
  app.post('/api/junction/:junctionId/clear', async (req, res) => {
    const body = req.body ?? {};
    // A null cleared_by is treated as absent, the same as omitting it.
    const clearedBy = body.cleared_by ?? undefined;
    if (clearedBy !== undefined && typeof clearedBy !== 'string') {
      return badRequest(res, 'cleared_by must be a string');
    }
    const event = await coordinator.clearJunction(req.params.junctionId, clearedBy);
    if (!event) return res.status(404).json({ error: 'unknown junction' });
    res.json({ ok: true, junction: event });
  });

  app.post('/api/gps/live', async (req, res) => {
    const body = req.body ?? {};
    if (!isFiniteNumber(body.latitude) || !isFiniteNumber(body.longitude)) {
      return badRequest(res, 'latitude and longitude must be numbers');
    }
    // Extra keys (source_id, accuracy_m, timestamp, ...) are passed through unchanged.
    await coordinator.setGpsOverride(body);
    res.json({ ok: true });
  });
}

/**
 * Maps unhandled errors to generic JSON. The default Express handler would echo stack
 * traces to clients, so the stack is never sent; only the message is logged server-side.
 * @param {Error & { type?: string }} err
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function jsonErrorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return badRequest(res, 'malformed JSON body');
  console.error('[simulator] request failed:', err.message);
  return res.status(500).json({ error: 'internal error' });
}

/**
 * Builds the control API. Does not listen; the caller owns the server lifecycle.
 * @param {object} coordinator SimulationCoordinator instance.
 * @returns {import('express').Express}
 */
export function createControlApp(coordinator) {
  const app = express();
  app.use(cors());
  app.use(express.json());
  registerSimRoutes(app, coordinator);
  registerFieldRoutes(app, coordinator);
  app.use(jsonErrorHandler);
  return app;
}
