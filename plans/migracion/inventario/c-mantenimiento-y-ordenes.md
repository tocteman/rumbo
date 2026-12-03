# Inventario C: mantenimiento y órdenes de trabajo

Revisado el 2026-12-02 contra la rama `dev/worktrees`. Todo lo marcado «(probado)» se
comprobó con `TestClient` contra una base temporal en `/tmp/claude-1000/c-maint/`.
Los 37 tests de los cuatro archivos pasan (`uv run pytest -q`).

---

## 1. Archivos y líneas

### Backend

| Archivo | Líneas | Qué tiene |
|---|---|---|
| `backend/app/maintenance.py` | 508 | Todo el mantenimiento: router `/api/maintenance`, SQL a mano con `sqlite3`, validación a mano, cálculos. |
| `backend/app/api/work_orders.py` | 159 | Router `/api/work-orders`. Permisos por rol, validaciones, enlace con mantenimiento al completar. |
| `backend/app/services/work_orders.py` | 81 | Máquina de estados (`TRANSITIONS`), `next_number`, `transition`, `LABELS`. |
| `backend/app/schemas/work_order.py` | 100 | Pydantic: `WorkOrderCreate`, `WorkOrderUpdate`, `WorkOrderTransition`, `MechanicOut`, `WorkOrderOut`, `WorkOrderPage`. |
| `backend/app/models/work_order.py` | 43 | Tabla `work_orders`, propiedad `code`. |
| `backend/app/models/maintenance.py` | 44 | Tablas `maintenance_plans` y `maintenance_records` (solo para migraciones; las consultas están en `maintenance.py`). |
| `backend/app/auth.py` | 85 | `current_user`, `require_role`, `CurrentUser`, `FleetManager`. |
| `backend/app/clock.py` | 14 | `utcnow()`, `local_today()` (America/Guayaquil). |
| `backend/app/db.py` | 49 | `UTCDateTime`, `PRAGMA foreign_keys = ON`, `expire_on_commit=False`. |

Dentro de `maintenance.py`:

| Líneas | Pieza |
|---|---|
| 22-29 | `KINDS` |
| 34-65 | `DEFAULT_PLANS` |
| 67 | `PLAN_FIELDS` |
| 70-76 | `DUE_SOON_DAYS`, `DUE_SOON_KM`, `STATUS_*`, `STATUS_ORDER` |
| 79-83 | `get_connection()` |
| 86-212 | `MaintenanceRepository` (todo el SQL) |
| 215-220 | `add_months` |
| 223-264 | `compute_status` |
| 267-274 | `urgency` |
| 277-290 | `record_to_dict`, `plan_to_dict` |
| 293-340 | `parse_date`, `parse_positive_int`, `clean_plan` |
| 343-458 | Rutas de tipos y planes |
| 461-489 | `register_record` (la usan la ruta de registros y las órdenes de trabajo) |
| 492-508 | Rutas de registros |

Migraciones: `backend/migrations/versions/2026_02_02_1004-c47d0e2a5b18_planes_de_mantenimiento.py`,
`2026_02_23_1041-5e1b9d7f3a62_registros_de_mantenimiento.py`,
`2026_09_14_1103-e8a5b2d9c716_ordenes_de_trabajo.py`.

Otros que dependen de este código (fuera de mi área, pero se rompen si cambia):
- `backend/app/api/dashboard.py` 19-39: usa `MaintenanceRepository.all_plans()`,
  `plan_to_dict`, `compute_status`, `urgency`, `STATUS_*`, `DUE_SOON_*`.
- `backend/app/seed.py` 19-20: importa `DEFAULT_PLANS`, `add_months` y `KINDS`.
- `pyproject.toml`: excepciones de lint solo para `app/maintenance.py`:
  `E711, E722, B006, B008, B904, UP004, UP009, UP031`.

### Tests
`backend/tests/test_maintenance.py` (18), `test_work_orders.py` (154),
`test_work_order_states.py` (114), `test_roles.py` (87), `conftest.py` (111).

### Frontend
`frontend/src/api/types.ts` (228), `api/client.ts` (48),
`pages/MaintenancePage.tsx` (86), `pages/VehicleMaintenanceTab.tsx` (316),
`pages/WorkOrdersPage.tsx` (55), `pages/WorkOrderDetailPage.tsx` (234),
`pages/WorkOrderFormPage.tsx` (134), `pages/VehicleWorkOrdersTab.tsx` (37),
`components/WorkOrderTable.tsx` (53), `components/WorkOrderBadges.tsx` (20),
`components/MaintenanceStatusBadge.tsx` (13), `components/NextDue.tsx` (38),
`lib/labels.ts`, `lib/format.ts`.

---

## 2. Rutas

### Reglas comunes

- Sin cookie, o con sesión vencida o de un usuario inactivo: **401**
  `{"detail":"Sesión no válida o expirada"}`.
- Rol no permitido: **403** `{"detail":"No tiene permiso para esta acción"}`.
- La autenticación y el rol se revisan **antes** de leer el cuerpo.
- Errores propios: siempre `{"detail": "<texto>"}`. `maintenance.py` usa
  `HTTPException(status_code=..., detail=...)`, así que su forma es la misma que el
  resto (probado).
- Errores de validación de FastAPI (parámetros de ruta, query, cuerpo con Pydantic):
  **422** `{"detail":[{"type":...,"loc":[...],"msg":...,"input":...,"ctx":{...}}]}`.
  `ctx` solo aparece en algunos tipos.
- Error no controlado: **500** con cuerpo de texto plano `Internal Server Error`.
- Un `vehicle_id`, `plan_id` u `order_id` de ruta que no es entero:
  422 `{"detail":[{"type":"int_parsing","loc":["path","vehicle_id"],"msg":"Input should be a valid integer, unable to parse string as an integer","input":"abc"}]}` (probado).

### 2.1 Mantenimiento (`/api/maintenance`, `maintenance.py`)

Los handlers son `async`. Los que reciben cuerpo lo leen con `await request.json()`:
no hay esquema Pydantic. Consecuencias (probado):
- Cuerpo vacío o JSON mal formado: **500** `Internal Server Error`.
- Cuerpo JSON que no es objeto (por ejemplo `[1,2]`): **500** (`.get` sobre lista).
- No se mira el `Content-Type`.

#### Forma de un plan (`plan_to_dict`)

Son todas las columnas de `maintenance_plans` tal como las devuelve `sqlite3`, más
`kind_label`, en este orden:

```json
{"id":1,"vehicle_id":1,"kind":"oil","interval_km":5000,"interval_months":null,
 "last_done_on":"2026-12-02","last_done_km":80000,
 "created_at":"2026-12-03 03:37:52.584279","kind_label":"Cambio de aceite y filtros"}
```

- `last_done_on`: texto `YYYY-MM-DD`.
- `created_at`: texto **sin zona y con espacio**, `YYYY-MM-DD HH:MM:SS.ffffff`, en
  UTC. No es ISO con `Z` como en el resto de la API. Es lo que hay en la columna.
- `kind_label`: `KINDS[kind]`, o el mismo `kind` si no está en `KINDS`.
- Con estado (`compute_status`), se agregan al final:
  `"next_due_on"` (texto `YYYY-MM-DD` o `null`), `"next_due_km"` (entero o `null`),
  `"days_left"` (entero o `null`), `"km_left"` (entero o `null`),
  `"status"` (`"ok"`, `"due_soon"` u `"overdue"`).
- En la flota (`all_plans`) van además, entre `created_at` y `kind_label`:
  `"plate"`, `"make"`, `"model"`, `"odometer_km"` (del vehículo).

#### Forma de un registro (`record_to_dict`)

```json
{"id":1,"plan_id":1,"vehicle_id":1,"kind":"oil","performed_on":"2026-11-01",
 "odometer_km":81000,"shop":"T","cost_usd":"2.67","notes":"n",
 "created_at":"2026-12-03 03:37:52.801947","kind_label":"Cambio de aceite y filtros"}
```

- `cost_usd`: `"%.2f" % float(columna)`. Siempre texto con dos decimales (probado:
  `85` → `"85.00"`, `10.5` → `"10.50"`, `"2.675"` → `"2.67"`).
- `plan_id`: puede ser `null` si se borró el plan (FK `ON DELETE SET NULL`).
- `created_at`: mismo formato raro que en planes.

#### `GET /api/maintenance/kinds`
- Roles: todos (`current_user`).
- Entrada: nada.
- Salida 200, en este orden (probado):
  `[{"value":"oil","label":"Cambio de aceite y filtros"},{"value":"brakes","label":"Frenos"},{"value":"clutch","label":"Embrague"},{"value":"tires","label":"Llantas"},{"value":"alignment","label":"Alineación y balanceo"},{"value":"general","label":"Revisión general"}]`

#### `GET /api/maintenance/vehicles/{vehicle_id}/plans`
- Roles: todos.
- Errores: 404 `Vehículo no encontrado`.
- Salida 200: lista de planes **con estado**, orden `id` ascendente. Incluye
  vehículos dados de baja (no filtra `retired`). `compute_status` usa el
  `odometer_km` del vehículo.

#### `GET /api/maintenance/plans` (la flota)
- Roles: todos.
- Query:
  - `q`: texto opcional. Si no está vacío, filtra placas con
    `v.plate LIKE '%<q en mayúsculas>%'`, **pegado al SQL sin parámetro** (ver §8).
  - `status`: texto opcional, **sin validar**. Un valor desconocido devuelve lista
    vacía con 200 (probado).
  - `page`: entero ≥ 1, por defecto 1. 422 de FastAPI si no
    (`"Input should be greater than or equal to 1"`).
  - `page_size`: entero 1..100, por defecto 10. 422
    (`"Input should be less than or equal to 100"` / `"... greater than or equal to 1"`).
- Excluye vehículos `retired`.
- Calcula el estado en Python, filtra por `status`, ordena por `urgency`, y después
  pagina en memoria.
- Salida 200: `{"items":[plan de flota con estado...],"total":N,"page":P,"page_size":S}`.
  Una página fuera de rango da `items: []` con el `total` real.

#### `POST /api/maintenance/vehicles/{vehicle_id}/plans` → 201
- Roles: `admin`, `fleet_manager`. Mecánico: 403.
- Cuerpo (JSON libre, lo valida `clean_plan`). Orden de las comprobaciones:
  1. Lee el JSON (500 si no es un objeto válido).
  2. Vehículo: 404 `Vehículo no encontrado`.
  3. `kind` debe ser una clave de `KINDS`: si no, 422 `Tipo de mantenimiento inválido`.
     Si `kind` es una lista u objeto: 500 (no se puede usar como clave).
  4. `interval_km` (`parse_positive_int`): `null`, ausente o `""` → `null`.
     Si `int(valor)` falla: 422 `El intervalo en km debe ser un número`.
     Si ≤ 0: 422 `El intervalo en km debe ser mayor que cero`.
  5. `interval_months`: igual, con `El intervalo en meses debe ser un número` y
     `El intervalo en meses debe ser mayor que cero`.
  6. Si los dos son `null`: 422 `El plan necesita un intervalo en km, en meses o ambos`.
  7. `last_done_on` (`parse_date`): `null`/ausente/`""` → hoy **del servidor**
     (`date.today()`). Si `strptime(valor, "%Y-%m-%d")` falla (también si no es
     texto): 422 `Fecha inválida: <valor>` (con `%s` de Python: `20260101` sale
     `Fecha inválida: 20260101`).
  8. `last_done_km`: `null`/ausente/`""` → `odometer_km` del vehículo. Si `int()`
     falla: 422 `El kilometraje debe ser un número`.
- Lo que acepta `int()` de Python (probado): `5.7` → 5 (trunca), `true` → 1,
  `" 5 "` → 5, `"5"` → 5. Rechaza `"5.5"` y `"abc"`.
- `parse_date` acepta `"2026-2-3"` y lo guarda como `"2026-02-03"` (probado).
- No valida: `last_done_km` negativo (probado: guarda `-5`), `last_done_on` futuro
  (probado: `2099-01-01`), ni planes repetidos del mismo `kind` en el vehículo.
- Salida 201: el plan **sin** campos de estado.

#### `POST /api/maintenance/vehicles/{vehicle_id}/plans/defaults` → 201
- Roles: `admin`, `fleet_manager`.
- Sin cuerpo.
- Errores: 404 `Vehículo no encontrado`.
- Crea los planes de `DEFAULT_PLANS[vehicle.type]` cuyo `kind` el vehículo **no**
  tenga ya. `last_done_on` = hoy del servidor, `last_done_km` = `odometer_km`.
  Tipo desconocido: no crea nada. Funciona también con vehículos `retired`.
- Siempre 201, aunque no cree nada. Llamarlo dos veces no duplica.
- Salida: **todos** los planes del vehículo, orden `id`, **sin** estado.
- Cada inserción hace su propio `commit` (no es atómico).

#### `PUT /api/maintenance/plans/{plan_id}` → 200
- Roles: `admin`, `fleet_manager`.
- Errores: 404 `Plan no encontrado`, más todos los de `clean_plan` de arriba.
- Es un **reemplazo completo**: `clean_plan` siempre devuelve las cinco claves, así
  que un campo ausente vuelve a su valor por defecto. Probado: `{"kind":"oil","interval_months":3}`
  deja `interval_km` en `null`, `last_done_on` en hoy y `last_done_km` en el km del
  vehículo.
- Salida: el plan **sin** estado.
- El frontend no lo usa.

#### `DELETE /api/maintenance/plans/{plan_id}` → 204
- Roles: `admin`, `fleet_manager`.
- Errores: 404 `Plan no encontrado`.
- Cuerpo vacío. Por las FK (con `PRAGMA foreign_keys = ON`), los registros y las
  órdenes de trabajo de ese plan quedan con `plan_id = NULL`.

#### `GET /api/maintenance/vehicles/{vehicle_id}/records`
- Roles: todos.
- Errores: 404 `Vehículo no encontrado`.
- Salida 200: lista de registros, orden `performed_on DESC, id DESC`.

#### `POST /api/maintenance/records` → 201
- Roles: **todos** (también el mecánico; `test_roles` lo fija).
- Cuerpo: `plan_id`, `performed_on`, `odometer_km`, `shop`, `cost_usd`, `notes`.
- Orden de las comprobaciones (`register_record`, todo probado):
  1. Plan: si no existe (o falta `plan_id`): 404 `Plan no encontrado`.
     `plan_id` en texto (`"1"`) funciona (SQLite compara con afinidad).
  2. `performed_on`: si no es `date`, pasa por `parse_date` →
     422 `Fecha inválida: <valor>`.
  3. Si queda `None` (falta o `""`): 422 `Falta la fecha del mantenimiento`.
  4. Si es mayor que `date.today()` del servidor: 422 `La fecha no puede ser futura`.
  5. `odometer_km = int(...)` y `cost_usd = round(float(...), 2)`. Si alguno falla
     (falta, `""`, `"abc"`, `"1.5"` para el km): 422 `Kilometraje o costo inválido`.
  6. Si `odometer_km < 0` o `cost_usd < 0`: 422 `Kilometraje o costo inválido`.
  7. `shop` `null`/ausente o en blanco: 422 `Indique el taller`.
     `shop` que no es texto (número): 500.
  8. `notes`: `null` → `""`. Que no sea texto: 500.
- `cost_usd = "nan"`: pasa todas las comprobaciones y SQLite lo guarda como `NULL`
  → `NOT NULL constraint failed` → 500 (probado). `"inf"` pasaría y se mostraría
  `"inf"`.
- `shop` y `notes` se guardan con `strip()`. No hay límite de largo.
- Efectos en la base: ver §3 (`insert_record`).
- Salida 201: el registro.

### 2.2 Órdenes de trabajo (`/api/work-orders`, `api/work_orders.py`)

#### Forma de una orden (`WorkOrderOut`)

```json
{"id":1,"number":1,"code":"OT-0001","vehicle_id":1,"plate":"ABC-1234","plan_id":1,
 "description":"Frenos","priority":"medium","status":"open","assignee_id":2,
 "assignee_name":"Luis Quezada","labor_usd":"0.00","parts_usd":"0.00","total_usd":"0.00",
 "opened_at":"2026-12-03T03:38:20.581382Z","started_at":null,"completed_at":null,
 "cancelled_at":null}
```

- `code`: `f"OT-{number:04d}"` (con 10000 o más sale `OT-10000`).
- `plate`: del vehículo. `assignee_name`: `name` del usuario asignado, o `null`.
- Fechas-hora: `UTCDateTime` → Pydantic las da como ISO con `Z` y microsegundos
  (`2026-12-03T03:38:20.581382Z`). Si los microsegundos son 0, Pydantic los omite.
- **Dinero, no siempre con dos decimales** (probado):
  - Leído de la base (GET, lista, y cualquier campo que no se tocó en la petición):
    `Numeric(10,2)` de SQLAlchemy devuelve `Decimal` con escala 2 → `"45.50"`, `"0.00"`.
  - Recién creado (`POST`): el valor por defecto en memoria es `Decimal("0")` →
    `"labor_usd":"0","parts_usd":"0","total_usd":"0"`.
  - Recién cambiado (`PATCH`, por `expire_on_commit=False`): sale el `Decimal` tal
    como llegó: `"60"` → `"60"`; `45.5` → `"45.5"`; `"1e3"` → `"1E+3"`;
    `1000.0` (número JSON) → `"1000.0"`.
  - `total_usd = labor_usd + parts_usd` con `Decimal`: toma la mayor escala de los
    dos. `Decimal("60") + Decimal("0.00")` → `"60.00"`.
  - El test `test_mechanic_works_their_order_but_cannot_cancel_it` solo fija
    `total_usd == "165.50"` con `"45.00"` y `"120.50"`.

#### `GET /api/work-orders/mechanics`
- Roles: `admin`, `fleet_manager` (`FleetManager`). Mecánico: 403.
- Salida 200: `[{"id":3,"name":"..."}]`, usuarios con `role == "mechanic"` y
  `active`, ordenados por `name` (colación binaria de SQLite).

#### `GET /api/work-orders`
- Roles: todos. Un mecánico solo ve las que tiene asignadas (`assignee_id == user.id`).
- Query:
  - `status`: `open|in_progress|completed|cancelled`. Otro valor: 422
    `"Input should be 'open', 'in_progress', 'completed' or 'cancelled'"` (`loc: ["query","status"]`).
  - `vehicle_id`: entero opcional. `0` se ignora (`if vehicle_id:`).
  - `page` ≥ 1 (1), `page_size` 1..100 (10). Mismos 422 que arriba.
- Orden: `number DESC`. Paginación en SQL con `offset/limit`; `total` con
  `count(*)` sobre la subconsulta.
- Salida 200: `{"items":[orden...],"total":N,"page":P,"page_size":S}`.

#### `POST /api/work-orders` → 201
- Roles: `admin`, `fleet_manager`.
- Cuerpo (`WorkOrderCreate`, `extra="forbid"`):
  - `vehicle_id`: entero, obligatorio.
  - `plan_id`: entero o `null` (por defecto `null`).
  - `description`: texto 1..500. Acepta solo espacios (`"   "`, probado).
  - `priority`: `low|medium|high`, por defecto `medium`.
  - `assignee_id`: entero o `null`.
- 422 de Pydantic (probados, `msg` literal):
  - falta `vehicle_id`: `Field required` (`type: missing`).
  - `vehicle_id` no entero: `Input should be a valid integer, unable to parse string as an integer`.
  - `description` vacía: `String should have at least 1 character`.
  - `description` > 500: `String should have at most 500 characters`.
  - `priority` mala: `Input should be 'low', 'medium' or 'high'`.
  - campo extra: `Extra inputs are not permitted` (`type: extra_forbidden`).
- Después, en este orden:
  1. 404 `Vehículo no encontrado` (de `get_vehicle_or_404` en `api/vehicles.py`).
  2. Vehículo `retired`: 409 `El vehículo está dado de baja`.
  3. `assignee_id` que no existe, no es mecánico o está inactivo:
     422 `La orden se asigna a un mecánico activo`.
  4. `plan_id` que no existe o es de otro vehículo:
     422 `El plan no corresponde a este vehículo`.
- Crea con `number = max(number) + 1`, `status = "open"`, `opened_at = utcnow()`,
  costos 0.
- Salida 201: la orden (con `"0"` en dinero, ver arriba).

#### `GET /api/work-orders/{order_id}`
- Roles: todos.
- 404 `Orden de trabajo no encontrada` si no existe, **o** si el usuario es mecánico
  y la orden no es suya.
- Salida 200: la orden.

#### `PATCH /api/work-orders/{order_id}`
- Roles: todos, con límites.
- Cuerpo (`WorkOrderUpdate`, `extra="forbid"`, solo cuentan los campos enviados):
  - `description`: texto 1..500 o `null`.
  - `priority`: `low|medium|high` o `null`.
  - `assignee_id`: entero o `null`.
  - `plan_id`: entero o `null`.
  - `labor_usd`, `parts_usd`: decimal ≥ 0, máximo 2 decimales, o `null`. Acepta
    número o texto. 422 (probados):
    `Decimal input should have no more than 2 decimal places` (`decimal_max_places`),
    `Input should be greater than or equal to 0`,
    `Input should be a valid decimal` (`decimal_parsing`),
    `Input should be a finite number` (`"NaN"`, `"Infinity"`).
- Orden de las comprobaciones:
  1. 404 `Orden de trabajo no encontrada` (igual que GET).
  2. Si el rol no es `admin`/`fleet_manager` y manda algo fuera de
     `{labor_usd, parts_usd}`: 403 `Solo puede registrar los costos`.
     Un cuerpo `{}` pasa (no cambia nada, 200).
  3. Orden `completed` o `cancelled`: 409 `La orden ya está cerrada`.
     (Un mecánico que manda `assignee_id` a una orden cerrada recibe 403, no 409.)
  4. Si viene `assignee_id` (no nulo): 422 `La orden se asigna a un mecánico activo`.
  5. Si viene `plan_id` (no nulo): 422 `El plan no corresponde a este vehículo`.
- `null` en `description`, `priority`, `labor_usd` o `parts_usd`: pasa la
  validación y falla en la base (`NOT NULL constraint failed`) → **500** (probado;
  un mecánico lo puede provocar con `labor_usd: null`).
- No revisa si el vehículo está dado de baja.
- Salida 200: la orden (dinero recién cambiado sin normalizar, ver arriba).

#### `POST /api/work-orders/{order_id}/transition`
- Roles: todos, con límites.
- Cuerpo (`WorkOrderTransition`, **sin** `extra="forbid"`: los campos extra se
  ignoran):
  - `to`: `in_progress|completed|cancelled`. Otro: 422
    `Input should be 'in_progress', 'completed' or 'cancelled'`.
  - `odometer_km`: entero ≥ 0 o `null`. Negativo: 422
    `Input should be greater than or equal to 0`.
- Orden:
  1. 404 `Orden de trabajo no encontrada` (mecánico con orden ajena incluido).
  2. `to == "cancelled"` y rol mecánico: 403 `Solo el jefe de flota cancela órdenes`.
  3. Transición no permitida: 409 `Una orden <estado actual> no puede pasar a <destino>`,
     con `LABELS`: `abierta`, `en curso`, `completada`, `cancelada`. Ejemplos
     probados: `Una orden abierta no puede pasar a completada`,
     `Una orden completada no puede pasar a cancelada`.
  4. `commit` del cambio de estado.
  5. Si `to == "completed"` y la orden tiene `plan_id`: llama a
     `maintenance.register_record` (ver §3). Sus errores (404/422) saldrían **después**
     del `commit`: la orden quedaría completada sin registro.
- Salida 200: la orden.

---

## 3. Reglas de negocio y cálculos

### Catálogos (`maintenance.py`)

`KINDS` (este orden es el de `/kinds`):

| kind | label |
|---|---|
| oil | Cambio de aceite y filtros |
| brakes | Frenos |
| clutch | Embrague |
| tires | Llantas |
| alignment | Alineación y balanceo |
| general | Revisión general |

`DEFAULT_PLANS` (tipo, cada km, cada meses; `—` = `None`):

| Tipo | oil | brakes | clutch | tires | alignment | general |
|---|---|---|---|---|---|---|
| heavy_truck | 10000 / 4 | 20000 / 6 | 60000 / — | 60000 / — | 15000 / 6 | 30000 / 12 |
| light_truck | 7000 / 4 | 20000 / 6 | 50000 / — | 50000 / — | 10000 / 6 | 20000 / 12 |
| van | 8000 / 6 | 25000 / 12 | (no) | 45000 / — | 10000 / 6 | 20000 / 12 |
| pickup | 5000 / 6 | 25000 / 12 | (no) | 45000 / — | 10000 / 6 | 20000 / 12 |

El orden de inserción es el de la lista: oil, brakes, clutch, tires, alignment, general.

Constantes: `DUE_SOON_DAYS = 15`, `DUE_SOON_KM = 1000`,
`STATUS_ORDER = {overdue: 0, due_soon: 1, ok: 2}`,
`PLAN_FIELDS = [kind, interval_km, interval_months, last_done_on, last_done_km]`.

### `add_months(d, months)` (215-220)
```
month = d.month - 1 + months
year  = d.year + month // 12
month = month % 12 + 1
day   = min(d.day, último día de ese mes)
```
Recorta al fin de mes: 31-ene + 1 = 28-feb (29 en bisiesto); 29-feb-2028 + 12 =
28-feb-2029. Solo se usa con `months` positivos.

### `compute_status(plan, current_km, today=None)` (223-264)
- `today` por defecto: `datetime.date.today()` (**fecha del servidor**, ver §4).
- Empieza con todo en `None` y `status = "ok"`.
- Si `interval_months` es verdadero (no `None` ni 0):
  - `next_due_on = add_months(last_done_on, interval_months)`
    (`last_done_on` llega como texto y pasa por `parse_date`; un texto inválido en la
    base daría 422 `Fecha inválida: ...` desde un GET).
  - `days_left = (next_due_on - today).days`.
  - `days_left < 0` → vencido. `0 ≤ days_left ≤ 15` → por vencer.
- Si `interval_km` es verdadero:
  - `next_due_km = last_done_km + interval_km`, `km_left = next_due_km - current_km`.
  - `km_left < 0` → vencido. `0 ≤ km_left ≤ 1000` → por vencer.
- Estado: `overdue` si cualquiera venció; si no, `due_soon` si cualquiera está por
  vencer; si no, `ok`. «Lo que ocurra primero».
- `next_due_on` sale con `isoformat()` (`YYYY-MM-DD`).
- No existe «sin último servicio»: `last_done_on` y `last_done_km` son `NOT NULL`.

### `urgency(plan)` (267-274)
Clave de orden: `(STATUS_ORDER[status], days_left o 99999, km_left o 9999999)`.
`sorted` de Python es estable; las filas llegan de `all_plans` **sin `ORDER BY`**
(ver §5), así que los empates quedan en el orden en que SQLite las devuelva.

### Registrar un mantenimiento (`register_record` + `insert_record`)
En una sola transacción de `sqlite3`:
1. `INSERT` en `maintenance_records` con `kind` copiado del plan, `vehicle_id` del
   plan, `cost_usd` como `float` redondeado, `created_at` con `utcnow` en texto.
2. Reinicia el plan **solo si** `last_done_on <= performed_on` (comparación de
   textos `YYYY-MM-DD`): `last_done_on = performed_on`, `last_done_km = odometer_km`.
   Un registro atrasado no reinicia. Con la misma fecha sí reinicia, aunque el km sea
   menor.
3. Sube `vehicles.odometer_km` solo si el nuevo es mayor.
4. Si subió (`rowcount > 0`): `INSERT` en `odometer_readings` con
   `source = 'maintenance'`.
5. `commit`.

### Órdenes de trabajo: máquina de estados (`services/work_orders.py`)

| Desde \ Hacia | in_progress | completed | cancelled | open |
|---|---|---|---|---|
| open | sí | no (409) | sí (solo jefes) | no (422: `to` no lo admite) |
| in_progress | — | sí | sí (solo jefes) | no (422) |
| completed | no (409) | no (409) | no (409) | no (422) |
| cancelled | no (409) | no (409) | no (409) | no (422) |

`in_progress → in_progress`, `open → open`: 409 (`no puede pasar a en curso`).

Quién puede qué (`MANAGERS = ("admin", "fleet_manager")`,
`MECHANIC_FIELDS = {"labor_usd", "parts_usd"}`):

| Acción | admin / fleet_manager | mechanic |
|---|---|---|
| Ver lista | todas | solo asignadas a él |
| Ver una | todas | solo suya (si no, 404) |
| Crear | sí | 403 |
| Lista de mecánicos | sí | 403 |
| Editar descripción, prioridad, asignado, plan | sí | 403 `Solo puede registrar los costos` |
| Editar costos | sí | sí, en sus órdenes, abiertas o en curso |
| Empezar (`in_progress`) | sí | sí, en sus órdenes |
| Completar | sí | sí, en sus órdenes |
| Cancelar | sí | 403 `Solo el jefe de flota cancela órdenes` |

Efectos de `transition` (36-60):
- `in_progress`: `started_at = utcnow()`, vehículo pasa a `in_shop` **sin mirar su
  estado anterior** (también si estaba `out_of_service` o `retired`).
- `completed`: `completed_at = utcnow()`. `cancelled`: `cancelled_at = utcnow()`.
- Si la orden **estaba** `in_progress`, el vehículo está `in_shop` y no hay otra orden
  `in_progress` del mismo vehículo: el vehículo vuelve a `active`.
- Cancelar una orden abierta no toca el vehículo.

Numeración: `next_number = max(number) + 1` (1 si no hay ninguna). Columna `UNIQUE`.

Completar con plan (`api/work_orders.py` 148-158):
`register_record(order.plan_id, local_today(), data.odometer_km o vehicle.odometer_km,
"Taller interno", order.labor_usd + order.parts_usd, f"{order.code}: {order.description}")`,
después `db.refresh(order.vehicle)`. Usa una conexión `sqlite3` aparte; la sesión de
SQLAlchemy ya hizo `commit`. `odometer_km` en la transición se ignora si no se
completa o si no hay plan.

---

## 4. Fechas y zona horaria, dinero, búsquedas

### Usos de fecha y hora

| Dónde | Qué usa | Problema |
|---|---|---|
| `maintenance.py:129` `insert_plan` | `datetime.datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S.%f")` | Texto sin zona (UTC). Mismo formato que SQLAlchemy guarda, pero sale así en la API (`created_at`). `utcnow()` está obsoleto (aviso en los tests). |
| `maintenance.py:192` `insert_record` | igual, `created_at` del registro | igual |
| `maintenance.py:209` `insert_record` | igual, `recorded_at` de `odometer_readings` | Igual formato; `UTCDateTime` lo lee bien. |
| `maintenance.py:226` `compute_status` | `datetime.date.today()` | **Confirmado**: fecha del servidor, no de Ecuador. Afecta `days_left`, `status`, y por eso la flota, la ficha del vehículo y el tablero. |
| `maintenance.py:326` `clean_plan` | `datetime.date.today()` | `last_done_on` por defecto al crear/editar un plan. |
| `maintenance.py:422` `create_default_plans` | `datetime.date.today().isoformat()` | `last_done_on` de los planes por defecto. |
| `maintenance.py:472` `register_record` | `performed_on > datetime.date.today()` | Límite de «fecha futura». |
| `api/work_orders.py:152` | `local_today()` | Correcto (Ecuador): fecha del registro al completar una orden. |
| `services/work_orders.py:47` | `utcnow()` (con zona) | Correcto: `started_at`, `completed_at`, `cancelled_at`. |
| `models/work_order.py:33` | `default=utcnow` | `opened_at`. Correcto. |
| `models/maintenance.py:25,44` | `default=utcnow` | Solo lo usa el seed (las rutas insertan por SQL). |

El servicio de producción (`deploy/rumbo.service`) no fija `TZ`: el servidor usa su
zona de sistema, casi seguro UTC. Esta máquina de desarrollo está en
`America/Guayaquil`, por eso aquí no se ve.

Con el servidor en UTC, entre las 19:00 y las 24:00 de Ecuador «hoy» del servidor es
mañana. Efectos:
1. `compute_status`: `days_left` uno menos; un plan pasa a «Vencido» o «Por vencer»
   cinco horas antes.
2. `clean_plan` y `create_default_plans`: `last_done_on` queda con la fecha de
   **mañana**.
3. Consecuencia de 2 (error real): si un plan se crea esa noche con fecha de mañana,
   un registro hecho hoy (fecha de Ecuador) no lo reinicia, porque
   `last_done_on (mañana) <= performed_on (hoy)` es falso. Pasa también al completar
   una orden esa misma noche: `local_today()` < `last_done_on`.
4. `register_record`: acepta como «no futura» la fecha de mañana de Ecuador durante
   esas cinco horas.
5. Mezcla en la misma función: completar una orden manda `local_today()` (Ecuador) y
   `register_record` lo compara con `date.today()` (servidor). Con el servidor en UTC
   no falla (Ecuador va detrás). Con un servidor al oeste de Ecuador fallaría con
   422 `La fecha no puede ser futura` **después** de completar la orden.

Frontend (no es del port, pero se ve en estas pantallas): `formatDate("2026-03-01")`
hace `new Date("2026-03-01")`, que es medianoche UTC, y lo muestra en Guayaquil:
`28/02/2026` (probado con Node). Toda fecha sin hora (`last_done_on`,
`performed_on`, `next_due_on`) se ve **un día antes**. También afecta
`license_expires_on`, `starts_on`, `ends_on` en otras pantallas.

### Dinero

| Campo | Columna | Entrada | Salida |
|---|---|---|---|
| `maintenance_records.cost_usd` | `NUMERIC(10,2)`; `sqlite3` guarda el `float` (`2.67` real, `85` entero por afinidad) | número o texto; `round(float(x), 2)` | `"%.2f" % float(x)`: siempre 2 decimales |
| `work_orders.labor_usd`, `parts_usd` | `Numeric(10,2)` de SQLAlchemy; en SQLite queda `REAL` o `INTEGER` | `Decimal` de Pydantic, ≥ 0, ≤ 2 decimales | `Decimal`; con 2 decimales solo si viene de la base (ver §2.2) |
| `total_usd` | calculado | — | `labor + parts` en `Decimal` |

- Redondeo de `cost_usd`: `round` de `float` binario. `2.675` → `2.67`,
  `0.125` → `0.12`, `1.005` → `1.0`. El frontend manda texto con `step=0.01`, así que
  casi nunca hay tercer decimal.
- Al completar una orden, `labor + parts` (`Decimal`) pasa a `float` y se redondea.
- No hay máximo: `Numeric(10,2)` no se hace cumplir en SQLite.

### Búsquedas
- Solo una: `q` en la flota. `v.plate LIKE '%Q%'` con `Q = q.upper()`, interpolado.
  `LIKE` de SQLite ya ignora mayúsculas en ASCII. `%` y `_` dentro de `q` funcionan
  como comodines. Una comilla da 500 (probado); `' OR 1=1 --` devuelve todo
  (probado: inyección SQL).
- Órdenes de trabajo: no hay búsqueda de texto; filtros exactos `status` y `vehicle_id`.

---

## 5. Consultas a la base que importan

Todas las de `maintenance.py` usan una conexión nueva de `sqlite3` por petición
(`timeout` por defecto de 5 s, `PRAGMA foreign_keys = ON`, `row_factory = Row`).

```sql
-- get_vehicle
SELECT * FROM vehicles WHERE id = ?
-- get_plan
SELECT * FROM maintenance_plans WHERE id = ?
-- plans_for_vehicle
SELECT * FROM maintenance_plans WHERE vehicle_id = ? ORDER BY id
-- insert_plan (+ commit)
INSERT INTO maintenance_plans (vehicle_id, kind, interval_km, interval_months,
  last_done_on, last_done_km, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
-- all_plans (sin ORDER BY)
SELECT p.*, v.plate, v.make, v.model, v.odometer_km
FROM maintenance_plans p JOIN vehicles v ON v.id = p.vehicle_id
WHERE v.status != 'retired'
  [ AND v.plate LIKE '%<Q>%' ]          -- interpolado, no parámetro
-- update_plan (+ commit); en la práctica siempre las 5 columnas
UPDATE maintenance_plans SET kind = ?, interval_km = ?, interval_months = ?,
  last_done_on = ?, last_done_km = ? WHERE id = ?
-- delete_plan (+ commit)
DELETE FROM maintenance_plans WHERE id = ?
-- records_for_vehicle
SELECT * FROM maintenance_records WHERE vehicle_id = ? ORDER BY performed_on DESC, id DESC
-- get_record
SELECT * FROM maintenance_records WHERE id = ?
-- insert_record (una transacción)
INSERT INTO maintenance_records (plan_id, vehicle_id, kind, performed_on,
  odometer_km, shop, cost_usd, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
UPDATE maintenance_plans SET last_done_on = ?, last_done_km = ?
  WHERE id = ? AND last_done_on <= ?;
UPDATE vehicles SET odometer_km = ? WHERE id = ? AND odometer_km < ?;
-- solo si la anterior cambió una fila:
INSERT INTO odometer_readings (vehicle_id, reading_km, recorded_at, source)
  VALUES (?, ?, ?, 'maintenance');
```

Órdenes de trabajo (SQLAlchemy):
- Lista: `SELECT ... FROM work_orders [WHERE assignee_id = ?] [AND status = ?]
  [AND vehicle_id = ?] ORDER BY number DESC LIMIT ? OFFSET ?` y
  `SELECT count(*) FROM (<misma consulta sin orden>)`.
- `next_number`: `SELECT max(number) FROM work_orders`.
- `_other_in_progress`: `SELECT count(*) FROM work_orders WHERE vehicle_id = ? AND
  status = 'in_progress' AND id != ?`.
- Mecánicos: `SELECT * FROM users WHERE role = 'mechanic' AND active ORDER BY name`.
- `WorkOrderOut.from_model` carga `order.vehicle` y `order.assignee` con lazy load:
  en la lista son 1 + 2 consultas por fila (N+1, con `page_size` ≤ 100).

Esquema (de las migraciones):
- `maintenance_plans`: `vehicle_id` FK `vehicles` `ON DELETE CASCADE`, índice;
  `interval_km`, `interval_months` nulos; `last_done_on DATE NOT NULL`,
  `last_done_km INTEGER NOT NULL`, `created_at DATETIME NOT NULL`. Sin unicidad
  `(vehicle_id, kind)`.
- `maintenance_records`: `plan_id` FK `SET NULL`, índice; `vehicle_id` FK `CASCADE`,
  índice; `kind VARCHAR(20)`, `performed_on DATE`, `odometer_km INTEGER`,
  `shop VARCHAR(120)`, `cost_usd NUMERIC(10,2)`, `notes VARCHAR(500)`, todos `NOT NULL`.
- `work_orders`: `number UNIQUE`; `vehicle_id` FK sin `ON DELETE`, índice;
  `plan_id` FK `SET NULL`; `assignee_id` FK `users`, índice; `labor_usd`,
  `parts_usd NUMERIC(10,2) NOT NULL`; cuatro `DATETIME` (`opened_at` `NOT NULL`).

---

## 6. Tests

### `tests/test_maintenance.py`
- `test_plan_far_from_due_is_ok` — `compute_status` con 6 meses / 10000 km,
  hecho 2026-01-10 a 100000 km, hoy 2026-02-18 y 102000 km: `ok`,
  `next_due_on == "2026-07-10"`, `next_due_km == 110000`.

### `tests/test_work_orders.py`
- `test_create_order` — un jefe crea una orden con prioridad alta y mecánico:
  `code == "OT-0001"`, `status == "open"`, `assignee_name`, `plate`.
- `test_order_must_be_assigned_to_a_mechanic` — asignar a un jefe de flota da 422
  (no mira el mensaje).
- `test_invalid_transition_is_rejected` — `open → completed` da 409.
- `test_mechanic_only_sees_their_orders` — la lista del mecánico tiene solo su orden;
  la ajena da 404.
- `test_list_is_paginated_newest_first` — 3 órdenes, `page_size=2`: total 3, primera
  página las dos más nuevas, segunda la más vieja.
- `test_mechanic_works_their_order_but_cannot_cancel_it` — el mecánico empieza la
  orden, registra costos (`total_usd == "165.50"`), no puede reasignar (403) ni
  cancelar (403).
- `test_completing_an_order_with_a_plan_registers_the_maintenance` — completar con
  plan y `odometer_km=80500` crea un registro con `cost_usd "240.00"`, km 80500,
  `notes` que empieza con `OT-0001`, y reinicia el plan (`last_done_km == 80500`).
- `test_plan_must_belong_to_the_vehicle` — un plan de otro vehículo da 422.
- `test_closed_orders_cannot_be_edited` — editar una orden cancelada da 409.

### `tests/test_work_order_states.py`
- `test_allowed_transitions` (11 casos) — `can_transition` para pares permitidos y
  prohibidos.
- `test_numbers_are_correlative` — números 1 y 2; `code == "OT-0002"`.
- `test_starting_puts_the_vehicle_in_the_shop` — `in_progress`: `started_at` y
  vehículo `in_shop`.
- `test_finishing_returns_the_vehicle_to_active` (completed, cancelled) — el vehículo
  vuelve a `active`.
- `test_vehicle_stays_in_shop_while_another_order_is_in_progress` — con otra orden
  en curso sigue `in_shop`.
- `test_cancelling_an_open_order_does_not_touch_the_vehicle` — `out_of_service` se
  queda así.
- `test_cannot_skip_states` — mensaje `abierta no puede pasar a completada`.
- `test_cannot_go_back` — `completed → in_progress` lanza `WorkOrderError`.
- `test_dates_are_recorded` — `completed_at` puesto y `cancelled_at` nulo.

### `tests/test_roles.py` (lo de esta área)
- `test_mechanic_cannot_create_maintenance_plans` — `POST .../plans` como mecánico: 403.
- `test_mechanic_can_register_maintenance` — `POST /records` como mecánico: 201.
- (El resto, `test_me_includes_the_role`, `test_admins_and_fleet_managers_can_create_vehicles`,
  `test_mechanic_cannot_create_vehicles`, `test_mechanic_can_list_vehicles`, es de
  vehículos y auth.)

Los tests de órdenes crean planes con `maintenance.MaintenanceRepository().insert_plan(...)`
directo. El port necesitará un ayudante equivalente.

### Huecos

Mantenimiento (casi todo sin probar):
- `GET /kinds`: contenido y orden.
- `GET /vehicles/{id}/plans`: forma con estado, orden por id, 404
  `Vehículo no encontrado`, que incluye vehículos dados de baja.
- `GET /plans`: forma de la página, orden por `urgency` (estado, días, km), filtro
  `q` (mayúsculas, parcial), filtro `status` válido e inválido, paginación después
  de filtrar, página fuera de rango, exclusión de `retired`, 422 de `page` y
  `page_size`, empates sin orden fijo.
- `POST /vehicles/{id}/plans`: éxito (201 y forma sin estado), 404, y **cada mensaje**:
  `Tipo de mantenimiento inválido`, `El intervalo en km debe ser un número`,
  `El intervalo en km debe ser mayor que cero`, `El intervalo en meses debe ser un número`,
  `El intervalo en meses debe ser mayor que cero`,
  `El plan necesita un intervalo en km, en meses o ambos`, `Fecha inválida: <valor>`,
  `El kilometraje debe ser un número`. Valores por defecto de `last_done_on` (hoy) y
  `last_done_km` (km del vehículo). `""` como nulo. Números en texto. Truncado de
  decimales (`5.7` → 5). Fecha sin ceros (`2026-2-3`). Planes repetidos permitidos.
  403 del mecánico (este sí está).
- `POST /plans/defaults`: qué crea por tipo, que no duplica, segunda llamada, tipo sin
  planes, 404, 403, respuesta sin estado.
- `PUT /plans/{id}`: éxito, reemplazo completo, 404 `Plan no encontrado`, 403,
  validaciones.
- `DELETE /plans/{id}`: 204, 404 `Plan no encontrado`, 403, que deja `plan_id` nulo
  en registros y órdenes.
- `GET /vehicles/{id}/records`: orden, forma, 404.
- `POST /records`: forma de la respuesta, y cada mensaje: `Plan no encontrado`,
  `Fecha inválida: <valor>`, `Falta la fecha del mantenimiento`,
  `La fecha no puede ser futura`, `Kilometraje o costo inválido` (no número y
  negativo), `Indique el taller` (falta y en blanco). Reinicio del plan, no reinicio
  con fecha atrasada, reinicio con la misma fecha, subida del km del vehículo, no
  bajada, lectura de odómetro `maintenance` creada solo si subió, `strip` de `shop` y
  `notes`, `notes` nulo → `""`, `cost_usd` como número y como texto, redondeo a 2.
- `compute_status`: vencido por fecha, vencido por km, por vencer en el umbral
  exacto (15 días, 1000 km) y uno después, `days_left == 0`, solo km, solo meses,
  mezcla (vencido por uno y ok por otro).
- `add_months`: fin de mes, febrero bisiesto, cruce de año.
- `urgency`: orden con `None`.
- Fecha del servidor contra la de Ecuador (no hay test; la fase 0 pide uno `xfail`).
- 401 sin sesión en todas las rutas.
- 500 con cuerpo vacío o JSON inválido (comportamiento actual, para decidir si se
  mantiene).

Órdenes de trabajo:
- `GET /mechanics`: forma, filtro de activos, orden por nombre, 403 del mecánico.
- `GET /work-orders`: filtro `status`, filtro `vehicle_id`, 422 de `status` inválido.
- `POST`: 404 del vehículo, 409 `El vehículo está dado de baja`, 403 del mecánico,
  mensajes literales de `La orden se asigna a un mecánico activo` (solo se mira el
  código) y `El plan no corresponde a este vehículo` (ídem), mecánico inactivo,
  asignado inexistente, plan inexistente, campos extra, `priority` por defecto,
  formas de dinero `"0"` al crear.
- `GET /{id}`: 404 de orden inexistente con su mensaje.
- `PATCH`: mensaje `Solo puede registrar los costos`, mensaje `La orden ya está cerrada`
  (solo se mira 409), cambios de jefe (descripción, prioridad, plan, desasignar),
  validación de decimales (2 decimales, ≥ 0), `null` en campos obligatorios (500),
  forma del dinero recién cambiado (`"60"` y no `"60.00"`).
- `POST /transition`: mensaje `Solo el jefe de flota cancela órdenes`, texto exacto
  del 409 por la API, 404, 422 de `to` y `odometer_km`, completar sin `odometer_km`
  (usa el km del vehículo), completar sin plan (no registra), `shop == "Taller interno"`,
  `performed_on == local_today()`, que el vehículo sube de km al completar,
  completar con km menor al del vehículo.
- Estado del vehículo `retired` o `out_of_service` al empezar una orden.

---

## 7. Qué usa el frontend

Cliente (`api/client.ts`): prefija `/api`; los parámetros `undefined`, `null` o `""`
**no se mandan**; un 204 devuelve `undefined`; el mensaje de error es `detail` si es
texto, o `detail[0].msg` si es lista, o `Error <status>`.

| Pantalla | Llamada | Qué manda | Qué lee |
|---|---|---|---|
| `MaintenancePage` | `GET /maintenance/plans` | `q` (placa), `status` (`ok`/`due_soon`/`overdue` o vacío), `page`, `page_size=10` | `items[].id, vehicle_id, plate, make, model, kind_label, days_left, km_left, next_due_on, next_due_km, status`; `total`, `page`, `page_size` (paginación) |
| `VehicleMaintenanceTab` | `GET /maintenance/vehicles/{id}/plans` | — | `id, kind_label, interval_km, interval_months, last_done_on, last_done_km, next_due_*, days_left, km_left, status` |
| `VehicleMaintenanceTab` | `POST /maintenance/vehicles/{id}/plans/defaults` | sin cuerpo | nada (recarga) |
| `VehicleMaintenanceTab` | `DELETE /maintenance/plans/{id}` | — | nada |
| `NewPlanForm` | `GET /maintenance/kinds` | — | `[{value,label}]` como opciones |
| `NewPlanForm` | `POST /maintenance/vehicles/{id}/plans` | `{kind, interval_km, interval_months, last_done_on, last_done_km}` **todos texto**, `""` cuando están vacíos | nada (recarga) |
| `RecordForm` | `POST /maintenance/records` | `{plan_id: number, performed_on: "YYYY-MM-DD", odometer_km: texto, shop, cost_usd: texto, notes}` | nada |
| `RecordHistory` | `GET /maintenance/vehicles/{id}/records` | — | `id, performed_on, kind_label, odometer_km, shop, cost_usd, notes` |
| `WorkOrdersPage` | `GET /work-orders` | `status`, `page`, `page_size=10` | lista |
| `VehicleWorkOrdersTab` | `GET /work-orders` | `vehicle_id`, `page`, `page_size=10` | lista |
| `WorkOrderTable` | — | — | `id, code, vehicle_id, plate, description, priority, assignee_name, opened_at, total_usd, status` |
| `WorkOrderFormPage` | `GET /vehicles?page_size=100`, `GET /maintenance/vehicles/{id}/plans`, `GET /work-orders/mechanics` | — | placas, `kind_label`, mecánicos |
| `WorkOrderFormPage` | `POST /work-orders` | `{vehicle_id: number, plan_id: number\|null, description, priority, assignee_id: number\|null}` | `id` (navega a `/ordenes/{id}`) |
| `WorkOrderDetailPage` | `GET /work-orders/{id}` | — | todos los campos menos `number` |
| `WorkOrderDetailPage` | `POST /work-orders/{id}/transition` | `{to: "in_progress"}`, `{to: "cancelled"}`, `{to: "completed", odometer_km?: number}` | recarga |
| `CostsForm` | `PATCH /work-orders/{id}` | `{labor_usd, parts_usd}` como texto (empieza con el valor recibido, `"45.50"`) | recarga |
| `ReassignForm` | `PATCH /work-orders/{id}` | `{assignee_id: number\|null}` | recarga |
| `DashboardPage` | `GET /dashboard` | — | `maintenance.{overdue, due_soon, items, due_soon_days, due_soon_km}` |

No usa: `PUT /maintenance/plans/{id}`, `created_at` de planes y registros,
`number` de las órdenes, `PATCH` de `description`, `priority` o `plan_id`.

Tipos en `types.ts`: `MaintenancePlan` tiene los campos de estado como opcionales;
`FleetPlan` agrega `plate, make, model, odometer_km`; `MaintenanceRecord.cost_usd`,
`WorkOrder.labor_usd/parts_usd/total_usd` son `string`. Ningún tipo declara
`created_at` para planes y registros.

Lógica que el frontend repite: muestra «Empezar trabajo» solo en `open`, «Cancelar»
solo a jefes y si no está cerrada, `CostsForm` si no está cerrada, `CompleteForm`
solo en `in_progress`. Muestra «Nueva orden» en la ficha solo si el vehículo no está
`retired`. Al cambiar de estado invalida `work-orders`, `vehicles`, `maintenance` y
`dashboard`.

Etiquetas (`lib/labels.ts`): estados de mantenimiento `Al día` / `Por vencer` /
`Vencido`; de orden `Abierta` / `En curso` / `Completada` / `Cancelada`; prioridad
`Baja` / `Media` / `Alta`.

---

## 8. Rarezas, posibles errores, código inconsistente

Con efecto en el comportamiento:
1. **Inyección SQL** en `all_plans` (142): `"... LIKE '%%%s%%'" % q.upper()`.
   `q=a'b` → 500 (`OperationalError`); `q=' OR 1=1 --` → devuelve todo (probado).
   Cualquier usuario con sesión, mecánico incluido.
2. **Fecha del servidor** en `compute_status`, `clean_plan`, `create_default_plans` y
   `register_record` (§4). Con la consecuencia del plan que no se reinicia.
3. **JSON a mano**: cuerpo vacío, inválido o que no es objeto → 500. `kind` no
   hasheable → 500. `shop` o `notes` no texto → 500. `cost_usd: "nan"` → 500.
4. **PUT es reemplazo completo** y pisa `last_done_on`/`last_done_km` con hoy y el km
   del vehículo si no se mandan.
5. **`null` en PATCH de orden** para campos `NOT NULL` → 500. Un mecánico puede
   provocarlo con `labor_usd: null`.
6. **Dinero de órdenes sin normalizar** en respuestas de POST y PATCH (`"0"`, `"60"`,
   `"45.5"`, `"1E+3"`). Contradice el contrato «dos decimales» de `plan.md` §5.
7. **Completar no es atómico**: la orden se confirma antes de registrar el
   mantenimiento con otra conexión. Un error en `register_record` deja la orden
   completada, sin registro y con respuesta de error.
8. **Empezar una orden pone el vehículo `in_shop` sin mirar su estado**: un vehículo
   `retired` (dado de baja después de crear la orden) o `out_of_service` pasa a
   `in_shop` y, al terminar, a `active`.
9. **`next_number` con `max + 1`** sin bloqueo: dos altas a la vez chocan con `UNIQUE`
   → 500.
10. **Sin validar**: `last_done_km` negativo, `last_done_on` futuro, planes repetidos
    por tipo, km del registro menor que el del plan (puede reiniciar el plan hacia
    atrás si la fecha es igual o mayor), `odometer_km` de la transición menor que el
    del vehículo, `description` solo con espacios, largos de `shop`/`notes`
    (SQLite no aplica `VARCHAR(n)`), `status` de la flota.
11. **`int()` tolerante**: `5.7` → 5, `true` → 1. Un port con zod estricto cambiaría
    esto.
12. **`all_plans` sin `ORDER BY`**: los empates de `urgency` dependen del plan de
    consulta de SQLite.
13. **`created_at` de planes y registros** sale como `"YYYY-MM-DD HH:MM:SS.ffffff"`
    sin zona, distinto de todas las demás fechas-hora de la API.
14. `vehicle_plans` muestra vehículos `retired`; `fleet_plans` y el tablero no.
15. Handlers `async` que hacen I/O de `sqlite3` bloqueante en el bucle de eventos.
16. Frontend: fechas sin hora se muestran un día antes (§4).

Sin efecto visible (estilo):
- `# -*- coding: utf-8 -*-` (UP009), `class MaintenanceRepository(object)` (UP004).
- `== None` en lugar de `is None` (E711), en 89, 225, 269, 272, 294, 304, 321, 325,
  328, 353, 400, 419, 440, 454, 466, 470, 481, 488, 496. No cambia nada con estos tipos.
- `except:` desnudo (E722) en 96, 298, 308, 332, 477. Atrapan todo; en 298 eso hace
  que un `TypeError` (fecha que no es texto) salga como 422 `Fecha inválida`, lo que
  sí es comportamiento a conservar.
- `raise HTTPException` dentro de `except` sin `from` (B904).
- `plan_to_dict(row, extra={})` con default mutable (B006). No hay efecto: `extra`
  solo se lee (`d.update(extra)`), nunca se modifica.
- `B008` (llamadas en defaults): `Depends(...)` y `Query(...)` en la firma; es normal en
  FastAPI.
- `"%s" %` en lugar de f-strings (UP031), también en `log.info`.
- El parámetro `conn` de `register_record` y `MaintenanceRepository` no lo usa nadie.
- `datetime.datetime.utcnow()` obsoleto (aviso en los tests).
- `_MODEL_FIELDS` se define después de usarse en `WorkOrderOut.from_model` (funciona
  porque se resuelve al llamar).
- `LABELS` se define al final de `services/work_orders.py` (igual).

---

## 9. Notas para el port a Hono/zod/Drizzle

Cuerpos y validación:
- Las rutas de `maintenance.py` **no** pueden usar un zod estricto de tipos: el
  frontend manda números como texto y `""` como vacío. Hace falta un preprocesado que
  imite `int()` de Python (acepta entero, `float` truncado, `true/false`, texto de
  entero con espacios; rechaza `"5.5"`) y `float()` (acepta `"85"`, `"2.675"`,
  `85`). Mejor escribir funciones `parsePositiveInt`, `parseDate`, `parseIntLike`
  que lancen `HttpError(422, mensaje)` con los textos de §2, en el mismo orden.
- `parse_date` acepta `2026-2-3`. Si se usa una regex, que admita 1 o 2 dígitos en mes
  y día y que verifique la fecha real (`2026-02-30` → `Fecha inválida: 2026-02-30`).
- `Fecha inválida: <valor>` usa `str()` de Python: `20260101` → `20260101`,
  `true` → `True`, `1.5` → `1.5`. Decidir si se copia o se fija en los tests solo
  para textos.
- Para los 500 actuales (JSON inválido, tipos raros, `nan`): la fase 0 debe decidir
  si se fijan o si se cambian a 422. Mi sugerencia: devolver 422 con un mensaje y
  dejarlo escrito como cambio aceptado.
- Rutas de órdenes: zod con `.strict()` en create y update (no en transition).
  Mensajes 422 iguales a los de Pydantic (`Field required`,
  `String should have at least 1 character`, `String should have at most 500 characters`,
  `Input should be 'low', 'medium' or 'high'`, `Extra inputs are not permitted`,
  `Input should be a valid integer, unable to parse string as an integer`,
  `Input should be greater than or equal to 0`,
  `Decimal input should have no more than 2 decimal places`,
  `Input should be a valid decimal`, `Input should be a finite number`,
  `Input should be 'in_progress', 'completed' or 'cancelled'`,
  `Input should be 'open', 'in_progress', 'completed' or 'cancelled'`) y `loc`
  (`["body","campo"]`, `["query","status"]`, `["path","order_id"]`).
- Pydantic acepta `vehicle_id: "1"` (texto) como entero en modo laxo; zod
  `z.coerce` o un preprocesado lo imita.
- `PATCH` distingue «no enviado» de `null`. Con zod: `.optional().nullable()` y mirar
  las claves presentes. Recomiendo rechazar `null` en `description`, `priority`,
  `labor_usd`, `parts_usd` (hoy es 500).

Fechas:
- Usar la fecha de Ecuador (`local_today`) en los cuatro sitios que hoy usan
  `date.today()`. La fase 0 lo deja como `xfail`.
- `add_months`: implementar a mano con la misma fórmula (o `date-fns/addMonths`, que
  también recorta al fin de mes). Trabajar con `YYYY-MM-DD` sin pasar por `Date` en
  UTC local para no correr un día.
- `days_left`: diferencia en días entre dos fechas de calendario, sin horas.
- `created_at` de planes y registros: decidir si se mantiene el texto
  `YYYY-MM-DD HH:MM:SS.ffffff` o se pasa a ISO con `Z`. El frontend no lo lee. Si los
  tests de contrato comparan claves y formas, que lo digan.
- Fechas-hora de órdenes: ISO con `Z`. Pydantic da 6 decimales de segundo; el contrato
  admite milisegundos.

Dinero:
- `plan.md` pide céntimos enteros (`cost_cents`, `labor_cents`, `parts_cents`).
  Migrar los datos: `ROUND(cost_usd * 100)`.
- Salida siempre `(cents / 100).toFixed(2)` o, mejor, formateo de enteros sin
  `float`. Esto **cambia** las respuestas de POST/PATCH de órdenes (`"0"` → `"0.00"`,
  `"60"` → `"60.00"`). Es una mejora; anotarla como diferencia aceptada.
- Entrada de `cost_usd`: hoy `round(float, 2)` (binario). Con céntimos,
  `Math.round(x * 100)` da `2.675 → 268` (no 267). Para igualar, parsear el texto a
  céntimos con redondeo «mitad al par» o truncar. El frontend manda máximo dos
  decimales, así que el caso casi no ocurre; fijar en un test lo que se elija.
- `total_usd` = suma en céntimos.

SQL:
- `q`: usar parámetro (`like(vehicles.plate, \`%${q.toUpperCase()}%\`)`). Se pierde
  la inyección; el resto (comodines `%` y `_`) se puede conservar o escapar.
- Agregar `ORDER BY p.id` a la flota para que los empates sean estables (hoy, en la
  práctica, salen por id).
- `insert_record` en **una** transacción, con las mismas tres condiciones
  (`last_done_on <= ?`, `odometer_km < ?`, lectura solo si cambió). Completar una
  orden y registrar el mantenimiento: meterlo en la misma transacción para que sea
  atómico.
- Mantener `PRAGMA foreign_keys = ON`: el `SET NULL` de `plan_id` y el `CASCADE`
  dependen de eso.
- `next_number`: dentro de la transacción del `INSERT` (con `node:sqlite` síncrono y
  un solo proceso ya es seguro).
- Lista de órdenes: un `JOIN` con `vehicles` y `users` en lugar del N+1.
- Planes y registros: devolver objetos con el mismo orden de claves que hoy (las
  columnas de la tabla, luego `plate/make/model/odometer_km` en la flota, luego
  `kind_label`, luego los cinco de estado).

Permisos:
- Copiar la tabla de §3. Ojo: `POST /maintenance/records` es para **todos** los
  roles, y `GET /work-orders/mechanics` solo para jefes.
- El orden de los errores importa (por ejemplo, 403 antes que 409 en PATCH de un
  mecánico; 404 del vehículo antes que 422 del asignado).

Compartido:
- `compute_status`, `urgency`, `all_plans`, `DUE_SOON_*` los usa también el tablero
  (`api/dashboard.py`). Ponerlos en un módulo de servicio que importen las dos rutas.
- `DEFAULT_PLANS`, `KINDS` y `add_months` los usa el seed.

Tests:
- Necesitan un ayudante para crear planes directo en la base (hoy
  `MaintenanceRepository().insert_plan`).
- Para la zona horaria, inyectar el reloj (`today`) en `compute_status` y en las
  rutas, y probar a las 20:00 de Ecuador.
