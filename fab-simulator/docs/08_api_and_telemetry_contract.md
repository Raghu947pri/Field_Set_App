# 08 · API and Telemetry Contract (schema v1)

Every client (the bundled web client, the planned Unreal Engine 5 client, notebooks and BI tools)
talks to the simulation through this contract. The OpenAPI description is generated live at
`/docs` and `/openapi.json`. TypeScript mirrors of the payloads are in `web/src/types.ts`.

## 1. Conventions

* **Units:** SI. Simulation time `sim_time` is in seconds since the scenario epoch, and `datetime` is
  ISO 8601 UTC.
* **Coordinates:** plan metres, x = east, y = north, z = up, origin at the south-west corner of the
  site. Client conversions:
  three.js `(x − cx, z, −(y − cy))`; UE5 `(x·100, −y·100, z·100)` cm.
* **Versioning:** `v` in every telemetry message is the schema version (`fabsim.TELEMETRY_SCHEMA_VERSION`).
  Additive fields are allowed within a version; renames and removals bump it.
* **Provenance:** parameter objects are `{value, unit, provenance, source?, note?}`.

## 2. REST endpoints (`/api/v1`)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness, simulation time |
| GET | `/meta` | Version, scenario, modes, dispatch rules, provenance legend and counts |
| GET | `/layout` | Campus, zones (with aisles), tool placements, stockers, rail graph, location coordinates |
| GET | `/process` | 18 stages, 163 route steps, masks, products, raw process times, gross dies |
| GET | `/capacity` | Capacity plan per tool group |
| GET | `/parameters?prefix=&provenance=` | Provenance-tagged parameter registry |
| GET | `/references` | Bibliography with `checked` flags |
| GET | `/equipment?group=&state=` | Tools with E10 state and fractions |
| GET | `/equipment-types` | Equipment catalogue with parameters |
| GET | `/equipment/{id}` | Tool detail: state, lots, queue, PM, current timing breakdown, type parameters |
| POST | `/equipment/{id}/command` | `{"action": "start_pm" \| "force_down" \| "restore"}` |
| GET | `/lots?status=&product=&limit=` | Active lots |
| GET | `/lots/{id}` | Lot detail with history (litho sub-stages), current move timetable |
| POST | `/lots/{id}/command` | `{"action": "hot" \| "normal"}` |
| GET | `/kpi` | Latest KPI sample (section 4) |
| GET | `/kpi/history?metrics=a,b&points=600` | Time series `[[t, value], …]` |
| GET | `/facility` | Utilities and cleanroom state (includes `cleanroom` zones and `cleanroom_system`) |
| GET | `/cleanroom/architecture` | Static cleanroom architecture (section 2.1); cache it |
| GET | `/cleanroom` | Live cleanroom state: zones + air path, spaces, links, humidity, personnel, make-up air, certifications, scenarios |
| POST | `/cleanroom/certification` | `{"zone": "Z_LITHO", "state": "operational" \| "at_rest"}` → simulated ISO 14644-1 test with every sampling location |
| GET | `/cleanroom/certification`, `/cleanroom/certification/{zone}` | Last result per zone (summary), full result with locations |
| POST | `/cleanroom/command` | `{"action": "hold_door" \| "mau_trip" \| "ffu_fail" \| "particle_source" \| "clear", "target": id, "minutes": 30, "value": x}` |
| GET | `/alarms?recent=100` | Active alarms, recent events, counts |
| GET | `/spc`, `/spc/{recipe}` | SPC chart list and points (target, σ, spec and control limits) |
| GET | `/sim` | Runner status (speed, paused, events, step time) |
| POST | `/sim/control` | `{"action": "pause" \| "resume" \| "speed" \| "step", "value": n}` |
| POST | `/mes/dispatch-rule` | `{"rule": "FIFO" \| "EDD" \| "SPT" \| "CR"}` |
| POST | `/mes/start-rate` | `{"wafers_per_day": n}` |
| GET | `/snapshot` | Same payload as the WebSocket snapshot |

Errors use HTTP status codes with `{"detail": "..."}`: 400 invalid command, 404 unknown id.

### 2.1 Cleanroom architecture (`/cleanroom/architecture`, Phase 2)

Plan coordinates in metres; boxes are `[kind, x, y, z, sx, sy, h, ref]`: plan centre, base
elevation, size along x and y, height and an optional reference (the tool a sub-fab unit serves).

| Field | Content |
|-------|---------|
| `ffu_strips` | `[zone, x, y0, y1, ceiling_z, modules]`: north-south strips of 1.2 m FFUs |
| `chases`, `dcc` | Return chases (rect, z range, face area, coil count) and dry-coil module boxes |
| `plenum`, `levels`, `columns`, `column_size_m` | Supply plenum box, building levels, sub-fab column grid |
| `subfab_boxes` | Dry pumps, abatement, chillers, RF racks, EUV source modules under their tools |
| `mains` | `{id, service, kind: pipe \| duct, size: [d] \| [w, h], points: [[x, y, z], …]}` |
| `sensors` | Particle counters and DP transmitters `{id, kind, zone, x, y, z}` |
| `spaces`, `doors` | Pressurised spaces (rect, floor z, set point, rank, label position) and door positions |
| `zones` | Per zone: filter, efficiency, FFU count, design velocity, fan shut-off and free delivery, floor open area, space |
| `design_loads`, `return_design`, `network_design`, `door_traffic_design_per_h` | Sizing basis of the mains, return path and make-up air |

`facility.cleanroom_system` (every facility update) carries:

* `air_path`: recirculation, coil face velocity, return Δp, FFU count, failures and power, dry-coil
  load;
* `spaces[]`: `p_pa`, `target_pa`, `alarm_below_pa`, `doors_open` and `status` (OK, LOW or NEGATIVE);
* `links[]`: flow, Δp, `state` (closed, open, held or fixed) and `status` (OK, LOW or REVERSED);
* `humidity{FAB1, TEST, AP}`, `outdoor`, `personnel`, `traffic_per_h`, `mau`, `certifications` and
  `scenarios`.

Each `facility.cleanroom[]` zone adds `space`, `ffu_failed`, `fan_dp_pa`, `dp_breakdown_pa{…}`, `ach`,
`recovery_100_s`, `room_downflow_mps` and `ffu_power_w_each` to the Phase 1 fields.

## 3. WebSocket `/ws/telemetry`

The server sends JSON text messages. Clients do not need to send anything.

### 3.1 `snapshot` (on connect and after a resynchronisation)

```json
{
  "type": "snapshot", "v": 1, "seq": 1532, "sim_time": 691200.0, "datetime": "2027-03-09T08:00:00Z",
  "sun": {"elevation_deg": 21.4, "azimuth_deg": 118.9},
  "speed": 600, "paused": false,
  "tools":      [["LITHO-EUV-01", "PRD", "processing LITHO-GATE", ["L001234"]], ...],
  "lots":       [["L001234", "AX9", 41, "PROCESSING", "TOOL:LITHO-EUV-01", 25, 0], ...],
  "transports": [ <move>, ... ],
  "vehicles":   [["OHT-017", 612.4, 531.5, 14.6], ...],
  "kpi": { ... }, "facility": { ... },
  "alarms": [ <alarm>, ... ], "recent_events": [ <alarm>, ... ],
  "dispatch_rule": "CR", "wafer_starts_per_day": 3000
}
```

Compact rows:

* **tool:** `[id, e10_state, substate, [lot_ids]]`, where e10_state ∈ PRD, SBY, ENG, SDT, UDT, NST.
* **lot:** `[id, product, step_index, status, location, wafers, priority]`.
  status ∈ QUEUED, TRANSPORT, ARRIVED, PROCESSING, HOLD. location is a key: `TOOL:<id>`,
  `STK:<zone>`, `AIRLOCK`, `WH`, or `MOVE:<move id>` while in transport.
* **vehicle (idle):** `[id, x, y, z]`.

### 3.2 `frame` (4 Hz)

```json
{
  "type": "frame", "v": 1, "seq": 1533, "sim_time": 691350.0, "datetime": "...", "sun": {...},
  "speed": 600, "paused": false,
  "tools": [ <tool row changed since last frame> ],
  "lots":  [ <lot row changed> ], "lots_removed": ["L000977"],
  "transports": [ <new move> ],
  "alarms": [ <new alarm or event> ], "alarms_cleared": ["A1042"],
  "kpi": { ... },        // present when a new KPI sample was taken (every 900 s simulated)
  "facility": { ... }    // present when utilities were updated (every 300 s simulated)
}
```

### 3.3 Move (transport timetable)

```json
{"id": "MV20631", "kind": "OHT", "veh": "OHT-042", "lot": "L001234",
 "src": "STK:Z_LITHO", "dst": "TOOL:LITHO-EUV-07",
 "t": [t0, t1, t2, t3, t4],
 "empty":  [[x, y, z], ...],
 "loaded": [[x, y, z], ...]}
```

* t0 the vehicle is assigned → t1 it arrives at the pick-up point (follow `empty`) → t2 hoist complete
  (FOUP on board) → t3 it arrives at the drop-off point (follow `loaded`) → t4 hoist complete
  (FOUP delivered).
* Interpolate along each polyline by arc length at constant speed between its timestamps.
  `kind = AGV` moves have an empty `empty` path.
* Moves that started before a client connected can have empty paths; place the vehicle at the end point.

### 3.4 Alarm

```json
{"id": "A1042", "t": 690012.5, "severity": "major", "category": "tool_down", "source": "ETCH-DIEL-03",
 "message": "ETCH-DIEL-03 down: equipment failure - repair", "active": true, "t_clear": null}
```

Severities: info, warning, major, critical. Categories include `tool_down`, `spc_ooc`,
`spc_rework`, `spc_pm`, `defect_excursion`, `cleanroom_pressure`, `cleanroom_particles`,
`pressure_reversal`, `pressure_cascade`, `door_ajar`, `certification`, `cleanroom_scenario`,
`cooling_redundancy`, `chemical_low`, `chemical_empty`, `logistics`, `operations`.

### 3.5 Back-pressure

Each client has a bounded queue of 32 frames. If it overflows, the server drops the queued frames
and sends a fresh `snapshot`, so a client always holds a consistent state. A `heartbeat` message
(`{"type": "heartbeat", "sim_time": …}`) is sent after 5 s without frames, for example when the
simulation is paused.

## 4. KPI payload (selected fields)

`wip_lots`, `wip_wafers`, `wip_by_stage{1..18}`, `wip_by_status`, `starts_per_day`, `fab_outs_per_day`,
`moves_per_day`, `cycle_time_days`, `days_per_mask_layer`, `x_factor`, `littles_law{…}`, `utilization`,
`availability`, `oee`, `die_yield`, `d0_per_cm2`, `line_yield`, `final_test_yield`, `reworks_per_day`,
`udt_hours_per_day`, `tools_down`, `queue_lots`, `schedule_attainment`, `cost_per_wafer_usd`,
`cost_per_day_usd`, `power_mw`, `upw_m3h`, `city_water_m3_per_day`, `cooling_mw`, `chemical_l_per_day`,
`oht_utilization`, `amhs_avg_wait_s`, `alarms_active{severity: n}`, `bottlenecks[…]`, `groups[…]`,
`cumulative{…}`, `quality{…}`. Definitions are in [05 section 6](05_simulation_and_engineering_models.md).

## 5. Guidance for the Unreal Engine 5 client (Phase 9)

* Connect with `FWebSocketsModule::Get().CreateWebSocket(url)`. Parse with `FJsonObjectConverter`
  into `USTRUCT`s mirroring section 3 (or use a binary format once schema v2 exists).
* Build static content once from `GET /layout`: buildings, zones and tools as hierarchical
  instanced static meshes keyed by equipment type, plus the rail as a spline mesh.
* Keep a client-side store identical to `web/src/telemetry.ts`: apply the snapshot, then frames;
  extrapolate `sim_time` between frames with `speed`, and drive vehicles from move timetables.
* Drive the directional light from `sun` (elevation and azimuth measured clockwise from north).
* All commands go through REST. The UE5 client never changes the simulation state locally.
