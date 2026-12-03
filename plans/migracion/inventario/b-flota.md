# Inventario B — Flota: vehículos, odómetro, conductores, cédula, asignaciones, tablero

Todo lo de este documento se leyó en el código y se comprobó con `TestClient` contra una base temporal
(no se tocó `backend/rumbo.db`). Los cuerpos JSON citados son respuestas reales.

## 1. Archivos y líneas

Backend (`backend/app/`):

| Archivo | Líneas | Qué tiene |
|---|---|---|
| `api/vehicles.py` | 126 | `GET/POST /api/vehicles`, `GET/PATCH /api/vehicles/{id}`, `GET/POST /api/vehicles/{id}/odometer`, `get_vehicle_or_404` |
| `api/drivers.py` | 88 | `GET/POST /api/drivers`, `GET/PATCH /api/drivers/{id}`, `get_driver_or_404`, `_ensure_unique_cedula` |
| `api/assignments.py` | 65 | historiales por vehículo y por conductor, `POST /api/assignments`, `POST /api/assignments/{id}/end` |
| `api/dashboard.py` | 64 | `GET /api/dashboard`, `maintenance_alerts()` |
| `services/odometer.py` | 44 | `record_reading`, `OdometerError` |
| `services/cedula.py` | 27 | `check_digit`, `is_valid_cedula` |
| `services/assignments.py` | 80 | `current_assignment`, `assignment_on`, `assign`, `end_assignment`, `AssignmentError` |
| `schemas/vehicle.py` | 85 | `VehicleCreate`, `VehicleUpdate`, `VehicleOut`, `VehiclePage`, `PLATE_RE`, `_check_year` |
| `schemas/odometer.py` | 18 | `OdometerReadingIn`, `OdometerReadingOut` |
| `schemas/driver.py` | 75 | `DriverCreate`, `DriverUpdate`, `DriverOut`, `DriverPage`, `_check_cedula` |
| `schemas/assignment.py` | 37 | `AssignmentCreate`, `AssignmentEnd`, `AssignmentOut.from_model` |
| `models/vehicle.py` | 26 | tabla `vehicles` |
| `models/odometer.py` | 21 | tabla `odometer_readings` |
| `models/driver.py` | 28 | tabla `drivers`, propiedad `full_name` |
| `models/assignment.py` | 25 | tabla `assignments` (relaciones `driver`, `vehicle`) |
| `auth.py` | 85 | `CurrentUser`, `require_role`, `FleetManager` (admin, fleet_manager) |
| `clock.py` | 14 | `utcnow()`, `local_today()` (America/Guayaquil) |
| `db.py` | 49 | `UTCDateTime`, `PRAGMA foreign_keys = ON`, `expire_on_commit=False` |
| `maintenance.py` | 508 | lo usa el tablero (ver §2.13 y §3.7); lo mapea otro agente |

Migraciones relevantes (`backend/migrations/versions/`): `…8b2e4f6a9c31_crea_vehiculos.py`,
`…d3f8a2c6e914_lecturas_de_kilometraje.py` (copia `vehicles.odometer_km` como lectura `initial` con
`recorded_at = created_at`), `…6c2f8e0b4d57_crea_conductores.py`, `…b7e4c1a3f285_asignaciones_de_conductores.py`.

Otros usuarios del código de esta área: `services/trips.py` (usa `assignment_on`, crea lecturas
`source="trip"` directamente, sin `record_reading`), `services/telemetry.py` (usa `assignment_on`),
`api/trips.py` y `api/work_orders.py` (usan `get_vehicle_or_404` / `get_driver_or_404`),
`maintenance.py` (inserta lecturas `source='maintenance'` por SQL crudo).

Tests (`backend/tests/`): `test_vehicles.py` 108, `test_drivers.py` 111, `test_assignments.py` 167,
`test_cedula.py` 30, `test_dashboard.py` 59, `conftest.py` 111. Los 53 casos pasan.

Frontend (`frontend/src/`): `api/types.ts` 228, `api/client.ts` 48, `pages/VehiclesPage.tsx` 127,
`VehicleFormPage.tsx` 172, `VehicleDetailPage.tsx` 51, `VehicleSummaryTab.tsx` 111,
`VehicleDriversTab.tsx` 139, `VehicleTripsTab.tsx` 26, `VehicleWorkOrdersTab.tsx` 37,
`VehicleMaintenanceTab.tsx` 316, `DriversPage.tsx` 104, `DriverFormPage.tsx` 132,
`DriverDetailPage.tsx` 114, `DashboardPage.tsx` 167. También llaman a estas rutas
`TripsPage.tsx` y `WorkOrderFormPage.tsx`.

## 2. Rutas

### 2.0 Comunes a todas

- Autenticación: cookie `rumbo_session`. Sin sesión válida: **401** `{"detail":"Sesión no válida o expirada"}`.
- Rol insuficiente (rutas `FleetManager` = admin o fleet_manager): **403** `{"detail":"No tiene permiso para esta acción"}`.
- **Orden de los errores**: la autenticación (401) y el rol (403) se resuelven ANTES que la validación.
  Comprobado: sin sesión, un cuerpo inválido, un query inválido o un path `abc` dan 401; un mecánico con
  cuerpo inválido da 403; un mecánico contra un id inexistente da 403 (no 404).
- Después viene la validación (422) de path, query y cuerpo, todos juntos en una lista. Luego el 404 del
  recurso, luego las reglas (409/422 de negocio).
- Path param no entero (`/api/vehicles/abc`): **422**
  `{"detail":[{"type":"int_parsing","loc":["path","vehicle_id"],"msg":"Input should be a valid integer, unable to parse string as an integer","input":"abc"}]}`.
- Formato de un 422 de validación (Pydantic v2 vía FastAPI): `{"detail":[{type, loc, msg, input, ctx?}]}`.
  Los validadores propios (`ValueError`) salen con `type:"value_error"`, `msg:"Value error, <mensaje>"` y
  `ctx:{"error":{}}`. El frontend solo muestra `detail[0].msg`, así que el usuario ve literalmente
  `Value error, La placa debe tener el formato ABC-1234`.
- Cuerpo ausente en un POST con modelo: **422** `{"detail":[{"type":"missing","loc":["body"],"msg":"Field required","input":null}]}`.
- JSON mal formado: **422** `{"detail":[{"type":"json_invalid","loc":["body",1],"msg":"JSON decode error","input":{},"ctx":{"error":"Expecting property name enclosed in double quotes"}}]}`.
- Errores de negocio (`HTTPException`): `{"detail":"<texto>"}`.
- Barra final (`/api/vehicles/`): **307** redirección a la ruta sin barra (comportamiento por defecto de FastAPI).
- Formatos de salida:
  - `datetime` (columnas `UTCDateTime`): ISO con `Z`, p. ej. `"2026-12-03T03:37:07.554164Z"`. Si los
    microsegundos son 0, Pydantic los omite: `"2026-01-01T15:00:00Z"`.
  - `date`: `"YYYY-MM-DD"`.
  - Excepción: la respuesta de `POST /odometer` con `recorded_at` enviado devuelve la hora tal como llegó
    (ver §2.7 y §8).
- Paginación (vehículos y conductores): `{"items":[…],"total":N,"page":P,"page_size":S}`. Una página
  fuera de rango devuelve `items: []` con el `total` real y 200.

Mensajes de validación de query estándar (iguales para vehículos y conductores):
- `page=0` → `{"type":"greater_than_equal","loc":["query","page"],"msg":"Input should be greater than or equal to 1","input":"0","ctx":{"ge":1}}`
- `page_size=101` → `{"type":"less_than_equal","loc":["query","page_size"],"msg":"Input should be less than or equal to 100","input":"101","ctx":{"le":100}}`
- Nota: en query el `input` es string (`"0"`), en cuerpo es el valor JSON.

### 2.1 `GET /api/vehicles` — lista paginada

- Roles: cualquiera con sesión (admin, fleet_manager, mechanic).
- Query:
  - `status` (alias; en Python `vehicle_status`): `active|in_shop|out_of_service|retired`. Por defecto
    ninguno: **oculta `retired`**. Si se pasa, filtra por igualdad (incluye `retired` solo si se pide).
  - `base`: `Cuenca|Guayaquil`.
  - `type` (alias; en Python `vehicle_type`): `heavy_truck|light_truck|van|pickup`.
  - `q`: texto libre. Si es cadena vacía no filtra. Si no, `"%" + q.strip() + "%"` con `ilike` sobre
    `plate`, `make`, `model` (OR). `q="  "` → patrón `%%` → todo.
  - `page` ≥1 (def. 1), `page_size` 1..100 (def. 10).
- Errores de enum en query (texto exacto):
  - `status=x` → `{"type":"literal_error","loc":["query","status"],"msg":"Input should be 'active', 'in_shop', 'out_of_service' or 'retired'","input":"x","ctx":{"expected":"'active', 'in_shop', 'out_of_service' or 'retired'"}}`
  - `base=Quito` → `…"loc":["query","base"],"msg":"Input should be 'Cuenca' or 'Guayaquil'"…,"ctx":{"expected":"'Cuenca' or 'Guayaquil'"}`
  - `type=car` → `…"loc":["query","type"],"msg":"Input should be 'heavy_truck', 'light_truck', 'van' or 'pickup'"…`
  - Ojo: el `loc` usa el alias (`status`, `type`).
- Salida 200: `VehiclePage` → `{"items":[VehicleOut…],"total":int,"page":int,"page_size":int}`.
- `VehicleOut`: `{"id","plate","make","model","year","type","base","odometer_km","status","created_at"}` (en ese orden).
- Orden: `plate` ASC (colación binaria de SQLite).

### 2.2 `POST /api/vehicles` — crear

- Roles: admin, fleet_manager.
- Cuerpo `VehicleCreate` (`extra="forbid"`):
  - `plate: str` — `strip().upper()`; luego regex `^[A-Z]{3}-\d{4}$`. Error:
    `{"type":"value_error","loc":["body","plate"],"msg":"Value error, La placa debe tener el formato ABC-1234","input":"AB-1","ctx":{"error":{}}}`.
    El `input` es el valor original (sin normalizar). Si no es string (p. ej. `123`):
    `{"type":"string_type","loc":["body","plate"],"msg":"Input should be a valid string","input":123}`.
  - `make: str` 1..60, `model: str` 1..60. Errores: `{"type":"string_too_short",…,"msg":"String should have at least 1 character","ctx":{"min_length":1}}` y `{"type":"string_too_long",…,"msg":"String should have at most 60 characters","ctx":{"max_length":60}}`. No se hace `strip`.
  - `year: int` — entre 1990 y `local_today().year + 1` (inclusive). Error:
    `{"type":"value_error","loc":["body","year"],"msg":"Value error, Año fuera de rango","input":1980,"ctx":{"error":{}}}`.
    Modo laxo de Pydantic: `"2020"` (string) se acepta y se convierte; `2020.5` da
    `{"type":"int_from_float",…,"msg":"Input should be a valid integer, got a number with a fractional part","input":2020.5}`.
  - `type`, `base`: literales (mismos mensajes que arriba, con `loc:["body",…]`).
  - `odometer_km: int` ≥0. Error: `{"type":"greater_than_equal","loc":["body","odometer_km"],"msg":"Input should be greater than or equal to 0","input":-1,"ctx":{"ge":0}}`.
  - `status`: literal, por defecto `"active"`. Se puede crear directamente `retired`.
  - Campo de más: `{"type":"extra_forbidden","loc":["body","foo"],"msg":"Extra inputs are not permitted","input":1}`.
  - Campo faltante: `{"type":"missing","loc":["body","make"],"msg":"Field required","input":{…cuerpo entero…}}` (uno por campo).
- Placa repetida (comparación exacta tras normalizar): **409** `{"detail":"Ya existe un vehículo con la placa ABC-1234"}`.
- Efecto: inserta el vehículo y una lectura de odómetro `source="initial"` con `reading_km = odometer_km` y `recorded_at = utcnow()`.
- Salida **201**: `VehicleOut`.

### 2.3 `GET /api/vehicles/{vehicle_id}`

- Roles: cualquiera con sesión. 404: `{"detail":"Vehículo no encontrado"}`. 200: `VehicleOut`.

### 2.4 `PATCH /api/vehicles/{vehicle_id}`

- Roles: **cualquiera con sesión, incluido mechanic** (usa `CurrentUser`, no `FleetManager`; ver §8).
- Cuerpo `VehicleUpdate` (`extra="forbid"`), todos opcionales: `make` (1..60), `model` (1..60),
  `year` (mismo rango, mismo mensaje `Value error, Año fuera de rango`), `type`, `base`, `status`.
- `plate` y `odometer_km` no están: mandarlos da `extra_forbidden` (422). Ej. real:
  `{"detail":[{"type":"extra_forbidden","loc":["body","plate"],"msg":"Extra inputs are not permitted","input":"XYZ-1111"},{"type":"extra_forbidden","loc":["body","odometer_km"],"msg":"Extra inputs are not permitted","input":5}]}`.
- Solo se aplican los campos presentes (`exclude_unset`). `{}` → 200 sin cambios.
- `null` explícito en cualquier campo pasa la validación y revienta al guardar: **500** (`NOT NULL constraint failed`). Ver §8.
- No hay reglas: se puede pasar a `retired` con asignación abierta, o a `heavy_truck` con conductor de licencia C.
- 404: `{"detail":"Vehículo no encontrado"}` (después de validar el cuerpo).
- Salida 200: `VehicleOut`.

### 2.5 `GET /api/vehicles/{vehicle_id}/odometer`

- Roles: cualquiera con sesión. 404 `Vehículo no encontrado`.
- Salida 200: lista sin paginar `[{"id","reading_km","recorded_at","source"}]`, `source ∈ initial|manual|maintenance|trip`.
- Orden: `recorded_at DESC` (sin desempate por id).

### 2.6 (sin ruta) Lectura inicial — ver 2.2.

### 2.7 `POST /api/vehicles/{vehicle_id}/odometer`

- Roles: admin, fleet_manager.
- Cuerpo `OdometerReadingIn` (no tiene `extra="forbid"`: los campos de más se ignoran):
  - `reading_km: int` ≥0 (mismo mensaje `greater_than_equal`). Laxo: `"7000"` se acepta; `true` se toma como 1.
  - `recorded_at: datetime | null` (opcional). Acepta ISO con zona (`Z`, `-05:00`).
    **Sin zona** (`"2026-01-01T10:00:00"`) pasa la validación y revienta al guardar: **500**
    (`UTCDateTime` lanza `ValueError("Se esperaba una fecha-hora con zona horaria")`).
- 404 `Vehículo no encontrado`.
- Regla (servicio): **422** `{"detail":"La lectura no puede ser menor que la anterior (1000 km)"}` —
  el número es `reading_km` de la lectura que el código toma como "anterior" (ver §3.4: es la más
  ANTIGUA, no la última).
- Efecto: inserta lectura `source="manual"`, `recorded_at = recorded_at or utcnow()`, y pone
  `vehicle.odometer_km = reading_km` (aunque la lectura sea retroactiva).
- Salida **201**: `OdometerReadingOut`. Si se envió `recorded_at`, la respuesta lo devuelve con la zona
  original (`"2026-01-01T10:00:00-05:00"`); en el `GET` posterior sale en UTC (`"2026-01-01T15:00:00Z"`).

### 2.8 `GET /api/drivers` — lista paginada

- Roles: cualquiera con sesión.
- Query:
  - `q`: si no vacío, patrón `%q.strip()%`; `first_name ILIKE`, `last_name ILIKE`, `cedula LIKE` (OR).
    No busca por nombre completo: `"marco pes"` no encuentra a "Marco Pesántez".
  - `base`: `Cuenca|Guayaquil`.
  - `include_inactive: bool` (def. `false`). Sin él, solo `active = 1`. Valores aceptados por FastAPI:
    `true/false`, `1/0`, `yes/no`, `on/off`, `t/f`, `y/n` (sin mayúsculas importantes). Otro valor:
    `{"type":"bool_parsing","loc":["query","include_inactive"],"msg":"Input should be a valid boolean, unable to interpret input","input":"maybe"}`.
  - `page` ≥1 (1), `page_size` 1..100 (10).
- Orden: `last_name, first_name` ASC (binario).
- Salida 200: `DriverPage` con `DriverOut`:
  `{"id","first_name","last_name","full_name","cedula","phone","license_type","license_expires_on","base","active","created_at"}`.
  `full_name = first_name + " " + last_name`. `license_expires_on` es `date`.

### 2.9 `POST /api/drivers`

- Roles: admin, fleet_manager.
- Cuerpo `DriverCreate` (`extra="forbid"`):
  - `first_name`, `last_name`: str 1..80 (sin strip).
  - `cedula: str` — `strip()`, luego `is_valid_cedula`. Error:
    `{"type":"value_error","loc":["body","cedula"],"msg":"Value error, Cédula inválida","input":"0103456787","ctx":{"error":{}}}`.
    No string (número): `{"type":"string_type","loc":["body","cedula"],"msg":"Input should be a valid string","input":103456786}`.
  - `phone: str` 0..20, por defecto `""`. Error: `{"type":"string_too_long","loc":["body","phone"],"msg":"String should have at most 20 characters",…,"ctx":{"max_length":20}}`.
  - `license_type`: `C|E` (sensible a mayúsculas). Error: `{"type":"literal_error","loc":["body","license_type"],"msg":"Input should be 'C' or 'E'","input":"e","ctx":{"expected":"'C' or 'E'"}}`.
  - `license_expires_on: date` (`YYYY-MM-DD`; Pydantic también acepta un datetime ISO con hora 00:00). Error ej.:
    `{"type":"date_from_datetime_parsing","loc":["body","license_expires_on"],"msg":"Input should be a valid date or datetime, invalid character in year","input":"31/05/2029","ctx":{"error":"invalid character in year"}}`.
    No se valida que sea futura.
  - `base`: `Cuenca|Guayaquil`. `active: bool` (def. `true`).
- Cédula repetida: **409** `{"detail":"Ya existe un conductor con la cédula 0103456786"}`.
- Salida **201**: `DriverOut`.

### 2.10 `GET /api/drivers/{driver_id}`

- Roles: cualquiera con sesión. 404 `{"detail":"Conductor no encontrado"}`. 200 `DriverOut`.

### 2.11 `PATCH /api/drivers/{driver_id}`

- Roles: admin, fleet_manager.
- Cuerpo `DriverUpdate` (`extra="forbid"`): todos opcionales, mismas validaciones que al crear.
- Orden: 422 validación → 404 `Conductor no encontrado` → si viene `cedula` no nula, 409
  `Ya existe un conductor con la cédula {cedula}` (si es de OTRO conductor; la propia se acepta) → aplica.
- `null` explícito en cualquier campo → **500** (NOT NULL). `{"cedula": null}` se salta la comprobación de
  unicidad y también da 500.
- Desactivar (`active:false`) no cierra su asignación vigente.
- 200 `DriverOut`.

### 2.12 Asignaciones

`AssignmentOut` (todas las rutas): `{"id","driver_id","driver_name","vehicle_id","plate","starts_on","ends_on"}`;
`driver_name = driver.full_name`, `plate = vehicle.plate`, fechas `YYYY-MM-DD`, `ends_on` puede ser `null`.

**`GET /api/vehicles/{vehicle_id}/assignments`** — cualquiera con sesión. 404 `Vehículo no encontrado`.
Lista sin paginar, orden `starts_on DESC, id DESC`.

**`GET /api/drivers/{driver_id}/assignments`** — cualquiera con sesión. 404 `Conductor no encontrado`.
Mismo orden.

**`POST /api/assignments`** — admin, fleet_manager. Respuesta **201**.
- Cuerpo `AssignmentCreate` (sin `extra="forbid"`: campos de más se ignoran):
  `driver_id: int`, `vehicle_id: int`, `starts_on: date | null` (si falta o null → `local_today()`).
  Errores típicos: `{"type":"int_parsing","loc":["body","driver_id"],"msg":"Input should be a valid integer, unable to parse string as an integer","input":"x"}`,
  `{"type":"date_from_datetime_parsing","loc":["body","starts_on"],"msg":"Input should be a valid date or datetime, month value is outside expected range of 1-12","input":"2026-13-01","ctx":{"error":"month value is outside expected range of 1-12"}}`.
- Orden de comprobaciones y textos exactos:
  1. 404 `{"detail":"Conductor no encontrado"}` (primero el conductor).
  2. 404 `{"detail":"Vehículo no encontrado"}`.
  3. 409 `{"detail":"El conductor está inactivo"}`.
  4. 409 `{"detail":"El vehículo está dado de baja"}`.
  5. 409 `{"detail":"Un camión pesado requiere licencia tipo E"}` (si `vehicle.type == "heavy_truck"` y `license_type != "E"`).
  6. Si el conductor tiene asignación abierta: mismo vehículo → 409 `{"detail":"El conductor ya está asignado a este vehículo"}`; otro → 409 `{"detail":"El conductor ya está asignado al vehículo ABC-1234"}` (placa del vehículo actual).
  7. Si el vehículo tiene asignación abierta y `starts_on < esa.starts_on` → 409 `{"detail":"La fecha es anterior a la asignación vigente del vehículo"}`. Si no, la cierra con `ends_on = starts_on` (día de relevo).
- No valida que `starts_on` no sea futura ni que el conductor no tenga asignaciones cerradas que se
  solapen con la nueva fecha.

**`POST /api/assignments/{assignment_id}/end`** — admin, fleet_manager. Respuesta **200**.
- Cuerpo `AssignmentEnd`: `{"ends_on": date | null}`. El cuerpo es **obligatorio** (aunque sea `{}`): sin cuerpo → 422 `missing` en `["body"]`. Si falta `ends_on` → `local_today()`.
- 404 `{"detail":"Asignación no encontrada"}`.
- 409 `{"detail":"La asignación ya terminó"}` (si ya tiene `ends_on`).
- 409 `{"detail":"La fecha de fin es anterior al inicio"}` (si `ends_on < starts_on`; igual se permite).
- No valida fecha futura.

### 2.13 `GET /api/dashboard`

- Roles: cualquiera con sesión. La forma cambia según el rol.
- Mecánico: solo `{"maintenance": {...}}`.
- Admin y fleet_manager:
```json
{
  "maintenance": {
    "overdue": 1, "due_soon": 1,
    "items": [ /* hasta 15 planes */ ],
    "due_soon_days": 15, "due_soon_km": 1000
  },
  "vehicles_by_status": {"active": 1, "in_shop": 1},
  "vehicles_without_driver": [{"id":1,"plate":"ABC-1234","make":"Chevrolet","model":"NPR","base":"Cuenca"}]
}
```
- `vehicles_by_status`: solo los estados que tienen al menos un vehículo (sin ceros); **incluye `retired`**. Orden de claves: el que devuelva el `GROUP BY` de SQLite (alfabético en la práctica).
- `vehicles_without_driver`: vehículos `active` o `in_shop` sin asignación con `ends_on IS NULL`, orden `plate`. `out_of_service` y `retired` no aparecen.
- `maintenance.items`: cada plan es la fila `maintenance_plans.*` + `plate, make, model, odometer_km` del vehículo + `kind_label` + el resultado de `compute_status`. Ejemplo real:
  `{"id":1,"vehicle_id":1,"kind":"oil","interval_km":500,"interval_months":1,"last_done_on":"2026-01-01","last_done_km":0,"created_at":"2026-12-03 03:37:57.530422","plate":"ABC-1234","make":"Chevrolet","model":"NPR","odometer_km":1000,"kind_label":"Cambio de aceite y filtros","next_due_on":"2026-02-01","next_due_km":500,"days_left":-304,"km_left":-500,"status":"overdue"}`.
  Ojo: `created_at` sale crudo de SQLite (`"YYYY-MM-DD HH:MM:SS.ffffff"`, sin `T` ni `Z`), distinto del resto de la API.
- Sin modelo de respuesta (`response_model`): la forma la da el `dict`.

## 3. Reglas de negocio y cálculos

1. **Vehículos dados de baja ocultos** (`api/vehicles.py:46-50`): sin `status`, la lista excluye `retired`.
   `maintenance.all_plans` también excluye retirados (el tablero no los alerta), pero
   `vehicles_by_status` sí los cuenta.
2. **Placa** (`schemas/vehicle.py:13,34-40`): `strip().upper()` y `^[A-Z]{3}-\d{4}$`; única (409 en la
   API + `UNIQUE` en la tabla). No se puede cambiar (no está en `VehicleUpdate`).
3. **Año** (`schemas/vehicle.py:16-19`): `1990 ≤ year ≤ local_today().year + 1`, en crear y editar.
4. **Odómetro** (`services/odometer.py`):
   - Toda alta crea una lectura `initial`. Cada `POST /odometer` crea `manual`. Los viajes cerrados crean
     `trip` (`services/trips.py:76-80`, sin la regla de "no retroceder"). `maintenance.insert_record` crea
     `maintenance` solo si el km sube (`UPDATE … WHERE odometer_km < ?`).
   - Regla escrita: "el odómetro no retrocede". Lo que hace de verdad: compara contra la lectura con
     `recorded_at` MÁS ANTIGUA (`order_by(recorded_at)` ascendente, `limit 1`). Consecuencia comprobada:
     con lecturas 1000 → 5000, una lectura de 2500 se ACEPTA y el vehículo baja a 2500. Ver §8.
   - Siempre pisa `vehicles.odometer_km` con la lectura nueva, aunque sea retroactiva.
   - El cambio de km afecta al estado de los planes de mantenimiento (se calcula al vuelo con `vehicles.odometer_km`).
5. **Cédula** (`services/cedula.py`): 10 dígitos (`isdigit`); provincia (2 primeros) 01–24 o 30; tercer
   dígito < 6; dígito verificador módulo 10 con coeficientes `2,1,2,1,2,1,2,1,2` sobre los 9 primeros
   (si el producto > 9 se resta 9; verificador = `(10 - suma % 10) % 10`). Se valida tras `strip()`.
   Única en la tabla (409 en la API + `UNIQUE`). Nota: `str.isdigit()` de Python acepta dígitos Unicode.
   Comprobado: `"٠١٠٣٤٥٦٧٨٦"` (dígitos árabes) es VÁLIDA y se guardaría así; con un superíndice
   (`"²103456786"`) `int()` falla dentro del validador y sale 422 con
   `msg:"Value error, invalid literal for int() with base 10: '²1'"`. En el port, usar `/^\d{10}$/` ASCII.
6. **Licencias**: solo `C` o `E`. Camión pesado (`heavy_truck`) exige `E`; los demás tipos aceptan C o E
   (`services/assignments.py:53`). El frontend filtra la lista de conductores con la misma regla.
7. **Asignaciones** (`services/assignments.py`):
   - Un vehículo a lo sumo una asignación abierta (`ends_on IS NULL`), un conductor también. No hay
     restricción en la base: lo garantiza el código.
   - Asignar a un vehículo ocupado cierra la anterior con `ends_on = starts_on` de la nueva (el día del
     relevo pertenece a ambas). Se permite `starts_on == starts_on` de la vigente: la anterior queda de
     un día (o de cero días).
   - `assignment_on(vehicle_id, day)`: la asignación con `starts_on ≤ day` y (`ends_on IS NULL` o
     `ends_on ≥ day`), ordenada `starts_on DESC, id DESC`, la primera. El día de relevo gana la nueva.
     La usan viajes y telemetría (no las rutas de esta área).
   - Conductor inactivo y vehículo retirado no se pueden asignar. Pero desactivar un conductor o
     retirar un vehículo NO cierra su asignación abierta.
   - Terminar: `ends_on ≥ starts_on`; no se puede terminar dos veces.
8. **Tablero** (`api/dashboard.py`): ver §2.13. Depende de `maintenance.py`:
   - `MaintenanceRepository()` abre su propia conexión `sqlite3` a `settings.database_path` (no usa la
     sesión de SQLAlchemy de la petición) y la cierra en `finally`.
   - `repo.all_plans()` sin `q`: `SELECT p.*, v.plate, v.make, v.model, v.odometer_km FROM maintenance_plans p JOIN vehicles v ON v.id = p.vehicle_id WHERE v.status != 'retired'` (sin `ORDER BY`).
   - `compute_status(row, row["odometer_km"])` con `today = datetime.date.today()` (fecha del servidor,
     no de Ecuador). Devuelve `next_due_on` (ISO o null), `next_due_km`, `days_left`, `km_left`,
     `status ∈ ok|due_soon|overdue`. Vencido si `days_left < 0` o `km_left < 0`; por vencer si
     `days_left ≤ 15` o `km_left ≤ 1000`.
   - `plan_to_dict(row, extra)`: copia columnas, añade `kind_label` (de `KINDS`) y mezcla `extra`.
   - Filtra `status != "ok"`, ordena con `maintenance.urgency` = `(STATUS_ORDER[status], days_left or 99999, km_left or 9999999)`
     (`overdue`=0, `due_soon`=1), cuenta `overdue` y `due_soon` sobre TODAS las alertas y devuelve las
     primeras `MAINTENANCE_LIMIT = 15`.
   - Constantes que devuelve: `DUE_SOON_DAYS = 15`, `DUE_SOON_KM = 1000`.
   - El orden entre empates (mismo status, días y km) depende del orden de `all_plans`, que no tiene `ORDER BY`.

## 4. Fechas y zona horaria, dinero, búsquedas

- `clock.utcnow()` = `datetime.now(UTC)`; `clock.local_today()` = fecha en `America/Guayaquil` (UTC-5, sin horario de verano).
- Dónde se usa cada uno en esta área:
  - `created_at` de vehículos, conductores, asignaciones y `recorded_at` por defecto de lecturas: `utcnow()`.
  - `starts_on` / `ends_on` por defecto en asignaciones: `local_today()` (comprobado: a las 22:37 de
    Ecuador del 2 dic, UTC ya era 3 dic, y `starts_on` salió `2026-12-02`).
  - Límite de año del vehículo: `local_today().year + 1`.
  - Tablero → `maintenance.compute_status`: `datetime.date.today()` (zona del proceso). En un servidor en
    UTC, entre las 19:00 y 24:00 de Ecuador cuenta un día de más. Además `maintenance.py` usa
    `datetime.datetime.utcnow()` (naive) para sus `created_at`.
- Almacenamiento en SQLite:
  - `UTCDateTime` guarda texto naive en UTC `"YYYY-MM-DD HH:MM:SS.ffffff"` (formato de SQLAlchemy, siempre
    con 6 decimales) y al leer le pone `tzinfo=UTC`. Rechaza datetimes sin zona (→ 500 en la API).
  - `Date` como `"YYYY-MM-DD"`. `bool` como 0/1.
  - El orden por `recorded_at` y por `starts_on` es lexicográfico sobre ese texto (funciona porque el formato es fijo).
- Dinero: no hay montos en esta área (solo en mantenimiento/órdenes).
- Búsquedas (`ilike` en SQLite): SQLAlchemy lo compila como `lower(col) LIKE lower(?)`. El `lower()` de
  SQLite solo baja letras ASCII, y `LIKE` de SQLite solo ignora mayúsculas en ASCII. Comprobado con
  "Ángel Pesántez":
  - `pesá` → encuentra; `PESÁ` → no (la `Á` no se baja); `ÁNGEL` → encuentra (la `Á` coincide tal cual);
    `ángel` → no; `angel`, `pesa` → no (no ignora tildes).
  - O sea: insensible a mayúsculas en ASCII, sensible en letras acentuadas, y sensible a tildes.
  - `%` y `_` del usuario no se escapan: `q="_"` o `q="%"` coinciden con todo.
  - `cedula` usa `LIKE` (no `ilike`); como son dígitos da igual.
  - `q` se recorta con `strip()` antes de armar el patrón; un `q` vacío no filtra.
- Frontend: `formatDate(value)` hace `new Date("YYYY-MM-DD")` (medianoche UTC) y lo formatea en
  `America/Guayaquil` → muestra el **día anterior** para fechas puras (`starts_on`, `ends_on`,
  `license_expires_on`). Es un error del frontend, no de la API; no cambiarlo en el port.

## 5. Consultas a la base que importan

- Lista de vehículos: `SELECT … FROM vehicles WHERE [status = ? | status != 'retired'] [AND base = ?] [AND type = ?] [AND (lower(plate) LIKE lower(?) OR lower(make) LIKE … OR lower(model) LIKE …)] ORDER BY plate LIMIT ? OFFSET ?`; `total` = `SELECT count(*) FROM (<misma consulta sin orden ni límite>)`.
- Lista de conductores: `WHERE [active = 1] [AND base = ?] [AND (lower(first_name) LIKE lower(?) OR lower(last_name) LIKE lower(?) OR cedula LIKE ?)] ORDER BY last_name, first_name LIMIT/OFFSET`; mismo patrón de `total`.
- Unicidad: `SELECT … FROM vehicles WHERE plate = ?` / `FROM drivers WHERE cedula = ?` antes de insertar (además del `UNIQUE`; una carrera daría 500 por `IntegrityError`).
- Lecturas: `WHERE vehicle_id = ? ORDER BY recorded_at DESC` (lista); `ORDER BY recorded_at ASC LIMIT 1` (la "anterior" de la regla).
- Asignación vigente: `SELECT … FROM assignments WHERE ends_on IS NULL AND vehicle_id = ?` (o `driver_id = ?`) y `.first()` sin `ORDER BY`.
- Historiales: `WHERE vehicle_id = ?` (o `driver_id = ?`) `ORDER BY starts_on DESC, id DESC`, y por cada fila carga perezosa de `driver` y `vehicle` (N+1; para el port, un `JOIN` con `drivers` y `vehicles`).
- `assignment_on`: ver §3.7.
- Tablero: `SELECT status, count(*) FROM vehicles GROUP BY status`; sin conductor:
  `SELECT … FROM vehicles WHERE status IN ('active','in_shop') AND NOT EXISTS (SELECT assignments.id FROM assignments WHERE assignments.vehicle_id = vehicles.id AND assignments.ends_on IS NULL) ORDER BY plate`.
- Índices: `assignments(driver_id)`, `assignments(vehicle_id)`, `odometer_readings(vehicle_id)`. FK
  `odometer_readings.vehicle_id` con `ON DELETE CASCADE`; `assignments` sin cascada. Se activa
  `PRAGMA foreign_keys = ON` en cada conexión. No hay rutas de borrado en esta área.

## 6. Tests

`conftest.py`: base temporal (`RUMBO_DATABASE_PATH` antes de importar), `fresh_db` (drop/create de todas
las tablas en cada test, autouse), `db`, `client`, `make_user`, `login(email, **kwargs)` (crea usuario e
inicia sesión; `role` por defecto `fleet_manager`, el default del modelo `User`), `on_duty` (camión pesado activo + conductor E
asignado desde hace 30 días; no lo usa ningún test de esta área).

`test_vehicles.py` (fixture `logged_in` = `login()`; el rol por defecto del modelo `User` es `fleet_manager`):
- `test_create_vehicle_normalizes_the_plate` — `abc-1234` → `ABC-1234`, 201, status `active`.
- `test_rejects_badly_formatted_plates[AB-1234|ABC1234|ABC-12345|123-ABCD]` — 422 (no mira el mensaje).
- `test_plate_must_be_unique` — segunda alta con la misma placa → 409 (no mira el mensaje).
- `test_plate_cannot_be_changed` — PATCH con `plate` → 422.
- `test_update_vehicle` — PATCH `status: in_shop` → 200 y aplicado.
- `test_retired_vehicles_only_show_when_filtering_by_that_status` — lista por defecto sin retirados; `status=retired` solo retirados.
- `test_filters_combine` — `base` + `type` combinados.
- `test_search_by_plate_make_or_model` — `q=hino` (marca), `q=abc` (placa), insensible a mayúsculas ASCII.
- `test_pagination` — 25 vehículos: `total` 25, 10 en la primera, 5 en la página 3, primera de la 3 es `ABC-1020` (orden por placa).
- `test_vehicles_require_a_session` — sin sesión → 401.

`test_drivers.py` (fixture `manager` = fleet_manager):
- `test_create_driver` — 201, `full_name` "Marco Pesántez", `active` true.
- `test_rejects_invalid_cedula` — 422 y el texto contiene "Cédula inválida".
- `test_cedula_must_be_unique` — 409.
- `test_only_professional_licenses_c_and_e[A|B|D|e]` — 422.
- `test_update_driver` — PATCH `phone` y `license_expires_on`, se devuelven.
- `test_cannot_take_another_drivers_cedula` — PATCH con la cédula de otro → 409.
- `test_list_hides_inactive_drivers_unless_asked` — por defecto solo activos; `include_inactive=True` (se envía `"True"`) → todos.
- `test_search_by_name_or_cedula` — `q=andr` encuentra "Andrés" (prefijo ASCII); `q=01034` por cédula.
- `test_list_is_paginated` — `page_size=1`, orden por apellido (Pesántez antes que Zúñiga).
- `test_mechanic_can_see_but_not_create_drivers` — mecánico: GET 200, POST 403.

`test_assignments.py` (fixtures `manager`, `make_vehicle`, `make_driver`; helper `assign`):
- `test_assign_a_driver` — 201, `driver_name`, `plate`, `ends_on` null.
- `test_new_driver_closes_the_previous_assignment` — la anterior termina el día de inicio de la nueva; historial en orden `starts_on DESC`.
- `test_driver_cannot_have_two_vehicles` — 409 y el `detail` contiene la placa actual.
- `test_heavy_truck_requires_license_e` — C → 409 con texto exacto "Un camión pesado requiere licencia tipo E"; E → 201.
- `test_inactive_driver_cannot_be_assigned` — 409 (no mira el texto).
- `test_retired_vehicle_cannot_be_assigned` — 409 (no mira el texto).
- `test_cannot_start_before_the_current_assignment` — 409 (no mira el texto).
- `test_end_an_assignment` — `ends_on` explícito; luego el conductor puede tomar otro vehículo.
- `test_driver_history` — historial del conductor ordenado por `starts_on DESC`.
- `test_mechanic_cannot_assign` — 403.
- `test_on_a_handover_day_the_new_driver_is_the_one_assigned` — `assignment_on` el día del relevo devuelve la nueva; el día anterior, la vieja.

`test_cedula.py`:
- `test_valid_cedulas[0103456786|0908765431|0301122339|1712345675]` — válidas.
- `test_invalid_cedulas[…]` — verificador incorrecto, 9 dígitos, 11 dígitos, letras, provincia 25, provincia 00, tercer dígito 6.
- `test_province_30_is_valid_for_ecuadorians_abroad` — provincia 30 con verificador calculado.

`test_dashboard.py` (fixture `fleet`: 2 activos, 1 en taller, 1 retirado, uno activo con conductor):
- `test_counts_vehicles_by_status` — `{"active":2,"in_shop":1,"retired":1}` (sin claves en cero, incluye retirados).
- `test_lists_working_vehicles_without_driver` — `["ABC-1002","ABC-1003"]` (activo e in_shop sin conductor; no el retirado).
- `test_mechanic_only_sees_maintenance` — claves = `{"maintenance"}`.
- `test_reports_the_due_soon_threshold` — `due_soon_days` 15, `due_soon_km` 1000.

**Huecos** (sin test):
- Todo el odómetro: `GET/POST /api/vehicles/{id}/odometer`, la lectura `initial` al crear, el mensaje
  `La lectura no puede ser menor que la anterior (N km)`, el 403 del mecánico, `recorded_at`.
- Mensajes exactos sin comprobar: `La placa debe tener el formato ABC-1234`, `Año fuera de rango` (el
  año no tiene ningún test), `Ya existe un vehículo con la placa …`, `Ya existe un conductor con la cédula …`,
  `El conductor está inactivo`, `El vehículo está dado de baja`, `El conductor ya está asignado a este vehículo`,
  `La fecha es anterior a la asignación vigente del vehículo`, `La asignación ya terminó`,
  `La fecha de fin es anterior al inicio`, `Asignación no encontrada`, `Vehículo no encontrado`, `Conductor no encontrado`.
- 404 de cualquier ruta; `GET /api/vehicles/{id}` y `GET /api/drivers/{id}` no se prueban directamente.
- Límites de `page_size` (>100) y `page` (<1); filtro `base` en conductores; filtro `status` distinto de `retired`.
- `starts_on` / `ends_on` por defecto (`local_today()`), terminar dos veces, terminar antes del inicio.
- Que el mecánico pueda (o no) hacer `PATCH /api/vehicles` y `POST /api/vehicles` (los tests de vehículos corren todos como `fleet_manager`).
- Contenido de `maintenance.items`, `overdue`, `due_soon`, el límite de 15 y el orden por urgencia.
- `vehicles_without_driver` con `out_of_service`; asignación cerrada que no cuenta como conductor.
- `null` explícito en PATCH (hoy 500); `extra` ignorado en `OdometerReadingIn`/`AssignmentCreate`.

## 7. Qué usa el frontend

Cliente (`api/client.ts`): prefijo `/api`, cookies `same-origin`, JSON. Los parámetros vacíos, `null` o
`undefined` no se envían. En error lee `detail` si es string; si es lista, `detail[0].msg`; si no,
`Error {status}`. 204 → `undefined`.

Tipos (`api/types.ts`): `Vehicle`, `Driver`, `Assignment`, `OdometerReading`, `Page<T>`, `Dashboard`
coinciden campo a campo con los `*Out`. `Dashboard.vehicles_by_status` y `vehicles_without_driver`
son opcionales (el mecánico no los recibe); `maintenance.items` es `FleetPlan[]` (`MaintenancePlan` +
`plate, make, model, odometer_km`; `status`, `next_due_*`, `days_left`, `km_left` opcionales).

Por página:
- `VehiclesPage`: `GET /vehicles` con `q, status, base, type, page, page_size=10` (filtros en la URL).
  Muestra `plate, make, model, year, type, base, odometer_km, status`.
- `VehicleFormPage`: `GET /vehicles/{id}`; crear `POST /vehicles` con `plate, make, model, year (número), type, base, odometer_km (número), status`;
  editar `PATCH /vehicles/{id}` con `make, model, year, type, base, status` (quita `plate` y `odometer_km`).
  Tras crear, si la casilla está marcada, `POST /maintenance/vehicles/{id}/plans/defaults`.
  La placa se pasa a mayúsculas en el input.
- `VehicleDetailPage`: `GET /vehicles/{id}` (`plate, make, model, status`). Botón Editar solo para admin/fleet_manager.
- `VehicleSummaryTab`: `GET /vehicles/{id}/assignments` (busca la de `ends_on === null` → `driver_id, driver_name`);
  `GET /vehicles/{id}/odometer` (muestra las 8 primeras: `recorded_at, source, reading_km`);
  `POST /vehicles/{id}/odometer` con solo `{reading_km}` (nunca manda `recorded_at`). Usa `created_at`.
- `VehicleDriversTab`: historial `GET /vehicles/{id}/assignments` (`driver_id, driver_name, starts_on, ends_on, id`);
  terminar `POST /assignments/{id}/end` con `{}` (siempre `local_today()`); asignar `POST /assignments` con
  `{driver_id, vehicle_id, starts_on}` (por defecto hoy en Ecuador); conductores para el selector:
  `GET /drivers?page_size=100` (solo activos; usa `id, first_name, last_name, license_type, base`) y
  filtra `heavy_truck` → licencia E. Oculta el formulario si el vehículo está `retired`.
- `VehicleTripsTab` / `VehicleWorkOrdersTab`: no usan rutas de esta área (viajes y órdenes).
- `VehicleMaintenanceTab`: solo rutas de `/maintenance`.
- `DriversPage`: `GET /drivers` con `q, base, include_inactive (true/false), page, page_size=10`. Muestra
  `last_name, first_name, cedula, phone, license_type, license_expires_on, base, active`.
- `DriverFormPage`: `GET /drivers/{id}`; `POST /drivers` y `PATCH /drivers/{id}` con los 8 campos
  `first_name, last_name, cedula, phone, license_type, license_expires_on, base, active` (el PATCH manda
  todos). La cédula se limpia a dígitos y máx. 10 en el input.
- `DriverDetailPage`: `GET /drivers/{id}` (`full_name, active, cedula, phone, license_type, license_expires_on, base`);
  `GET /drivers/{id}/assignments` (`vehicle_id, plate, starts_on, ends_on`). `LicenseBadge` calcula vencida / por vencer (30 días) en el cliente.
- `DashboardPage`: `GET /dashboard`. Usa `vehicles_by_status.active / in_shop / out_of_service` (no muestra
  `retired`), `maintenance.overdue, due_soon, due_soon_days, due_soon_km`, y de cada item `id, vehicle_id,
  plate, kind_label, status` + `NextDue` (campos `next_due_on, next_due_km, days_left, km_left`);
  `vehicles_without_driver[].id, plate, make, model, base`.
- Otros: `TripsPage` → `GET /vehicles?status=active&page_size=100` y `GET /vehicles/{id}/assignments`
  (toma el conductor de la abierta). `WorkOrderFormPage` → `GET /vehicles?page_size=100`.
- El frontend nunca usa: `recorded_at` en el POST de odómetro, `ends_on` explícito, el filtro `base` en
  asignaciones, ni `include_inactive` en el selector de asignación.
- Límite práctico: los selectores piden `page_size=100`; con más de 100 vehículos o conductores, faltan opciones.

## 8. Rarezas, posibles errores, código inconsistente

1. **El odómetro sí puede retroceder.** `record_reading` toma la lectura con `recorded_at` más antiguo
   (`order_by(recorded_at)` sin `desc()`), no la última. Comprobado: 1000 → 5000 → 2500 aceptado y el
   vehículo queda en 2500. El mensaje dice "anterior" pero cita la primera lectura. Lo más probable es que
   la intención fuera `order_by(recorded_at.desc())` (o comparar con `vehicle.odometer_km`). Decidir si el
   port reproduce el error o lo arregla (cambia el comportamiento observable).
2. **Lectura retroactiva pisa el km actual**: un `recorded_at` en el pasado igual cambia `vehicles.odometer_km`.
3. **`PATCH /api/vehicles/{id}` lo puede hacer un mecánico** (usa `CurrentUser`). Todas las demás
   escrituras usan `FleetManager`, y el frontend oculta el botón Editar a mecánicos. Parece un descuido.
4. **`null` explícito en PATCH → 500** (vehículos y conductores): `exclude_unset` deja pasar `None` y la
   columna es NOT NULL. En conductores, `{"cedula": null}` además salta la unicidad.
5. **`recorded_at` sin zona → 500** en vez de 422.
6. **Respuesta de `POST /odometer` con `recorded_at` conserva la zona enviada** (`-05:00`); el `GET` la da
   en UTC con `Z`. Pasa porque `expire_on_commit=False` devuelve el objeto en memoria.
7. **Retirar un vehículo o desactivar un conductor no cierra su asignación abierta**. Un conductor
   inactivo con asignación abierta sigue bloqueando ese vehículo y a sí mismo.
8. **Cambiar el tipo a `heavy_truck`** con un conductor de licencia C asignado no se valida.
9. **Sin restricción en la base** para "una asignación abierta por vehículo/conductor"; dos peticiones
   simultáneas podrían crear dos. `current_assignment` usa `.first()` sin orden.
10. **`starts_on` y `ends_on` pueden ser futuras**; no se comprueba solape con asignaciones ya cerradas del
    conductor (solo mira la abierta).
11. **`POST /assignments/{id}/end` exige cuerpo** aunque todo sea opcional (sin cuerpo → 422).
12. `OdometerReadingIn` y `AssignmentCreate`/`AssignmentEnd` no tienen `extra="forbid"`; los de vehículo y conductor sí.
13. El tablero usa `date.today()` (zona del servidor) vía `maintenance.compute_status`, mientras que el
    resto usa `local_today()`. Y abre una conexión `sqlite3` aparte.
14. `vehicles_by_status` cuenta `retired`, pero las alertas de mantenimiento y la lista los ocultan.
15. `ilike` no ignora tildes ni mayúsculas acentuadas; `%`/`_` sin escapar. La búsqueda de conductores no
    busca por nombre completo.
16. Orden binario: apellidos con tilde inicial ("Álvarez") van después de la "Z".
17. Validaciones de texto sin `strip`: `make=" "` es válido; `first_name=" "` también.
18. `str.isdigit()` en la cédula acepta dígitos no ASCII: una cédula en dígitos árabes pasa y se guarda (ver §3.5).
19. `created_at` de los planes en el tablero sale con formato crudo de SQLite (sin `T` ni `Z`).
20. Frontend: `formatDate` muestra un día antes las fechas puras (ver §4).
21. `get_vehicle_or_404`/`get_driver_or_404` se importan desde otros routers (`api/trips.py`, `api/work_orders.py`): el texto de 404 se comparte.

## 9. Notas para el port a Hono/zod/Drizzle

- **Orden de middleware**: auth (401) → rol (403) → validación (422) → 404 → reglas. Hacer la validación
  zod DESPUÉS del chequeo de sesión y rol (no usar el validador de Hono antes de la auth).
- **Forma de los 422**: reproducir `{"detail":[{type, loc, msg, input, ctx?}]}` con los mismos `type`,
  `loc` (`["body", campo]`, `["query", alias]`, `["path", param]`) y `msg` en inglés de Pydantic, porque el
  frontend muestra `detail[0].msg`. Hace falta un traductor de issues de zod a ese formato. Los
  validadores propios deben salir como `type:"value_error"`, `msg:"Value error, …"`, `ctx:{"error":{}}`.
  Pydantic informa todos los errores a la vez en orden de declaración de campos; zod también los junta,
  pero hay que ordenar por campo.
- **Coerción laxa**: Pydantic acepta `"2020"` para `int` en el cuerpo, `true` para int (=1), rechaza
  `2020.5`. Con zod: `z.union([z.number().int(), z.string().regex(/^\d+$/)…])` o un preprocesado propio.
  Decidir si vale la pena; el frontend siempre manda números.
- **Query booleans** (`include_inactive`): aceptar `true/false/1/0/yes/no/on/off/t/f/y/n` sin distinguir mayúsculas.
- **`extra="forbid"`**: `z.object(...).strict()` en `VehicleCreate`, `VehicleUpdate`, `DriverCreate`,
  `DriverUpdate`; `.strip()`/passthrough (ignorar) en `OdometerReadingIn`, `AssignmentCreate`, `AssignmentEnd`.
- **Normalizaciones**: placa `trim().toUpperCase()` antes de la regex; cédula `trim()` antes de validar.
  El `input` del error es el valor original.
- **PATCH**: distinguir "campo ausente" de "campo `null`". Hoy `null` da 500. Recomendación: devolver 422
  (no se puede reproducir un 500 con sentido); avisarlo como cambio.
- **Fechas**: guardar `created_at` / `recorded_at` como texto `"YYYY-MM-DD HH:MM:SS.ffffff"` en UTC para
  que las filas viejas y nuevas ordenen igual y `maintenance.py` siga leyendo. Al salir, ISO con `Z`,
  microsegundos de 6 dígitos y sin fracción cuando es 0 (imitar Pydantic: `"…T15:00:00Z"`;
  `Date.toISOString()` da milisegundos, no sirve tal cual). JS no tiene microsegundos: guardar `.ffffff`
  con ceros al final o conservar los existentes.
- `local_today()`: `Intl.DateTimeFormat('en-CA', {timeZone:'America/Guayaquil'})`. Para el tablero decidir
  si se mantiene `date.today()` del servidor o se pasa a Ecuador (cambio visible solo de noche si el servidor está en UTC).
- **`recorded_at` del POST**: zod `z.string().datetime({offset:true})` exigiendo zona; sin zona hoy da 500.
  Si se reproduce el eco con la zona original en la respuesta del POST, guardar el string recibido para la respuesta.
- **Búsqueda**: para imitar `ilike` usar `lower(col) LIKE lower(?)` en SQL (el `lower` de SQLite es solo
  ASCII; el `toLowerCase()` de JS no lo es, así que NO bajar el patrón en JS). Sin `ESCAPE`, como hoy.
  `LIKE` de SQLite ya es insensible en ASCII; `node:sqlite` usa el mismo motor, el comportamiento con tildes será igual.
- **Paginación**: `count(*)` sobre la misma consulta + `ORDER BY … LIMIT ? OFFSET ?`. Orden por `plate`
  y por `last_name, first_name` con colación binaria (no usar `COLLATE NOCASE` ni `localeCompare`).
- **Historiales**: un `JOIN` a `drivers` y `vehicles` para `driver_name` (`first_name || ' ' || last_name`) y `plate`.
- **Transacciones**: crear vehículo + lectura inicial, asignar (cerrar la anterior + crear), y lectura +
  actualizar `odometer_km` deben ir en una transacción. Considerar un índice único parcial
  `CREATE UNIQUE INDEX … ON assignments(vehicle_id) WHERE ends_on IS NULL` (y otro por `driver_id`) si se
  acepta cambiar el esquema; si no, mantener la comprobación en código dentro de la transacción.
- **Unicidad**: además del chequeo previo (409 con texto), capturar el `UNIQUE constraint failed` por carreras.
- **Tablero**: depende de `maintenance` (`all_plans`, `compute_status`, `plan_to_dict`, `urgency`,
  `STATUS_*`, `DUE_SOON_*`). En el port conviene que el módulo de mantenimiento exponga una función
  `fleetAlerts()` que devuelva los planes ya con estado, y que el tablero solo filtre, ordene, cuente y corte a 15.
  Mantener las claves del item tal cual (incluido `created_at` crudo) o acordarlo con quien porte mantenimiento.
  `vehicles_by_status` solo con estados presentes; la respuesta del mecánico sin las otras dos claves.
- **Cédula**: portar `check_digit` tal cual con `/^\d{10}$/` (ASCII); los casos de `test_cedula.py` sirven de tabla de pruebas en vitest.
- **Decisiones pendientes** (comportamiento hoy dudoso): odómetro que retrocede (§8.1), PATCH de
  vehículos abierto a mecánicos (§8.3), `null` → 500 (§8.4), `recorded_at` sin zona → 500 (§8.5).
  Si se arreglan, añadir tests y anotar el cambio de API.
- **Tests a portar**: los 53 casos de §6, más los huecos (sobre todo el odómetro y los textos exactos de 409).
