# clearpath-corridor-simulator: Architecture

Service-level view. For the whole system (dual-plane design, Condense exposure matrix, topic contract, alert algorithms) see [ClearPath ARCHITECTURE.md](https://github.com/SamuSamath/ClearPath/blob/main/ARCHITECTURE.md).

> **Synthetic sandbox only.** Simulated vehicles and signals. Never controls real vehicles.

## Condense pipeline

This repository (highlighted) is the Input Connector. Full schemas, the matrix and the algorithms are in the [system architecture](https://github.com/SamuSamath/ClearPath/blob/main/ARCHITECTURE.md).

```mermaid
flowchart TB
  subgraph EDGE["Frontend Edge (Vercel)"]
    UI_DASH["Control Room Dashboard<br/>Live Map • 220 Fleet • Junction Console"]
    UI_MOBILE["Mobile SMS Deep Links<br/>/live/:segment • /junction/:id"]
  end
  subgraph CONDENSE["Condense Streaming Platform (Docker Containers • PORT=8080)"]
    GW["clearpath-ws-gateway<br/>Output Connector • Expose HTTP(s): ON<br/>SnapshotCache RAM • 50ms WS Micro-Batcher"]
    KAFKA[("Condense Apache Kafka (SASL_PLAINTEXT)<br/>no-name_.ambulance-telemetry<br/>no-name_.road-users-state<br/>no-name_.junction-state<br/>no-name_.routed-alerts")]
    ROUTER["clearpath-corridor-router<br/>Custom Transform • Expose HTTP(s): OFF<br/>SEG-* Filter • Heading Dot-Product • 1x SMS Dedup"]
    SIM["clearpath-corridor-simulator<br/>Input Connector • Expose HTTP(s): ON<br/>BLR-CORRIDOR-01 • 220 Vehicles • 4 Junctions"]
  end
  UI_DASH & UI_MOBILE <-->|"WSS Real-Time Frames<br/>(INITIAL_SNAPSHOT, TELEMETRY_TICK, ROUTED_ALERT)"| GW
  UI_DASH & UI_MOBILE -.->|"HTTPS Operator Commands<br/>(POST /api/emergency, /speed, /clear, /gps/live, /reset)"| GW
  GW -.->|"Internal HTTPS BFF Proxy (SIMULATOR_URL)<br/>Human-Triggered Control Plane Only"| SIM
  SIM -->|"Produces 3 Telemetry Topics"| KAFKA
  KAFKA -->|"Consumes 3 Topics"| ROUTER
  ROUTER -->|"Produces Filtered Alerts"| KAFKA
  KAFKA -->|"Consumes All 4 Topics"| GW
  classDef client fill:#e0f2fe,stroke:#0284c7,stroke-width:2px,color:#0f172a
  classDef connector fill:#e0e7ff,stroke:#4f46e5,stroke-width:2px,color:#0f172a
  classDef transform fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#0f172a
  classDef kafka fill:#dcfce7,stroke:#16a34a,stroke-width:2px,color:#0f172a
  classDef activeService stroke:#1d4ed8,stroke-width:4px
  class UI_DASH,UI_MOBILE client
  class GW,SIM connector
  class ROUTER transform
  class KAFKA kafka
  class SIM activeService
```

```mermaid
flowchart LR
  subgraph S1["Stage 1: Input Connector"]
    SIM["clearpath-corridor-simulator<br/>Role: Input Connector<br/>Expose HTTP(s): ON (:8080) • Expose TCP: OFF<br/>Emitters: 1000ms Ambulance • 2000ms 220-Fleet Batch • 5000ms + Instant Clear"]
  end
  subgraph S2["Stage 2: ACL-Prefixed Kafka Topics (no-name_.*)"]
    T1["no-name_.ambulance-telemetry<br/>Key: ambulance_id • 1000ms"]
    T2["no-name_.road-users-state<br/>Key: user_id • 2000ms (145 SEG + 75 CROSS)"]
    T3["no-name_.junction-state<br/>Key: junction_id • 5000ms + Interrupt"]
    T4["no-name_.routed-alerts<br/>Key: recipient_id • Event-Driven"]
  end
  subgraph S3["Stage 3: Custom Transform"]
    RT["clearpath-corridor-router<br/>Role: Custom Transform<br/>Expose HTTP(s): OFF • Expose TCP: OFF<br/>Group: no-name_router-group<br/>Drop 75 CROSS-* -> Haversine and Heading >= 0 -> 1x SMS Set Dedup -> CLEARED Gate"]
  end
  subgraph S4["Stage 4: Output Connector"]
    GW["clearpath-ws-gateway<br/>Role: Output Connector<br/>Expose HTTP(s): ON (:8080) • Expose TCP: OFF<br/>Group: no-name_ws-gateway-group<br/>SnapshotCache hydration • 50ms ROAD_USERS_TICK coalescing<br/>SIMULATOR_URL human-command proxy"]
  end
  SIM --> T1 & T2 & T3
  T1 & T2 & T3 --> RT
  RT --> T4
  T1 & T2 & T3 & T4 --> GW
  GW -.->|"Human-triggered commands"| SIM
  classDef connector fill:#e0e7ff,stroke:#4f46e5,stroke-width:2px,color:#0f172a
  classDef transform fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#0f172a
  classDef kafka fill:#dcfce7,stroke:#16a34a,stroke-width:2px,color:#0f172a
  classDef activeService stroke:#1d4ed8,stroke-width:4px
  class SIM,GW connector
  class RT transform
  class T1,T2,T3,T4 kafka
  class SIM activeService
```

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
