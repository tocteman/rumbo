# D. Viajes y GPS — inventario para el port a Node

Área: viajes (manuales y por GPS), telemetría del GPS, «En vivo» (foto + SSE), control de velocidad
del simulador y el simulador mismo. Todo lo de abajo se verificó leyendo el código completo, corriendo
los 57 tests del área (pasan) y con sondas `TestClient` contra una base temporal en /tmp.

---

## 1. Archivos y líneas

| Archivo | Líneas | Qué tiene |
|---|---|---|
| backend/app/api/trips.py | 93 | `GET /api/trips/cities`, `GET /api/trips`, `POST /api/trips`, `POST /api/trips/{id}/close` |
| backend/app/api/telemetry.py | 110 | `require_device` (l. 22-24), `_errors` (l. 34-37), 6 rutas del GPS bajo `/api/telemetry` |
| backend/app/api/live.py | 77 | `GET /api/live`, `GET /api/live/stream` (SSE, l. 33-52), `GET/PUT /api/live/simulation`, `HEARTBEAT_SECONDS = 15` |
| backend/app/services/trips.py | 81 | `CITIES`, `TripError`, `open_trip` (reglas), `close_trip` |
| backend/app/services/cargo.py | 57 | `CAPACITY_KG`, `GOODS`, `pick_cargo` |
| backend/app/services/roads.py | 205 | `_ROADS`, `ROUTE_WEIGHTS`, `CITY_COORDINATES`, `haversine_km`, `_build`, `road`, `roads`, `destinations_from`, `position_at`, `place_near` |
| backend/app/services/eta.py | 60 | `WINDOW`, `MIN_PROGRESS_KM`, `MIN_SPEED_FRACTION`, `observed_speed_kmh`, `estimate_arrival` |
| backend/app/services/telemetry.py | 197 | `KEEP_POSITIONS`, `_cargo_rng`, `TelemetryError`, `current_city`, `state`, `get_open_trip`, `record_position`, `record_event`, `depart`, `arrive`, `prune_positions` |
| backend/app/services/live.py | 192 | `RECENT_EVENTS = 40`, `MAX_ESTIMATED_PROGRESS = 0.9`, `estimated_km`, `open_incidents`, `incident_view`, `trip_view`, `_duration`, `event_message`, `event_view`, `open_trips`, `recent_events`, `snapshot` |
| backend/app/services/broadcast.py | 69 | `QUEUE_SIZE = 200`, `sse()`, `Broadcaster` (subscribe/publish/_fan_out), instancia global `broadcaster` |
| backend/app/services/simulation.py | 50 | `BOOST_DURATION = 1 h`, `SPEEDS = (1, 10, 30, 60)`, `Boost`, `SimulationControl`, `view`, instancia global `control` |
| backend/app/schemas/trip.py | 71 | `City` (Literal), `TripCreate`, `TripClose`, `TripOut`, `TripPage` |
| backend/app/schemas/telemetry.py | 42 | `PositionIn`, `EventIn`, `DepartureIn`, `ArrivalIn` |
| backend/app/schemas/live.py | 82 | `RoadPoint`, `RoadOut`, `CityOut`, `IncidentOut`, `LiveTrip`, `LiveEvent`, `LiveSnapshot`, `SimulationOut` |
| backend/app/models/trip.py | 37 | tabla `trips`, propiedad `distance_km` |
| backend/app/models/telemetry.py | 42 | tablas `trip_positions`, `trip_events`, `EVENT_KINDS` |
| backend/app/simulator.py | 506 | proceso aparte: `Api`, `Simulator`, `requested_speed`, `run`, `main` (CLI) |
| backend/app/auth.py | 85 | `current_user`, `require_role`, `FleetManager` |
| backend/app/db.py | 49 | `UTCDateTime` (l. 24-40): guarda UTC sin zona; rechaza fechas sin zona |
| backend/app/main.py | 69 | middleware que redirige `localhost`/`127.0.0.1` salvo `/api/telemetry/` (l. 35-47) |
| backend/app/config.py | 30 | `device_key = "rumbo-dev-gps"` (env `RUMBO_DEVICE_KEY`) |
| backend/app/clock.py | 14 | `LOCAL_TZ = America/Guayaquil`, `utcnow()`, `local_today()` |
| backend/app/services/assignments.py | 80 | `assignment_on` (la usan viajes y GPS) |
| backend/migrations/versions/2026_09_28_1027-f19c6d3e8a40_crea_viajes.py, 2026_12_01_1010-4b7d2e9a1c60_carga_de_los_viajes.py, 2026_12_01_1030-9e3c5a7b2d14_posiciones_y_eventos_de_los_viajes.py | — | esquema |
| backend/tests/test_trips.py (89), test_cargo.py (22), test_roads.py (46), test_eta.py (74), test_telemetry.py (237), test_live.py (111), test_simulation_control.py (93), test_simulator.py (141) | 813 | 57 tests |
| frontend/src/lib/useLive.ts | 78 | `EventSource`, eventos `trip`/`event`/`simulation`/`closed` |
| frontend/src/lib/liveMap.ts | 138 | geometría del mapa (`orientRoad`, `pointAt`, …) |
| frontend/src/pages/LivePage.tsx | 432 | pantalla «En vivo» |
| frontend/src/components/LiveMap.tsx, SimulationControl.tsx | — | mapa; selector de velocidad (admin) |
| frontend/src/pages/TripsPage.tsx | 204 | alta y cierre manual de viajes |
| frontend/src/pages/VehicleTripsTab.tsx | 26 | viajes de un vehículo |
| frontend/src/pages/DriverDetailPage.tsx (l. 100) | — | viajes de un conductor |
| frontend/src/api/types.ts | 228 | `Trip`, `LiveTrip`, `LiveEvent`, `LiveSnapshot`, `Simulation`, … |
| deploy/Caddyfile | 17 | `/api/live/stream` sin compresión y con `flush_interval -1` |
| deploy/rumbo-simulator.service | 26 | unidad systemd del simulador |
| deploy/rumbo.service | — | `uvicorn app.main:app --host 127.0.0.1 --port 8083` (un solo proceso, sin `--workers`) |

Dependencias hacia otras áreas: `get_vehicle_or_404` (api/vehicles.py), `get_driver_or_404`
(api/drivers.py), `assignment_on` (services/assignments.py), `OdometerReading` (cierre de viaje).
`app/seed.py` usa `roads.ROUTE_WEIGHTS`, `roads.destinations_from` y `pick_cargo`.

---

## 2. Rutas

### Convenciones comunes

- Los errores propios salen como `{"detail": "<mensaje>"}`.
- Los errores de validación (422) salen en el formato de FastAPI/pydantic v2:
  `{"detail": [{"type", "loc", "msg", "input", "ctx"?}, ...]}`. Ejemplos reales:
  - `{"type":"literal_error","loc":["body","destination"],"msg":"Input should be 'Azogues', 'Cuenca', 'Gualaceo', 'Guayaquil', 'Loja', 'Machala' or 'Paute'","input":"Quito","ctx":{"expected":"'Azogues', 'Cuenca', 'Gualaceo', 'Guayaquil', 'Loja', 'Machala' or 'Paute'"}}`
  - `{"type":"extra_forbidden","loc":["body","x"],"msg":"Extra inputs are not permitted","input":1}`
  - `{"type":"greater_than_equal","loc":["body","lat"],"msg":"Input should be greater than or equal to -90","input":-300,"ctx":{"ge":-90.0}}`
  - `{"type":"string_too_long","loc":["body","client"],"msg":"String should have at most 120 characters","input":"…","ctx":{"max_length":120}}`
  - `{"type":"int_from_float","loc":["body","speed"],"msg":"Input should be a valid integer, got a number with a fractional part","input":10.5}`
  - Sin cuerpo: `{"type":"missing","loc":["body"],"msg":"Field required","input":null}`
  - Query: `{"type":"literal_error","loc":["query","status"],"msg":"Input should be 'open' or 'closed'",…}`, `{"type":"greater_than_equal","loc":["query","page"],"msg":"Input should be greater than or equal to 1","input":"0","ctx":{"ge":1}}`
  - El frontend solo lee `detail[0].msg` (api/client.ts).
- Orden de errores comprobado: autenticación (401) y rol (403) van **antes** que la validación del
  cuerpo (422). Con el GPS, la clave (401) va antes que el 422.
- Sesión: `401 "Sesión no válida o expirada"`. Rol: `403 "No tiene permiso para esta acción"`.
- Clave del GPS: `401 "Clave de equipo no válida"` (header ausente, vacío o distinto; comparación en
  tiempo constante con `secrets.compare_digest`).
- Fechas en respuestas REST (pydantic): ISO 8601 en UTC con `Z` y microsegundos si no son cero:
  `"2026-12-03T03:37:20.387083Z"` (sin `.ffffff` si los microsegundos son 0). **Excepción**: en
  `POST /api/trips` y `POST /api/trips/{id}/close` la fecha recién recibida se devuelve con el
  desplazamiento que mandó el cliente (`"2026-12-02T22:39:08-05:00"`), porque el objeto no se
  relee de la base (`expire_on_commit=False`). Ver §8.
- Fechas en SSE: `datetime.isoformat()` → `"2026-12-03T03:37:20.529561+00:00"` (otro formato, ver §8).
- Números: `km_done` siempre float (`0.0`), `lat`/`lon` float, `km` de puntos float.

### GET /api/trips/cities
- Quién: cualquier usuario con sesión (`CurrentUser`).
- Salida 200: `["Azogues","Cuenca","Gualaceo","Guayaquil","Loja","Machala","Paute"]` (orden fijo de `CITIES`).

### GET /api/trips
- Quién: cualquier usuario con sesión.
- Query: `vehicle_id: int?`, `driver_id: int?`, `status: "open"|"closed"?` (alias de `trip_status`),
  `page: int ≥1 = 1`, `page_size: int 1..100 = 10`.
  - `vehicle_id=0` o `driver_id=0` se ignoran (se evalúan como falsos). No se valida que existan.
  - `open` = `arrived_at IS NULL`; `closed` = `arrived_at IS NOT NULL`.
- Orden: `departed_at DESC` (sin desempate). `offset (page-1)*page_size`, `limit page_size`.
- Salida 200 (`TripPage`):
  ```json
  {"items":[{"id":1,"vehicle_id":1,"plate":"ABC-1234","driver_id":1,"driver_name":"M P",
    "origin":"Cuenca","destination":"Loja","departed_at":"…Z","arrived_at":"…Z"|null,
    "start_km":1000,"end_km":1205|null,"distance_km":205|null,"client":"","cargo":"","weight_kg":0}],
   "total":1,"page":1,"page_size":10}
  ```
  `distance_km = end_km - start_km` o null. `driver_name` = `driver.full_name`. `origin`/`destination`
  se devuelven tal cual aunque ya no sean ciudades válidas (p. ej. «Quito»).

### POST /api/trips  → 201
- Quién: `admin`, `fleet_manager`.
- Cuerpo (`TripCreate`, `extra="forbid"`):
  - `vehicle_id: int` (req.), `driver_id: int` (req.)
  - `origin`, `destination`: Literal de las 7 ciudades (req.)
  - `departed_at: datetime` (req.). **Debe traer zona**: sin zona → 500 (ver §8).
  - `start_km: int ≥0 | null = null` (null → `vehicle.odometer_km`)
  - `client: str ≤120 = ""`, `cargo: str ≤120 = ""`, `weight_kg: int ≥0 = 0`
- Errores, en este orden:
  1. `404 "Vehículo no encontrado"`
  2. `404 "Conductor no encontrado"`
  3. `409 "El origen y el destino son la misma ciudad"`
  4. `409 "El vehículo {plate} no está disponible para viajar"` (status ≠ `active`)
  5. `409 "El vehículo {plate} ya está en un viaje"` (tiene un viaje con `arrived_at IS NULL`)
  6. `409 "{driver.full_name} no está asignado a {plate} en esa fecha"` (asignación vigente el día
     local de `departed_at` inexistente o de otro conductor)
- No valida: que exista carretera entre las ciudades, que el origen sea donde está el vehículo, que
  el conductor esté activo o con licencia vigente, que `departed_at` no esté en el futuro.
- Salida: `TripOut` (mismo objeto que un ítem de la lista). No publica nada por SSE.

### POST /api/trips/{trip_id}/close  → 200
- Quién: `admin`, `fleet_manager`.
- Cuerpo (`TripClose`, **sin** `extra="forbid"`: campos extra se ignoran): `arrived_at: datetime`
  (req., con zona; sin zona → 500), `end_km: int ≥0` (req.).
- Errores: `404 "Viaje no encontrado"`; `409 "El viaje ya está cerrado"`;
  `409 "La llegada no puede ser anterior a la salida"` (estrictamente anterior; igual se acepta).
- Efectos: `trip.arrived_at`, `trip.end_km`, `vehicle.odometer_km = end_km` (aunque sea menor: no se
  valida), inserta `OdometerReading(source="trip", reading_km=end_km, recorded_at=arrived_at)`.
  No cierra incidentes abiertos. No publica `closed` por SSE.
- Salida: `TripOut`.

### Rutas del GPS: `/api/telemetry/*`
Todas exigen header `X-Device-Key` igual a `settings.device_key` (dependencia del router). No usan
sesión. El middleware de `main.py` no redirige estas rutas desde `localhost`/`127.0.0.1`.
Mapeo de errores (`_errors`): `TelemetryError` → 404; `TripError` → 409.

#### GET /api/telemetry/simulation
- Salida 200: `{"speed": 30}` o `{"speed": null}` (solo esa clave). Expira el boost si venció.

#### GET /api/telemetry/state
- Salida 200:
  ```json
  {"server_time":"…Z",
   "trips":[{"id":1,"vehicle_id":1,"plate":"ABC-1234","vehicle_type":"van","base":"Cuenca",
             "origin":"Cuenca","destination":"Loja","departed_at":"…Z","km":10.5|null,
             "incidents":[{"id":2,"place":"Oña","detail":"Neblina densa","delay_minutes":10|null,"occurred_at":"…Z"}]}],
   "vehicles":[{"id":3,"plate":"…","type":"pickup","base":"Guayaquil","city":"Machala",
                "has_driver":true,"last_arrived_at":"…Z"|null}]}
  ```
  - `trips`: viajes abiertos por `departed_at` ASC. `km` = km de la última posición
    (`recorded_at DESC, id DESC`) o null. `incidents`: incidentes abiertos por `occurred_at` ASC.
  - `vehicles`: vehículos `status="active"` sin viaje abierto, por `id`. `city` y `last_arrived_at`
    salen de `current_city` (destino y llegada del último viaje cerrado; si no hay, `base` y null).
    `has_driver` = hay asignación vigente **hoy en hora de Ecuador**.
  - No tiene `response_model`: lo serializa FastAPI (`jsonable_encoder`), fechas con `Z`.

#### POST /api/telemetry/positions → 204 (sin cuerpo)
- Cuerpo (`PositionIn`, forbid): `trip_id: int`; `lat: float -90..90`; `lon: float -180..180`;
  `km: float ≥0`; `speed_kmh: float ≥0 = 0`; `recorded_at: datetime | null = null`.
- Errores: `404 "Viaje no encontrado"`; `409 "El viaje ya está cerrado"`. `recorded_at` sin zona → 500.
- Efecto: inserta `TripPosition` con `recorded_at = min(recorded_at, now)` o `now`. Acepta fechas
  viejas (incluso anteriores a la salida). No valida que km crezca ni que esté dentro de la ruta.
- SSE: publica `trip` con `trip_view(trip)`.

#### POST /api/telemetry/events → 201
- Cuerpo (`EventIn`, forbid): `trip_id: int`; `kind: "passed"|"incident"|"incident_cleared"`;
  `place: str ≤60 = ""`; `detail: str ≤200 = ""`; `delay_minutes: int 0..1440 | null = null`;
  `incident_id: int | null = null`.
- Errores, en orden: `404 "Viaje no encontrado"`; `409 "El viaje ya está cerrado"`; para
  `incident_cleared`: `404 "Incidente no encontrado"` (sin `incident_id`, inexistente, de otro viaje
  o que no es `incident`); `409 "El incidente ya estaba despejado"`.
- Efectos: `delay_minutes` solo se guarda si `kind == "incident"` (si no, null). Para
  `incident_cleared` marca `cleared_at = now` en el incidente y, si `place`/`detail` vienen vacíos,
  copia los del incidente. `occurred_at = now` (el GPS no puede fijarla).
- Salida (`LiveEvent`):
  ```json
  {"id":2,"trip_id":1,"plate":"ABC-1234","kind":"incident","occurred_at":"…Z","place":"Oña",
   "detail":"Neblina densa","delay_minutes":10,"message":"ABC-1234 reporta neblina densa cerca de Oña, +10 min"}
  ```
- SSE: publica `event` (la misma vista) y luego `trip`.

#### POST /api/telemetry/departures → 201
- Cuerpo (`DepartureIn`, forbid): `vehicle_id: int`; `destination: City`.
- Errores, en orden:
  1. `404 "Vehículo no encontrado"`
  2. `409 "No hay carretera de {origin} a {destination}"` (origin = `current_city`; incluye
     destino = origen, p. ej. «No hay carretera de Cuenca a Cuenca»)
  3. `409 "El vehículo {plate} no tiene conductor asignado hoy"` (`assignment_on(local_today())`)
  4. los de `open_trip`: «no está disponible para viajar», «ya está en un viaje», «… no está asignado
     a … en esa fecha» (este último casi imposible aquí).
- Efectos: elige carga con `pick_cargo(_cargo_rng, origin, vehicle.type)` (RNG global sin semilla),
  abre el viaje con `departed_at = utcnow()`, `start_km = odometer_km`, `flush`, y crea evento
  `departed` con `place=origin`, `detail="hacia {destination}"`.
- Salida (`LiveTrip`, la vista de §«trip_view»).
- SSE: publica `event` (el `departed`) y luego `trip`.

#### POST /api/telemetry/arrivals → 200
- Cuerpo (`ArrivalIn`, forbid): `trip_id: int`; `end_km: int ≥0 | null = null`.
- Errores: `404 "Viaje no encontrado"`; `409 "El viaje ya está cerrado"`;
  `409 "La llegada no puede ser anterior a la salida"` (solo si el reloj retrocede).
- Efectos: si `end_km` es null → `start_km + road.km` (o `start_km` si no hay carretera). Llama a
  `close_trip(now, end_km)` (odómetro + lectura). Cierra todos los incidentes abiertos con
  `cleared_at = trip.arrived_at` (sin evento `incident_cleared`). Crea evento `arrived` con
  `place=destination`. Luego `prune_positions`.
- Salida `LiveEvent`, mensaje p. ej. `"ABC-1234 llegó a Azogues · 33 km en 0 min"`.
- SSE: publica `event` y luego `closed` con `{"id": trip.id}`. No publica `trip`.

### Vista de un viaje en curso (`trip_view`) — usada en `LiveTrip`, SSE `trip`, snapshot
```json
{"id":1,"vehicle_id":1,"plate":"ABC-1234","vehicle_type":"van","driver_name":"M P",
 "origin":"Cuenca","destination":"Loja","departed_at":"…","client":"Hogar Austral",
 "cargo":"Electrodomésticos","weight_kg":1750,"km_done":0.0,"km_total":205,
 "lat":-2.897,"lon":-79.004,"speed_kmh":41|null,"last_seen_at":"…"|null,"near":"Cuenca",
 "eta":"…","incidents":[{"id","place","detail","delay_minutes","occurred_at"}]}
```
Orden de claves: el de arriba (importa para SSE, que no pasa por pydantic). Cálculo en §3.

### GET /api/live
- Quién: cualquier usuario con sesión.
- Salida 200 (`LiveSnapshot`):
  ```json
  {"server_time":"…Z",
   "roads":[{"origin":"Cuenca","destination":"Guayaquil","km":195,
             "points":[{"name":"Cuenca","lat":-2.897,"lon":-79.004,"km":0.0}, …]}, …],
   "cities":[{"name":"Azogues","lat":-2.74,"lon":-78.847}, …],
   "trips":[<trip_view>…],
   "events":[<LiveEvent>…]}
  ```
  - `roads`: las 7 carreteras, una vez cada una, en el sentido declarado y en el orden de `_ROADS`.
  - `cities`: las 7 de `CITY_COORDINATES`, ordenadas por nombre.
  - `trips`: viajes abiertos, ordenados por `eta` ASC (todos con el mismo `now`).
  - `events`: los últimos 40 eventos de cualquier viaje (abiertos o cerrados), por
    `occurred_at DESC, id DESC`.

### GET /api/live/stream (Server-Sent Events)
- Quién: cualquier usuario con sesión. Sin sesión: `401 {"detail":"Sesión no válida o expirada"}`
  (JSON normal, antes de abrir el stream). La sesión se comprueba y extiende **una sola vez**, al
  conectar; el stream sigue aunque luego expire.
- Respuesta 200, `Content-Type: text/event-stream; charset=utf-8`, headers
  `Cache-Control: no-cache`, `X-Accel-Buffering: no`.
- Formato exacto del cable:
  1. Primer bloque, al suscribirse: `"retry: 3000\n: conectado\n\n"` (reintento del navegador a 3 s
     y un comentario).
  2. Cada mensaje: `"event: <nombre>\ndata: <json>\n\n"`. El JSON lo arma `json.dumps(data,
     default=_default, ensure_ascii=False)`: **separadores con espacio** (`", "` y `": "`),
     no escapa acentos (`"Girón"`), fechas con `isoformat()` (`+00:00`). Una sola línea `data:`.
     Ejemplo exacto (test): `'event: closed\ndata: {"id": 7}\n\n'`.
  3. Latido: si pasan 15 s (`HEARTBEAT_SECONDS`) sin mensaje, `": latido\n\n"`.
  - No se usa `id:`; no hay `Last-Event-ID` ni reenvío de lo perdido.
- Eventos y cuándo se publican:

  | Evento | Payload | Lo publica |
  |---|---|---|
  | `trip` | `trip_view` (ver arriba) | `POST /telemetry/positions`; `POST /telemetry/events` (después de `event`); `POST /telemetry/departures` (después de `event`) |
  | `event` | `event_view` = `LiveEvent` | `POST /telemetry/events`, `/departures`, `/arrivals` |
  | `closed` | `{"id": <trip_id>}` | `POST /telemetry/arrivals` (después de `event`) |
  | `simulation` | `{"speed": int|null, "until": iso|null, "set_by": str|null}` | `PUT /api/live/simulation` |

  Nunca se publica por: `POST /api/trips`, `POST /api/trips/{id}/close`, ni al vencer un boost.
- Se publica **después** de `db.commit()`.
- Cola: una `asyncio.Queue(200)` por conexión. Si está llena, **el mensaje nuevo se descarta** para
  esa conexión (no se borran los viejos). Sin suscriptores, `publish` no hace nada (pero la vista ya
  se calculó).
- Hilo → bucle: las rutas del GPS son `def` (corren en el pool de hilos). `publish` arma el texto SSE
  en el hilo y llama `loop.call_soon_threadsafe(_fan_out, message)`; `_fan_out` corre en el bucle y
  pone el mensaje en cada cola. `_loop` se guarda al primer `subscribe()`. Si el bucle está cerrado,
  `RuntimeError` se ignora.
- Desconexión: se revisa `request.is_disconnected()` entre mensajes; como mucho tarda 15 s en
  notarse. Al salir, la cola se quita del conjunto.

### GET /api/live/simulation
- Quién: solo `admin` (otros: 403).
- Salida 200 (`SimulationOut`): `{"speed":30,"until":"…Z","set_by":"Gabriela Peña"}` o
  `{"speed":null,"until":null,"set_by":null}`.

### PUT /api/live/simulation
- Quién: solo `admin`.
- Cuerpo (`SimulationIn`, sin forbid): `speed: int` (pydantic laxo: `"30"` se acepta; `10.5` → 422
  `int_from_float`).
- Errores: velocidad fuera de `(1, 10, 30, 60)` → `422 {"detail":"Velocidad no permitida: {speed}"}`
  (detail string, no lista).
- Efecto: `1` quita el boost; otro valor pone `Boost(speed, now + 1 h, user.name)` (reemplaza al
  anterior: extiende desde ahora y puede cambiar velocidad).
- Salida: `SimulationOut`. SSE: publica `simulation` con la misma vista.

---

## 3. Reglas de negocio y cálculos

### Ciudades y carreteras (services/roads.py, services/trips.py, schemas/trip.py)
- Ciudades válidas: `Azogues, Cuenca, Gualaceo, Guayaquil, Loja, Machala, Paute` — repetidas en
  `CITIES` (trips.py), `City` (schemas/trip.py), `CITY_COORDINATES` y `GOODS`. Quito se quitó: los
  viajes viejos a Quito se siguen listando.
- Coordenadas de ciudades: Azogues (-2.740, -78.847), Cuenca (-2.897, -79.004), Gualaceo (-2.892,
  -78.778), Guayaquil (-2.189, -79.889), Loja (-3.993, -79.204), Machala (-3.258, -79.955),
  Paute (-2.777, -78.759).
- 7 carreteras declaradas (origen, destino, km, horas, puntos intermedios con lat/lon en
  `_ROADS`). El sentido inverso se arma invirtiendo los puntos y recalculando.
- Km de cada punto: suma de distancias haversine (R = 6371 km) entre puntos consecutivos, escalada
  para que el total sea el km declarado, `round(·, 1)`. Valores resultantes (sentido declarado):
  - Cuenca→Guayaquil 195 km 4.0 h (48.75 km/h): Cuenca 0.0, Sayausí 11.3, Tres Cruces 38.8, Molleturo 68.8, Puerto Inca 112.3, Virgen de Fátima 145.7, Durán 185.5, Guayaquil 195.0
  - Cuenca→Machala 185 km 3.5 h (52.86): Cuenca 0.0, Tarqui 17.3, Girón 48.0, Santa Isabel 80.1, Uzhcurrumi 126.2, Pasaje 158.9, Machala 185.0
  - Cuenca→Loja 205 km 4.5 h (45.56): Cuenca 0.0, Cumbe 34.3, Nabón 71.5, Oña 108.3, Saraguro 137.4, San Lucas 157.2, Loja 205.0
  - Cuenca→Azogues 33 km 0.8 h (41.25): Cuenca 0.0, Challuabamba 11.2, El Descanso 20.7, Azogues 33.0
  - Cuenca→Paute 42 km 1.0 h (42.0): Cuenca 0.0, Challuabamba 12.2, El Descanso 22.5, Bulán 33.8, Paute 42.0
  - Cuenca→Gualaceo 36 km 0.9 h (40.0): Cuenca 0.0, Challuabamba 10.7, El Descanso 19.6, Jadán 27.7, Gualaceo 36.0
  - Guayaquil→Machala 185 km 3.0 h (61.67): Guayaquil 0.0, Durán 7.9, Virgen de Fátima 40.8, Puerto Inca 68.5, Naranjal 88.0, Balao 127.1, El Guabo 169.0, Machala 185.0
- Destinos posibles: Cuenca → 6 ciudades; Guayaquil → Cuenca, Machala; Machala → Cuenca,
  Guayaquil; Loja, Azogues, Paute, Gualaceo → solo Cuenca. `destinations_from` respeta el orden de
  inserción del dict (para cada carretera: ida y vuelta).
- `ROUTE_WEIGHTS`: Cuenca {Guayaquil 4, Azogues 3, Machala 2, Loja 2, Paute 2, Gualaceo 2};
  Guayaquil {Machala 4, Cuenca 3}. Lo usan el seed y el simulador.
- `position_at(road, km)`: limita km a [0, road.km], interpola lineal en el tramo donde
  `km <= b.km`, redondea lat/lon a 5 decimales. En los extremos devuelve la ciudad exacta.
- `place_near(road, km)`: el punto con `|p.km - km|` mínimo; en empate gana el primero.

### Carga (services/cargo.py)
- `CAPACITY_KG`: heavy_truck 12000, light_truck 5000, van 2000, pickup 1000 (desconocido → 5000).
- `GOODS` por ciudad de origen (desconocida → Cuenca), lista `(carga, [clientes])`; ver archivo
  para el texto exacto (hay que copiarlo literal).
- `pick_cargo(rng, origin, type)`: `cargo, clients = rng.choice(GOODS[origin])`;
  `weight = round(capacity * rng.uniform(0.45, 0.95) / 50) * 50` (redondeo de Python, mitad a par);
  `client = rng.choice(clients)`. Devuelve `(client, cargo, weight)`. Orden de llamadas al RNG:
  choice, uniform, choice.
- En la API, `depart` usa `_cargo_rng = random.Random()` sin semilla: la carga de los viajes del GPS
  no es reproducible con `--seed` (el simulador no la elige).

### Reglas de viajes (services/trips.py)
- Ver orden de errores en §2. La fecha de asignación se toma en hora de Ecuador:
  `departed_at.astimezone(LOCAL_TZ).date()`.
- `assignment_on(vehicle, day)`: asignación con `starts_on <= day` y (`ends_on` null o `>= day`),
  ordenada `starts_on DESC, id DESC`, la primera (el día del relevo manda la nueva).
- `start_km` por defecto = odómetro actual.
- Cierre: `arrived_at >= departed_at`; odómetro = `end_km` sin comparar; lectura de odómetro
  `source="trip"`.

### Salidas del GPS (services/telemetry.py `depart`)
- El origen no lo manda el GPS: es `current_city` (destino del último viaje cerrado por
  `arrived_at DESC`, o la sede `vehicle.base`).
- Hace falta carretera origen→destino y conductor asignado hoy (fecha local).
- `departed_at = utcnow()`.

### Regla de noche (solo en el simulador, `in_service_hours`)
- A velocidad real (`speed <= 1`): solo despacha si la hora local de Ecuador está en
  `[05:00, 19:00)` (`FIRST_DEPARTURE_HOUR = 5`, `LAST_DEPARTURE_HOUR = 19`).
- Con `speed > 1` (por `--speed` o por boost del admin) despacha a cualquier hora.
- La API no tiene esta regla: un `POST /departures` de noche se acepta.

### ETA (services/eta.py + services/live.py `trip_view`)
- `km_total` = `road.km`; si no hay carretera, `(end_km or start_km) - start_km` (0 en un viaje
  abierto).
- Con posiciones: `km_done`, `lat`, `lon` de la última posición (`recorded_at DESC, id DESC`).
  `recent` = posiciones del viaje con `recorded_at >= último - 10 min`.
- Sin posiciones: `estimated_km = min(max(horas desde la salida, 0) * road.average_kmh,
  road.km * 0.9)`; lat/lon con `position_at`; sin carretera → km 0 y lat/lon null.
- `km_left = max(km_total - km_done, 0)`; promedio = `road.average_kmh` o 50.0 sin carretera.
- `estimate_arrival(now, km_left, average, positions, delays)`:
  1. `km_left <= 0` → `now`.
  2. Velocidad observada: ordenar posiciones, tomar las que están dentro de 10 min de la última;
     si hay menos de 2, o `horas <= 0`, o avance `< 0.3 km` → None.
     Si no, `(km_último - km_primero) / horas` (en tiempo real: a 30× sale ~1800 km/h, a propósito).
  3. Sin observada → promedio de la carretera. Luego `max(velocidad, promedio * 0.4)`. Sin tope
     superior.
  4. `eta = now + km_left / velocidad (h) + suma de delay_minutes > 0 de los incidentes abiertos`.
     La demora se suma entera mientras el incidente siga abierto (no descuenta lo ya esperado).
- `speed_kmh` = `round(latest.speed_kmh)` (Python: mitad a par: 40.5 → 40) o null.
- `km_done` = `round(km_done, 1)`. `near` = `place_near(road, km_done)` o `origin` sin carretera.
- `last_seen_at` = `recorded_at` de la última posición o null.

### Mensajes de la bitácora (`event_message`) — texto exacto
- `departed`: `"{plate} salió de {origin} hacia {destination}"`
- `passed`: `"{plate} pasó por {place}"`
- `incident`: `"{plate} reporta {detail.lower()} cerca de {place}"` + `", +{delay} min"` si
  `delay_minutes` es verdadero (no null y ≠ 0).
- `incident_cleared`: `"{plate}: se despejó {detail.lower()} cerca de {place}"`
- `arrived`: `"{plate} llegó a {destination} · "` + (`"{distance_km} km en "` si hay `end_km`) +
  duración. Duración: minutos = `max(round((arrived_at|occurred_at - departed_at)/60 s), 0)`;
  `"{h} h {mm:02d} min"` si h > 0, si no `"{m} min"`. El separador es « · » (U+00B7).
- Otro tipo: `"{plate}: {detail}"`.
- Ojo: `str.lower()` de Python y `toLowerCase()` de JS coinciden para el español.

### Ciclo de vida de un incidente
1. El GPS manda `POST /events kind=incident` (con `delay_minutes` opcional). Queda abierto
   (`cleared_at` null). Suma su demora a la ETA y aparece en `incidents` de la vista.
2. Se cierra con `kind=incident_cleared` + `incident_id` (crea un evento nuevo y marca
   `cleared_at` en el original), o
3. Al llegar (`/arrivals`): todos los abiertos se marcan con `cleared_at = arrived_at`, sin evento.
4. El cierre manual (`/api/trips/{id}/close`) **no** los toca: quedan abiertos para siempre (no se
   ven porque el viaje ya no está abierto).
- Puede haber varios abiertos a la vez por viaje.

### Poda de posiciones
- `KEEP_POSITIONS = 48 h`. En cada `/arrivals` (después de crear el evento) se borran **todas** las
  posiciones de viajes con `arrived_at < now - 48 h` (de cualquier viaje, no solo el que llega).
  Los eventos no se borran nunca.

### Velocidad del simulador (services/simulation.py)
- En memoria del proceso de la API, protegido con `threading.Lock`. Se pierde al reiniciar.
- Velocidades permitidas: 1, 10, 30, 60. `1` = sin boost (el simulador vuelve a su `--speed`).
- Duración: 1 h desde el último `PUT` (`until = now + 1 h`). Vence cuando `until <= now`; se
  limpia de forma perezosa al consultar `current()`.
- `set_by` = `user.name` del admin. Lo ve la pantalla y el stream.
- El simulador pregunta cada 5 s (`GET /api/telemetry/simulation`) y, si `speed` es null, usa su
  propia `--speed`.

### Simulador (app/simulator.py) — proceso aparte, solo biblioteca estándar + `services.roads`
- CLI (`argparse`): `--url` (def. `http://127.0.0.1:8000`), `--key` (def. env `RUMBO_DEVICE_KEY`
  o `"rumbo-dev-gps"`), `--speed float` (def. 1.0, «1 = tiempo real»), `--tick float` (def. 2.0,
  «segundos entre posiciones»), `--seed int` (def. 2026). `--speed <= 0` →
  `parser.error("--speed tiene que ser mayor que cero")` (sale con código 2).
- Arranque: imprime `"Simulador del GPS de Rumbo → {url} a {speed:g}×. Ctrl-C para detener."`.
- Señales: `SIGTERM` lanza `KeyboardInterrupt`; con Ctrl-C o SIGTERM imprime
  `"\nSimulador detenido."` y `sys.exit(0)`.
- Cliente HTTP `Api.call(method, path, payload)`: `urllib`, URL `{url}/api/telemetry{path}`,
  headers `X-Device-Key` y `Content-Type: application/json`, timeout 10 s. 2xx → JSON o None si
  vacío. HTTP ≥500 → `ApiDown("{code} {detail}")`; 4xx → `ApiError(status, detail)` (detail del
  JSON, o `reason`). Errores de red / timeout → `ApiDown`.
- Bucle `run`:
  - Si no cargó o pasaron > 300 s reales (`REFRESH_EVERY_SECONDS`) → `GET /state` y `load`. La
    primera vez imprime `"{n} viajes en ruta, {m} vehículos libres"`. Reinicia `last_tick`.
  - Si pasaron > 5 s reales (`SPEED_EVERY_SECONDS`) → `requested_speed`. Si cambió, imprime
    `"Velocidad: {speed:g}×"`. `requested_speed` devuelve el default si la API responde 4xx o si
    `speed` es null.
  - `sleep(--tick)`, luego `tick((ahora - last_tick) * speed)` en segundos simulados.
  - `ApiDown` → imprime `"La API no responde ({error}); reintento en {backoff:.0f} s"`, duerme,
    backoff ×2 hasta 30 s (empieza en 1), y fuerza recarga del estado. Se resetea a 1 tras un tick
    bueno.
  - `ApiError` fuera de `tick`/`arrive`/`clear_incident`/`maybe_depart` (p. ej. 401 en `/state`)
    **no se atrapa**: el proceso muere (systemd lo reinicia a los 10 s).
- Reloj: `clock()` siempre es la hora real UTC; la velocidad solo acelera cuentas regresivas y el
  avance. `say()` imprime `"HH:MM  mensaje"` en hora de Ecuador.
- `load(state)`:
  - Por viaje abierto nuevo con carretera conocida: `km` = el de la API o, si es null,
    `min(max(horas desde la salida, 0) * average_kmh, road.km * 0.9)`. Velocidades por tramo con
    `segment_speeds`. Por cada incidente abierto: `Incident(id, detail, (delay_minutes or
    rng.randint(5, 15)) * 60 s, pace 0.0)` — si hay varios, queda el último. Imprime
    `"{plate} en ruta {origin} → {destination}, km {km:.0f}"`.
  - Quita los `runs` que ya no están abiertos en la API.
  - Vehículos libres: conserva `rest` si ya lo conocía; si no, `max(0, llegada + 1 h - ahora)` en
    segundos (tiempo real); sin llegada → 0.
- `segment_speeds(road)`: peso 1.4 si ambos extremos del tramo tienen `lon < -79.45` («costa»), si
  no 0.85; `scale = Σ(largo/peso) / road.hours`; velocidad del tramo = `scale * peso`. La suma de
  tiempos da exactamente `road.hours`.
- `advance(run, seconds)` (un viaje, un tick):
  1. Si hay incidente: `left -= seconds`; si `<= 0` → `clear_incident` (POST `incident_cleared`;
     ignora `ApiError`; imprime `"{plate}: se despejó {detail.lower()}"`).
  2. `base = speeds[segment()]`; `target = base * rng.uniform(0.85, 1.12)` (se llama siempre); si
     sigue el incidente, `target = base * pace`.
  3. `speed_kmh += (target - speed_kmh) * 0.5` (empieza en 0).
  4. `km = min(km + speed_kmh * seconds / 3600, road.km)`.
  5. Por cada punto intermedio con `km_antes < p.km <= km` → POST `passed` con `place`.
  6. Si no hay incidente y no llegó → `roll_incident(km_antes, km)`.
  7. Si llegó → `arrive` (sin posición final). Si no → POST `/positions` con `lat, lon`
     (`position_at`), `km` redondeado a 2, `speed_kmh` a 1 decimal, sin `recorded_at`.
- `roll_incident`: «hot» si algún punto de `HOTSPOTS = (Tres Cruces, Molleturo, Saraguro, Oña,
  Uzhcurrumi)` está a ≤ 15 km de `km_to`. Tasa `0.0012` por km, ×5 si hot. Si
  `rng.random() < tasa * km_recorridos`: elige con `rng.choice` entre
  `MOUNTAIN_INCIDENTS + ROAD_INCIDENTS` (hot) o `ROAD_INCIDENTS`; demora `rng.randint(low, high)`;
  `place = place_near(km_to)`; POST `incident`; guarda `Incident(id, detail, delay*60, pace)`;
  imprime `"{plate} reporta {detail.lower()} cerca de {place} (+{delay} min)"`.
  - Montaña: «Derrumbe en la vía, paso a un carril» 20–55 min pace 0.0; «Neblina densa» 10–25 min
    pace 0.4. Carretera: «Control policial» 8–20 / 0.0; «Llanta ponchada» 25–50 / 0.0;
    «Parada no programada» 15–35 / 0.0.
- `arrive(run)`: POST `/arrivals {"trip_id"}` (si `ApiError`, imprime
  `"{plate}: no se pudo cerrar el viaje ({detail})"`); borra el run; descanso
  `1 h + 2 h * rng.random()` (simulado); queda libre en la ciudad destino con `has_driver=True`;
  imprime `"{plate} llegó a {destination}"`.
- `maybe_depart(seconds)`: sale si está en horario, hay `< 9` en ruta (`TARGET_ON_ROAD = (6, 9)`) y
  `< next_target` (empieza en 7). Probabilidad `seconds / 600` (`DEPARTURE_EVERY = 10 min`
  simulados) con `rng.random()`. Listos = libres con conductor y `rest <= 0` (orden del dict).
  `rng.choice(listos)`; `pick_destination`; sin destino → `rest = 3600`. POST `/departures`; si
  `ApiError` → imprime `"{plate} no sale: {detail}"` y `rest = 3600`. Si sale: crea el run con
  `km=0` desde el origen/destino que devolvió la API, `next_target = rng.randint(6, 9)` e imprime
  `"{plate} salió de {origin} hacia {destination} con {cargo.lower()} ({weight_kg:,} kg)"` con las
  comas cambiadas por puntos (todo el texto, no solo el número).
- `pick_destination(vehicle)`: fuera de su sede → la sede con 85 % (`rng.random() < 0.85`) si hay
  carretera, si no `rng.choice(destinos)`; en la sede → `rng.choices(destinos, weights)` con
  `ROUTE_WEIGHTS` (peso 1 por defecto).
- `tick(seconds)`: resta `seconds` a cada descanso; `advance` de cada run (un `ApiError` ahí imprime
  `"{plate}: {detail}"` y suelta el run hasta la próxima carga); después `maybe_depart`.

---

## 4. Fechas y zona horaria, dinero, búsquedas

- La base guarda UTC sin zona (`UTCDateTime`); al leer se le pone `tzinfo=UTC`. Escribir una fecha
  sin zona lanza `ValueError("Se esperaba una fecha-hora con zona horaria")` → **500** (no 422).
  Casos alcanzables: `departed_at`/`arrived_at` de `/api/trips` y `recorded_at` de
  `/telemetry/positions` sin zona (en `close` y `positions` el 500 sale antes, al comparar fechas
  con y sin zona).
- Hora de negocio: `America/Guayaquil` (UTC−5, sin horario de verano). Se usa en: día de la
  asignación al abrir un viaje (fecha local de `departed_at`), `local_today()` en `/departures` y en
  `has_driver` de `/state`, horario de despachos del simulador, y `say()` del simulador.
- `utcnow()` en: `departed_at` del GPS, `occurred_at` de eventos, `cleared_at`, `arrived_at` del
  GPS, posiciones sin `recorded_at`, tope de `recorded_at`, `server_time`, ETA, boost.
- El frontend manda `datetime-local` + `":00-05:00"` (`inputToIso`) y muestra todo con
  `Intl.DateTimeFormat('es-EC', { timeZone: 'America/Guayaquil' })`.
- Formatos de salida: ver §2 (REST `Z`; eco con el desplazamiento de entrada en alta/cierre manual;
  SSE `+00:00`; microsegundos de Python — Node solo tiene milisegundos).
- Dinero: no hay.
- Búsquedas: solo los filtros de `GET /api/trips` (`vehicle_id`, `driver_id`, `status`) y
  paginación. No hay texto libre.

---

## 5. Consultas a la base que importan

Tablas: `trips` (índices `ix_trips_vehicle_id`, `ix_trips_driver_id`), `trip_positions` (FK
`trip_id` ON DELETE CASCADE; índice `ix_trip_positions_trip_id_recorded_at (trip_id,
recorded_at)`; `lat/lon/km/speed_kmh` DOUBLE NOT NULL), `trip_events` (FK CASCADE; índices
`ix_trip_events_trip_id`, `ix_trip_events_occurred_at`; `kind` VARCHAR(20), `place` VARCHAR(60),
`detail` VARCHAR(200), `delay_minutes` INT NULL, `cleared_at` NULL). `trips.client/cargo`
VARCHAR(120) NOT NULL default `''`, `weight_kg` INT NOT NULL default 0. `PRAGMA foreign_keys = ON`
en cada conexión.

1. Lista de viajes: `SELECT count(*) FROM (SELECT trips… WHERE filtros)`, luego
   `SELECT trips JOIN vehicles JOIN drivers WHERE … ORDER BY departed_at DESC LIMIT ? OFFSET ?`.
2. Viaje abierto de un vehículo: `trips WHERE vehicle_id = ? AND arrived_at IS NULL` (sin
   restricción única: depende del chequeo).
3. `assignment_on`: `assignments WHERE vehicle_id=? AND starts_on <= ? AND (ends_on IS NULL OR
   ends_on >= ?) ORDER BY starts_on DESC, id DESC LIMIT 1`.
4. `current_city`: `trips WHERE vehicle_id=? AND arrived_at IS NOT NULL ORDER BY arrived_at DESC
   LIMIT 1`.
5. Última posición: `trip_positions WHERE trip_id=? ORDER BY recorded_at DESC, id DESC LIMIT 1`.
6. Ventana: `SELECT recorded_at, km FROM trip_positions WHERE trip_id=? AND recorded_at >= ?`.
7. Incidentes abiertos: `trip_events WHERE trip_id=? AND kind='incident' AND cleared_at IS NULL
   ORDER BY occurred_at`.
8. Viajes abiertos: `trips JOIN vehicles JOIN drivers WHERE arrived_at IS NULL ORDER BY
   departed_at`.
9. Bitácora: `trip_events JOIN trips JOIN vehicles ORDER BY occurred_at DESC, id DESC LIMIT 40`.
10. Vehículos libres: `vehicles WHERE status='active' ORDER BY id` + consultas 3 y 4 por vehículo
    (N+1).
11. Poda: `DELETE FROM trip_positions WHERE trip_id IN (SELECT id FROM trips WHERE arrived_at < ?)`.
12. Cierre: `UPDATE trips`, `UPDATE vehicles SET odometer_km`, `INSERT odometer_readings`.

Costo: `trip_view` hace 3 consultas por viaje (+ carga perezosa de vehicle/driver cuando no vienen
con join). Se calcula en cada posición recibida, haya o no suscriptores. `snapshot` lo hace por
cada viaje abierto.

---

## 6. Tests

**test_trips.py**
- test_trips.py::test_a_trip_carries_its_cargo — POST /api/trips guarda y devuelve client, cargo, weight_kg (201).
- test_trips.py::test_cargo_is_optional — sin carga → 201 y `weight_kg == 0`.
- test_trips.py::test_quito_is_no_longer_a_destination — destino «Quito» → 422; «Paute» está en /cities.
- test_trips.py::test_old_trips_to_cities_no_longer_offered_still_list — un viaje viejo a Quito se lista igual.

**test_cargo.py**
- test_cargo.py::test_every_city_ships_something — `GOODS` cubre exactamente `CITIES`.
- test_cargo.py::test_the_load_fits_the_vehicle — peso en (0, capacidad] para cada tipo y ciudad.
- test_cargo.py::test_paute_ships_flowers — con semilla 3, la carga de Paute es de su lista y hay cliente.

**test_roads.py**
- test_roads.py::test_every_road_joins_two_known_cities — origen y destino en `CITIES`.
- test_roads.py::test_points_run_from_zero_to_the_road_length — km de puntos de 0 al total (±0.1), crecientes.
- test_roads.py::test_the_way_back_is_the_same_road_reversed — la vuelta tiene el mismo km y los puntos al revés.
- test_roads.py::test_position_at_the_ends_is_the_city — en 0, en el total y pasado el total, coordenadas de la ciudad.
- test_roads.py::test_place_near_names_the_closest_point — Molleturo+2 km → «Molleturo».
- test_roads.py::test_there_is_no_road_to_quito — no hay carretera a Quito.

**test_eta.py**
- test_eta.py::test_without_positions_the_road_average_is_used — 100 km a 50 → +2 h.
- test_eta.py::test_the_observed_speed_wins_over_the_average — 60 km observados a 60 km/h → +1 h.
- test_eta.py::test_a_sped_up_feed_gives_an_arrival_in_real_time — 1800 km/h observados → 90 km en 3 min.
- test_eta.py::test_a_stopped_truck_falls_back_to_the_average — sin avance → velocidad None y promedio.
- test_eta.py::test_open_incidents_add_their_delay — demoras 25 + 10 se suman.
- test_eta.py::test_positions_older_than_the_window_are_ignored — una posición de hace 40 min no cuenta.
- test_eta.py::test_arrived_means_now — km_left 0 o negativo → now.
- test_eta.py::test_properties_never_in_the_past_and_more_km_never_earlier — 500 casos aleatorios: eta ≥ now y monótona en km.

**test_telemetry.py**
- test_telemetry.py::test_without_the_device_key_nothing_gets_in — sin clave o clave mala → 401.
- test_telemetry.py::test_a_departure_opens_the_trip_with_its_driver_and_cargo — 201, origen = sede, conductor, carga, km_total 195, evento `departed` en Cuenca.
- test_telemetry.py::test_the_next_departure_leaves_from_where_the_last_trip_ended — tras llegar a Machala, la próxima sale de Machala.
- test_telemetry.py::test_no_departure_without_a_road — Cuenca→Cuenca → 409.
- test_telemetry.py::test_no_departure_without_a_driver_today — sin asignación → 409 con «conductor» en el detalle.
- test_telemetry.py::test_a_truck_on_the_road_cannot_leave_again — segunda salida → 409.
- test_telemetry.py::test_positions_are_stored_and_never_in_the_future — 204; `recorded_at` futuro se recorta a ahora.
- test_telemetry.py::test_an_incident_stays_open_until_cleared — incidente en /state, mensajes exactos de incidente y despeje, despejar dos veces → 409.
- test_telemetry.py::test_another_trips_incident_cannot_be_cleared — despejar un incidente de otro viaje → 404.
- test_telemetry.py::test_arrival_closes_the_trip_and_its_incidents — 200, mensaje «… llegó a Azogues · 33 km en», end_km y odómetro 120033, incidente cerrado, segunda llegada → 409.
- test_telemetry.py::test_positions_of_trips_that_ended_long_ago_are_pruned — una llegada borra posiciones de viajes terminados hace > 48 h.
- test_telemetry.py::test_state_lists_idle_vehicles_where_they_are — tras llegar a Loja: sin viajes, vehículo libre en Loja con conductor y `last_arrived_at`.
- test_telemetry.py::test_the_device_api_is_not_redirected_from_bare_localhost — desde 127.0.0.1, /api/health → 307 pero /api/telemetry/state → 200.

**test_live.py**
- test_live.py::test_the_live_view_needs_a_session — /api/live y /api/live/stream sin sesión → 401.
- test_live.py::test_the_snapshot_has_the_map_the_trips_and_the_log — carreteras, ciudades, viaje con km 69/195, near Molleturo, speed 41, incidente, eta > server_time, eventos `["incident","departed"]` y mensaje de salida.
- test_live.py::test_a_trip_without_positions_is_placed_by_elapsed_time — sin posiciones, 2 h después: km entre 95 y 100, lat no null, `last_seen_at` null.
- test_live.py::test_the_broadcaster_delivers_messages_published_from_another_thread — publicar desde otro hilo llega a la cola; texto exacto `'event: closed\ndata: {"id": 7}\n\n'`; al salir, 0 suscriptores.
- test_live.py::test_publishing_without_subscribers_does_nothing — no falla sin suscriptores.
- test_live.py::test_sse_messages_are_json_with_dates — formato `event:`/`data:`, `"place": "Girón"` sin escapar, termina en `\n\n`.
- test_live.py::test_the_stream_opens_as_server_sent_events — 200, `text/event-stream`, `cache-control: no-cache`, primer trozo contiene `retry: 3000`.

**test_simulation_control.py** (fixture autouse: control nuevo en cada test)
- test_simulation_control.py::test_a_boost_lasts_one_hour — vigente a los 59 min, None a la hora exacta.
- test_simulation_control.py::test_asking_again_extends_the_hour — pedirlo de nuevo extiende desde ese momento y cambia la velocidad.
- test_simulation_control.py::test_normal_speed_removes_the_boost — 1 → None.
- test_simulation_control.py::test_only_the_offered_speeds — 1000 → ValueError.
- test_simulation_control.py::test_an_admin_speeds_it_up_and_the_simulator_is_told — PUT 30 → 200 con set_by; GET admin y GET del GPS ven 30.
- test_simulation_control.py::test_without_a_boost_the_simulator_keeps_its_own_speed — GET del GPS → `{"speed": None}`.
- test_simulation_control.py::test_only_admins_see_or_change_the_speed[fleet_manager] — GET y PUT → 403.
- test_simulation_control.py::test_only_admins_see_or_change_the_speed[mechanic] — ídem.
- test_simulation_control.py::test_a_speed_not_offered_is_refused — PUT 1000 → 422.
- test_simulation_control.py::test_the_simulator_asks_for_the_speed — `requested_speed` usa la del servidor o el default si es None.

**test_simulator.py** (usa `InProcessApi`: el `TestClient` con la clave; 4xx/5xx → `ApiError(status, detail)`; cuerpo vacío → None)
- test_simulator.py::test_segment_speeds_add_up_to_the_road_time — la suma de tiempos por tramo = horas de la carretera; un valor por tramo.
- test_simulator.py::test_a_truck_departs_drives_the_road_and_arrives — despacha, avanza a 120 s por paso sin incidentes y llega: eventos `departed`…`arrived`, un `passed` por punto intermedio, > 3 posiciones, queda libre en el destino.
- test_simulator.py::test_a_seeded_trip_without_positions_is_resumed_mid_road — un viaje de hace 2 h sin posiciones se retoma en km 95–100 con base Cuenca.
- test_simulator.py::test_incidents_happen_and_clear — con semilla 4, sale un incidente; 2 h simuladas lo despejan (`cleared_at` y un evento `incident_cleared`).
- test_simulator.py::test_away_from_base_a_truck_mostly_heads_home — de Loja siempre a Cuenca; de Machala > 150 de 200 a Cuenca.
- test_simulator.py::test_no_departures_at_night_in_real_time — 00:00 Ecuador a 1× fuera de horario; a 30× dentro.

### Huecos
- `POST /api/trips/{id}/close`: sin tests (404, cerrado, llegada anterior, odómetro, lectura).
- `POST /api/trips`: sin tests de 403 (mecánico), 404s, misma ciudad, vehículo no activo, ocupado,
  conductor no asignado (mensaje con nombre), `start_km` por defecto.
- `GET /api/trips`: sin tests de filtros, `status`, paginación ni orden.
- Fechas sin zona → 500: sin test (y es un bug, ver §8).
- SSE de punta a punta: no se prueba que un `POST` del GPS llegue por `/api/live/stream`, ni el
  orden `event`→`trip`/`closed`, ni el latido de 15 s, ni el `: conectado`, ni la cola llena.
- Evento `simulation` por SSE: sin test.
- `/api/telemetry/simulation` sin clave → 401: sin test específico (lo cubre el router).
- `EventIn`: `delay_minutes` ignorado si no es incidente; `incident_cleared` sin `incident_id`;
  despejar con viaje cerrado; incidente sin `place`/`detail`.
- `/arrivals` con `end_km` explícito (y menor que `start_km`).
- `trip_view` sin carretera (viaje manual Loja→Machala): km_total 0, lat null, near = origen.
- Snapshot: límite de 40 eventos y orden por ETA con varios viajes.
- Simulador: bucle `run` (refresh cada 300 s, chequeo de velocidad, backoff, `ApiDown`), CLI y
  `--speed <= 0`, SIGTERM, `load` con incidentes (`delay_minutes` null → randint), `rest` al cargar,
  pesos en la sede, `next_target`, reproducibilidad entre dos corridas con la misma semilla,
  `requested_speed` con `ApiError`.
- Frontend: `useLive` sin tests (sí hay `liveMap.test.ts`).

---

## 7. Qué usa el frontend

- `TripsPage.tsx`: `GET /trips?status=open&page_size=100`, `GET /trips?status=closed&page&page_size`,
  `GET /trips/cities`, `GET /vehicles?status=active&page_size=100`,
  `GET /vehicles/{id}/assignments` (toma la asignación con `ends_on === null` como conductor),
  `POST /trips` con `{vehicle_id, driver_id, origin, destination, departed_at}` (no manda carga),
  `POST /trips/{id}/close` con `{arrived_at, end_km}`. Fechas: `"YYYY-MM-DDTHH:mm:00-05:00"`.
- `VehicleTripsTab.tsx`: `GET /trips?vehicle_id&page&page_size`. `DriverDetailPage.tsx`:
  `GET /trips?driver_id&page&page_size`. `TripTable` muestra campos de `Trip`.
- `useLive.ts`:
  - `GET /api/live` (React Query, clave `['live']`) y `new EventSource('/api/live/stream')`.
  - `onopen` → estado `live`; si venía de un corte, invalida `['live']` (vuelve a pedir la foto).
    `onerror` → `reconnecting` (EventSource reintenta solo, con `retry: 3000`).
  - `trip`: reemplaza por `id` y reordena por `eta.localeCompare` (comparación de texto).
  - `event`: lo pone primero, quita duplicado por `id`, corta a 40.
  - `closed`: quita el viaje por `id`.
  - `simulation`: escribe en la clave `['live','simulation']` (lo ven los demás admins).
  - No usa `id:` ni `Last-Event-ID`. No lee comentarios ni latidos.
- `LivePage.tsx`: usa de `LiveTrip` `id, plate, vehicle_type, driver_name, origin, destination,
  departed_at, client, cargo, weight_kg, km_done, km_total, speed_kmh, last_seen_at, near, eta,
  incidents[]`; de `LiveEvent` `id, trip_id, plate, kind, occurred_at, place, message`. Quita la placa
  del inicio de `message` y pone mayúscula. Muestra 15 eventos. Usa la parte de `detail` antes de la
  primera coma como etiqueta del incidente. Arma la línea de paradas con eventos `passed` (por
  `place`) y reparte el tiempo restante hasta `eta` según los km.
- `LiveMap.tsx` / `liveMap.ts`: ubica al camión con `orientRoad` + `pointAt(km_done)`; **no usa
  `lat`/`lon` del viaje**. Invierte carreteras del lado del cliente con
  `round((road.km - p.km) * 10) / 10`. Viajes sin carretera no se dibujan.
- `SimulationControl.tsx` (solo admin): `GET /live/simulation`, `PUT /live/simulation {speed}` con
  opciones 1 («Normal»), 10, 30, 60; muestra «Simulación ×{speed} hasta {HH:MM}» y «Lo aceleró
  {set_by}…».
- `types.ts` declara `vehicle_type: VehicleType` y `kind: LiveEventKind`; las fechas como `string`.

---

## 8. Rarezas, posibles errores, código inconsistente, concurrencia

1. **Fechas sin zona → 500.** `POST /api/trips` (`departed_at`), `POST /api/trips/{id}/close`
   (`arrived_at`) y `POST /api/telemetry/positions` (`recorded_at`) aceptan en pydantic una fecha sin
   zona y luego revientan (ValueError de `UTCDateTime` o TypeError al comparar). Decidir en el port:
   o 422 con zod (recomendado, y documentarlo como cambio) o reproducir el 500.
2. **Eco de la zona del cliente.** `POST /api/trips` devuelve `departed_at` y `/close` devuelve
   `arrived_at` con el desplazamiento recibido (`-05:00`); el resto sale en `Z`. Un `GET` posterior
   devuelve `Z`.
3. **Dos formatos de fecha.** REST: `…Z`; SSE: `…+00:00`. El frontend tolera ambos (`new Date`), pero
   ordena `trip` por `eta.localeCompare`, así que mezcla textos de foto (`Z`) y stream (`+00:00`). En
   la práctica ordena bien. Además Python da 6 decimales y Node 3.
4. **JSON del SSE con espacios** (`{"id": 7}`): `JSON.stringify` no los pone. Un test lo exige letra
   por letra.
5. **Odómetro hacia atrás.** Ni `/close` ni `/arrivals` validan `end_km >= start_km`; probado:
   `end_km=5` deja `distance_km=-995`, odómetro en 5 y mensaje «· -995 km en 0 min».
6. **Cierre manual no avisa a «En vivo».** `POST /api/trips` y `/close` no publican SSE: el viaje
   sigue en pantalla hasta recargar/reconectar. Tampoco cierra incidentes abiertos. El simulador se
   entera al primer POST (409) o al refresco de 300 s.
7. **Viajes manuales sin carretera.** `POST /api/trips` acepta Loja→Machala (no hay carretera);
   luego `trip_view` da `km_total 0`, `lat/lon null`, `near = origin`, ETA = ahora; el mapa no lo
   dibuja. Además mueve la «ciudad actual» del vehículo para el GPS.
8. **Origen manual libre.** El alta manual no exige que el origen sea donde está el camión; el GPS sí
   lo deduce.
9. **No se valida al conductor**: ni `active` ni licencia vencida al abrir un viaje.
10. **Carga del GPS no reproducible**: `_cargo_rng` global sin semilla en la API.
11. **Redondeo de Python (mitad a par)** en `speed_kmh` (`round`), `km_done` (`round(·,1)`), peso de
    la carga, `_duration` y los km de los puntos. El simulador manda `speed_kmh` con 1 decimal, así
    que `x.5` es frecuente: `Math.round` de JS da otro número (40.5 → 41 vs 40).
12. **Km de la vuelta**: el servidor recalcula los km del sentido inverso desde el otro extremo; el
    cliente los invierte con `road.km - p.km`. Pueden diferir en 0.1. Hoy no importa porque el
    snapshot solo manda el sentido declarado.
13. **ETA con demora fija**: la demora de un incidente se suma entera aunque ya haya pasado parte.
14. **Mensajes con huecos**: un incidente sin `place` da «… cerca de » y sin `detail` «reporta  cerca».
15. **`delay_minutes = 0`** en un incidente: se guarda 0 y el mensaje no muestra «+0 min».
16. **El boost vence en silencio**: no hay evento SSE al vencer; la insignia del admin queda hasta que
    React Query vuelva a pedir. `simulation` se manda a todos los conectados, no solo a admins.
17. **Velocidad laxa**: `PUT {"speed":"30"}` se acepta (coerción de pydantic). El 422 de velocidad no
    permitida trae `detail` texto, no lista.
18. **`TripClose` y `SimulationIn` aceptan campos extra**; los demás cuerpos los rechazan.
19. **Lista sin desempate**: `ORDER BY departed_at DESC` solo; dos viajes con la misma salida pueden
    saltar entre páginas. `vehicle_id=0` se ignora.
20. **Poda solo en llegadas del GPS**: sin el simulador, las posiciones no se podan nunca.
21. **Sesión del stream**: se comprueba una vez al conectar. Un usuario desactivado sigue recibiendo
    hasta que se corte.
22. **Desconexión lenta**: hasta 15 s en notar que el cliente se fue.
23. **Cola llena descarta lo nuevo**, no lo viejo: una pestaña atrasada ve mensajes viejos y pierde los
    últimos hasta vaciar. No hay resincronización salvo reconexión.
24. **Simulador**: un 401/403/404 en `GET /state` (`ApiError`) no se atrapa → el proceso muere y
    systemd lo reinicia cada 10 s. `load` con varios incidentes abiertos solo sigue el último; los
    otros quedan abiertos hasta la llegada. `rest` al cargar usa tiempo real (1 h) y no se escala.
    `--seed` reproduce decisiones solo con los mismos `seconds` por tick: en producción los ticks
    dependen del reloj real, así que dos corridas no son iguales. El mensaje de salida cambia todas
    las comas por puntos, también las de la carga.
25. **Concurrencia (un solo proceso)**: el broadcaster y el boost viven en memoria; con varios
    workers se rompen (cada uno con su cola y su boost). `rumbo.service` corre uvicorn sin
    `--workers`. Las rutas son síncronas en el pool de hilos con SQLite y
    `check_same_thread=False`; el chequeo «ya está en un viaje» no tiene restricción única: dos
    salidas simultáneas del mismo vehículo podrían pasar (hoy hay un solo simulador, en serie). El
    orden entre publicaciones de hilos distintos no está garantizado. `SimulationControl` usa
    `threading.Lock`.
26. **Caddy**: `flush_interval -1` y sin `encode` para `/api/live/stream`; `X-Accel-Buffering: no` es
    para nginx (Caddy lo ignora). El middleware de `main.py` redirige `/api/live/stream` desde
    `localhost` (solo exime `/api/telemetry/`).
27. `_errors` mapea `TelemetryError` → 404, pero `depart` nunca la lanza; `post_departure` solo atrapa
    `TripError`.

---

## 9. Notas para el port a Hono / zod / Drizzle

### Rutas y validación
- Errores: `{detail: string}` para los propios y `{detail: [{type, loc, msg, input, ctx?}]}` para
  validación. Hace falta un adaptador zod → formato pydantic (al menos `loc` y `msg`, porque el
  frontend muestra `detail[0].msg`). Si se quiere paridad exacta de textos, mapear los `type` usados
  aquí: `missing`, `extra_forbidden`, `literal_error`, `greater_than_equal`, `less_than_equal`,
  `string_too_long`, `int_from_float`, `int_parsing`, `float_parsing`, `datetime_from_date_parsing`.
- `.strict()` en `TripCreate`, `PositionIn`, `EventIn`, `DepartureIn`, `ArrivalIn`; **no** en
  `TripClose` ni `SimulationIn`. `speed` con coerción de texto a entero (o documentar el cambio).
- Orden de middlewares: sesión/rol o clave de equipo **antes** que validar el cuerpo.
- `require_device`: comparar con `crypto.timingSafeEqual` (cuidando largos distintos → 401).
- Fechas: parsear ISO con zona; decidir qué hacer sin zona (ver §8.1). Para salida, una función
  `isoZ(date)`; para reproducir el eco con desplazamiento del alta/cierre manual, guardar el texto
  recibido o aceptar el cambio. En SSE, `+00:00`.
- Redondeo: implementar `roundHalfEven(x, digits)` para `speed_kmh`, `km_done`, peso de carga,
  minutos de `_duration` y km de puntos (o precomputar los km de puntos como constantes: §3).

### Drizzle
- Tablas `trips`, `trip_positions`, `trip_events` con los índices de §5 y FK `ON DELETE CASCADE`;
  `PRAGMA foreign_keys = ON`. Fechas como texto UTC sin zona (`YYYY-MM-DD HH:MM:SS.ffffff`, lo que
  escribe SQLAlchemy) para leer la base existente; comparar fechas como texto funciona solo si el
  formato es idéntico.
- `close` y `/arrivals` tocan `trips`, `vehicles.odometer_km` y `odometer_readings` en una sola
  transacción. `/departures` inserta viaje y evento en la misma transacción.

### SSE con `streamSSE`
- `import { streamSSE } from 'hono/streaming'`. Para el cable exacto usar `stream.write(...)` con
  texto crudo en vez de `writeSSE` (que no escribe comentarios):
  - al abrir: `stream.write('retry: 3000\n: conectado\n\n')`
  - mensajes: `stream.write(\`event: ${name}\ndata: ${json}\n\n\`)`
  - latido: si no hubo mensaje en 15 000 ms, `stream.write(': latido\n\n')`.
- Headers: `streamSSE` ya pone `Content-Type: text/event-stream`, `Cache-Control: no-cache`,
  `Connection: keep-alive`; añadir `X-Accel-Buffering: no`. La comprobación de sesión va antes de
  abrir el stream (401 JSON normal).
- `stream.onAbort(() => unsubscribe())` para soltar la cola al momento (mejora sobre los 15 s).
- JSON con espacios: un `pyJson(value)` que imite `json.dumps` (`", "`, `": "`, sin escapar
  no-ASCII, fechas `isoformat`), o aceptar `JSON.stringify` y cambiar el test (el frontend no lo
  nota).

### Pub/sub en memoria
- Node es un solo hilo: no hace falta `call_soon_threadsafe`. Un `Set<Subscriber>` donde cada
  suscriptor tiene una cola acotada a 200 mensajes y una promesa/resolver para despertar al bucle.
  Si la cola está llena, **descartar el mensaje nuevo** (como Python). `publish(name, data)` arma el
  texto una vez y lo reparte; sin suscriptores no hace nada (se puede además evitar calcular
  `trip_view` si no hay nadie: cambio sin efecto visible).
- Publicar después del commit y en el mismo orden: `event` y luego `trip`/`closed`.
- Sigue siendo un solo proceso: no correr el port con cluster/varios workers sin un bus externo.
- El boost (`SimulationControl`) también en memoria: un objeto módulo con `{speed, until, setBy}` y
  vencimiento perezoso; sin lock.

### Simulador
- Opción más barata: **dejarlo en Python**. Solo habla HTTP con `/api/telemetry/*` y solo importa
  `services/roads.py`. Si la API en Node mantiene el contrato, el simulador sigue igual.
- Si se porta a Node:
  - HTTP con `fetch` + `AbortSignal.timeout(10_000)`; 5xx o error de red → `ApiDown`; 4xx →
    `ApiError(status, detail)`; cuerpo vacío → null.
  - CLI con `node:util` `parseArgs`: `--url`, `--key` (env `RUMBO_DEVICE_KEY`), `--speed`
    (> 0, si no salir con código 2 y el mismo mensaje), `--tick`, `--seed` (2026).
  - Señales: `process.on('SIGINT'|'SIGTERM', …)` → `console.log('\nSimulador detenido.')` y
    `process.exit(0)`.
  - Tiempo: `performance.now()` como `time.monotonic()`; `setTimeout` en lugar de `sleep`; mantener
    300 s de refresco, 5 s de chequeo de velocidad, backoff 1→30 s.
  - PRNG con semilla: hace falta un generador propio. Para que `--seed` sea reproducible **dentro
    de Node**, basta uno simple (mulberry32, sfc32) con las mismas llamadas en el mismo orden:
    `random()`, `uniform(a,b) = a + (b-a)*random()`, `randint(a,b)`, `choice`, `choices(pesos)`.
    Para reproducir **los mismos números que Python** hay que implementar MT19937 con la siembra de
    CPython (`init_by_array` con el entero partido en palabras de 32 bits), `random()` de 53 bits
    (`(a>>5)*67108864+(b>>6))/9007199254740992`), `_randbelow` con `getrandbits` y rechazo (para
    `randint` y `choice`), y `choices` con pesos acumulados + `bisect` sobre `random()*total`. Los
    tests actuales dependen de semillas concretas (seed 1, 4, 9): con otro PRNG pueden necesitar
    otra semilla.
  - Respetar el orden de llamadas al RNG de `advance` (siempre `uniform`, aunque haya incidente) y
    el orden de inserción de `idle` (Map, no objeto con claves numéricas, que se reordenan).
  - `InProcessApi` en vitest: `app.request(\`/api/telemetry${path}\`, { method, headers:
    { 'X-Device-Key': KEY, 'Content-Type': 'application/json' }, body: payload ? JSON.stringify(payload)
    : undefined })`; si `status >= 400` lanzar `ApiError(status, (await res.json()).detail ?? '')`;
    si el cuerpo está vacío (204) devolver null. El simulador debe aceptar un `api` con
    `call()` asíncrono, así que `tick/advance/maybe_depart/load` pasan a ser `async`.
  - Unidad systemd: cambiar `ExecStart` a `node …/simulator.js --url http://127.0.0.1:8083 --speed 1`
    y revisar `MemoryMax=128M` (Node suele necesitar más que Python).
- Caddy no cambia: la ruta y el puerto siguen iguales.
