# Inventario E: seed, migraciones y el contrato visto desde el frontend

Escrito el 2026-12-02. Todo lo que dice «se midió» salió de una base desechable
(`RUMBO_DATABASE_PATH` en `/tmp/claude-1000/…`, `alembic upgrade head` y
`python -m app.seed`), que se borró después. No se tocó `backend/rumbo.db`.

## 1. Archivos y líneas

Backend:

| Archivo | Líneas | Qué es |
|---|---|---|
| `backend/app/seed.py` | 737 | Datos de prueba. Vacía la base y la llena. |
| `backend/app/models/__init__.py` | 25 | Importa los 12 modelos (registra `Base.metadata`). |
| `backend/app/models/user.py` | 21 | `users`, `ROLES` |
| `backend/app/models/session.py` | 22 | `sessions` |
| `backend/app/models/vehicle.py` | 26 | `vehicles`, `VEHICLE_TYPES`, `VEHICLE_STATUSES`, `BASES` |
| `backend/app/models/maintenance.py` | 44 | `maintenance_plans`, `maintenance_records` |
| `backend/app/models/odometer.py` | 21 | `odometer_readings`, `ODOMETER_SOURCES` |
| `backend/app/models/driver.py` | 28 | `drivers`, `LICENSE_TYPES`, propiedad `full_name` |
| `backend/app/models/assignment.py` | 25 | `assignments` |
| `backend/app/models/work_order.py` | 43 | `work_orders`, `PRIORITIES`, `WORK_ORDER_STATUSES`, propiedad `code` |
| `backend/app/models/trip.py` | 37 | `trips`, propiedad `distance_km` |
| `backend/app/models/telemetry.py` | 42 | `trip_positions`, `trip_events`, `EVENT_KINDS` |
| `backend/app/db.py` | 49 | `UTCDateTime`, `PRAGMA foreign_keys = ON` |
| `backend/migrations/versions/*.py` | 12 archivos, 30–57 líneas cada uno | Alembic |
| `backend/migrations/env.py` | — | `render_as_batch=True` |

El seed también usa: `app/maintenance.py` (`DEFAULT_PLANS`, `KINDS`, `add_months`),
`app/services/roads.py` (`ROUTE_WEIGHTS`, `destinations_from`),
`app/services/cargo.py` (`pick_cargo`, 57 líneas), `app/services/cedula.py`
(`check_digit`), `app/auth.py` (`hash_password`) y `app/clock.py`
(`LOCAL_TZ`, `local_today`, `utcnow`).

Frontend (contrato):

| Archivo | Líneas |
|---|---|
| `frontend/src/api/client.ts` | 48 |
| `frontend/src/api/types.ts` | 228 |
| `frontend/src/lib/format.ts` | — (fechas y dinero) |
| `frontend/src/lib/useLive.ts` | — (SSE) |
| `frontend/src/main.tsx`, `auth/AuthProvider.tsx` | — (401) |
| 20 páginas en `frontend/src/pages/` | 3.272 en total con `LiveMap.tsx` y `liveMap.ts` |
| `frontend/src/lib/format.test.ts`, `lib/liveMap.test.ts` | los únicos tests del frontend |

## 2. Esquema tabla por tabla

Convenciones de SQLite que el port debe respetar (la base de producción ya existe
con este formato):

- `id INTEGER NOT NULL … PRIMARY KEY (id)`: rowid, **sin** `AUTOINCREMENT`. Tras
  borrar todo, los ids vuelven a empezar en 1.
- `DATETIME` se guarda como texto `YYYY-MM-DD HH:MM:SS.ffffff`, en UTC y **sin
  zona**, siempre con 6 decimales (`2026-06-05 11:00:00.000000`). `UTCDateTime`
  rechaza fechas sin zona al escribir y les pone UTC al leer.
- `DATE` se guarda como `YYYY-MM-DD`.
- `BOOLEAN` se guarda como `0`/`1` (entero).
- `NUMERIC(10, 2)` tiene afinidad NUMERIC: SQLite guarda `REAL` o `INTEGER`
  (`19.00` queda como el entero `19`; `45.57` como real). No hay decimales exactos
  en disco.
- `PRAGMA foreign_keys = ON` en cada conexión (en `db.py` y también en la conexión
  `sqlite3` cruda de `maintenance.py`).
- Los `default=` de los modelos son del lado de Python. En la base solo hay
  `DEFAULT` en `users.role` y en `trips.client/cargo/weight_kg` (los puso una
  migración con `server_default`). Los tests usan `create_all`, que no los crea.

| Tabla | Columnas (tipo, nulo, default Python) | Únicos | FKs (ON DELETE) | Índices |
|---|---|---|---|---|
| `users` | `id` int PK; `name` varchar(120); `email` varchar(254); `password_hash` varchar(255); `active` bool, def `True`; `created_at` datetime, def `utcnow`; `role` varchar(20), def `"fleet_manager"` (y `DEFAULT 'fleet_manager'` en la base) | `email` | — | — |
| `sessions` | `token` varchar(64) **PK**; `user_id` int; `created_at`, `last_seen_at` datetime def `utcnow`; `expires_at` datetime | — | `user_id → users.id` CASCADE | `ix_sessions_user_id` |
| `vehicles` | `id`; `plate` varchar(8); `make`, `model` varchar(60); `year` int; `type` varchar(20); `base` varchar(20); `odometer_km` int def 0; `status` varchar(20) def `"active"`; `created_at` | `plate` | — | — |
| `maintenance_plans` | `id`; `vehicle_id` int; `kind` varchar(20); `interval_km` int **nulo**; `interval_months` int **nulo**; `last_done_on` date; `last_done_km` int; `created_at` | — | `vehicle_id → vehicles.id` CASCADE | `ix_maintenance_plans_vehicle_id` |
| `maintenance_records` | `id`; `plan_id` int **nulo**; `vehicle_id` int; `kind` varchar(20); `performed_on` date; `odometer_km` int; `shop` varchar(120); `cost_usd` numeric(10,2); `notes` varchar(500) def `""`; `created_at` | — | `plan_id → maintenance_plans.id` SET NULL; `vehicle_id → vehicles.id` CASCADE | `ix_…_plan_id`, `ix_…_vehicle_id` |
| `odometer_readings` | `id`; `vehicle_id` int; `reading_km` int; `recorded_at` datetime def `utcnow`; `source` varchar(20) def `"manual"` (`initial`, `manual`, `maintenance`, `trip`) | — | `vehicle_id → vehicles.id` CASCADE | `ix_odometer_readings_vehicle_id` |
| `drivers` | `id`; `first_name`, `last_name` varchar(80); `cedula` varchar(10); `phone` varchar(20) def `""`; `license_type` varchar(1) (`C`, `E`); `license_expires_on` date; `base` varchar(20); `active` bool def `True`; `created_at` | `cedula` | — | — |
| `assignments` | `id`; `driver_id` int; `vehicle_id` int; `starts_on` date; `ends_on` date **nulo** (nulo = vigente); `created_at` | — | `driver_id → drivers.id` y `vehicle_id → vehicles.id`, **sin** ON DELETE | `ix_assignments_driver_id`, `ix_assignments_vehicle_id` |
| `work_orders` | `id`; `number` int; `vehicle_id` int; `plan_id` int **nulo**; `description` varchar(500); `priority` varchar(10) def `"medium"`; `status` varchar(20) def `"open"`; `assignee_id` int **nulo**; `labor_usd`, `parts_usd` numeric(10,2) def `0`; `opened_at` datetime def `utcnow`; `started_at`, `completed_at`, `cancelled_at` datetime **nulos**. **No tiene `created_at`.** | `number` | `vehicle_id → vehicles.id` (sin acción); `plan_id → maintenance_plans.id` SET NULL; `assignee_id → users.id` (sin acción) | `ix_work_orders_assignee_id`, `ix_work_orders_vehicle_id` (no hay índice en `plan_id`) |
| `trips` | `id`; `vehicle_id`, `driver_id` int; `origin`, `destination` varchar(40); `departed_at` datetime; `arrived_at` datetime **nulo** (nulo = en ruta); `start_km` int; `end_km` int **nulo**; `created_at`; `client`, `cargo` varchar(120) def `""`; `weight_kg` int def 0 (los tres con `DEFAULT` en la base, `weight_kg` como `DEFAULT '0'`) | — | `vehicle_id`, `driver_id` sin acción | `ix_trips_driver_id`, `ix_trips_vehicle_id` |
| `trip_positions` | `id`; `trip_id` int; `recorded_at` datetime def `utcnow`; `lat`, `lon`, `km` DOUBLE; `speed_kmh` DOUBLE def 0 | — | `trip_id → trips.id` CASCADE | compuesto `ix_trip_positions_trip_id_recorded_at (trip_id, recorded_at)` (no hay uno solo en `trip_id`) |
| `trip_events` | `id`; `trip_id` int; `kind` varchar(20) (`departed`, `passed`, `incident`, `incident_cleared`, `arrived`); `occurred_at` datetime def `utcnow`; `place` varchar(60) def `""`; `detail` varchar(200) def `""`; `delay_minutes` int **nulo**; `cleared_at` datetime **nulo** (nulo = incidente abierto) | — | `trip_id → trips.id` CASCADE | `ix_trip_events_trip_id`, `ix_trip_events_occurred_at` |

Propiedades calculadas (no son columnas): `Driver.full_name` = `first_name + " " +
last_name`; `WorkOrder.code` = `OT-` + número con 4 dígitos; `Trip.distance_km` =
`end_km - start_km` o nulo.

Ninguna tabla tiene CHECK de enums: los valores válidos solo los controla el código.

Se comprobó: `alembic check` sobre la base migrada dice «No new upgrade operations
detected». La única diferencia entre `alembic upgrade head` y `create_all` es el
orden de las columnas (`users.role` y `trips.client/cargo/weight_kg` quedan al
final, porque se agregaron con `ADD COLUMN`) y los `DEFAULT` de la base.

## 3. Migraciones, una línea cada una

Cadena lineal, sin ramas. Fecha = la del nombre del archivo.

1. `3f9a1c2b7d10` (2026-01-15): crea `users` (sin `role`) y `sessions` con el índice en `user_id`.
2. `8b2e4f6a9c31` (2026-01-26): crea `vehicles` con `plate` único.
3. `c47d0e2a5b18` (2026-02-02): crea `maintenance_plans` (FK CASCADE a vehículos).
4. `5e1b9d7f3a62` (2026-02-23): crea `maintenance_records` (plan SET NULL, vehículo CASCADE).
5. `a91c3e5d7f04` (2026-04-27): **batch**: agrega `users.role` con `server_default 'fleet_manager'`. Los usuarios que ya existían quedan como jefes de flota; el admin se asignaba a mano.
6. `d3f8a2c6e914` (2026-07-06): crea `odometer_readings` y **migra datos**: copia `vehicles.odometer_km` como lectura `initial` con `recorded_at = vehicles.created_at`.
7. `6c2f8e0b4d57` (2026-07-20): crea `drivers` con `cedula` única.
8. `b7e4c1a3f285` (2026-08-10): crea `assignments` (FKs sin ON DELETE).
9. `e8a5b2d9c716` (2026-09-14): crea `work_orders` con `number` único.
10. `f19c6d3e8a40` (2026-09-28): crea `trips`.
11. `4b7d2e9a1c60` (2026-12-01): **batch**: agrega `trips.client`, `cargo` (`''`) y `weight_kg` (`'0'`).
12. `9e3c5a7b2d14` (2026-12-01): crea `trip_positions` (índice compuesto) y `trip_events`.

Lo que solo tiene sentido por la historia: los `server_default` de 5 y 11 (servían
para filas viejas), y el INSERT de 6 (no hacía falta con una base vacía). Las dos
últimas tienen `Create Date` redondo (`10:10:00.000000`): se escribieron a mano.
Según `plan.md` no hay datos de producción que conservar, así que el port puede
partir de **una** migración inicial con el esquema final. Ojo: `make prod-db`
copia la base de producción para desarrollar. Si esa base tiene filas, el port debe
leer el mismo formato de texto de fechas y la misma tabla `alembic_version` (o
ignorarla).

## 4. El seed

### Pasos, en orden (`main()`)

1. `rng = random.Random(2026)`; `today = local_today()` (fecha de Ecuador).
2. `reset`: `DELETE FROM` las 12 tablas, de hijas a padres (`reversed(sorted_tables)`).
   Borra también `sessions` (todos quedan deslogueados), `trip_positions` y
   `trip_events`. No toca `alembic_version`. No crea tablas: necesita la base ya migrada.
3. `seed_users`: 5 usuarios con el mismo hash.
4. `seed_vehicles` y `flush` (para tener ids).
5. `seed_maintenance_plans` y `flush`.
6. `seed_maintenance_records`.
7. `seed_odometer_readings` (y además cambia `vehicles.created_at`).
8. `seed_drivers` y `flush`.
9. `seed_assignments`.
10. `seed_work_orders` (cambia 3 vehículos a `in_shop` y escribe `notes` en 7 registros).
11. `seed_trips`.
12. Un solo `commit`. Imprime la contraseña.

### Volúmenes medidos (con hoy = 2026-12-02, corrido a las 22:37 de Ecuador)

| Tabla | Filas | Detalle |
|---|---|---|
| `users` | 5 | `admin@rumbo.ec` (admin, Gabriela Peña), `flota@rumbo.ec` (fleet_manager, Jorge Calle), `taller@rumbo.ec`, `byron.guaman@rumbo.ec`, `santiago.ochoa@rumbo.ec` (mechanic). Todos activos. |
| `vehicles` | 40 | 8 pesados, 18 livianos, 8 furgonetas, 6 camionetas (la lista `FLEET`). 22 Cuenca / 18 Guayaquil (60 % al azar). Estados: 34 `active`, 3 `in_shop`, 1 `out_of_service`, 2 `retired` (los 2 más viejos dados de baja, el 3.º fuera de servicio). |
| `maintenance_plans` | 214 | Los de `DEFAULT_PLANS` por tipo (6 para camiones, 5 para furgonetas y camionetas), salvo los dados de baja. ~10 % vencidos. Uno vence hoy por fecha y otro justo en el km actual. |
| `maintenance_records` | 617 | 2 a 4 por plan hacia atrás, sin pasar del 1 de enero del año del vehículo. El más reciente coincide con el plan. Fechas de 2019-08-24 a 2026-11-28. 7 con `notes` = `OT-00NN: …`. |
| `odometer_readings` | 436 | 40 `initial` (2026-01-26 a las 9:xx) + 396 `manual` (una cada 26–34 días en días laborables desde GO_LIVE+30 hasta hoy−7, y una final hace 20–300 minutos). Los dados de baja solo tienen la inicial. Nunca `maintenance` ni `trip`. |
| `drivers` | 40 | 8 E Cuenca, 5 E Guayaquil, 14 C Cuenca, 13 C Guayaquil. 38 activos (`drivers[25]` y `[39]` inactivos). 1 licencia vencida (`[20]`, hace 12 días), 2 por vencer (`[5]` en 9 días, `[30]` en 24). |
| `assignments` | 55 | 35 vigentes, 20 cerradas. Cada sede deja un vehículo sin conductor (su conductor renunció hace 20–45 días). Cada 4 parejas se intercambian vehículos entre GO_LIVE+60 y +200 días. |
| `work_orders` | 24 | 13 `completed` (7 salen de registros del «Taller interno» de los últimos 30 días, con `plan_id`; 6 reparaciones), 3 `in_progress` (sus vehículos pasan a `in_shop`), 6 `open` (3 sin mecánico), 2 `cancelled`. Numeradas 1–24 por `opened_at`. |
| `trips` | 3.342 | Ida y vuelta durante 180 días para cada vehículo no dado de baja, con el conductor vigente en esa fecha. 4 en ruta ahora (sin `arrived_at`, salieron hace 30–150 minutos). Primer viaje: hoy−180 días. El vehículo `out_of_service` y los dados de baja no tienen viajes. 92 viajes son de conductores hoy inactivos. |
| `sessions`, `trip_positions`, `trip_events` | 0 | Vacías. |

### Dependencia de la fecha

- `today = local_today()` (Ecuador) define casi todo. `utcnow()` (la hora exacta)
  define la última lectura de odómetro de cada vehículo y la salida de los 4 viajes
  en ruta, y los `created_at` que pone el default (`users`, `maintenance_plans`,
  `maintenance_records`, `assignments`).
- Fija: `GO_LIVE = 2026-01-26` (alta de la flota, lecturas iniciales, inicio de las
  asignaciones). `drivers.created_at` = GO_LIVE + 180–190 días a las 10:00.
- Ventanas relativas a hoy: viajes = 180 días (hasta ayer; hasta hoy−4 para los
  `in_shop`); órdenes = último mes (completadas 4–30 días, en curso 0–3, abiertas
  0–6, canceladas 8–25); registros que generan órdenes = últimos 30 días; lecturas
  = desde GO_LIVE+30 hasta hoy−7, más una de hoy.
- El kilometraje de cada vehículo depende de `today.year − year` (y de un
  `random()`): `km_per_day` = `odometer_km / días desde el 1 de enero del año`.
  `km_on(día)` retrocede linealmente desde hoy. Todo lo demás (planes, registros,
  lecturas, viajes) se deriva de ahí.
- El **número** de filas cambia con la fecha (lecturas crecen un mes a la vez desde
  GO_LIVE; registros y viajes dependen del km/día). Y como la cantidad de llamadas
  al azar depende de cuántas vueltas dan los bucles, la secuencia del azar después
  de los planes también cambia con la fecha.
- Se comprobó: dos corridas el mismo día dan exactamente las mismas placas, cédulas,
  cantidad de viajes y suma de `end_km`.

### El azar

Un solo `random.Random(2026)` (Mersenne Twister de CPython), consumido en este
orden y por estas funciones: `seed_vehicles` (`random`, `randint`) → `make_plate`
(`choice`, `randint`) → `seed_maintenance_plans` (`uniform`) →
`seed_maintenance_records` (`randint`, `uniform`, `choice`) →
`seed_odometer_readings` (`randint`) → `seed_drivers` (`sample`, `choice`,
`randint`) → `make_cedula` (`choice`, `randint`) → `seed_assignments`
(`randrange`, `randint`) → `seed_work_orders` (`randint`, `choice`, `uniform`,
`sample`) → `seed_trips` (`sample`, `choices` con pesos, `randint`, `uniform`) →
`pick_cargo` (`choice`, `uniform`). Usa `random()`, `randint`, `randrange`,
`choice`, `choices(weights=…)`, `sample` y `uniform`.

No vienen del `rng`: el hash argon2 (sal aleatoria del sistema) y todos los
`utcnow()`.

El orden de iteración también cuenta: `routes_from` ordena destinos por peso con un
sort estable sobre el orden de `roads._all_roads()` (ida y vuelta de cada carretera
de `_ROADS`), y `rng.choices` depende de ese orden.

### Contraseñas

`DEMO_PASSWORD = "rumbo2026"`, la misma para los 5 usuarios. Se calcula **un** hash
(`$argon2id$v=19$m=65536,t=3,p=4$…`, parámetros por defecto de `argon2-cffi`) y se
reutiliza. El port debe verificar estos hashes tal cual (la base de producción tiene
los mismos).

### Lo que el seed deja vacío o fijo

- Tablas vacías: `sessions`, `trip_positions`, `trip_events`. Los 4 viajes en ruta
  no tienen posiciones: «En vivo» estima el km por el tiempo hasta que el simulador
  (`make simulate`) los retoma (test `test_a_seeded_trip_without_positions_is_resumed_mid_road`).
- `odometer_readings.source`: nunca `maintenance` ni `trip`.
- `maintenance_records.notes`: `""` salvo 7. `plan_id` nunca nulo.
- `work_orders.plan_id`: solo en 7. `cancelled_at` solo en 2. Órdenes abiertas con
  costos `0.00`.
- `users`: ninguno inactivo.
- `trips.client/cargo/weight_kg`: siempre llenos (a diferencia de los que crea el
  formulario del frontend, que no los manda).
- `drivers.phone`: siempre `09` + 8 dígitos.

## 5. El contrato visto desde el frontend

### Cliente (`api/client.ts`)

- `api<T>(path, {method, body, params})` llama a `/api${path}`, con cookies del
  mismo origen (`credentials: 'same-origin'`). La cookie es `rumbo_session`
  (httpOnly, `SameSite=lax`, `Path=/`).
- `Content-Type: application/json` solo si hay `body`.
- `params`: se omiten `undefined`, `null` y `''`; los booleanos van como
  `"true"`/`"false"`.
- `204` → devuelve `undefined` sin leer el cuerpo.
- Si no es `ok`: el mensaje sale de `detail` si es string; si `detail` es lista,
  de `detail[0].msg`; si no, `Error {status}`. Si el cuerpo no es JSON, también
  `Error {status}`. `ErrorMessage` muestra `error.message` tal cual.
- Formas de error que se midieron:
  - `HTTPException`: `{"detail": "Vehículo no encontrado"}` (texto en español).
  - Validación de FastAPI (422): `{"detail": [{"type", "loc", "msg", "input", "ctx"}]}`.
    El frontend muestra **solo el primer `msg`**, y en inglés salvo los validadores
    propios: `"Value error, Cédula inválida"`, `"Value error, La placa debe tener el formato ABC-1234"`,
    `"String should have at least 1 character"`, `"Extra inputs are not permitted"`,
    `"value is not a valid email address: An email address must have an @-sign."`,
    `"Input should be 'open' or 'closed'"`. El prefijo `Value error, ` es de pydantic.
  - `maintenance.py` usa 422 con `detail` string (`"Tipo de mantenimiento inválido"`).

### 401

- `GET /api/auth/me` sin sesión → 401 `{"detail": "Sesión no válida o expirada"}`.
  `AuthProvider.fetchMe` lo convierte en `null` (no es error).
- Login fallido → 401 `"Correo o contraseña incorrectos"` (mismo texto para correo
  o contraseña). Lo muestra `LoginPage`.
- Cualquier **query** con 401 → `QueryCache.onError` pone `['me']` en `null` y
  `RequireAuth` manda a `/login` guardando `from`. Las **mutaciones** con 401 no
  hacen eso: solo muestran el mensaje.
- 403 → `"No tiene permiso para esta acción"`, se muestra como error normal.
- Cada request autenticado extiende la sesión 8 h (`session_hours`).

### Formatos

- **Fecha-hora** (REST, pydantic): ISO en UTC con `Z`, con microsegundos solo si no
  son cero: `"2026-01-26T14:56:00Z"`, `"2026-12-03T02:25:52.094654Z"`.
- **Fecha-hora** (SSE, `json.dumps` + `isoformat()`): `"…+00:00"` en vez de `Z`.
  `useLive` ordena los viajes con `a.eta.localeCompare(b.eta)` mezclando los dos
  formatos.
- **Fecha-hora** cruda de `maintenance.py`: `created_at` sale como texto de la base,
  sin zona y con espacio: `"2026-12-03 03:37:52.083615"`. El frontend no lo usa.
- **Fecha**: `"YYYY-MM-DD"` (`last_done_on`, `next_due_on`, `performed_on`,
  `starts_on`, `ends_on`, `license_expires_on`).
- El frontend muestra todo en `America/Guayaquil`. Manda fecha-hora como
  `"YYYY-MM-DDTHH:mm:00-05:00"` (`inputToIso`) y fechas como `"YYYY-MM-DD"`.
- **Dinero**: siempre string en JSON. Pydantic (`Decimal`) en órdenes:
  `labor_usd`, `parts_usd`, `total_usd`. Al leer de la base salen con 2 decimales
  (`"19.00"`, `"255.25"`). **Pero** la respuesta del `PATCH` devuelve lo que llegó sin
  normalizar: con `{"labor_usd": "10.5", "parts_usd": 3}` responde `"10.5"`, `"3"`,
  `"13.5"`; el `GET` siguiente da `"10.50"`, `"3.00"`, `"13.50"`.
  `maintenance.py` da `cost_usd` con `"%.2f" % float(...)`. El frontend acepta
  string o número (`formatMoney(Number(x))`, probado con `'85.5'` → `$85,50`).
- **Números**: km enteros; `km_done` con 1 decimal; `lat/lon` hasta 5 decimales;
  `points[].km` float (`0.0` se serializa `0.0` en Python y `0` en JS: igual en JSON).

### Tabla: endpoint → tipo TS → campos que se usan

«No usados» = el backend los manda y el frontend nunca los lee.

| Endpoint | Lo que manda el frontend | Tipo TS | Campos usados | No usados / notas |
|---|---|---|---|---|
| `GET /auth/me` | — | `User` | `id`, `name`, `role` | `email`, `active` aquí no |
| `POST /auth/login` | `{email, password}` | `User` | igual que `/me` (se guarda en `['me']`) | — |
| `POST /auth/logout` | sin body | 204 | — | — |
| `GET /users` | — | `User[]` | `id`, `name`, `email`, `role`, `active` | — |
| `POST /users` | `{name, email, role, password}` | `User` | solo invalida | — |
| `PATCH /users/{id}` | `{role}` o `{active}` | `User` | solo invalida | el backend también acepta `name`, `password` |
| `GET /vehicles` | `q`, `status`, `base`, `type`, `page`, `page_size` (10 o 100) | `Page<Vehicle>` | `id`, `plate`, `make`, `model`, `year`, `type`, `base`, `odometer_km`, `status`; `total/page/page_size` | sin `status` excluye `retired` |
| `GET /vehicles/{id}` | — | `Vehicle` | todos, incluido `created_at` | — |
| `POST /vehicles` | `{plate, make, model, year:number, type, base, odometer_km:number, status}` | `Vehicle` | `id` | luego `POST /maintenance/vehicles/{id}/plans/defaults` si se marcó |
| `PATCH /vehicles/{id}` | `{make, model, year, type, base, status}` | `Vehicle` | `id` | `extra="forbid"`: no manda `plate` ni `odometer_km` |
| `GET /vehicles/{id}/odometer` | — | `OdometerReading[]` | todos (`slice(0, 8)`) | — |
| `POST /vehicles/{id}/odometer` | `{reading_km:number}` | — | nada | `recorded_at` opcional, el frontend no lo manda |
| `GET /vehicles/{id}/assignments` | — | `Assignment[]` | `id`, `driver_id`, `driver_name`, `starts_on`, `ends_on` | `vehicle_id`, `plate` aquí no |
| `GET /drivers/{id}/assignments` | — | `Assignment[]` | `id`, `vehicle_id`, `plate`, `starts_on`, `ends_on` | `driver_*` aquí no |
| `POST /assignments` | `{driver_id, vehicle_id, starts_on:"YYYY-MM-DD"}` | — | nada | — |
| `POST /assignments/{id}/end` | `{}` | — | nada | `ends_on` opcional |
| `GET /drivers` | `q`, `base`, `include_inactive`, `page`, `page_size` (10 o 100) | `Page<Driver>` | `id`, `first_name`, `last_name`, `cedula`, `phone`, `license_type`, `license_expires_on`, `base`, `active` | `full_name`, `created_at` |
| `GET /drivers/{id}` | — | `Driver` | los de arriba + `full_name` | `created_at` |
| `POST /drivers`, `PATCH /drivers/{id}` | el formulario entero: `{first_name, last_name, cedula, phone, license_type, license_expires_on, base, active}` (el PATCH también) | `Driver` | `id` | — |
| `GET /trips` | `status=open&page_size=100`; `status=closed&page&page_size`; `vehicle_id` o `driver_id` + `page`, `page_size` | `Page<Trip>` | `id`, `vehicle_id`, `plate`, `driver_id`, `driver_name`, `origin`, `destination`, `departed_at`, `arrived_at`, `start_km`, `distance_km` | **`end_km`, `client`, `cargo`, `weight_kg`** |
| `GET /trips/cities` | — | `string[]` | todo | — |
| `POST /trips` | `{vehicle_id, driver_id, origin, destination, departed_at}` | `Trip` | nada | no manda `client/cargo/weight_kg/start_km` (quedan `""`, `""`, `0`, y el km del vehículo) |
| `POST /trips/{id}/close` | `{arrived_at, end_km:number}` | `Trip` | nada | — |
| `GET /work-orders` | `status`, `vehicle_id`, `page`, `page_size` | `Page<WorkOrder>` | `id`, `code`, `vehicle_id`, `plate`, `description`, `priority`, `assignee_name`, `opened_at` (con `formatDate`), `total_usd`, `status` | **`number`** nunca se usa |
| `GET /work-orders/{id}` | — | `WorkOrder` | `code`, `status`, `description`, `vehicle_id`, `plate`, `priority`, `assignee_id`, `assignee_name`, `plan_id` (solo si es verdadero), `opened_at`, `started_at`, `completed_at`, `cancelled_at`, `labor_usd`, `parts_usd`, `total_usd` | `number` |
| `POST /work-orders` | `{vehicle_id, plan_id|null, description, priority, assignee_id|null}` | `WorkOrder` | `id` (para navegar) | — |
| `PATCH /work-orders/{id}` | `{labor_usd, parts_usd}` (strings del input) o `{assignee_id|null}` | `WorkOrder` | nada | — |
| `POST /work-orders/{id}/transition` | `{to}` o `{to:"completed", odometer_km?}` | `WorkOrder` | nada | — |
| `GET /work-orders/mechanics` | — | `Mechanic[]` | `id`, `name` | solo admin/jefe de flota |
| `GET /maintenance/kinds` | — | `{value,label}[]` | todo (como opciones de `Select`) | — |
| `GET /maintenance/vehicles/{id}/plans` | — | `MaintenancePlan[]` | `id`, `kind_label`, `interval_km`, `interval_months`, `last_done_on`, `last_done_km`, `next_due_on`, `next_due_km`, `days_left`, `km_left`, `status` | `vehicle_id`, `kind`, **`created_at`** (no está en el tipo) |
| `POST /maintenance/vehicles/{id}/plans` | `{kind, interval_km, interval_months, last_done_on, last_done_km}`: **todo string** de inputs (`""` si vacío) | — | nada | la respuesta no trae `status` ni `next_due_*` |
| `POST /maintenance/vehicles/{id}/plans/defaults` | sin body | — | nada | igual: sin `status` |
| `DELETE /maintenance/plans/{id}` | — | 204 | — | — |
| `PUT /maintenance/plans/{id}` | **el frontend no lo llama** | — | — | — |
| `GET /maintenance/plans` | `q`, `status`, `page`, `page_size` | `Page<FleetPlan>` | `id`, `vehicle_id`, `plate`, `make`, `model`, `kind_label`, `next_due_*`, `days_left`, `km_left`, `status` | **`odometer_km`** (en el tipo, no se usa), `kind`, `interval_*`, `last_done_*`, `created_at` |
| `GET /maintenance/vehicles/{id}/records` | — | `MaintenanceRecord[]` | `id`, `performed_on`, `kind_label`, `odometer_km`, `shop`, `cost_usd`, `notes` | `plan_id`, `vehicle_id`, `kind`, **`created_at`** (no está en el tipo) |
| `POST /maintenance/records` | `{plan_id:number, performed_on, odometer_km, shop, cost_usd, notes}`: **`odometer_km` y `cost_usd` como string** | — | nada | — |
| `GET /dashboard` | — | `Dashboard` | `maintenance.{overdue, due_soon, due_soon_days, due_soon_km, items[]}`; en `items` `id`, `vehicle_id`, `plate`, `kind_label`, `next_due_*`, `days_left`, `km_left`, `status`; `vehicles_by_status.{active,in_shop,out_of_service}`; `vehicles_without_driver[].{id,plate,make,model,base}` | para `mechanic` faltan `vehicles_by_status` y `vehicles_without_driver` (el tipo los marca opcionales). `vehicles_by_status.retired` no se usa. Los `items` traen todas las columnas crudas (`created_at`, `odometer_km`…) |
| `GET /live` | — | `LiveSnapshot` | `roads`, `cities`, `trips`, `events` | **`server_time`** |
| `LiveTrip` (en `/live` y SSE `trip`) | — | `LiveTrip` | `id`, `plate`, `vehicle_type`, `driver_name`, `origin`, `destination`, `departed_at`, `client`, `cargo`, `weight_kg`, `km_done`, `km_total`, `speed_kmh`, `last_seen_at`, `near`, `eta`, `incidents[]` (todos sus campos) | **`vehicle_id`, `lat`, `lon`** (el mapa ubica al camión con `km_done` sobre la carretera) |
| `LiveEvent` (en `/live` y SSE `event`) | — | `LiveEvent` | `id`, `trip_id`, `plate`, `kind`, `occurred_at`, `place`, `message` | `detail`, `delay_minutes` |
| `GET /live/stream` (SSE, `EventSource`) | — | eventos `trip` (LiveTrip), `event` (LiveEvent), `closed` (`{id}`), `simulation` (Simulation) | todo | el backend manda `retry: 3000` y `: latido` cada 15 s |
| `GET /live/simulation`, `PUT /live/simulation` | PUT `{speed:number}` | `Simulation` | `speed`, `until`, `set_by` | solo admin |

Endpoints que existen y el frontend no llama: `GET /api/health`,
`PUT /api/maintenance/plans/{id}` y todo `/api/telemetry/*` (los usa el simulador
con la cabecera `X-Device-Key`).

Campos que el frontend espera y podrían faltar: ninguno en REST con los datos del
seed. Los riesgos son de forma: `MaintenancePlan.status` y `next_due_*` faltan en
las respuestas de crear plan y de `defaults` (el tipo los marca opcionales y el
frontend no los lee ahí); `Dashboard` sin las dos claves para mecánicos. En SSE,
`LiveTrip` no pasa por el esquema pydantic (es el dict de `trip_view`), así que si
el port cambia algo en `trip_view` el SSE no lo validará.

## 6. Tests que tocan esto, y «Huecos»

- Frontend: `lib/format.test.ts` fija los formatos que el frontend espera
  (`formatMoney('85.5')` → `$85,50`; fechas-hora UTC con `Z` pasadas a hora de
  Ecuador). `lib/liveMap.test.ts` usa el tipo `LiveRoad` (`origin`, `destination`,
  `km`, `points[]` con `name/lat/lon/km`). No hay ningún test que mire respuestas
  reales de la API.
- Backend: ningún test importa `app.seed`. Ningún test corre las migraciones
  (`conftest.py` usa `drop_all` + `create_all`). `test_simulator.py` sí depende de un
  viaje «como los del seed» (sin posiciones), pero lo arma a mano.

Huecos:

1. El seed no tiene test. No hay nada que fije sus volúmenes ni sus invariantes.
2. Las migraciones no tienen test (ni `upgrade head` desde cero ni la migración de
   datos de `d3f8a2c6e914`).
3. No hay snapshot de la forma de las respuestas. Fase 0 lo pide.
4. No hay test de las formas de error (`detail` string vs lista) ni del texto de
   los mensajes de pydantic que el usuario ve.
5. No hay test del formato del dinero (`"10.5"` en el PATCH vs `"10.50"` en el GET).
6. No hay test de los eventos SSE ni de su formato de fechas.

## 7. Rarezas, posibles errores

1. **El frontend muestra un día menos en todas las fechas sin hora.**
   `formatDate("2026-03-06")` da `05/03/2026`: `new Date("YYYY-MM-DD")` es medianoche
   UTC y se formatea en `America/Guayaquil` (se comprobó con Node). Afecta
   `license_expires_on`, `starts_on`, `ends_on`, `last_done_on`, `next_due_on`,
   `performed_on`. No es del port, pero el port **no** debe «arreglarlo» cambiando el
   formato de la API.
2. **Dinero no normalizado en el PATCH de órdenes**: la respuesta repite el
   `Decimal` recibido (`"10.5"`, `"3"`), el GET da `"10.50"`. En disco es REAL o
   INTEGER, con los errores de coma flotante de siempre.
3. **Fechas en dos formatos**: `Z` en REST y `+00:00` en SSE; `created_at` crudo y
   sin zona en `maintenance.py`.
4. `maintenance.py` usa `datetime.date.today()` (zona del servidor) para
   `days_left`, para el «hoy» de `defaults` y para rechazar fechas futuras; el seed y
   el resto usan `local_today()` (Ecuador). En un servidor en UTC, después de las
   19:00 de Ecuador los dos «hoy» difieren en un día.
5. `MaintenanceRepository.all_plans` arma el `LIKE` con `%` de Python:
   `"… LIKE '%%%s%%'" % q.upper()`. Es inyección SQL con el parámetro `q` de
   `GET /api/maintenance/plans`. El port debe usar parámetros (y conservar el
   `upper()`).
6. El seed puede crear fechas en el futuro si se corre temprano: órdenes abiertas o
   en curso de hoy con `opened_at` a las 7–11 h y `started_at` a las 14 h; un
   registro del taller interno de hoy con `completed_at` a las 12–17 h. A las 22:37
   no pasó, a las 8:00 sí pasaría.
7. Los conductores se «crean» entre GO_LIVE+180 y +190 días (fin de julio de 2026),
   pero manejan viajes y tienen asignaciones desde GO_LIVE (enero). Los viajes
   empiezan hoy−180 días, que hoy es 2026-06-05; antes del 2026-07-25 la ventana
   empezaría antes de GO_LIVE y esos días no tendrían conductor.
8. El caso «vence hoy por fecha» usa `add_months(today, -n)`; a fin de mes la vuelta
   no da hoy (31-mar −4 meses = 30-nov, +4 = 30-mar). El caso «vence en el km» queda
   con `km_left = 0`, que es `due_soon`, no `overdue`.
9. El vehículo `out_of_service` nunca tuvo asignación (el filtro es `active` o
   `in_shop`), así que su bucle de viajes avanza día por día sin crear nada.
10. `vehicles.created_at` se inserta con `utcnow` y luego se cambia a GO_LIVE dentro
    de `seed_odometer_readings`: una función de lecturas modifica vehículos.
11. `reset` borra `sessions`: correr el seed desloguea a todos.
12. El seed usa `print` y no se puede correr para una fecha dada: lee el reloj
    directamente.
13. `FleetPlan.odometer_km`, `WorkOrder.number`, `Trip.end_km/client/cargo/weight_kg`,
    `LiveTrip.lat/lon/vehicle_id` y `server_time` viajan y no se usan.
14. Las FKs de `assignments`, `trips` y `work_orders` a `vehicles`, `drivers` y
    `users` no tienen ON DELETE: con `foreign_keys = ON`, borrar un vehículo con
    historia falla. Hoy no hay endpoint que borre vehículos, conductores ni usuarios.

## 8. Notas para el port

### Seed en TypeScript

- Hacer que el seed reciba `today` (fecha de Ecuador) y `now` (instante UTC) como
  parámetros. `main` los toma del reloj. Así se puede testear y comparar.
- PRNG con semilla. Dos caminos:
  1. **Igual byte a byte**: portar MT19937 con `init_by_array([2026])` y los
     algoritmos de CPython 3: `random()` (53 bits de dos salidas de 32:
     `(a>>5)*67108864+(b>>6)) / 2**53`), `_randbelow` con `getrandbits` y rechazo
     (lo usan `randint`, `randrange`, `choice`), `uniform` = `a+(b-a)*random()`,
     `choices` con pesos (acumulados + `random()*total` + bisect), y `sample` (elige
     entre el método de lista o de conjunto según el tamaño). Son unas 150 líneas y
     permiten comparar con el seed de Python para una fecha fija (habría que
     congelar `local_today` y `utcnow` del lado de Python, por ejemplo llamando a las
     funciones `seed_*` con un `today` fijo).
  2. **Mismas reglas, otros datos**: cualquier PRNG con semilla (p. ej. mulberry32)
     y tests de invariantes. Más simple. Recomiendo este, salvo que alguna fase pida
     una base idéntica.
- Invariantes que un test del seed debería fijar (y que el seed de Python cumple
  hoy): 5 usuarios con esos correos y roles; 40 vehículos con la mezcla de `FLEET`;
  2 `retired`, 1 `out_of_service`, 3 `in_shop`; 40 conductores (8/5/14/13), 2
  inactivos, 1 licencia vencida y 2 por vencer; cada vehículo `active`/`in_shop`
  tiene a lo sumo una asignación vigente y exactamente 2 vehículos sin conductor;
  ningún conductor con dos asignaciones vigentes; pesados solo con licencia E;
  24 órdenes 13/3/6/2, números 1–24 por `opened_at`; 4 viajes abiertos; en cada
  vehículo los viajes no se pisan y el odómetro solo sube; ningún `end_km` pasa
  del `odometer_km` del vehículo; ningún plan para un `retired`; todo
  `maintenance_records.plan_id` existe; correr dos veces con la misma fecha da lo
  mismo.
- Hash: `argon2id` compatible con `argon2-cffi` (m=65536, t=3, p=4). Calcularlo una
  vez y reutilizarlo, como hoy.
- Mantener el orden de `reset` (hijas a padres) o desactivar FKs durante el borrado.

### Drizzle (sqlite-core) equivalente

- `integer('id').primaryKey()` sin `autoIncrement` (rowid, como hoy).
- Fechas-hora: `text` con el formato exacto `YYYY-MM-DD HH:MM:SS.ffffff` en UTC, sin
  zona. Hace falta un `customType` que lea y escriba ese formato (Drizzle con
  `mode: 'timestamp'` guarda epoch en entero, que **no** es compatible). Las
  comparaciones en SQL (`recorded_at >= ?`, `last_done_on <= ?`) dependen de que el
  texto ordene bien.
- Fechas: `text` `YYYY-MM-DD`.
- Booleanos: `integer({ mode: 'boolean' })` (0/1).
- Dinero: hoy es NUMERIC/REAL. Con `numeric` o `real` de Drizzle se lee un `number`;
  al responder hay que formatear a string con 2 decimales (`toFixed(2)`), salvo
  que se quiera copiar también la rareza del PATCH. Si se prefiere exactitud, guardar
  centavos en entero cambia el formato en disco: decidirlo explícitamente.
- `real` para `lat`, `lon`, `km`, `speed_kmh`.
- `unique()` en `users.email`, `vehicles.plate`, `drivers.cedula`,
  `work_orders.number`.
- FKs con `onDelete: 'cascade'` / `'set null'` donde corresponde, y sin acción en el
  resto (ver tabla de la sección 2). `PRAGMA foreign_keys = ON` en cada conexión de
  `node:sqlite`.
- Índices con los mismos nombres (`ix_<tabla>_<columna>`, y el compuesto
  `ix_trip_positions_trip_id_recorded_at`), para que una base de producción
  migrada con Alembic y una creada por Drizzle sean equivalentes.
- `DEFAULT` en la base: `users.role` `'fleet_manager'`, `trips.client`/`cargo` `''`,
  `trips.weight_kg` `0`. Los demás defaults (`utcnow`, `active`, `status`…) son de
  aplicación: ponerlos con `$defaultFn` o en el código.
- Primera migración de Drizzle = esquema final. Para la base de producción
  existente: marcarla como aplicada sin ejecutarla (o comprobar el esquema), no
  recrear tablas.

### Qué debe capturar un snapshot de la forma del contrato

- Por cada endpoint que usa el frontend (tabla de la sección 5) y por rol (admin,
  fleet_manager, mechanic): código de estado, **conjunto y orden de claves**, tipo
  JSON de cada valor (string / number / boolean / null / array / object) y si puede
  ser null. Para listas, la forma del primer elemento y de `Page`
  (`items/total/page/page_size`).
- Formatos, no valores: fecha-hora (regex `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$`),
  fecha (`^\d{4}-\d{2}-\d{2}$`), dinero (`^\d+\.\d{2}$` en GET; anotar la excepción
  del PATCH), `code` (`^OT-\d{4}$`), placa (`^[A-Z]{3}-\d{4}$`).
- Las claves extra que hoy salen de `maintenance.py` (`created_at` crudo, `plate`,
  `make`, `model`, `odometer_km` en flota y tablero): el frontend no las usa, pero
  conviene decidir si se mantienen (más seguro) y fijarlo en el snapshot.
- Errores: un 401, un 403, un 404, un 409, un 422 de validación (lista con
  `type/loc/msg/input/ctx`) y un 422 de `maintenance.py` (string). Guardar el texto
  de `detail` o de `detail[0].msg`, porque es lo que ve el usuario.
- Cabeceras: `Set-Cookie: rumbo_session=…; HttpOnly; Path=/; SameSite=lax` en
  login; 204 sin cuerpo en logout y `DELETE` de plan; `text/event-stream` en
  `/live/stream`.
- SSE: nombres de evento (`trip`, `event`, `closed`, `simulation`), forma de cada
  `data`, y el formato de fecha que salga (hoy `+00:00`).
- Normalizar antes de comparar: ids, fechas concretas, tokens, valores al azar.
  Comparar formas, no valores. En JS `new Date().toISOString()` da milisegundos
  (`.000Z`); Python da microsegundos o nada. El regex de arriba acepta los dos;
  decidir si el port debe imitar a Python exactamente.
