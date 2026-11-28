# clearpath-corridor-simulator: Architecture

Service-level view. For the whole system (dual-plane design, Condense exposure matrix, topic contract, alert algorithms) see [ClearPath ARCHITECTURE.md](https://github.com/SamuSamath/ClearPath/blob/main/ARCHITECTURE.md).

> **Synthetic sandbox only.** Simulated vehicles and signals. Never controls real vehicles.

## Role

Condense **Input Connector**. It is the only producer of ambulance and road-user state, and it owns all simulation control state. It exposes an HTTP control API on `PORT` (default 8080) that the gateway proxies to.

## Components

```mermaid
flowchart LR
  API[ControlHttpServer - Express] --> COORD[SimulationCoordinator]
  COORD --> AMB[AmbulanceEngine]
  COORD --> FLEET[TrafficFleetEngine - 220 users]
  COORD --> PUB[KafkaTelemetryPublisher]
  PUB --> K[(Condense Kafka)]
```

| Module | Responsibility |
|---|---|
| `src/config/env.js` | validates environment; errors name variables only |
| `src/domain/corridorData.js` | route, junctions, 220 road-user definitions |
| `src/simulation/AmbulanceEngine.js` | ambulance motion, pause (speed 0), speed clamp 20 to 70 km/h, GPS override |
| `src/simulation/TrafficFleetEngine.js` | road-user motion; stationary users stay put |
| `src/simulation/SimulationCoordinator.js` | tick cadence and publish decisions, through an injected publisher |
| `src/messaging/KafkaTelemetryPublisher.js` | kafkajs producer, retries 15, legacy partitioner, no consumer |
| `src/api/ControlHttpServer.js` | control API |

## Tick cadence

One tick per `TICK_INTERVAL_MS` (default 1000 ms).

| Output | Every tick | Every 2nd tick | Every 5th tick | Immediate |
|---|---|---|---|---|
| `ambulance-telemetry` | yes | | | on emergency toggle |
| `road-users-state` | | yes (220 in one batch) | | on reset |
| `junction-state` | | | yes | on lane clear and reset |

## Topics produced

| Topic | Key | Payload |
|---|---|---|
| `<TEAM_PREFIX>.ambulance-telemetry` | `ambulance_id` | `AmbulanceTelemetry` |
| `<TEAM_PREFIX>.road-users-state` | `user_id` | `RoadUserState` |
| `<TEAM_PREFIX>.junction-state` | `junction_id` | `JunctionState` |

## HTTP control API

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | counts, emergency, pause, speed, ambulance snapshot |
| POST | `/api/emergency` | `{ active: boolean }`; publishes telemetry immediately |
| POST | `/api/sim/speed` | `{ speed_kmh }`; `0` pauses; `>0` resumes, clamped to 20 to 70 |
| POST | `/api/sim/reset` | resets ambulance, fleet, junctions, GPS override; publishes all three topics |
| POST | `/api/junction/:junctionId/clear` | optional `{ cleared_by }`; 404 for unknown junction |
| POST | `/api/gps/live` | `{ latitude, longitude, ... }`; overrides position until reset |

## Condense settings

| Setting | Value |
|---|---|
| Role | Input Connector |
| Expose HTTP(s) | ON (the gateway calls this API) |
| Expose TCP | OFF |
| PORT | 8080 |
| Environment variable names | `KAFKA_BROKER`, `KAFKA_SASL_MECHANISM`, `KAFKA_SSL`, `KAFKA_SSL_REJECT_UNAUTHORIZED`, `KAFKA_USERNAME`, `KAFKA_PASSWORD`, `TEAM_PREFIX`, `PORT`, `TICK_INTERVAL_MS` |

Expose settings are per the team deployment specification and are not verified in the Condense console.

## Limitations

- The fleet is fixed at 220 users. Synthetic users are not configurable at runtime.
- Route geometry is shared with the frontend. Changes in one must be made in both.
- A `SEGMENT_RANGE` gap of about 242.6 m between SEG-01 and SEG-02 is kept for parity with the frontend.
