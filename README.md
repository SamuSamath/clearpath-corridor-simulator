# ClearPath Corridor Simulator (Condense Input Connector)

Architecture: see [ARCHITECTURE.md](./ARCHITECTURE.md) (service level) and the [system architecture](https://github.com/SamuSamath/ClearPath/blob/main/ARCHITECTURE.md) (dual-plane design, Condense deployment matrix, topic contract).

```mermaid
flowchart LR
  SIM[Simulator - Input Connector] --> K[(Kafka topics)] --> RT[Router - Transform] --> K
  K --> GW[Gateway - Output Connector] --> UI[ClearPath UI on Vercel]
  UI -->|REST control| GW --> SIM
```

Phase 1 of the ClearPath pipeline. This service is a **Condense input connector**: it generates synthetic ambulance and traffic telemetry for corridor `BLR-CORRIDOR-01` (Koramangala to Indiranagar, 4 segments, 4 signalised junctions) and publishes it to Kafka topics on the team's Condense cluster. Downstream, `clearpath-corridor-router` (Transform) and `clearpath-ws-gateway` (WebSocket and REST) consume these topics. Both are built and documented in their own repositories.

## Scope and disclaimers

- **Synthetic sandbox data only.** All vehicles, positions and signals are simulated. The service never controls real vehicles and never touches live infrastructure. This follows the Configure 2026 rule "Stay in a Sandbox".
- **AI-assisted scaffolding.** The code was drafted with AI assistance (Devin) and reviewed by the team. Behaviour is verified by the included test suite only; there is no live broker test in this repository.
- **License:** MIT. See `LICENSE`.

## Architecture

```
src/
  config/env.js                      validates environment variables (names only in errors)
  utils/geoMath.js                   pure geodesy: haversine, bearing, Polyline
  domain/corridorData.js             route, junctions, 220 road-user definitions
  simulation/AmbulanceEngine.js      ambulance kinematics, pause/clamp, GPS override
  simulation/TrafficFleetEngine.js   220 road-user kinematics and reset
  simulation/SimulationCoordinator.js facade: tick cadence, junction state, publishing via an injected publisher
  messaging/KafkaTelemetryPublisher.js  kafkajs SASL/SSL producer (retries: 15), no consumer
  api/ControlHttpServer.js           Express control API (health, emergency, speed, reset, junction clear, GPS)
  index.js                           composition root, graceful shutdown
```

The coordinator depends only on an injected publisher, so the simulation can be tested without Kafka.

## Kafka topics

Topic names use the team prefix: `<TEAM_PREFIX>.<topic>`.

| Topic | Cadence | Key | Payload |
|---|---|---|---|
| `ambulance-telemetry` | every 1 s, plus immediately on emergency toggle | `ambulance_id` | one `AmbulanceTelemetry` |
| `road-users-state` | every 2 s (one batched send of all 220) and on reset | `user_id` | 220 `RoadUserState` |
| `junction-state` | start-up, every 5 s, and immediately on clear or reset | `junction_id` | 4 `JunctionState` (or 1 on clear) |

Payload shapes:

- `AmbulanceTelemetry`: `event_id, ambulance_id, route_id, latitude, longitude, speed_kmh, heading_deg, emergency_active, current_segment_id, upcoming_junctions[], timestamp`
- `RoadUserState`: `user_id, latitude, longitude, speed_kmh, heading_deg, segment_id, timestamp`. `segment_id` is `SEG-01..SEG-04` for in-corridor users and `CROSS-01..CROSS-04` for off-route users.
- `JunctionState`: `junction_id, junction_name, latitude, longitude, approach_arm, congestion_level, officer_status, cleared_by, timestamp`. `officer_status` is `PENDING` or `LANE_CLEARED`. `cleared_by` is `null` until an officer clears the lane.

Fleet: 220 road users = 145 in-corridor + 75 off-route. The 12 named users (`USR-201..208`, `USR-215..218`) are preserved from the team brief. The other 208 are generated deterministically with the IDs `USR-209..214` and `USR-219..420`.

## HTTP control API

| Method | Path | Body | Result |
|---|---|---|---|
| GET | `/health` | | counts, emergency, pause, speed, ambulance snapshot |
| POST | `/api/emergency` | `{ active: boolean }` | toggles emergency; publishes telemetry immediately |
| POST | `/api/sim/speed` | `{ speed_kmh: number }` | `0` pauses; `> 0` resumes and clamps to 20 to 70 km/h |
| POST | `/api/sim/reset` | `{}` | resets ambulance, fleet, junctions and GPS override; publishes all three topics |
| POST | `/api/junction/:junctionId/clear` | optional `{ cleared_by?: string }` | sets `LANE_CLEARED`; publishes that junction; 404 if unknown |
| POST | `/api/gps/live` | `{ latitude, longitude, speed_kmh?, heading_deg?, ... }` | overrides ambulance position until reset; extra keys are accepted |

## Configuration

Copy `.env.example` to `.env` and fill in the Condense values. Never commit `.env`.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `KAFKA_BROKER` | yes | | comma-separated list |
| `KAFKA_SASL_MECHANISM` | no | `scram-sha-256` | `scram-sha-256` or `scram-sha-512` |
| `KAFKA_USERNAME` | yes | | |
| `KAFKA_PASSWORD` | yes | | |
| `TEAM_PREFIX` | yes | | topic prefix |
| `PORT` | no | `8080` | control API port |
| `TICK_INTERVAL_MS` | no | `1000` | tick length; the 2 s and 5 s cadences are tick multiples |

## Run

```bash
npm install
npm test          # node --test: fleet, pause/clamp, GPS override, cadence, HTTP API
npm start         # needs a populated .env with real Condense credentials
```

