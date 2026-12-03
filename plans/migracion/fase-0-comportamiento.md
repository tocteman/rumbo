# Fase 0: fijar lo que hace hoy el backend

Se trabaja en Python, en `backend/`. Al terminar, el código de la app sigue igual,
pero hay tests nuevos donde hoy faltan y tests que muestran los errores de §8 del
plan. Las fases siguientes portan esos tests a Node y se miden contra ellos.

Un port es tan bueno como los tests que lo vigilan. Donde hoy hay pocos tests, el
port puede cambiar el comportamiento sin que nadie lo note. Esta fase cierra esos
huecos **antes** de tocar nada, mientras todavía se puede preguntar al backend
viejo qué hace.

**Antes de nada, comprueba el punto de partida.** La rama `node` sale de `main`
(ver `../README.md`), y `main` tiene que tener lo que estos planes dan por hecho:
`git ls-tree --name-only main -- plans scripts/worktree scripts/free_ports.py .worktreeinclude`
lista las cuatro rutas. Si falta alguna, detente y avisa: no sigas.

Después, lee la sección «Huecos» de cada informe de `inventario/`: es la lista de lo
que falta. Este documento dice qué hacer con ella.

## 1. Las tres clases de test de esta fase

1. **Caracterización.** No dice qué *debería* hacer el código. Dice qué hace hoy. Se
   escribe corriendo el código viejo, mirando qué devuelve y fijándolo en un
   `assert`. Pasa hoy y tiene que pasar en Node.
2. **Error conocido.** Fija la regla **nueva** de un punto de §8 del plan. Hoy falla,
   así que se marca `@pytest.mark.xfail(strict=True, reason="plan §8.N: …")`. Con
   `strict=True`, si un día pasa sin querer, pytest avisa. Su nombre dice la regla
   nueva, no el error: `test_a_mechanic_cannot_edit_vehicles`, no
   `test_mechanic_can_edit_vehicles_bug`. En Node, el mismo test pasa sin marca.
3. **Nada más.** No escribas un test que fije un error de §8 tal como es hoy (por
   ejemplo, «un cuerpo vacío da 500»). Ese test tendría que borrarse en Node.

Reglas para los dos primeros:

- Van en `backend/tests/`, en el archivo del área, con el estilo de hoy: nombres en
  inglés que se leen como una frase, y los fixtures de `conftest.py`.
- **Los mensajes propios, palabra por palabra.** Los que el backend escribe en
  español (`"Vehículo no encontrado"`, `"Fecha inválida: 2026-13-01"`) se comparan
  enteros con `==`. Esos mensajes no cambian en Node.
- **Los 422 de pydantic, solo forma.** Sus textos en inglés («Field required») pasan
  al español en Node (plan §5). Un test de 422 de validación comprueba el código de
  estado y el `loc` del primer error (`["body", "plate"]`), nunca el `msg`. Para
  los validadores propios, que hoy salen como `"Value error, La placa debe tener el
  formato ABC-1234"`, compara el texto **sin** el prefijo `"Value error, "`, que en
  Node desaparece:
  `assert body["detail"][0]["msg"].removeprefix("Value error, ") == "La placa …"`.
- **Fechas-hora, solo que existan y su zona.** El formato cambia (plan §5: siempre
  ISO con `Z`). No fijes `+00:00`, los microsegundos ni el `created_at` sin zona del
  mantenimiento.
- **Un 500 hoy es una excepción en el test.** `TestClient` vuelve a lanzar los
  errores del servidor. Un test `xfail` cuyo caso hoy da 500 falla con esa
  excepción, y está bien: `xfail` la cuenta como fallo esperado.

## 2. Herramientas

- **Congelar la hora.** Los tests de la frontera (19:00–24:00 de Ecuador) necesitan
  fijar el reloj **y** la zona del proceso, porque el error que muestran es que el
  mantenimiento usa la fecha de la máquina. Agrega `time-machine` a las
  dependencias de desarrollo (`cd backend && uv add --dev time-machine`). Con
  `time_machine.travel(datetime(2026, 3, 1, 2, 30, tzinfo=ZoneInfo("UTC")),
  tick=False)` la máquina «está» en UTC a las 02:30, que en Ecuador son las 21:30
  del 28 de febrero. **Verifica** en su documentación que, con un destino con
  `ZoneInfo`, también cambia la zona del proceso (`time.tzset`). Si no, fija
  `TZ=UTC` con `monkeypatch.setenv` y llama a `time.tzset()` tú.
  Agrega un fixture `frozen_at(iso_utc)` en `conftest.py` para no repetirlo.
- **Otra configuración.** `settings` es un objeto global: para un test con
  `cookie_secure=True` o `session_hours=2`, usa
  `monkeypatch.setattr(settings, "cookie_secure", True)`.
- Lo único que cambia fuera de `tests/` es `pyproject.toml` y `uv.lock` (la
  dependencia nueva). `backend/app/` no se toca.

## 3. Qué tests agregar

Cada informe tiene una lista «Huecos». Tómala entera para tu área. Aquí van las
prioridades y las decisiones que el informe no toma.

### 3.1 Mantenimiento (lo más urgente; informe C)

`backend/app/maintenance.py` tiene 508 líneas, SQL a mano y un solo test. Cubre
**toda** la lista «Huecos → Mantenimiento» del informe C. En resumen:

- `GET /kinds`: contenido y orden exactos.
- `compute_status` (función directa, con `today=` fijo): vencido por fecha, vencido
  por km, por vencer justo en el umbral (15 días, 1000 km) y uno después,
  `days_left == 0`, solo km, solo meses, uno vencido y el otro al día.
- `add_months`: 31 de enero + 1, febrero bisiesto (29-feb-2028 + 12), cruce de año.
- `urgency`: el orden con `None` en días o km.
- `GET /vehicles/{id}/plans`: forma con estado, orden por `id`, incluye vehículos
  `retired`, 404 `Vehículo no encontrado`.
- `GET /plans`: forma de la página, orden por urgencia, filtro `q` (parcial y sin
  distinguir mayúsculas), filtro `status` válido y desconocido (lista vacía, 200),
  paginación después de filtrar, página fuera de rango (`items: []` con el `total`
  real), excluye `retired`, 422 de `page` y `page_size` (solo forma).
- `POST /vehicles/{id}/plans`: 201 y forma sin estado, 404, 403 del mecánico, y
  **cada mensaje** de `clean_plan` y `parse_positive_int`, en el orden en que se
  comprueban: `Tipo de mantenimiento inválido`, `El intervalo en km debe ser un
  número`, `… mayor que cero`, los dos de meses, `El plan necesita un intervalo en
  km, en meses o ambos`, `Fecha inválida: <valor>` (solo con valores de texto),
  `El kilometraje debe ser un número`. Los valores por omisión de `last_done_on`
  (hoy) y `last_done_km` (km del vehículo), `""` como vacío, números en texto,
  `2026-2-3` guardado como `2026-02-03`, y que se permiten planes repetidos del
  mismo tipo y un `last_done_km` negativo (hoy no se validan, y §8 no los cambia).
- `POST /plans/defaults`: qué crea por cada tipo de vehículo (tabla del informe C,
  §3), que una segunda llamada no duplica, 201 aunque no cree nada, 404, 403.
- `PUT /plans/{id}`: éxito con los cinco campos, 404 `Plan no encontrado`, 403.
- `DELETE /plans/{id}`: 204, 404, 403, y que deja `plan_id` nulo en registros y
  órdenes.
- `GET /vehicles/{id}/records`: orden `performed_on DESC, id DESC`, forma, 404.
- `POST /records`: forma; cada mensaje (`Plan no encontrado`, `Fecha inválida: …`,
  `Falta la fecha del mantenimiento`, `La fecha no puede ser futura`,
  `Kilometraje o costo inválido` con texto y con negativo, `Indique el taller`
  ausente y en blanco); reinicio del plan, no reinicio con fecha atrasada, reinicio
  con la misma fecha; el km del vehículo sube y no baja; la lectura de odómetro
  `maintenance` solo si subió; `strip` de `shop` y `notes`; `notes: null` → `""`;
  `cost_usd` como número y como texto, con dos decimales a la salida
  (`85` → `"85.00"`, `"10.5"` → `"10.50"`).
- 401 sin sesión en las nueve rutas (un test parametrizado).

**Errores conocidos de esta área** (cada uno `xfail`, ver §3.6): §8.1 (la búsqueda
`q`), §8.6 (la fecha del servidor), §8.10 (cuerpos malos, `5.7` y `true` en
intervalos), §8.15 (más de dos decimales) y §8.20 (`PUT` sin todos los campos).

### 3.2 Órdenes de trabajo (informe C)

La lista «Huecos → Órdenes de trabajo» del informe C. Lo principal: los textos
exactos de `La orden se asigna a un mecánico activo`, `El plan no corresponde a este
vehículo`, `Solo puede registrar los costos`, `La orden ya está cerrada`,
`Solo el jefe de flota cancela órdenes` y del 409 de transición por la API;
`GET /mechanics`; filtros `status` y `vehicle_id`; completar sin `odometer_km` y sin
plan; `shop == "Taller interno"` y `performed_on == local_today()` en el registro.

No fijes el dinero que hoy sale sin normalizar en `POST` y `PATCH` (`"0"`, `"60"`):
es §8.24. Fija los `GET`, que ya salen con dos decimales.

### 3.3 Tablero (informe B)

Hay 4 tests en `test_dashboard.py`. Agrega:

- La forma completa de la respuesta para un administrador, un jefe de flota y un
  mecánico (el mecánico solo recibe `maintenance`).
- Las alertas de mantenimiento: cuáles entran (no los `retired`, no los `ok`), en
  qué orden, `overdue` y `due_soon`.
- `vehicles_without_driver` con un vehículo `out_of_service` y con una asignación ya
  cerrada.

### 3.4 Viajes y GPS (informe D)

Hay 4 tests en `test_trips.py`, más `test_telemetry.py`, `test_live.py` y otros.
Agrega lo de «Huecos» del informe D, sobre todo:

- `GET /api/trips/cities`: lista y orden.
- `GET /api/trips`: cada filtro (`vehicle_id`, `driver_id`, `status`), paginación,
  orden por `departed_at DESC`, y que `vehicle_id=0` se ignora.
- `POST /api/trips`: 403 del mecánico, los dos 404 y los cuatro 409 con su texto
  (`El origen y el destino son la misma ciudad`, `El vehículo {placa} no está
  disponible para viajar`, `… ya está en un viaje`, `{nombre} no está asignado a
  {placa} en esa fecha`), y `start_km` por omisión.
- `POST /api/trips/{id}/close`: 404 `Viaje no encontrado`, 409 `El viaje ya está
  cerrado`, 409 `La llegada no puede ser anterior a la salida`, el odómetro y la
  lectura `trip` que deja.
- Telemetría: `delay_minutes` ignorado si no es incidente, `incident_cleared` sin
  `incident_id`, `/arrivals` con `end_km` explícito.

Los eventos del stream SSE de punta a punta no se prueban en Python: `TestClient`
no corta bien un stream infinito. Se prueban en Node, en la fase 4.

### 3.5 Sesión, usuarios y flota (informes A y B)

Toma las listas «Huecos» de A y B. Lo principal:

- Atributos de la cookie al entrar: `HttpOnly`, `Path=/`, `SameSite=lax` (compara
  sin distinguir mayúsculas: Hono escribe `Lax`), `Secure` solo con
  `cookie_secure=True`, sin `Max-Age` ni `Expires`.
- El texto `"Sesión no válida o expirada"`; el límite exacto `expires_at == ahora`
  (vencida); otro `session_hours`; que cada login crea una sesión sin cerrar las
  anteriores; logout sin cookie y con token desconocido (204).
- Usuarios: textos del 409, 400 y 404; `PATCH` de nombre, de contraseña (y entrar
  con la nueva), reactivar, `PATCH {}`, id que no existe, id que no es número (solo
  forma); orden de `GET /api/users`; el mecánico contra `/api/users` (403).
- `GET /api/health`.
- La redirección de `localhost`, con `TestClient(app, base_url="http://localhost:8000")`
  y `follow_redirects=False`: 307, el destino con puerto, sin puerto con `Host:
  127.0.0.1`, la query conservada, y `/api/telemetry/state` sin redirigir. Usa
  `monkeypatch.setattr(settings, "dev_host", "rumbo.localhost")` para que el
  destino no dependa del nombre de la carpeta.
- Odómetro: la lectura `initial` al crear, el texto `La lectura no puede ser menor
  que la anterior (N km)` con **una sola** lectura previa (con varias, hoy compara
  con la más antigua: es §8.16), el 403 del mecánico.
- Los mensajes de vehículos, conductores y asignaciones que el informe B lista como
  «sin comprobar», cada uno palabra por palabra.

La SPA de producción (`frontend/dist`) no se prueba en Python: se decide al
importar la app. Sus reglas están en el informe A (§2, «SPA y estáticos») y se
prueban en Node.

### 3.6 Los errores de §8, como `xfail`

Uno o más tests por punto, con la regla nueva. Donde la regla trae un mensaje nuevo,
el test lo compara entero, con el texto de la tabla «Los mensajes nuevos» de §8 del
plan. Si es un 422 en lista, compara el `loc` y el `msg` (sin «Value error, »).

| §8 | Archivo | Qué comprueba el test |
|---|---|---|
| 1 | `test_maintenance.py` | `q=' OR 1=1 --` no devuelve planes que no calzan; `q=a'b` responde 200 |
| 2 | `test_vehicles.py` | un mecánico recibe 403 en `PATCH /api/vehicles/{id}` |
| 3 | `test_auth.py` | con un correo que no existe, `verify_password` se llama una vez (espía con `monkeypatch` sobre `app.api.auth.verify_password`) |
| 4 | `test_users.py` | un admin que se quita a sí mismo el rol de admin recibe 400 `No puede quitar su propio rol de administrador` y su rol no cambia, haya o no otros admins. (Desactivarse ya da 400 `No puede desactivar su propio usuario`: eso es un test de caracterización, sin `xfail`.) |
| 5 | `test_auth.py` | tras un login, no quedan sesiones vencidas en la tabla |
| 6 | `test_maintenance.py`, `test_dashboard.py` | con la máquina en UTC a las 02:30 (21:30 en Ecuador): `days_left` cuenta desde la fecha de Ecuador; `last_done_on` por omisión y de `defaults` es la fecha de Ecuador; un registro con la fecha de mañana de Ecuador da `La fecha no puede ser futura` |
| 7 | `test_trips.py`, `test_telemetry.py` | `departed_at`, `arrived_at` y `recorded_at` sin zona dan 422 |
| 9 | `test_users.py`, `test_vehicles.py`, `test_drivers.py`, `test_work_orders.py` | `null` en un campo de `PATCH` da 422 |
| 10 | `test_maintenance.py` | cuerpo vacío, JSON roto, `kind` lista, `shop` número, `cost_usd: "nan"` dan 422; `interval_km` `5.7` y `true` dan 422 |
| 11 | `test_users.py` | un nombre de solo espacios da 422; el `PATCH` quita los espacios de los extremos |
| 12 | `test_users.py`, `test_drivers.py` | `active: "yes"` y `"0"` dan 422 |
| 13 | `test_cedula.py` | una cédula válida escrita con dígitos arábigo-índicos no es válida |
| 14 | `test_drivers.py`, `test_vehicles.py` | `q=pesantez` y `q=PESÁ` encuentran «Pesántez»; `q=%` no encuentra todo |
| 15 | `test_maintenance.py` | `cost_usd: "2.675"` da 422 |
| 16 | `test_vehicles.py` | con 1000 y 5000 registrados, 2500 con la fecha de ahora da 422; una lectura con fecha anterior a la última se guarda y no cambia `odometer_km` |
| 17 | `test_trips.py`, `test_telemetry.py` | `end_km` menor que `start_km` da 422, al cerrar a mano y al llegar por GPS |
| 18 | `test_trips.py` | cerrar a mano cierra los incidentes abiertos del viaje |
| 19 | `test_trips.py` | un viaje manual Loja→Machala (sin carretera) da 422 |
| 20 | `test_maintenance.py` | `PUT` con `{"kind": "oil", "interval_months": 3}` da 422 |
| 21 | `test_work_orders.py` | si registrar el servicio falla (`monkeypatch` que lanza en `register_record`), la orden sigue `in_progress` |
| 22 | `test_work_order_states.py` | empezar una orden de un vehículo `out_of_service` no lo pone `in_shop`; terminarla no lo pone `active` |
| 23 | `test_vehicles.py`, `test_drivers.py` | dar de baja el vehículo o desactivar al conductor cierra su asignación con la fecha de hoy |
| 24 | `test_work_orders.py` | `POST` y `PATCH` devuelven `labor_usd`, `parts_usd` y `total_usd` con dos decimales |
| 26 | `test_auth.py` | la cookie de borrado del logout lleva `HttpOnly` |

No se muestran en Python, y se fijan en Node: §8.8 (el seed, fase 3), §8.18 en su
parte del stream (publicar `closed`, fase 4), y §8.25 (el simulador, fase 5).

## 4. Commits

- «Agrega time-machine para los tests de la frontera de las 19:00».
- «Agrega tests del mantenimiento». Puede ser más de uno si son muchos.
- «Agrega tests de las órdenes de trabajo y del tablero».
- «Agrega tests de los viajes y del GPS».
- «Agrega tests de la sesión, los usuarios y la flota».
- «Agrega tests que fijan los errores conocidos del plan». Si prefieres, cada
  `xfail` va en el commit de su área.

## Compuerta 0

- [ ] `make test` pasa. Los únicos `xfail` son los de §3.6, todos con
      `strict=True` y un `reason` que empieza con `plan §8.N`.
- [ ] Cada punto de §8 de la tabla de §3.6 tiene por lo menos un `xfail`.
- [ ] `test_maintenance.py` tiene por lo menos 40 tests (contando los casos de los
      parametrizados), y cubre cada punto de §3.1.
- [ ] Cada mensaje de error que listan los informes A a D en su §2 (rutas) tiene un
      test que lo compara entero. Para no dejar ninguno fuera, lista todos los
      lugares que lanzan un error con texto:

      ```sh
      grep -rnE 'HTTPException\(|raise [A-Za-z]*(Error|Exception)\(' \
        backend/app/api backend/app/services backend/app/schemas \
        backend/app/maintenance.py backend/app/auth.py backend/app/db.py
      ```

      Cubre `detail=` con nombre o sin él, f-strings, textos con `%` y los errores
      propios (`AssignmentError`, `WorkOrderError`…), en todas las áreas, también
      `api/telemetry.py` y `api/live.py`. Por cada línea, su texto (en los que
      llevan variables, la parte fija) aparece en `backend/tests` con
      `grep -rn "<texto>" backend/tests`. Las que no tienen texto propio (vuelven a
      lanzar un error) se anotan como tales en el commit.
- [ ] Ningún test compara un `msg` de pydantic en inglés.
- [ ] `backend/app` y `frontend` no cambiaron: `git diff $(git merge-base main HEAD) -- backend/app frontend` está vacío. (Esta fase sí cambia
      `backend/tests`, `pyproject.toml` y `uv.lock`.)
