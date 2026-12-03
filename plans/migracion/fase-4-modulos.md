# Fase 4: los módulos

Al terminar, `server/` tiene todas las rutas de la API de Python, área por área, cada
una con sus tests. El frontend funciona entero contra Node. Pero `make dev` sigue
levantando Python: el cambio es de la fase 6.

Esta fase porta 47 rutas. Con `/api/health` (fase 1) y las tres de `/api/auth`
(fase 2) son las 51 de `backend/`.

**Cómo se citan las secciones aquí:** «§8.N» solo es siempre el punto N de §8 de
`plan.md`; «plan §N» es otra sección del plan; «fase 1, §N» es una sección de otra
fase; «§N de este documento», una de aquí. Las áreas se nombran por su título,
entre comillas: «Usuarios y roles», «Viajes y ETA»… (lista en §1).

Antes de empezar debe estar hecho esto, y este documento lo usa por su nombre sin
redefinirlo:

- **Fase 0:** los tests nuevos de Python, que aquí se portan.
- **Fase 1:** `createApp(db, options?)` (plan §6), `src/errors.ts` con `fail()` y
  `validate({ param?, query?, json? })`, `src/clock.ts` (`utcNow`, `localToday`,
  `toLocalDate`, `addDays`), `src/money.ts` (`toCents`, `fromCents`), `src/round.ts`
  (`roundHalfEven`), `src/random.ts` (`createRng`) y `src/db/search.ts` (`fold`,
  `containsPattern`).
- **Fase 2:** el banco de pruebas y sus ayudantes (`login`, `makeUser`, `onDuty`…),
  y la sesión: `requireSession`, `requireRole`, `FLEET_MANAGERS`, `hashPassword` y
  `/api/auth`.
- **Fase 3:** el seed, para probar cada pantalla con datos (§10), y la lógica pura
  que el seed usa: `services/roads.ts`, `services/cargo.ts`, `services/cedula.ts` y
  el catálogo del mantenimiento (`KINDS`, `DEFAULT_PLANS`, `addMonths`).

## 1. Cómo se trabaja cada área

Las áreas van en este orden, porque cada una usa algo de las anteriores:

1. «Usuarios y roles» (§2 de este documento).
2. «Vehículos y kilometraje» (§3).
3. «Conductores, cédula y asignaciones» (§4).
4. «Mantenimiento» (§5).
5. «Órdenes de trabajo» (§6): completar una orden registra un mantenimiento.
6. «Viajes y ETA» (§7): usan las asignaciones.
7. «Tablero» (§8): usa el cálculo de estado del mantenimiento.
8. «GPS y En vivo» (§9).

En cada área, sigue estos pasos, en este orden:

1. **Lee.** La sección del área en este documento, la parte del informe de
   `inventario/` que se cita, el código de Python y **sus tests**. Los tests mandan
   sobre el código, salvo que fijen un error de §8 de `plan.md`.
2. **Escribe los tests primero.** Porta cada test de Python a su archivo `.test.ts`,
   con el mismo nombre en inglés (`test_plate_must_be_unique` pasa a
   `"plate must be unique"`). Agrega los tests nuevos que pide la sección. Córrelos:
   deben fallar, porque la ruta todavía no existe.
3. **Escribe el código** hasta que pasen.
4. **Prueba la pantalla** del área contra Node (§10).
5. **Commit.** Antes, `npm --prefix server test` y `npm --prefix server run lint`
   pasan enteros, y también `make test` y `make lint` (Python y el frontend no
   cambiaron, pero se comprueba igual). El commit lleva la firma y la línea
   `Co-Authored-By` de [`../README.md`](../README.md).

### 1.1 Reglas que valen para todas las áreas

**Orden de los errores.** Primero la sesión (401), luego el rol (403), luego la
validación (422) de la ruta, la query y el cuerpo, y al final las reglas del handler
(400, 404, 409, y los 422 propios). En Hono, el orden de los middlewares de cada ruta
es ese:

```ts
vehicles.post("/", requireSession, requireRole(...FLEET_MANAGERS), validate({ json: VehicleCreate }), handler);
```

Un mecánico que pide un vehículo que no existe recibe 403, no 404. Hay tests de
Python que lo fijan.

**Textos.** Los mensajes propios (`{"detail": "texto"}`) se copian **palabra por
palabra**, con sus tildes y sus comillas. Cada informe los tiene todos, salidos de
respuestas reales. Cópialos del informe o del código, nunca de memoria.

**Los 422 de validación** salen de `validate()` con la forma
`{"detail": [{"loc": [...], "msg": "...", "type": "..."}]}`. Los `msg` van en español
(decisión 8 de `plan.md`). Los textos genéricos («Falta el campo {campo}» y
similares) están en la fase 1, §10.3, y los de las correcciones, en la tabla «Los
mensajes nuevos» de §8 del plan: no inventes otros. Los propios de cada campo que ya
existen en Python los pones en el esquema de zod, **sin** el prefijo «Value error, »
que hoy agrega pydantic. Por ejemplo, Python responde
`"Value error, La placa debe tener el formato ABC-1234"` y Node responde
`"La placa debe tener el formato ABC-1234"`. Un test de cada área comprueba un 422
en español: el `loc` y el `msg` exactos.

**Rutas con id.** Un id que no es entero da 422 con `loc: ["path", "vehicle_id"]`. El
nombre del parámetro es el de Python (`vehicle_id`, `driver_id`, `plan_id`,
`order_id`, `trip_id`, `assignment_id`, `user_id`).

**`null` en un `PATCH`** (§8.9). Hoy da 500 en usuarios, vehículos, conductores y
órdenes. En Node, cada campo del `PATCH` es `.optional()` pero **no** `.nullable()`,
salvo los que hoy aceptan `null` a propósito (en órdenes: `assignee_id` y `plan_id`,
para desasignar). Un `null` da 422 `{campo} no puede ser nulo`. Distingue «campo
ausente» de «campo `null`»: solo se aplican las claves que vinieron.

**Campos de más.** Donde Python tiene `extra="forbid"`, el esquema de zod es
`.strict()`. Donde no lo tiene, los campos de más se ignoran. Cada sección dice cuál
es cuál.

**Fechas-hora.** Salen siempre en ISO con `Z` y milisegundos
(`2026-12-02T15:04:05.123Z`), también donde hoy salen de otra forma. Entran en ISO
**con zona**. Sin zona, 422 (§8.7) con el texto de la tabla de §8 del plan:
`"La fecha y hora debe incluir la zona horaria, por ejemplo -05:00"`.

**Fechas sin hora.** `YYYY-MM-DD`. «Hoy» sale **solo** de `localToday()`, y la fecha
de un instante, **solo** de `toLocalDate()`. Nada usa `new Date().getDate()` ni la
fecha del servidor. Donde una sección pide un test de **frontera**, fija la hora con
`vi.setSystemTime` entre las 19:00 y las 24:00 de Ecuador (por ejemplo,
`2026-12-02T22:30:00-05:00`, que en UTC ya es el 3) y comprueba que el resultado usa
el 2.

**Dinero.** Se guarda en céntimos (`*_cents`). Entra como número o como texto, con
`toCents`. `""` cuenta como vacío. Más de dos decimales, negativo, `NaN` o
`Infinity` dan 422 (§8.15), con el texto de §8 del plan para cada área. Sale
siempre con `fromCents`, como texto con dos decimales (`"12.50"`), en **toda**
respuesta (§8.24).

**Búsquedas** (§8.14). Todas con parámetros, nunca texto pegado al SQL (§8.1). Sin
distinguir mayúsculas ni tildes, con `fold` y `containsPattern` (fase 1, §8.1):

```ts
sql`fold(${col}) LIKE ${containsPattern(q)} ESCAPE '!'`
```

Antes de pasar `q`, recórtale los espacios (`trim()`). Si queda vacío, no filtres.
Úsalo igual en las tres búsquedas (vehículos, conductores y planes).

**Orden de las listas.** Igual que hoy: orden binario de SQLite (`ORDER BY plate`),
sin `COLLATE NOCASE` ni `localeCompare`. Donde Python no desempata, agrega `id` como
último criterio, para que los tests no dependan de la suerte.

**Paginación.** `{"items": [...], "total": N, "page": P, "page_size": S}`. `page` ≥ 1
(por omisión 1), `page_size` de 1 a 100 (por omisión 10). Una página fuera de rango
devuelve `items: []` con el `total` real.

**Errores de los servicios.** Un servicio lanza el error HTTP de `src/errors.ts` con
su código y su texto, o un error del dominio (`AssignmentError`) que la ruta traduce,
como hace hoy Python. Elige uno y úsalo igual en todas las áreas.

**Transacciones.** Todo lo que hoy escribe en dos tablas va en una sola
`db.transaction()`, sincrónica como el resto de `server/` (plan, decisión 4; fase 1,
§8). Comprueba que `.run()` devuelve las filas cambiadas (`changes`): se usa abajo.

**Montaje.** Cada archivo de `src/api/` exporta un `Hono` y `src/app.ts` lo monta con
`app.route("/api/…", …)`. Las rutas fijas van **antes** que las de parámetro
(`/mechanics` antes que `/:order_id`).

### 1.2 Nombres de los archivos

- Rutas: `server/src/api/<área>.ts`.
- Lógica: `server/src/services/<tema>.ts`.
- Esquemas de zod: `server/src/schemas/<área>.ts`.
- Tests: `server/test/<nombre>.test.ts`, uno por cada `test_*.py`
  (`test_work_order_states.py` pasa a `work-order-states.test.ts`). Los tests nuevos
  van en el archivo del área.

## 2. Usuarios y roles

Informe: [`inventario/a-nucleo-y-operaciones.md`](inventario/a-nucleo-y-operaciones.md),
§2, §3, §8 y §9. La sesión (`src/auth.ts` y `/api/auth`) ya la dejó la fase 2.

### Rutas (3)

| Método y ruta | Roles |
|---|---|
| `GET /api/users` | `admin` |
| `POST /api/users` | `admin` |
| `PATCH /api/users/{user_id}` | `admin` |

### Archivos de destino

- `src/api/users.ts`, `src/schemas/users.ts`.
- Tests: `test/users.test.ts`, `test/roles.test.ts`.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_users.py` | 7 | `users.test.ts` |
| `test_roles.py` | 1 de 7 (`test_me_includes_the_role`) | `roles.test.ts` |

Los otros seis casos de `test_roles.py` se agregan a `roles.test.ts` en las áreas
«Vehículos y kilometraje» y «Mantenimiento».

**Tests nuevos:**

- §8.4: un admin que se quita a sí mismo el rol de admin recibe 400
  `"No puede quitar su propio rol de administrador"`, y su rol no cambia, haya o no
  otros admins. Desactivarse a sí mismo sigue dando el 400 de hoy,
  `"No puede desactivar su propio usuario"`. Otro admin sí puede cambiarle el rol.
- §8.9: `PATCH` con `null` en `name`, `role`, `active` o `password` da 422.
- §8.11: `POST` con `name: "   "` da 422 `name no puede estar vacío`; `PATCH` con
  `"  Flo  "` guarda `"Flo"`.
- §8.12: `active: "yes"`, `"0"`, `1` dan 422. Solo `true` y `false`.
- Los huecos de §6 del informe: el 409 `"Ya existe un usuario con el correo …"`, el
  404 `"Usuario no encontrado"`, y el orden de `GET /api/users` (activos primero,
  luego por nombre).
- Un 422 en español: `POST /api/users` con `password: "corta"`, con
  `loc: ["body", "password"]`.

### Reglas que hay que respetar

- Alta: `name` de 1 a 120 tras `trim()`, `role` en `admin | fleet_manager | mechanic`,
  `password` de 8 o más, `.strict()`. El correo se guarda en minúsculas. La
  contraseña, con `hashPassword` y `config.passwordCost`.
- Edición: solo las claves enviadas, `email` no se puede cambiar (campo de más, 422),
  `{}` es válido. Desactivar a un usuario borra todas sus sesiones.
- Los dos 400 de §8.4 solo saltan con `active === false` o un `role` distinto de
  `admin` explícitos, y solo cuando el usuario editado es el de la sesión.

### Trampas

- **Correo.** `z.email()` no acepta lo mismo que `email-validator` de Python (tildes
  en el correo, `Nombre <correo>`, dominios reservados). Escribe un validador simple
  y anótalo: una `@`, parte local sin espacios, dominio con punto, sin dos puntos
  seguidos. El texto del 422: `"Correo electrónico inválido"`.
- Las rutas de producción (SPA, `/api` a secas, barra final) y la redirección de
  `localhost` son de la fase 1. No las toques aquí.

### Commit

«Porta los usuarios y los roles a Node»

## 3. Vehículos y kilometraje

Informe: [`inventario/b-flota.md`](inventario/b-flota.md), §2.1 a §2.7, §3.1 a §3.4,
§8 y §9.

### Rutas (6)

| Método y ruta | Roles |
|---|---|
| `GET /api/vehicles` | cualquiera con sesión |
| `POST /api/vehicles` | `admin`, `fleet_manager` |
| `GET /api/vehicles/{vehicle_id}` | cualquiera con sesión |
| `PATCH /api/vehicles/{vehicle_id}` | `admin`, `fleet_manager` (hoy cualquiera, §8.2) |
| `GET /api/vehicles/{vehicle_id}/odometer` | cualquiera con sesión |
| `POST /api/vehicles/{vehicle_id}/odometer` | `admin`, `fleet_manager` |

### Archivos de destino

- `src/api/vehicles.ts`, `src/schemas/vehicles.ts`.
- `src/services/vehicles.ts`: `getVehicleOr404(db, id)`. La usan también órdenes,
  viajes y mantenimiento; el texto es `"Vehículo no encontrado"`.
- `src/services/odometer.ts`: `recordReading(tx, vehicle, readingKm, recordedAt)`.
- Tests: `test/vehicles.test.ts` y cuatro casos más en `test/roles.test.ts`.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_vehicles.py` | 13 | `vehicles.test.ts` |
| `test_roles.py` | 4 (crear como admin y como jefe, mecánico no crea, mecánico lista) | `roles.test.ts` |

**Tests nuevos:**

- §8.2: un mecánico con `PATCH /api/vehicles/{id}` recibe 403.
- §8.9: `PATCH` con `null` en cualquier campo da 422.
- §8.16: con lecturas de 1000 y 5000, una de 2500 da 422
  `"La lectura no puede ser menor que la anterior (5000 km)"` y el vehículo queda en
  5000. Una lectura con `recorded_at` anterior a la última se guarda en el historial
  y **no** cambia `odometer_km`.
- §8.7: `recorded_at` sin zona da 422 con el texto de §1.1 de este documento.
- §8.14: con un vehículo de modelo `"Camión 4x2"`, buscar `"camión"`, `"CAMIÓN"` y
  `"camion"` lo encuentra; `q="%"` y `q="_"` no encuentran todo.
- Frontera: el año máximo es el de `localToday()` más uno. A las 20:00 de Ecuador
  del 31 de diciembre de 2026 (en UTC ya es 2027), `year: 2027` entra y `2028` da 422
  `"Año fuera de rango"`.
- Los huecos del informe: todo el odómetro (la lectura `initial` al crear, el orden
  `recorded_at DESC`, el 403 del mecánico), los textos `"Ya existe un vehículo con la
  placa ABC-1234"`, `"Vehículo no encontrado"`, y `page_size=101` (422).
- Un 422 en español: placa `"AB-1"` da `loc: ["body", "plate"]`,
  `msg: "La placa debe tener el formato ABC-1234"`.

### Reglas que hay que respetar

- Placa: `trim().toUpperCase()` y luego `^[A-Z]{3}-\d{4}$`. Única (409). No se
  puede cambiar: `plate` y `odometer_km` en el `PATCH` son campos de más (422).
- `make` y `model` de 1 a 60. `year` entre 1990 y el año de `localToday()` + 1.
  El tope se calcula **al validar cada petición**, con `.refine()` en el esquema,
  no con un `.max()` fijado al importar el módulo: si no, el servidor que arrancó en
  diciembre rechazaría el año nuevo.
  `odometer_km` ≥ 0. `status` por omisión `active`. Esquemas `.strict()` en crear y
  editar.
- La lista oculta `retired` si no se pide `status`. Filtros `status`, `base`, `type`
  y `q` (sobre `plate`, `make`, `model`). Orden por `plate`.
- Crear inserta el vehículo y una lectura `initial` en la misma transacción.
- Lectura (§8.16): compara la nueva con la lectura **más reciente en su fecha o
  antes** (`recorded_at` menor o igual que el de la nueva, por
  `recorded_at DESC, id DESC`). Sin `recorded_at`, la nueva es de ahora y se compara
  con la última. Una lectura con fecha anterior a la última registrada se guarda en
  el historial y nunca cambia `odometer_km`; solo la que queda como la más reciente
  lo cambia. Lectura y vehículo en una
  transacción. `OdometerReadingIn` ignora los campos de más.

### Trampas

- **Coerción.** Pydantic acepta `"2020"` como año y `"7000"` como lectura. El
  frontend manda números. Acepta enteros en número o en texto de dígitos (como §8.10
  pide para el mantenimiento), y rechaza `2020.5` y `true`.
- **La respuesta del `POST /odometer`** hoy repite `recorded_at` con la zona que
  llegó (`-05:00`). En Node sale en `Z`, como el `GET`.
- **`retired` y asignaciones.** Dar de baja un vehículo cierra su asignación (§8.23),
  pero eso se hace en el área «Conductores, cédula y asignaciones», que tiene el servicio de asignaciones. Aquí deja el
  `PATCH` listo para llamarlo.
- Otras escrituras del kilometraje (viajes y mantenimiento) no pasan por
  `recordReading`. Cada área dice qué regla usa.

### Commit

«Porta los vehículos y el kilometraje a Node»

## 4. Conductores, cédula y asignaciones

Informe: [`inventario/b-flota.md`](inventario/b-flota.md), §2.8 a §2.12, §3.5 a §3.7,
§8 y §9.

### Rutas (8)

| Método y ruta | Roles |
|---|---|
| `GET /api/drivers` | cualquiera con sesión |
| `POST /api/drivers` | `admin`, `fleet_manager` |
| `GET /api/drivers/{driver_id}` | cualquiera con sesión |
| `PATCH /api/drivers/{driver_id}` | `admin`, `fleet_manager` |
| `GET /api/vehicles/{vehicle_id}/assignments` | cualquiera con sesión |
| `GET /api/drivers/{driver_id}/assignments` | cualquiera con sesión |
| `POST /api/assignments` | `admin`, `fleet_manager` |
| `POST /api/assignments/{assignment_id}/end` | `admin`, `fleet_manager` |

### Archivos de destino

- `src/api/drivers.ts`, `src/api/assignments.ts` (con las dos rutas de historial,
  aunque cuelguen de `/api/vehicles` y `/api/drivers`).
- `src/schemas/drivers.ts`, `src/schemas/assignments.ts`.
- `src/services/drivers.ts`: `getDriverOr404` (`"Conductor no encontrado"`).
- `src/services/cedula.ts` ya está (fase 3): usa `isValidCedula` en el esquema.
- `src/services/assignments.ts`: `currentAssignment`, `assignmentOn(db, vehicleId,
  day)`, `assign`, `endAssignment`. Viajes y GPS usan `assignmentOn`.
- Tests: `test/drivers.test.ts`, `test/assignments.test.ts`.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_drivers.py` | 13 | `drivers.test.ts` |
| `test_assignments.py` | 11 | `assignments.test.ts` |

**Cambia:** `test_list_hides_inactive_drivers_unless_asked` manda
`include_inactive=True`. En Node manda `include_inactive=true` (§8.12).

**Tests nuevos:**

- §8.13: `POST /api/drivers` con `"٠١٠٣٤٥٦٧٨٦"` (dígitos arábigo-índicos) da 422
  `"Cédula inválida"`. También `"²103456786"`.
- §8.12: `include_inactive=True`, `1` o `yes` dan 422. `active: "yes"` en el cuerpo
  da 422.
- §8.9: `PATCH` con `null` en cualquier campo, `cedula` incluida, da 422.
- §8.14: buscar `"PESÁ"` y `"pesantez"` encuentra a `"Marco Pesántez"`.
- §8.23: dar de baja un vehículo (`PATCH status: "retired"`) cierra su asignación
  abierta con `ends_on = localToday()`. Desactivar un conductor (`active: false`)
  cierra la suya. Hazlo en la misma transacción que el cambio de estado.
- Frontera: a las 22:30 de Ecuador, `POST /api/assignments` sin `starts_on` guarda la
  fecha de Ecuador, y `POST /end` sin `ends_on` también. Lo mismo para el cierre de
  §8.23.
- Los mensajes que hoy ningún test pide palabra por palabra (lista en §6 del informe):
  `"El conductor está inactivo"`, `"El vehículo está dado de baja"`,
  `"El conductor ya está asignado a este vehículo"`, `"La fecha es anterior a la
  asignación vigente del vehículo"`, `"La asignación ya terminó"`, `"La fecha de fin es
  anterior al inicio"`, `"Asignación no encontrada"`, `"Ya existe un conductor con la
  cédula …"`.
- Un 422 en español: `license_type: "e"` con `loc: ["body", "license_type"]`.

### Reglas que hay que respetar

- Cédula: `trim()`, `/^\d{10}$/` (solo ASCII), provincia 01–24 o 30, tercer dígito
  menor que 6, verificador módulo 10 con coeficientes `2,1,2,1,2,1,2,1,2`. Única
  (409). En el `PATCH`, la propia se acepta.
- `first_name` y `last_name` de 1 a 80, `phone` hasta 20 (por omisión `""`),
  `license_type` `C | E`, `license_expires_on` `YYYY-MM-DD`, `.strict()` en crear y
  editar.
- Lista: solo activos salvo `include_inactive=true`; `q` sobre `first_name`,
  `last_name` y `cedula`; orden `last_name, first_name`. `full_name` es
  `first_name + " " + last_name`.
- Asignar: los errores salen **en este orden** (§2.12 del informe): conductor 404,
  vehículo 404, conductor inactivo 409, vehículo dado de baja 409, camión pesado sin
  licencia E 409 (`"Un camión pesado requiere licencia tipo E"`), conductor ya
  asignado 409 (dos textos), fecha anterior a la vigente 409. Si el vehículo está
  ocupado, la anterior se cierra con `ends_on = starts_on` de la nueva (el día del
  relevo es de los dos). Todo en una transacción.
- `assignmentOn`: `starts_on <= day` y (`ends_on` nulo o `>= day`), por
  `starts_on DESC, id DESC`. El día del relevo gana la nueva.
- `POST /end` exige cuerpo (aunque sea `{}`). `AssignmentCreate` y `AssignmentEnd`
  ignoran los campos de más.
- Historiales: `starts_on DESC, id DESC`, con un `JOIN` para `driver_name` y `plate`.

### Trampas

- **§8.23, el borde:** si la asignación abierta empieza después de hoy, cerrarla con
  la fecha de hoy la dejaría terminando antes de empezar. Ciérrala con su
  `starts_on` en ese caso, y fíjalo en un test.
- El selector del frontend pide `GET /drivers?page_size=100` y filtra por licencia. No
  hace falta cambiar nada, pero pruébalo en la pantalla.

### Commit

«Porta los conductores, la cédula y las asignaciones a Node»

## 5. Mantenimiento

Informe: [`inventario/c-mantenimiento-y-ordenes.md`](inventario/c-mantenimiento-y-ordenes.md),
§2.1, §3 (catálogos, `add_months`, `compute_status`, `urgency`, registrar), §4, §5, §8
y §9. Es el área más delicada: `maintenance.py` está escrito con SQL a mano, valida a
mano y tenía un solo test. La fase 0 le agregó por lo menos 40.

### Rutas (9)

| Método y ruta | Roles |
|---|---|
| `GET /api/maintenance/kinds` | cualquiera con sesión |
| `GET /api/maintenance/vehicles/{vehicle_id}/plans` | cualquiera con sesión |
| `GET /api/maintenance/plans` | cualquiera con sesión |
| `POST /api/maintenance/vehicles/{vehicle_id}/plans` | `admin`, `fleet_manager` |
| `POST /api/maintenance/vehicles/{vehicle_id}/plans/defaults` | `admin`, `fleet_manager` |
| `PUT /api/maintenance/plans/{plan_id}` | `admin`, `fleet_manager` |
| `DELETE /api/maintenance/plans/{plan_id}` | `admin`, `fleet_manager` |
| `GET /api/maintenance/vehicles/{vehicle_id}/records` | cualquiera con sesión |
| `POST /api/maintenance/records` | **todos** los roles, mecánico incluido |

Llevan cuerpo JSON el `POST` de un plan, el `PUT` y `POST /records`. `GET`,
`DELETE` y `POST …/plans/defaults` no llevan cuerpo y no validan `json`
(fase 1, §10.3).

### Archivos de destino

- `src/api/maintenance.ts`.
- `src/services/maintenance.ts`: ya tiene `KINDS`, `DEFAULT_PLANS` y `addMonths`
  (fase 3). Agrega `DUE_SOON_DAYS`, `DUE_SOON_KM`,
  `computeStatus(plan, currentKm, today)`, `urgency(plan)`,
  `fleetPlans(db, { q?, today })`, `createDefaultPlans(tx, vehicle, today)` y
  `registerRecord(tx, input)`. El tablero y las órdenes los importan de aquí.
- `src/schemas/maintenance.ts`: las funciones que leen el cuerpo a mano
  (`parseIntLike`, `parsePositiveInt`, `parseDate`, `cleanPlan`), que lanzan el
  error HTTP con los textos de hoy.
- Tests: `test/maintenance.test.ts` y dos casos más en `test/roles.test.ts`.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_maintenance.py` | 1 hoy, 40 o más después de la fase 0 (los de `add_months` ya están, fase 3) | `maintenance.test.ts` |
| `test_roles.py` | 2 (mecánico no crea planes, mecánico registra) | `roles.test.ts` |

Los tests que la fase 0 marcó `xfail` (la fecha del servidor) se portan **sin**
marca: en Node pasan.

Los tests de órdenes de Python crean planes con `MaintenanceRepository().insert_plan`.
Agrega a `test/helpers.ts`, en este commit, el ayudante que la fase 2 anunció
(§5.2): `createPlan(db, vehicleId, plan)`.

**Tests nuevos:**

- §8.1: `q=' OR 1=1 --` no devuelve todo, y `q=a'b` responde 200 con lista vacía.
- §8.6, frontera, en los cuatro lugares. A las 20:00 de Ecuador del 2 de diciembre:
  - `computeStatus` cuenta `days_left` desde el 2, no desde el 3;
  - un plan creado sin `last_done_on` guarda el 2;
  - `plans/defaults` guarda el 2;
  - `performed_on` del 3 da 422 `"La fecha no puede ser futura"`, y el del 2 entra.
  - Y el caso que hoy falla de verdad: un plan creado esa noche y un registro con la
    fecha de hoy **sí** reinician el plan.
- §8.10: cuerpo vacío, JSON roto o una lista dan 422, con los textos del cuerpo de
  §8 del plan (`Falta el cuerpo de la petición`…). `kind: ["oil"]` da 422
  `"Tipo de mantenimiento inválido"`. `shop: 5` da 422 `"Indique el taller"`.
  `notes: 5` da 422 `"Las notas deben ser texto"`. `cost_usd: "nan"` da 422
  `"Kilometraje o costo inválido"`. `interval_km: 5.7` y `interval_km: true` dan 422
  `"El intervalo en km debe ser un número"`; `"5"` y `" 5 "` entran como 5.
- §8.15: `cost_usd: "2.675"` da 422 `"Kilometraje o costo inválido"` (hoy guarda
  `"2.67"`). `cost_usd: 85` sale `"85.00"`; `"10.5"` sale `"10.50"`.
- §8.20: el `PUT` con `{"kind": "oil", "interval_months": 3}` da 422
  `"Falta el campo interval_km"` y el plan no cambia. Con las cinco claves, entra.
- `created_at` de planes y registros sale en ISO con `Z` (hoy sale crudo, sin zona).

### Reglas que hay que respetar

- `computeStatus`: con `interval_months`, `next_due_on = addMonths(last_done_on, n)`
  y `days_left` en días de calendario. Con `interval_km`,
  `next_due_km = last_done_km + n` y `km_left = next_due_km - odometer_km`. Vencido si
  alguno es negativo; por vencer si `days_left <= 15` o `km_left <= 1000`; si no,
  `ok`. `today` es un parámetro: la ruta pasa `localToday()`.
- `urgency`: `(orden del estado, days_left ?? 99999, km_left ?? 9999999)`, con
  `overdue` = 0, `due_soon` = 1, `ok` = 2. Python compara con `None`
  (`if days == None`), así que solo un valor nulo vale 99999: un `days_left` de
  **0** se queda en 0 y va antes que uno de 5. Copia eso, y fíjalo en un test.
- La flota (`GET /plans`): excluye vehículos `retired`, calcula el estado en código,
  filtra por `status` (un valor desconocido da lista vacía, como hoy), ordena por
  `urgency` y pagina en memoria. Agrega `ORDER BY p.id` a la consulta para que los
  empates sean estables.
- Los planes de un vehículo incluyen los `retired`, en orden de `id`, con estado.
- Crear y `defaults` devuelven el plan **sin** estado. `defaults` no duplica tipos
  que el vehículo ya tiene, responde 201 aunque no cree nada, y lo hace todo en una
  transacción.
- `POST` de un plan, en este orden: vehículo 404, `kind` (`"Tipo de mantenimiento
  inválido"`), `interval_km` (`"El intervalo en km debe ser un número"`, `"El
  intervalo en km debe ser mayor que cero"`), `interval_months` (los mismos dos
  textos, «en meses»), los dos nulos (`"El plan necesita un intervalo en km, en meses
  o ambos"`), `last_done_on` (`"Fecha inválida: <valor>"`; vacío = hoy de Ecuador),
  `last_done_km` (`"El kilometraje debe ser un número"`; vacío = km del vehículo).
  `parseDate` acepta `2026-2-3` y lo guarda `2026-02-03`; rechaza `2026-02-30`.
- `PUT` (§8.20): el frontend no lo usa. Exige las cinco claves del plan (`kind`,
  `interval_km`, `interval_months`, `last_done_on`, `last_done_km`), y comprueba
  primero que estén todas, en ese orden: la primera que falta da 422
  `"Falta el campo <clave>"`. Después valida los valores con las mismas reglas y
  textos que el `POST`. Los intervalos pueden ir vacíos (`""` o `null`), con la regla
  de «al menos uno». `last_done_on` y `last_done_km` vacíos **no** toman un valor
  por omisión: también dan `"Falta el campo <clave>"`.
- `DELETE`: 204. Por las claves foráneas, los registros y las órdenes del plan quedan
  con `plan_id = null`.
- Registros: lista por `performed_on DESC, id DESC`. `POST /records`, en este orden
  (§2.1 del informe): plan 404 `"Plan no encontrado"`, `"Fecha inválida: <valor>"`,
  `"Falta la fecha del mantenimiento"`, `"La fecha no puede ser futura"`,
  `"Kilometraje o costo inválido"` (no número, negativo, más de dos decimales),
  `"Indique el taller"` (falta, en blanco o no es texto). `shop` y `notes` con
  `trim()`; `notes` nulo es `""`.
- `registerRecord`, en **una** transacción: inserta el registro (`kind` y
  `vehicle_id` del plan); reinicia el plan solo si `last_done_on <= performed_on`;
  sube `vehicles.odometer_km` solo si el nuevo es mayor
  (`WHERE odometer_km < ?`); y si subió, inserta una lectura `maintenance`. Recibe la
  transacción de afuera, porque las órdenes la llaman dentro de la suya (§8.21).

### Trampas

- **El SQL a mano se reescribe con Drizzle.** Las consultas de hoy están en §5 del
  informe: `get_vehicle`, `plans_for_vehicle`, `all_plans` (con el `JOIN` a
  `vehicles`), `insert_plan`, `update_plan`, `delete_plan`, `records_for_vehicle` e
  `insert_record`. No hay `sqlite3` aparte ni conexión propia: todo usa la `db` que
  recibe `createApp`.
- **El formulario manda números como texto y `""` como vacío.** Por eso estas rutas
  no usan un zod de tipos estricto. `validate()` solo comprueba que el cuerpo sea un
  objeto JSON (si no, el 422 de la fase 1). Lo demás lo leen las funciones de
  `src/schemas/maintenance.ts`, en el orden de arriba, y lanzan 422 con
  `{"detail": "texto"}`, como hoy.
- **Enteros** (§8.10): `parseIntLike` acepta un entero en número o un texto de dígitos
  con espacios alrededor. Rechaza `5.7`, `"5.5"`, `true` y `"abc"`. `plan_id` también
  pasa por ahí (hoy `"1"` funciona).
- **`"Fecha inválida: <valor>"`** usa `String(valor)`. Python escribe `True` donde JS
  escribe `true`; los tests fijan solo valores de texto.
- **`created_at`** hoy sale crudo de SQLite. En Node sale en ISO con `Z` (plan §5).
- **El orden de las claves** del JSON no importa al frontend, pero mantenlo
  como hoy (columnas, luego `plate, make, model, odometer_km` en la flota, luego
  `kind_label`, luego los cinco de estado): así es fácil comparar a ojo.

### Commit

«Porta el mantenimiento a Node, con consultas parametrizadas»

## 6. Órdenes de trabajo

Informe: [`inventario/c-mantenimiento-y-ordenes.md`](inventario/c-mantenimiento-y-ordenes.md),
§2.2, §3 (máquina de estados), §8 y §9.

### Rutas (6)

| Método y ruta | Roles |
|---|---|
| `GET /api/work-orders/mechanics` | `admin`, `fleet_manager` |
| `GET /api/work-orders` | cualquiera con sesión (el mecánico solo ve las suyas) |
| `POST /api/work-orders` | `admin`, `fleet_manager` |
| `GET /api/work-orders/{order_id}` | cualquiera con sesión (orden ajena del mecánico: 404) |
| `PATCH /api/work-orders/{order_id}` | cualquiera con sesión (el mecánico solo los costos) |
| `POST /api/work-orders/{order_id}/transition` | cualquiera con sesión (el mecánico no cancela) |

### Archivos de destino

- `src/api/work-orders.ts`, `src/schemas/work-orders.ts`.
- `src/services/work-orders.ts`: `TRANSITIONS`, `LABELS`, `canTransition`,
  `nextNumber`, `transition(tx, order, to, user, odometerKm)`, `WorkOrderError`.
- Tests: `test/work-orders.test.ts`, `test/work-order-states.test.ts`.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_work_orders.py` | 9 | `work-orders.test.ts` |
| `test_work_order_states.py` | 20 | `work-order-states.test.ts` |

**Tests nuevos:**

- §8.21: si el registro del mantenimiento falla al completar (fuérzalo con un espía
  que lance), la orden sigue `in_progress`, no hay registro y la respuesta es el
  error. Todo o nada.
- §8.22: empezar una orden de un vehículo `out_of_service` o `retired` no lo pasa a
  `in_shop`. Terminarla no lo pasa a `active`. Solo `active → in_shop` al empezar e
  `in_shop → active` al terminar.
- §8.24: `POST` sale con `"0.00"` en `labor_usd`, `parts_usd` y `total_usd`; `PATCH`
  con `"60"` sale `"60.00"`, con `45.5` sale `"45.50"`.
- §8.9: `PATCH` con `null` en `description`, `priority`, `labor_usd` o `parts_usd`
  da 422, también para un mecánico. `assignee_id: null` sigue desasignando.
- §8.15: `labor_usd: "1.005"` da 422 con `loc: ["body", "labor_usd"]` y
  `msg: "labor_usd debe ser un monto con hasta dos decimales"`; `"1e3"` da el mismo
  422 (no es un monto escrito como tal).
- Frontera: completar una orden con plan a las 22:30 de Ecuador guarda
  `performed_on` con la fecha de Ecuador y reinicia el plan.
- Los textos que hoy solo se miran por el código (§6 del informe): `"La orden se
  asigna a un mecánico activo"`, `"El plan no corresponde a este vehículo"`, `"Solo
  puede registrar los costos"`, `"La orden ya está cerrada"`, `"Solo el jefe de flota
  cancela órdenes"`, `"Orden de trabajo no encontrada"`, y el 409 de transición por la
  API, por ejemplo `"Una orden abierta no puede pasar a completada"`.
- Un 422 en español: `priority: "urgent"` con `loc: ["body", "priority"]`.

### Reglas que hay que respetar

La máquina de estados es una tabla, no una cadena de `if`. Escríbela así en
`TRANSITIONS`, y que la ruta la consulte:

| Desde \ hacia | `in_progress` | `completed` | `cancelled` |
|---|---|---|---|
| `open` | sí | 409 | sí (solo jefes) |
| `in_progress` | 409 | sí | sí (solo jefes) |
| `completed` | 409 | 409 | 409 |
| `cancelled` | 409 | 409 | 409 |

`to: "open"` no se acepta en el esquema (422). El 409 dice
`"Una orden <estado> no puede pasar a <destino>"` con `LABELS`: `abierta`, `en curso`,
`completada`, `cancelada`.

Quién puede qué (`MANAGERS = ["admin", "fleet_manager"]`, campos del mecánico
`labor_usd` y `parts_usd`):

| Acción | Jefes | Mecánico |
|---|---|---|
| Ver lista | todas | solo las asignadas a él |
| Ver una | todas | solo la suya (si no, 404) |
| Crear, lista de mecánicos | sí | 403 genérico |
| Editar descripción, prioridad, asignado, plan | sí | 403 `"Solo puede registrar los costos"` |
| Editar costos | sí | sí, en las suyas, abiertas o en curso |
| Empezar, completar | sí | sí, en las suyas |
| Cancelar | sí | 403 `"Solo el jefe de flota cancela órdenes"` |

Orden de los errores:

- `POST`: 422 del cuerpo, vehículo 404, vehículo `retired` 409 `"El vehículo está
  dado de baja"`, asignado 422, plan 422.
- `PATCH`: 422 del cuerpo, orden 404, mecánico con campos que no son costos 403,
  orden cerrada 409, asignado 422, plan 422. Un `{}` responde 200 sin cambios.
- `transition`: 422 del cuerpo, orden 404, mecánico que cancela 403, transición no
  permitida 409.

Y además:

- `number = max(number) + 1` dentro de la transacción del `INSERT`.
  `code = "OT-" + número con cuatro cifras` (`OT-0001`; con 10000 o más, sin
  recortar).
- Efectos de `transition`: `started_at`, `completed_at` o `cancelled_at` con
  `utcNow()`. Al terminar (completar o cancelar) una orden que estaba en curso, el
  vehículo vuelve a `active` solo si estaba `in_shop` y no hay otra orden en curso del
  mismo vehículo. Cancelar una orden abierta no toca el vehículo.
- Completar una orden con plan llama a `registerRecord` en **la misma transacción**
  (§8.21) con `performed_on = localToday()`, `odometer_km` del cuerpo o el del
  vehículo, `shop = "Taller interno"`, el costo en céntimos `labor + parts`, y
  `notes = "<code>: <description>"`.
- `total_usd` es la suma en céntimos de los dos.
- `GET /mechanics`: usuarios `mechanic` activos, por `name`.
- Lista: filtros `status` y `vehicle_id` (`0` se ignora), orden `number DESC`, con un
  `JOIN` a `vehicles` y `users` en vez de una consulta por fila.
- `WorkOrderCreate` y `WorkOrderUpdate` son `.strict()`; `WorkOrderTransition` ignora
  los campos de más.

### Trampas

- **Dinero que entra.** El formulario de costos manda texto (`"45.50"`), y `""`
  cuando el campo está vacío. Vacío en un campo obligatorio da 422 (hoy también). Un
  número JSON (`45.5`) pasa por `String()` antes de `toCents`.
- **El orden 403 antes que 409** en el `PATCH`: un mecánico que manda `assignee_id` a
  una orden cerrada recibe 403.
- El `PATCH` no revisa si el vehículo está dado de baja. Igual que hoy.

### Commit

«Porta las órdenes de trabajo a Node»

## 7. Viajes y ETA

Informe: [`inventario/d-viajes-y-gps.md`](inventario/d-viajes-y-gps.md), §2 (rutas de
`/api/trips`), §3 (ciudades, carga, reglas, ETA), §8 y §9. Las carreteras y la carga
ya están (fase 3).

### Rutas (4)

| Método y ruta | Roles |
|---|---|
| `GET /api/trips/cities` | cualquiera con sesión |
| `GET /api/trips` | cualquiera con sesión |
| `POST /api/trips` | `admin`, `fleet_manager` |
| `POST /api/trips/{trip_id}/close` | `admin`, `fleet_manager` |

### Archivos de destino

- `src/api/trips.ts`, `src/schemas/trips.ts`.
- `src/services/trips.ts`: `CITIES`, `openTrip`, `closeTrip(tx, trip, arrivedAt,
  endKm)`. El GPS usa las dos.
- `src/services/eta.ts`: `observedSpeedKmh`, `estimateArrival`.
- `src/services/broadcast.ts`: la clase `Broadcaster` (§9 de este documento). Se escribe aquí porque el
  cierre manual publica `closed` (§8.18). Agrega `broadcaster?` a `AppOptions`
  (plan §6). Sus tests van en el área «GPS y En vivo».
- La API le pasa a `pickCargo` un `createRng(Date.now())` (fase 1, §6.3).
- Tests: `test/trips.test.ts`, `test/eta.test.ts`.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_trips.py` | 4, más los de la fase 0 | `trips.test.ts` |
| `test_eta.py` | 8 | `eta.test.ts` |

`test_properties_never_in_the_past_and_more_km_never_earlier` genera 500 casos al
azar: usa `createRng` con una semilla fija para que un fallo se pueda repetir.

**Tests nuevos:**

- `speed_kmh: 40.5` en una posición sale `40` en la vista (área «GPS y En vivo»): `roundHalfEven`.
- §8.7: `departed_at` y `arrived_at` sin zona dan 422 con el texto de §1.1 de este documento.
- §8.17: cerrar con `end_km` menor que `start_km` da 422
  `"El kilometraje final no puede ser menor que el inicial"` (plan §8), y nada
  cambia.
- §8.18: el cierre manual cierra los incidentes abiertos del viaje
  (`cleared_at = arrived_at`) y publica `closed` con `{"id": trip_id}`. Compruébalo
  suscribiéndote al `Broadcaster` de la app en el test.
- §8.19: un viaje manual Loja → Machala da 422 `"No hay carretera de Loja a Machala"`.
  Cuenca → Cuenca sigue dando el 409 `"El origen y el destino son la misma ciudad"`,
  que va antes.
- Frontera: un viaje que sale a las 21:00 de Ecuador del 2 de diciembre (02:00 UTC
  del 3) busca la asignación del **2**. Con una asignación que empieza el 3, da 409
  `"… no está asignado a … en esa fecha"`.
- Las respuestas de `POST /api/trips` y `/close` devuelven `departed_at` y
  `arrived_at` en `Z`, aunque entren con `-05:00`.
- Los huecos de §6 del informe: el 403 del mecánico, los dos 404, `"El vehículo
  ABC-1234 no está disponible para viajar"`, `"El vehículo ABC-1234 ya está en un
  viaje"`, `start_km` por omisión, `"Viaje no encontrado"`, `"El viaje ya está
  cerrado"`, `"La llegada no puede ser anterior a la salida"`, la lectura de odómetro
  `trip`, los filtros de la lista y su orden.
- Un 422 en español: `destination: "Quito"` con `loc: ["body", "destination"]`.

### Reglas que hay que respetar

- Ciudades: `Azogues, Cuenca, Gualaceo, Guayaquil, Loja, Machala, Paute`, en ese
  orden en `/cities`. Los viajes viejos a ciudades que ya no se ofrecen («Quito») se
  listan igual.
- Lista: filtros `vehicle_id`, `driver_id` (`0` se ignora) y `status` (`open` =
  `arrived_at` nulo, `closed` = no nulo). Orden `departed_at DESC`, y `id DESC` para
  desempatar. `distance_km = end_km - start_km` o `null`.
- `POST /api/trips` (`.strict()`), errores en este orden: vehículo 404, conductor
  404, misma ciudad 409, sin carretera 422 (§8.19), vehículo no `active` 409, vehículo
  en viaje 409, conductor no asignado ese día 409 (el día es
  `toLocalDate(departed_at)`). `start_km` por omisión = odómetro del vehículo.
  `client` y `cargo` hasta 120, `weight_kg` ≥ 0.
- `/close` ignora los campos de más. Errores: 404, ya cerrado 409, llegada anterior a
  la salida 409, `end_km < start_km` 422. Efectos, en una transacción: cierra el
  viaje, pone `vehicles.odometer_km = end_km`, inserta una lectura `trip` con
  `recorded_at = arrived_at`, cierra los incidentes abiertos. Después de la
  transacción, publica `closed`.
- `closeTrip` es la misma función para el cierre manual y para la llegada del GPS.
- ETA (§3 del informe, «ETA»): ventana de 10 minutos, avance mínimo 0,3 km, piso del
  40 % del promedio de la carretera, más la demora de los incidentes abiertos.

### Trampas

- **`roundHalfEven`.** Python redondea `.5` al par y `Math.round` hacia arriba. Se usa
  en `speed_kmh`, `km_done` (un decimal) y los minutos de la duración. Busca cada
  `round(` del Python del área y cámbialo por `roundHalfEven`, no por `Math.round`.
- El frontend manda las fechas como `"YYYY-MM-DDTHH:mm:00-05:00"`. Comprueba que el
  esquema de zod las acepta (con desplazamiento, sin milisegundos).

### Commit

«Porta los viajes y la ETA a Node»

## 8. Tablero

Informe: [`inventario/b-flota.md`](inventario/b-flota.md), §2.13 y §3.8.

### Rutas (1)

| Método y ruta | Roles |
|---|---|
| `GET /api/dashboard` | cualquiera con sesión; la forma cambia según el rol |

### Archivos de destino

- `src/api/dashboard.ts`. No tiene servicio propio: usa `fleetPlans`,
  `computeStatus`, `urgency` y `DUE_SOON_*` de `src/services/maintenance.ts`.
- Tests: `test/dashboard.test.ts`.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_dashboard.py` | 4, más los de la fase 0 (forma por rol, alertas y su orden) | `dashboard.test.ts` |

**Tests nuevos:**

- §8.6, frontera: a las 20:00 de Ecuador, un plan que vence mañana (en Ecuador) sale
  `due_soon` con `days_left: 1`, no `0`.
- El corte de 15 alertas, y que `overdue` y `due_soon` cuentan **todas** las alertas,
  no solo las 15.
- `vehicles_without_driver` no lista un vehículo `out_of_service`, y sí uno con su
  asignación cerrada.

### Reglas que hay que respetar

- Mecánico: solo `{"maintenance": {...}}`. Jefes: además `vehicles_by_status` y
  `vehicles_without_driver`.
- `maintenance`: `overdue`, `due_soon`, `items` (hasta 15), `due_soon_days: 15`,
  `due_soon_km: 1000`. `items` son los planes de la flota que no están `ok`, por
  `urgency`. Sin vehículos `retired`.
- `vehicles_by_status`: solo los estados con al menos un vehículo, `retired` incluido.
  Ordena el `GROUP BY` por `status` para que las claves salgan siempre igual.
- `vehicles_without_driver`: `active` o `in_shop` sin asignación abierta, por `plate`.

### Trampas

- **El tablero depende del mantenimiento.** No repitas el cálculo del estado: si el
  área «Mantenimiento» cambia, el tablero cambia con ella. Por eso esta área va después.
- `created_at` de cada item sale en `Z`, como en el área «Mantenimiento».

### Commit

«Porta el tablero a Node»

## 9. GPS y En vivo

Informe: [`inventario/d-viajes-y-gps.md`](inventario/d-viajes-y-gps.md), §2 (rutas
del GPS, vista de un viaje, `/api/live`, el stream y la velocidad), §3 (incidentes,
poda, mensajes, velocidad del simulador), §8 y §9. El simulador, como proceso, es de
la fase 5.

### Rutas (10)

| Método y ruta | Quién |
|---|---|
| `GET /api/telemetry/simulation` | el GPS (`X-Device-Key`) |
| `GET /api/telemetry/state` | el GPS |
| `POST /api/telemetry/positions` | el GPS |
| `POST /api/telemetry/events` | el GPS |
| `POST /api/telemetry/departures` | el GPS |
| `POST /api/telemetry/arrivals` | el GPS |
| `GET /api/live` | cualquiera con sesión |
| `GET /api/live/stream` | cualquiera con sesión |
| `GET /api/live/simulation` | `admin` |
| `PUT /api/live/simulation` | `admin` |

### Archivos de destino

- `src/api/telemetry.ts`, `src/schemas/telemetry.ts`.
- `src/services/telemetry.ts`: `currentCity`, `state`, `recordPosition`,
  `recordEvent`, `depart`, `arrive`, `prunePositions`.
- `src/api/live.ts`, `src/schemas/live.ts`.
- `src/services/live.ts`: `tripView`, `eventView`, `eventMessage`, `openTrips`,
  `recentEvents`, `snapshot`.
- `src/services/broadcast.ts` (del área «Viajes y ETA») y `src/services/simulation.ts`
  (`SPEEDS`, `BOOST_DURATION_MS`, la clase `SimulationControl`).
- `test/helpers.ts`: agrega aquí el ayudante `depart(client, vehicleId,
  destination = "Guayaquil")` que anunció la fase 2 (§5.2): manda
  `POST /api/telemetry/departures` con `DEVICE_HEADERS`. Lo usan los tests del GPS y
  los de «En vivo».
- Tests: `test/telemetry.test.ts`, `test/live.test.ts`,
  `test/simulation-control.test.ts`.

**Una instancia por app.** El `Broadcaster` y el `SimulationControl` viven en
memoria. `createApp` los crea, o los recibe en `options` (plan §6): aquí se agregan
`simulation?` y `heartbeatMs?` a `AppOptions`. Así un test se suscribe al mismo
`Broadcaster` que usan las rutas, y acorta el latido.

### Tests a portar

| Python | Casos | TypeScript |
|---|---|---|
| `test_telemetry.py` | 13 | `telemetry.test.ts` |
| `test_live.py` | 7 | `live.test.ts` |
| `test_simulation_control.py` | 9 de 10 | `simulation-control.test.ts` |

`test_the_simulator_asks_for_the_speed` prueba `requested_speed` del simulador: va
con el simulador, en la fase 5.

**Cambian:**

- `test_the_broadcaster_delivers_messages_published_from_another_thread`: en Node no
  hay hilos. Pasa a «publish delivers the message to every subscriber», con el texto
  exacto y 0 suscriptores al desuscribirse.
- `test_sse_messages_are_json_with_dates`: las fechas salen en `Z` (no `+00:00`) y el
  JSON sin espacios (plan §5): `'event: closed\ndata: {"id":7}\n\n'`. Sigue
  exigiendo `"Girón"` sin escapar.
- Los tests del boost que esperan 59 minutos o una hora usan `vi.setSystemTime`.

**Tests nuevos:**

- El cable exacto del stream: el primer trozo es `"retry: 3000\n: conectado\n\n"`; un
  mensaje es `"event: <nombre>\ndata: <json>\n\n"`; sin mensajes, el latido es
  `": latido\n\n"` (con `heartbeatMs` corto). Lee el cuerpo de `app.request()` con
  `res.body.getReader()` y cancela el lector al terminar.
- La cola: con 200 mensajes sin leer, el 201 se descarta para esa conexión, los 200
  viejos siguen, y otra conexión recibe los 201.
- De punta a punta: un `POST /api/telemetry/events` llega por el stream como `event`
  y después `trip`; una llegada, como `event` y después `closed`; un
  `PUT /api/live/simulation`, como `simulation`.
- Al cerrar la conexión (`onAbort`), el suscriptor se va enseguida, no a los 15 s.
- §8.7: `recorded_at` sin zona en `/positions` da 422.
- §8.17: `/arrivals` con `end_km` menor que `start_km` da 422 con el texto del área «Viajes y ETA».
- Frontera: a las 22:30 de Ecuador, `has_driver` de `/state` y la regla «conductor
  asignado hoy» de `/departures` usan la fecha de Ecuador.
- Los huecos de §6 del informe: `/telemetry/simulation` sin clave (401), `delay_minutes`
  ignorado si no es incidente, `incident_cleared` sin `incident_id` (404), un viaje
  sin carretera en la vista (`km_total` 0, `lat` nulo, `near` = origen), el límite de
  40 eventos y el orden por `eta`.
- Un 422 en español: `lat: -300` en `/positions`, con `loc: ["body", "lat"]`.

### Reglas que hay que respetar

- **Clave del GPS:** cabecera `X-Device-Key` igual a `RUMBO_DEVICE_KEY`, comparada con
  `timingSafeEqual` (si los largos difieren, 401 sin comparar). Falta, vacía o
  distinta: 401 `"Clave de equipo no válida"`. La clave va antes que el 422.
  Estas rutas no usan sesión.
- `/state`, `/positions`, `/events`, `/departures` y `/arrivals`: cuerpos, errores y
  efectos en §2 del informe, con sus textos exactos (`"Viaje no encontrado"`, `"El
  viaje ya está cerrado"`, `"Incidente no encontrado"`, `"El incidente ya estaba
  despejado"`, `"No hay carretera de {origen} a {destino}"`, `"El vehículo {placa} no
  tiene conductor asignado hoy"`). Todos los cuerpos son `.strict()`.
- `/positions` responde 204 sin cuerpo y recorta `recorded_at` a ahora.
- `/departures`: el origen es `currentCity` (destino del último viaje cerrado, o la
  sede), la carga sale de `pickCargo(createRng(Date.now()), …)`, y el viaje y el
  evento `departed` se insertan en una transacción.
- `/arrivals`: `end_km` por omisión `start_km + km de la carretera`; usa `closeTrip`
  del área «Viajes y ETA» (que cierra los incidentes), crea el evento `arrived`, poda las
  posiciones de los viajes cerrados hace más de 48 h, y publica `event` y luego
  `closed`.
- Mensajes de la bitácora (`eventMessage`): texto exacto en §3 del informe. El
  separador de la llegada es « · » (U+00B7).
- Vista de un viaje (`tripView`): claves y cálculo en §2 y §3 del informe. Mantén el
  orden de las claves: el stream no lo reordena.
- `GET /api/live`: `server_time`, las 7 carreteras en su sentido declarado, las 7
  ciudades por nombre, los viajes abiertos por `eta`, y los últimos 40 eventos por
  `occurred_at DESC, id DESC`.
- **Stream:** la sesión se comprueba y se extiende **una vez**, al conectar. Sin
  sesión, 401 JSON normal, antes de abrir el stream. Usa `streamSSE` de
  `hono/streaming`, pero escribe el texto crudo con `stream.write()`: `writeSSE` no
  escribe comentarios. Agrega la cabecera `X-Accel-Buffering: no`. Latido cada 15 s
  sin mensajes. No uses `id:`.
- **Broadcaster:** un `Set` de suscriptores. Cada uno tiene su cola de hasta 200
  mensajes y una forma de despertar al bucle que escribe. `publish(name, data)` arma
  el texto una sola vez y lo reparte. Si la cola de una conexión está llena, **se
  descarta el mensaje nuevo** para esa conexión, sin bloquear a las demás. Sin
  suscriptores, no hace nada. Se publica **después** de la transacción y en el orden
  de hoy: `event`, luego `trip` o `closed`.
- **Velocidad del simulador:** `1, 10, 30, 60`. `1` quita el boost; otra pone
  `{speed, until: ahora + 1 h, set_by: nombre del admin}`, reemplazando al anterior.
  Vence cuando `until <= ahora`, de forma perezosa al consultar. Otra velocidad da 422
  con `{"detail": "Velocidad no permitida: <speed>"}` (texto, no lista). El `PUT`
  ignora los campos de más y publica `simulation`. `GET /api/telemetry/simulation`
  devuelve solo `{"speed": …}`.

### Trampas

- **El formato del cable es texto exacto.** El frontend (`useLive.ts`) solo escucha
  los eventos con nombre, pero un espacio o un salto de línea de menos rompen el
  `EventSource`. El JSON va en **una** línea `data:` con `JSON.stringify`, que no
  escapa las tildes. Las fechas dentro del JSON van en `Z`, como en REST: el stream de
  Python usaba `+00:00`, y el frontend ordena los viajes comparando el texto de `eta`,
  así que mezclar los dos formatos ordenaría mal.
- **Un solo proceso.** El broadcaster y el boost viven en memoria. No agregues
  nada que reparta la app en varios procesos (`cluster`, workers).
- **Pruebas del stream.** `app.request()` devuelve el `Response` con el stream vivo.
  Si no cancelas el lector, el test no termina.
- `speed_kmh` de la vista usa `roundHalfEven`: el simulador manda `40.5` a menudo.
- `/api/live/stream` se redirige desde `localhost` como cualquier ruta que no es del
  GPS. Eso lo hace el middleware de la fase 1. Caddy (`flush_interval -1`, sin
  compresión) es de la fase 6.

### Commits

- «Porta la API del GPS a Node»
- «Porta En vivo a Node: foto, stream y velocidad del simulador»

## 10. Probar el frontend contra Node

`make dev` sigue levantando Python hasta la fase 6. Para probar una pantalla contra
Node, siembra la base de `server/` y levanta los dos procesos a mano, en dos
terminales, desde la raíz del repo:

```sh
# 1. Datos demo en server/rumbo.db (fase 3). Repítelo cuando quieras datos frescos,
#    con la API detenida.
npm --prefix server run seed

# 2. La API en Node, en un puerto que no choque con un make dev que esté corriendo
RUMBO_API_PORT=8100 npm --prefix server run dev

# 3. Vite, con el proxy de /api apuntando a Node
cd frontend && RUMBO_API_PORT=8100 RUMBO_WEB_PORT=5180 npm run dev
```

Si 8100 o 5180 están ocupados, usa otros. Abre `http://<carpeta>.localhost:5180` y
entra con los usuarios demo (`admin@rumbo.ec`, `flota@rumbo.ec`, `taller@rumbo.ec`,
contraseña `rumbo2026`). `vite.config.ts` ya lee `RUMBO_API_PORT` para el proxy: no
hay que cambiar nada en `frontend/`.

«En vivo» muestra los 4 viajes en ruta del seed, quietos: el simulador en Node es de
la fase 5, y su compuerta comprueba que se mueven. Aquí basta con que la pantalla
cargue, con el control de velocidad como admin.

**Ojo con la cookie.** La sesión va por host, no por puerto: Python en
`<carpeta>.localhost:5173` y Node en `<carpeta>.localhost:5180` comparten la cookie
`rumbo_session`. Si entras en uno, sales del otro. No los uses a la vez en la misma
ventana; usa una ventana privada para uno de los dos.

## Compuerta 4

- [ ] Las 47 rutas de esta fase responden en Node, con los roles de cada tabla. Con
      `/api/health` y las tres de `/api/auth`, son las 51 de `backend/`.
      Compruébalo contra la lista de rutas de Python:
      `grep -rnE '@(router|app)\.(get|post|put|patch|delete)\(' backend/app`.
- [ ] Cada test de Python de las áreas de esta fase tiene su test en `server/test/`, con el
      mismo nombre. Los únicos que no se portan aquí son los 6 de `test_simulator.py`
      y `test_the_simulator_asks_for_the_speed` (van con el simulador, en la fase 5).
      Los que cambiaron (el broadcaster sin hilos, el formato del SSE,
      `include_inactive=True`) dicen en un comentario por qué.
- [ ] Cada error de §8 de `plan.md` tiene un test con un nombre que dice la regla
      nueva. Los de esta fase son 1, 2, 4, 6, 7, 9–24; los demás ya están: 3, 5 y 26
      (fase 2), 8 (fase 3). El 25 es de la fase 5.
- [ ] Cada texto nuevo de la tabla «Los mensajes nuevos» de §8 del plan aparece
      entero en algún test (`grep` de cada uno en `server/test`).
- [ ] Cada área tiene sus tests de frontera (19:00–24:00 de Ecuador) y por lo menos
      un 422 en español con `loc` y `msg` exactos.
- [ ] `grep -rn "getDate()\|getMonth()\|getFullYear()\|toDateString\|Math.round\|Math.random" server/src`
      no encuentra nada, o cada caso dice en un comentario por qué está bien.
- [ ] `grep -rn "sql.raw" server/src` no encuentra nada, y ningún `sql` de Drizzle
      lleva texto del usuario pegado: todo va como parámetro.
- [ ] `npm --prefix server test` y `npm --prefix server run lint` pasan.
- [ ] El frontend funciona contra Node, con los datos del seed (§10), entrando como
      admin, como jefe de flota y como mecánico, en cada pantalla de
      `frontend/src/pages`:
  - [ ] `LoginPage` (entrar, contraseña mala, salir)
  - [ ] `DashboardPage`
  - [ ] `VehiclesPage` (filtros, búsqueda con tildes, paginación)
  - [ ] `VehicleFormPage` (crear con planes por omisión, editar)
  - [ ] `VehicleDetailPage` y sus pestañas: `VehicleSummaryTab` (lectura de
        kilometraje), `VehicleMaintenanceTab` (planes, registro, borrar),
        `VehicleDriversTab` (asignar, terminar), `VehicleWorkOrdersTab`,
        `VehicleTripsTab`
  - [ ] `DriversPage`, `DriverFormPage`, `DriverDetailPage`
  - [ ] `MaintenancePage` (filtro por estado y por placa)
  - [ ] `WorkOrdersPage`, `WorkOrderFormPage`, `WorkOrderDetailPage` (empezar,
        costos, completar, cancelar; el mecánico solo ve las suyas)
  - [ ] `TripsPage` (crear, cerrar; el viaje cerrado desaparece de «En vivo» sin
        recargar)
  - [ ] `LivePage` (los 4 viajes en ruta del seed; control de velocidad como admin)
  - [ ] `UsersPage` (crear, cambiar rol, desactivar)
- [ ] `make dev` y `make test` siguen como antes: levantan y prueban Python.
      `backend/app` y `frontend` no cambiaron (`git diff $(git merge-base main HEAD) -- backend/app frontend` está vacío).
