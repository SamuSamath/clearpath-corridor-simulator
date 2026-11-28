import 'dotenv/config';

/**
 * FILE: src/index.js
 * PURPOSE: Composition root. Wires config, Kafka publisher, simulation engines and control API, then runs until signalled.
 * CONNECTS TO: src/config/env.js, src/messaging/KafkaTelemetryPublisher.js, src/simulation/* (coordinator and engines), src/api/ControlHttpServer.js
 */
import { loadConfig } from './config/env.js';
import { KafkaTelemetryPublisher } from './messaging/KafkaTelemetryPublisher.js';
import { SimulationCoordinator } from './simulation/SimulationCoordinator.js';
import { AmbulanceEngine } from './simulation/AmbulanceEngine.js';
import { TrafficFleetEngine } from './simulation/TrafficFleetEngine.js';
import { createControlApp } from './api/ControlHttpServer.js';

/**
 * Registers SIGINT and SIGTERM handlers that stop the simulation, close the API and
 * disconnect Kafka. Repeated signals during shutdown are ignored.
 * @param {{ coordinator: { stop: Function }, server: { close: Function }, publisher: { disconnect: Function } }} parts
 */
function installShutdown({ coordinator, server, publisher }) {
  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[simulator] ${signal} received, shutting down`);
    try {
      await coordinator.stop();
      server.close();
      await publisher.disconnect();
    } catch (err) {
      console.error('[simulator] shutdown failed:', err.message);
      process.exit(1);
    }
    console.log('[simulator] stopped');
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

/**
 * Starts the simulator: connects Kafka, starts the tick loop and opens the control API.
 * @returns {Promise<void>}
 */
async function main() {
  const config = loadConfig();

  const publisher = new KafkaTelemetryPublisher({ config });
  await publisher.connect();

  const coordinator = new SimulationCoordinator({
    publisher,
    ambulance: new AmbulanceEngine(),
    fleet: new TrafficFleetEngine(),
    intervalMs: config.tickIntervalMs,
  });
  await coordinator.start();

  const server = createControlApp(coordinator).listen(config.port, () => {
    console.log(`[simulator] control API listening on :${config.port}`);
  });

  installShutdown({ coordinator, server, publisher });
}

main().catch((err) => {
  console.error('[simulator] fatal:', err.message);
  process.exit(1);
});
