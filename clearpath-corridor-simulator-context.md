# clearpath-corridor-simulator: context

**Role:** Condense input connector for ClearPath (Phase 1). Publishes synthetic ambulance, road-user and junction telemetry to Kafka. Consumed later by `clearpath-corridor-router` and `clearpath-ws-gateway` (not built yet).

**Entry:** `src/index.js` (`node src/index.js`).

**Contract source:** frontend types in `C:\Caasdi\ClearPath\src\types\clearpath.ts` and corridor data in `C:\Caasdi\ClearPath\src\data\corridorData.ts`. Keep these in sync when either changes.

**Topics:** `<TEAM_PREFIX>.ambulance-telemetry`, `.road-users-state`, `.junction-state`.

**HTTP:** `/health`, `/api/emergency`, `/api/sim/speed`, `/api/sim/reset`, `/api/junction/:id/clear`, `/api/gps/live` (see README).

**Fleet:** 220 road users (145 in-corridor, 75 off-route). Named IDs USR-201..208 and USR-215..218 preserved; generated IDs USR-209..214 and USR-219..420 (USR-215..218 are reserved for named users).

**Invariants:**
- Coordinator depends only on an injected publisher; no kafkajs or express imports outside `messaging/` and `api/`.
- Error messages name env variables, never values.
- Tests: `npm test`. No live Kafka test exists.

**Not verified:** Docker build, live Condense broker connectivity.
