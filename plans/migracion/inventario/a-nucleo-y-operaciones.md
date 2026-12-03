# Inventario A: núcleo y operaciones

Escrito el 2026-12-02 leyendo el código entero y probando la API con `TestClient`
sobre una base temporal (FastAPI 0.162.0, pydantic 2.14.1, email-validator 2.3.0,
SQLAlchemy 2.1.6, argon2-cffi 25.1.0). Todo lo que va entre comillas en las rutas
salió de una respuesta real, no del código leído.

## 1. Archivos y líneas

Backend (`backend/`):

| Archivo | Líneas | Qué tiene |
|---|---|---|
| `app/config.py` | 30 | `Settings` (pydantic-settings), prefijo `RUMBO_`, `.env` |
| `app/db.py` | 49 | engine SQLite, `PRAGMA foreign_keys = ON`, `UTCDateTime`, `get_db` |
| `app/clock.py` | 14 | `LOCAL_TZ`, `utcnow()`, `local_today()` |
| `app/auth.py` | 85 | argon2, `create_session`, `current_user`, `require_role`, `FleetManager` |
| `app/api/auth.py` | 50 | `POST /login`, `POST /logout`, `GET /me` |
| `app/api/users.py` | 56 | `GET`, `POST`, `PATCH /{id}` de usuarios |
| `app/main.py` | 69 | routers, middleware de localhost, `/api/health`, SPA |
| `app/models/user.py` | 21 | tabla `users`, `ROLES` |
| `app/models/session.py` | 22 | tabla `sessions` |
| `app/schemas/user.py` | 38 | `LoginIn`, `UserOut`, `UserCreate`, `UserUpdate` |
| `app/models/__init__.py` | 25 | registra los 12 modelos |
| `tests/conftest.py` | 111 | base temporal, fixtures `db`, `client`, `make_user`, `login`, `on_duty` |
| `tests/test_auth.py` | 102 | 10 tests |
| `tests/test_users.py` | 79 | 7 tests |
| `tests/test_roles.py` | 87 | 6 funciones, 7 casos (uno parametrizado) |
| `pyproject.toml` | 35 | dependencias, ruff, pytest |
| `alembic.ini` | 150 | casi todo comentarios; sin `sqlalchemy.url` |
| `migrations/env.py` | 44 | la URL sale de `settings`; `render_as_batch=True` |
| `migrations/versions/2026_01_15_1035-3f9a1c2b7d10_crea_usuarios_y_sesiones.py` | 47 | crea `users` y `sessions` |
| `migrations/versions/2026_04_27_1122-a91c3e5d7f04_agrega_rol_a_usuarios.py` | 30 | agrega `users.role` |

Operaciones (raíz del repo):

| Archivo | Líneas |
|---|---|
| `Makefile` | 75 |
| `scripts/free_ports.py` | 30 |
| `deploy/rumbo.service` | 27 |
| `deploy/rumbo-simulator.service` | 26 |
| `deploy/Caddyfile` | 17 |
| `deploy/deploy.sh` | 63 |
| `deploy/prod-db.sh` | 52 |
| `README.md` | 125 |

Frontend (`frontend/`):

| Archivo | Líneas |
|---|---|
| `src/api/client.ts` | 48 |
| `src/auth/AuthProvider.tsx` | 44 |
| `src/auth/context.ts` | 24 |
| `src/auth/RequireAuth.tsx` | 19 |
| `src/main.tsx` | 27 (manejo global del 401) |
| `src/pages/LoginPage.tsx` | 64 |
| `src/pages/UsersPage.tsx` | 120 |
| `src/components/Layout.tsx` | 139 (menú, logout, enlace a Usuarios) |
| `src/components/nav.ts` | 47 |
| `src/lib/labels.ts` (`roleLabels`) | — |
| `src/api/types.ts` (`Role`, `User`, líneas 1–9) | 228 |
| `vite.config.ts` | 43 |

## 2. Rutas

Reglas comunes a todas las rutas:

- **Sin sesión, o sesión mala:** 401 `{"detail": "Sesión no válida o expirada"}`.
  Mismo mensaje si falta la cookie, si viene vacía, si el token no existe, si
  expiró (`expires_at <= ahora`) o si el usuario está inactivo.
- **Rol que no alcanza:** 403 `{"detail": "No tiene permiso para esta acción"}`.
- **Orden de los chequeos:** primero la sesión (401), luego el rol (403), luego el
  cuerpo y la ruta (422), y al final las reglas del handler (400, 404, 409).
  Probado: `POST /api/users` sin sesión y con cuerpo malo da 401; como
  `fleet_manager` con cuerpo malo da 403.
- **Error de validación (422):** forma exacta en la sección 9.
- **Error no previsto (500):** hoy es texto plano `Internal Server Error`
  (`content-type: text/plain; charset=utf-8`), **no JSON**. El frontend muestra
  `Error 500`.
- **Barra final:** sin `frontend/dist`, `GET /api/users/` da 307 a `/api/users`
  (lo hace Starlette). Con `frontend/dist`, la ruta comodín de la SPA lo atrapa
  primero: `GET /api/users/` da 404 `{"detail": "No encontrado"}` y
  `POST /api/auth/logout/` da 405. Producción tiene `dist`.
- **Ruta de API que no existe:** sin `dist`, 404 `{"detail": "Not Found"}`. Con
  `dist`, `GET` da 404 `{"detail": "No encontrado"}`; otros métodos dan 405
  `{"detail": "Method Not Allowed"}`.
- **Método que no existe en una ruta que sí:** 405 `{"detail": "Method Not Allowed"}`.
- FastAPI publica además `/docs`, `/redoc` y `/openapi.json` (también en
  producción). Nadie los usa.

### POST /api/auth/login

- **Roles:** público.
- **Entrada:** JSON `{"email": str, "password": str}` (`LoginIn`). Sin
  `extra="forbid"`: los campos de más se ignoran. `email` no se valida como correo;
  se le aplica `strip().lower()` antes de buscar. No hay largo mínimo.
- **Errores:**
  - 401 `{"detail": "Correo o contraseña incorrectos"}`: correo que no existe,
    usuario inactivo o contraseña mala. Mismo cuerpo en los tres casos.
  - 422 cuerpo `{}`: dos errores `missing` en `["body","email"]` y
    `["body","password"]`, `msg` `"Field required"`.
  - 422 sin cuerpo: `[{"type":"missing","loc":["body"],"msg":"Field required","input":null}]`.
  - 422 JSON roto: `[{"type":"json_invalid","loc":["body",1],"msg":"JSON decode error","input":{},"ctx":{"error":"Expecting property name enclosed in double quotes"}}]`
    (el `1` es la posición del error en el texto).
  - 422 `email` numérico: `{"type":"string_type","loc":["body","email"],"msg":"Input should be a valid string","input":1}`.
  - 422 formulario (`application/x-www-form-urlencoded`): `{"type":"model_attributes_type","loc":["body"],"msg":"Input should be a valid dictionary or object to extract fields from","input":"email=admin%40rumbo.ec&password=secreto123"}`.
    Esto impide un CSRF con un `<form>` simple.
- **Salida:** 200, `UserOut`:
  `{"id": 1, "name": "Admin", "email": "admin@rumbo.ec", "role": "admin", "active": true}`.
- **Cookie** (texto real de `Set-Cookie`):
  `rumbo_session=<token>; HttpOnly; Path=/; SameSite=lax` y, con
  `RUMBO_COOKIE_SECURE=true`, además `; Secure`. Sin `Max-Age` ni `Expires`: es
  cookie de sesión del navegador; el vencimiento lo lleva el servidor. Sin `Domain`.
  `SameSite=lax` va en minúsculas.
- **Token:** `secrets.token_urlsafe(32)`: 43 caracteres base64url sin relleno.
- Cada login crea una sesión nueva; las anteriores del usuario siguen vivas.

### POST /api/auth/logout

- **Roles:** público (no exige sesión).
- **Entrada:** ninguna; lee la cookie `rumbo_session` si viene.
- **Comportamiento:** si el token existe en `sessions`, borra esa fila. Siempre
  borra la cookie.
- **Salida:** 204, cuerpo vacío (FastAPI igual manda `content-type: application/json`).
  `Set-Cookie: rumbo_session=""; expires=<ahora en GMT>; Max-Age=0; Path=/; SameSite=lax`.
  Ojo: la cookie de borrado **no** lleva `HttpOnly` ni `Secure`.
- Sin cookie o con token desconocido: también 204.

### GET /api/auth/me

- **Roles:** cualquier usuario con sesión.
- **Salida:** 200, `UserOut` (misma forma que login).
- **Efecto:** como toda ruta con sesión, extiende la sesión (ver sección 3).

### GET /api/users

- **Roles:** `admin`.
- **Salida:** 200, lista de `UserOut`, ordenada por `active` descendente (activos
  primero) y luego `name` ascendente (orden binario de SQLite: mayúsculas antes que
  minúsculas, tildes al final). Sin paginación ni filtros.

### POST /api/users

- **Roles:** `admin`.
- **Entrada** (`UserCreate`, `extra="forbid"`):
  - `name`: str, 1 a 120 caracteres (se cuenta antes de quitar espacios).
  - `email`: `EmailStr` (email-validator sin chequeo de DNS).
  - `role`: `"admin" | "fleet_manager" | "mechanic"`.
  - `password`: str, mínimo 8. Sin máximo.
- **Normalización:** `name.strip()`. `email`: `EmailStr` ya quita espacios, acepta
  `"Ana <ana@rumbo.ec>"` y devuelve `ana@rumbo.ec`, y pasa el dominio a minúsculas;
  luego el handler aplica `.lower()` a todo.
- **Errores (texto exacto):**
  - 409 `{"detail": "Ya existe un usuario con el correo carla@rumbo.ec"}` (el correo
    ya normalizado, en minúsculas).
  - 422 `name` vacío: `{"type":"string_too_short","loc":["body","name"],"msg":"String should have at least 1 character","input":"","ctx":{"min_length":1}}`.
  - 422 `name` de 121: `{"type":"string_too_long","loc":["body","name"],"msg":"String should have at most 120 characters","input":"xxx…","ctx":{"max_length":120}}`.
  - 422 `password` corta: `{"type":"string_too_short","loc":["body","password"],"msg":"String should have at least 8 characters","input":"corta","ctx":{"min_length":8}}`.
  - 422 `role` malo: `{"type":"literal_error","loc":["body","role"],"msg":"Input should be 'admin', 'fleet_manager' or 'mechanic'","input":"boss","ctx":{"expected":"'admin', 'fleet_manager' or 'mechanic'"}}`.
  - 422 campo de más: `{"type":"extra_forbidden","loc":["body","active"],"msg":"Extra inputs are not permitted","input":false}`.
  - 422 faltan campos: un `missing` / `"Field required"` por cada campo, en el orden
    `name`, `email`, `role`, `password`, con `"input": {…el cuerpo…}`.
  - 422 correo: `type` `value_error`, `msg` = `"value is not a valid email address: "` + razón,
    `ctx` `{"reason": "<razón>"}`. Razones vistas:
    - `nope` → `An email address must have an @-sign.`
    - `a@b`, `a@localhost`, `a@test` → `The part after the @-sign is not valid. It should have a period.`
    - `a@rumbo.local`, `a@rumbo.invalid` → `The part after the @-sign is a special-use or reserved name that cannot be used with email.`
    - `"a b"@rumbo.ec` → `Quoting the part before the @-sign is not allowed here.`
    - `a..b@rumbo.ec` → `An email address cannot have two periods in a row.`
    - `a@rumbo.ec.` → `An email address cannot end with a period.`
    - más de 254 caracteres → `The email address is too long (1 character too many).` (el número varía)
    - Acepta: `ñandú@rumbo.ec`, `a@ñandú.ec`, `a+b@rumbo.ec`, `A.B@RUMBO.EC` (→ `a.b@rumbo.ec`).
  - Varios errores a la vez: salen todos, en el orden de los campos del esquema.
- **Salida:** 201, `UserOut` con `active: true`.

### PATCH /api/users/{user_id}

- **Roles:** `admin`.
- **Ruta:** `user_id` entero. Si no lo es: 422
  `{"type":"int_parsing","loc":["path","user_id"],"msg":"Input should be a valid integer, unable to parse string as an integer","input":"abc"}`.
- **Entrada** (`UserUpdate`, `extra="forbid"`), todos opcionales:
  `name` (1–120, **sin** `strip`), `role` (literal), `active` (bool),
  `password` (mínimo 8). `email` no se puede cambiar: da `extra_forbidden`.
- **Errores:**
  - 404 `{"detail": "Usuario no encontrado"}`.
  - 400 `{"detail": "No puede desactivar su propio usuario"}` (solo si
    `active` es `false` y el id es el del admin que llama).
  - 422 iguales a los de creación para `name`, `role`, `password` y campos de más.
  - **500** (texto plano) si se manda `null` en `name`, `active` o `password`
    o `role` (ver sección 8). Probado los cuatro.
- **Comportamiento:** aplica solo los campos enviados. `password` se guarda como
  hash. Si `active` es `false`, borra todas las sesiones del usuario. `{}` es
  válido y devuelve el usuario sin cambios.
- **Salida:** 200, `UserOut`.

### GET /api/health

- **Roles:** público. Sin base.
- **Salida:** 200 `{"status": "ok"}`. Solo `GET`: `HEAD /api/health` da 405 sin
  `dist` y 404 con `dist`.

### Middleware: redirección de localhost (`main.py:35-47`)

- Si el host de la URL es `localhost` o `127.0.0.1`, hay cabecera `Host`, y la
  ruta **no** empieza con `/api/telemetry/`: responde **307** con
  `Location: http://<dev_host>[:puerto]<ruta>?<query>`.
- Conserva el puerto solo si vino en `Host`: `Host: localhost:8000` →
  `http://rumbo.localhost:8000/api/health`; `Host: 127.0.0.1` →
  `http://rumbo.localhost/vehiculos?x=1`.
- Conserva el esquema de la petición (siempre `http` en la práctica).
- Corre para todas las rutas, también en producción. Detrás de Caddy el `Host` es
  el dominio público, así que no aplica. Pero un `curl http://127.0.0.1:8083/api/health`
  en el servidor recibe 307.
- `dev_host` = `RUMBO_DEV_HOST` o `<nombre de la carpeta del repo>.localhost`.

### SPA y estáticos (`main.py:55-69`), solo si existe `frontend_dist`

- Se decide **al importar**: si `RUMBO_FRONTEND_DIST` (por omisión
  `<repo>/frontend/dist`) es carpeta.
- `/assets/*`: `StaticFiles` de `dist/assets`. Archivo que falta → 404
  `{"detail": "Not Found"}` (no cae a `index.html`).
- `GET` y `HEAD` de cualquier otra ruta:
  - si empieza con `api/` → 404 `{"detail": "No encontrado"}`. Ojo: `/api` a secas
    **no** empieza con `api/` y devuelve `index.html`.
  - si es un archivo dentro de `dist` (resuelto, sin salir de la carpeta) → ese
    archivo, con su `content-type` (`/favicon.svg` → `image/svg+xml`).
  - si no → `dist/index.html` (`text/html; charset=utf-8`). `/..%2Fsecret.txt`
    devuelve `index.html`: no hay fuga.
- `POST` u otro método a una ruta no-API → 405.
- Sin cabeceras de caché propias (las de `FileResponse`: `etag`, `last-modified`).

## 3. Reglas de negocio y cálculos, y dónde viven

1. **Contraseñas** (`auth.py:24-35`): argon2id con los valores por omisión de
   argon2-cffi (`m=65536, t=3, p=4`, hash de 32 bytes, sal de 16). Prefijo
   `$argon2id$v=19$m=65536,t=3,p=4`. `verify_password` devuelve `False` ante hash
   inválido o contraseña mala. No hay `check_needs_rehash`. Los tests bajan el
   costo (`conftest.py:24`).
2. **Login** (`api/auth.py:16-31`): busca por `email == strip().lower()`. Rechaza
   si no existe, si `active` es falso o si la contraseña falla; un solo mensaje.
3. **Sesión** (`auth.py:38-49`): fila en `sessions` con `token` (PK),
   `created_at = last_seen_at = ahora`, `expires_at = ahora + session_hours`
   (8 h por omisión, `RUMBO_SESSION_HOURS`).
4. **Sesión deslizante** (`auth.py:52-67`): en **cada** petición con sesión
   válida, `last_seen_at = ahora` y `expires_at = ahora + session_hours`, y hace
   `commit`. Es decir, una escritura en la base por petición. Vence cuando
   `expires_at <= ahora` (el instante exacto ya cuenta como vencido). Las sesiones
   vencidas **nunca se borran**.
5. **Usuario inactivo:** no entra (login) y sus sesiones vivas dan 401
   (`current_user` mira `session.user.active`). Además, desactivarlo por la API
   borra sus sesiones (`api/users.py:52-54`).
6. **Roles** (`models/user.py:9`, `schemas/user.py:5`): `admin`, `fleet_manager`,
   `mechanic`. Por omisión `fleet_manager` (modelo y `server_default` de la
   migración).
7. **`require_role(*roles)`** (`auth.py:73-81`): 403 si el rol no está.
   `FleetManager` = `admin` o `fleet_manager`. Usuarios: solo `admin`.
   Uso en otras áreas (para que el port no se olvide):
   - `CurrentUser` (cualquiera con sesión): `GET` de vehículos, conductores,
     asignaciones, viajes, tablero, órdenes (`GET`, `PATCH`, transición), `live`
     (foto y stream), mantenimiento (`GET` y `POST /records`), y **`PATCH
     /api/vehicles/{id}`** (ver sección 8).
   - `FleetManager`: crear vehículo, lectura de kilometraje, crear/editar
     conductor, asignar/terminar asignación, crear orden, `GET
     /api/work-orders/mechanics`, crear/cerrar viaje, planes de mantenimiento.
   - `admin` solo: usuarios y control del simulador en `live.py:56`.
   - `/api/telemetry/*` no usa sesión: cabecera `X-Device-Key` (401 `"Clave de
     equipo no válida"`).
8. **Alta de usuario** (`api/users.py:23-36`): correo en minúsculas, único (409),
   `name.strip()`, contraseña temporal hasheada. No obliga a cambiarla luego.
9. **Edición** (`api/users.py:39-56`): un admin no puede desactivarse a sí mismo
   (400). Sí puede quitarse el rol de admin (probado: queda `mechanic` y el
   siguiente `GET /api/users` da 403). Nada impide quedarse sin ningún admin.
10. **Health** (`main.py:50-52`): constante.

## 4. Fechas y zona horaria, dinero, búsquedas

- **`clock.py`:** `utcnow()` = `datetime.now(UTC)` (con zona). `local_today()` =
  fecha de hoy en `America/Guayaquil` (UTC−5, sin horario de verano). `tzdata` es
  dependencia, así que funciona aunque el sistema no tenga zonas.
- **`UTCDateTime`** (`db.py:24-40`): al guardar exige fecha-hora **con zona** (si
  no, `ValueError("Se esperaba una fecha-hora con zona horaria")`), la pasa a UTC y
  la guarda sin zona. Al leer le pone `tzinfo=UTC`. En SQLite queda como texto
  `YYYY-MM-DD HH:MM:SS.ffffff` (con espacio, siempre seis decimales, sin `Z`).
  Ejemplo real: `2026-12-03 03:37:22.762326`.
- En esta área usan `UTCDateTime`: `users.created_at`, `sessions.created_at`,
  `sessions.last_seen_at`, `sessions.expires_at`. **Ninguna fecha sale por la API
  de esta área** (`UserOut` no tiene `created_at`).
- Las columnas son `DateTime` naive en la migración (`sa.DateTime()`); la zona es
  solo convención de la app.
- **Fuera de esta área, pero el port debe saberlo:** `app/maintenance.py` no usa
  `clock.py`. Usa `datetime.datetime.utcnow()` naive formateado a mano
  (`"%Y-%m-%d %H:%M:%S.%f"`, líneas 129, 192, 209) y `datetime.date.today()`
  (líneas 226, 326, 422, 472), que es la fecha **de la máquina**, no la de
  Ecuador. En el servidor (si está en UTC) eso es «mañana» entre las 19:00 y las
  24:00 de Ecuador. `schemas/vehicle.py:17` usa `local_today()` para el año.
- **Dinero:** no hay en esta área.
- **Búsquedas / `ilike`:** no hay en esta área. El login compara `email` con `=`
  exacto, después de `.lower()` en Python (que sí baja tildes y `Ñ`, a diferencia
  del `lower()` de SQLite). El correo se guarda ya en minúsculas al crearlo por la
  API. El seed también los escribe en minúsculas. Los `ilike` están en
  `api/vehicles.py:59-61` y `api/drivers.py:51-52` (otra área).

## 5. Consultas a la base que importan

1. Login: `SELECT … FROM users WHERE email = ?` (una fila; `email` es `UNIQUE`).
2. Login: `INSERT INTO sessions (token, user_id, created_at, last_seen_at, expires_at)`.
3. Cada petición con sesión: `SELECT … FROM sessions WHERE token = ?` (PK), luego
   carga perezosa `SELECT … FROM users WHERE id = ?`, luego
   `UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token = ?` y `COMMIT`.
   En el port: un `JOIN` y un `UPDATE` bastan.
4. Logout: `SELECT` por token y `DELETE FROM sessions WHERE token = ?`.
5. Lista: `SELECT … FROM users ORDER BY active DESC, name`.
6. Alta: `SELECT … FROM users WHERE email = ?`, luego `INSERT`. No es atómico: dos
   altas simultáneas del mismo correo terminan en `IntegrityError` (500).
7. Edición: `SELECT` por id, `UPDATE users …` y, si se desactiva,
   `DELETE FROM sessions WHERE user_id = ?`.
8. Todas las conexiones hacen `PRAGMA foreign_keys = ON` (`db.py:14-18`).
   `sessions.user_id` tiene `ON DELETE CASCADE` e índice `ix_sessions_user_id`.
   La API nunca borra usuarios.

Esquema real (migraciones `3f9a1c2b7d10` y `a91c3e5d7f04`):

- `users`: `id INTEGER PK`, `name VARCHAR(120) NOT NULL`, `email VARCHAR(254) NOT
  NULL UNIQUE`, `password_hash VARCHAR(255) NOT NULL`, `active BOOLEAN NOT NULL`
  (sin default en la base; lo pone la app), `created_at DATETIME NOT NULL`,
  `role VARCHAR(20) NOT NULL DEFAULT 'fleet_manager'` (agregada con batch, queda
  al final de la tabla).
- `sessions`: `token VARCHAR(64) PK`, `user_id INTEGER NOT NULL FK users.id ON
  DELETE CASCADE`, `created_at`, `last_seen_at`, `expires_at` (`DATETIME NOT NULL`).
- SQLite no hace cumplir los largos `VARCHAR(n)`; los valida solo pydantic (y no
  en todos los caminos: el `PATCH` no tiene largo de correo porque no lo acepta).

## 6. Tests

Los 24 casos pasan (`uv run pytest -q tests/test_auth.py tests/test_users.py tests/test_roles.py`).

`tests/test_auth.py`:

- `test_auth.py::test_login_sets_httponly_session_cookie` — login 200, devuelve el correo, `Set-Cookie` empieza con `rumbo_session=` y tiene `HttpOnly`.
- `test_auth.py::test_login_is_case_insensitive_on_email` — `" Ana@Rumbo.ec "` entra (strip y minúsculas).
- `test_auth.py::test_wrong_password_and_unknown_email_get_the_same_message` — ambos 401, cuerpos iguales, `detail` `"Correo o contraseña incorrectos"`.
- `test_auth.py::test_inactive_user_cannot_log_in` — usuario inactivo: 401.
- `test_auth.py::test_me_requires_a_session` — `/me` sin cookie: 401.
- `test_auth.py::test_me_returns_the_logged_in_user` — `/me` 200 con el nombre.
- `test_auth.py::test_logout_invalidates_the_session_on_the_server` — logout 204, borra la fila, reusar el token da 401.
- `test_auth.py::test_password_is_not_stored_in_plain_text` — el hash no contiene la contraseña y empieza con `$argon2` (en Node con scrypt este test cambia).
- `test_auth.py::test_expired_session_is_rejected` — `expires_at` en el pasado: 401.
- `test_auth.py::test_activity_extends_the_session` — con 5 min restantes, `/me` la lleva a más de 7 h.

`tests/test_users.py`:

- `test_users.py::test_admin_creates_a_user_with_a_temporary_password` — 201, correo en minúsculas, rol, y el nuevo usuario puede entrar.
- `test_users.py::test_email_must_be_unique` — correo repetido: 409 (no mira el mensaje).
- `test_users.py::test_temporary_password_needs_eight_characters` — `"corta"`: 422 (no mira el cuerpo).
- `test_users.py::test_admin_changes_the_role` — `PATCH` de rol devuelve el rol nuevo.
- `test_users.py::test_deactivating_a_user_closes_their_sessions` — desactivar borra la sesión del otro usuario.
- `test_users.py::test_admin_cannot_deactivate_themselves` — 400 (no mira el mensaje).
- `test_users.py::test_only_admins_manage_users` — `fleet_manager`: `GET` y `POST /api/users` dan 403.

`tests/test_roles.py`:

- `test_roles.py::test_me_includes_the_role` — `/me` trae `role`.
- `test_roles.py::test_admins_and_fleet_managers_can_create_vehicles[admin]` — 201.
- `test_roles.py::test_admins_and_fleet_managers_can_create_vehicles[fleet_manager]` — 201.
- `test_roles.py::test_mechanic_cannot_create_vehicles` — 403 con `"No tiene permiso para esta acción"`.
- `test_roles.py::test_mechanic_can_list_vehicles` — 200.
- `test_roles.py::test_mechanic_cannot_create_maintenance_plans` — 403.
- `test_roles.py::test_mechanic_can_register_maintenance` — 201 (crea el plan con `MaintenanceRepository`, SQL a mano).

Fixtures de `conftest.py` que el port debe reproducir: `fresh_db` (borra y crea
todas las tablas en cada test, con `create_all`, no con migraciones), `db`,
`client`, `make_user(email, **kw)` (nombre `"Ana Torres"`, contraseña
`"secreto123"`, **no** pasa el correo a minúsculas), `login(email, **kw)`, y
`on_duty(plate, cedula, base)` (vehículo Hino activo + conductor + asignación desde
hace 30 días locales).

### Huecos

- Atributos de la cookie: `SameSite=lax`, `Path=/`, `Secure` con
  `RUMBO_COOKIE_SECURE=true`, ausencia de `Max-Age`.
- `Set-Cookie` de borrado en logout; logout sin cookie o con token desconocido (204).
- El texto `"Sesión no válida o expirada"` no se compara en ningún test.
- Sesión viva de un usuario que pasa a inactivo sin pasar por la API (401).
- Límite exacto `expires_at == ahora`.
- `RUMBO_SESSION_HOURS` distinto de 8; el test solo pide «más de 7 h».
- Que el login crea sesiones nuevas sin cerrar las anteriores.
- Textos de 409 (`"Ya existe un usuario con el correo …"`), 400, 404
  (`"Usuario no encontrado"`) y la forma de los 422.
- Correo inválido, rol inválido, nombre vacío o largo, campos de más (`extra_forbidden`).
- `PATCH` de `name` y de `password` (y entrar con la nueva), reactivar
  (`active: true`), `PATCH {}`, `PATCH` a id inexistente, id no numérico.
- `PATCH` con `null` (hoy da 500).
- Admin que se quita el rol de admin.
- `GET /api/users` como admin: forma y orden (activos primero, por nombre).
- `mechanic` contra `/api/users` (solo se probó `fleet_manager`); `/api/users` sin sesión (401).
- `GET /api/health`.
- Middleware de localhost (307, puerto, excepción de `/api/telemetry/`).
- SPA: `index.html` para rutas, archivos de `dist`, `/assets`, `api/…` → 404 `"No encontrado"`, `HEAD`.
- `free_ports.py`, `deploy.sh`, `prod-db.sh` no tienen pruebas.

## 7. Qué usa el frontend

- **`api/client.ts`:** `fetch('/api' + path + query)`, `credentials: 'same-origin'`,
  `Content-Type: application/json` solo si hay cuerpo. Si el estado es 204 devuelve
  `undefined` sin leer el cuerpo. Si no es `ok`, lanza `ApiError(status, mensaje)`:
  - `detail` texto → ese texto;
  - `detail` lista no vacía → `String(detail[0].msg)` (solo el **primer** error, sin
    `loc`);
  - si no (por ejemplo, el 500 de texto plano) → `` `Error ${status}` ``.
  - Parámetros de query: omite `undefined`, `null` y `''`.
- **`AuthProvider.tsx`:** consulta `['me']` a `GET /auth/me` con `staleTime: Infinity`.
  Un 401 ahí se toma como «sin sesión» (`null`), cualquier otro error se propaga.
  `login` hace `POST /auth/login` y guarda la respuesta como `me`. `logout` hace
  `POST /auth/logout`, pone `me` en `null` y borra las demás consultas.
  `hasRole(...roles)`.
- **`main.tsx`:** cualquier **consulta** que dé 401 pone `me` en `null` (vuelve al
  login). Las **mutaciones** no: un 401 en una mutación solo muestra
  `"Sesión no válida o expirada"`.
- **`RequireAuth.tsx`:** mientras carga muestra `<Loading>`; sin usuario, va a
  `/login` con `state.from`.
- **`LoginPage.tsx`:** muestra `err.message` (el 401 da
  `"Correo o contraseña incorrectos"`). Vuelve a `from` o a `/`.
- **`context.ts`:** `useCanManageFleet()` = `hasRole('admin','fleet_manager')`. Lo
  usan `VehiclesPage`, `VehicleDetailPage`, `VehicleSummaryTab`,
  `VehicleMaintenanceTab`, `VehicleDriversTab`, `VehicleWorkOrdersTab`,
  `DriversPage`, `DriverDetailPage`, `TripsPage`, `WorkOrdersPage`,
  `WorkOrderDetailPage` para mostrar u ocultar botones.
- **`hasRole` directo:** `Layout.tsx` (enlace «Usuarios» solo para `admin`),
  `LivePage.tsx` (control del simulador solo `admin`), `WorkOrdersPage.tsx`
  (título «Mis órdenes de trabajo» para `mechanic`). `Layout` muestra `user.name` y
  `roleLabels[user.role]`.
- **`UsersPage.tsx`:** `GET /users`; `PATCH /users/{id}` con `{role}` o con
  `{active}` (nunca `name` ni `password`); `POST /users` con
  `{name, email, role, password}`. Oculta «Desactivar» en la fila propia, pero
  deja cambiar el propio rol. La ruta `/usuarios` no está protegida por rol en el
  router: un no-admin que la abre ve el banner con el 403.
- **Tipos** (`api/types.ts:1-9`): `Role` y `User = {id, name, email, role, active}`.
- **`vite.config.ts`:** `devHost = <carpeta del repo>.localhost`, puertos de
  `RUMBO_WEB_PORT` (5173) y `RUMBO_API_PORT` (8000). Escucha en `127.0.0.1`,
  `strictPort`, `allowedHosts: ['.localhost']`. Un plugin redirige
  `localhost`/`127.0.0.1` con **302** (no 307) a `http://<devHost>:<webPort><url>`.
  Proxy `/api` → `http://127.0.0.1:<apiPort>` con `changeOrigin: false`, para que
  la API vea `Host: <carpeta>.localhost:5173` y no redirija. El proxy de `/api`
  cubre también el stream SSE.

## 8. Rarezas, posibles errores, código inconsistente

1. **`PATCH /api/users/{id}` con `null` da 500.** `UserUpdate` acepta `None` en
   todos los campos, `model_dump(exclude_unset=True)` lo incluye y:
   `name`, `role` o `active` en `null` violan `NOT NULL` (IntegrityError);
   `password: null` llama `hash_password(None)` (TypeError). Probado los cuatro.
   El port debe decidir: o replicar el 500 o devolver 422 (recomiendo 422 y
   anotarlo como cambio consciente).
2. **Nombre de solo espacios.** `POST` con `name: "   "` pasa `min_length=1` y luego
   `strip()` lo deja en `""`: se guarda un usuario sin nombre (probado, 201). En
   `PATCH` no hay `strip`: `"  Flo  "` se guarda tal cual.
3. **El 500 es texto plano**, no `{"detail": …}`. El plan (fase 1) propone
   `{"detail": "Error interno"}`: es un cambio, inocuo para el frontend (pasa de
   `Error 500` a `Error interno`).
4. **Booleanos laxos.** pydantic acepta `"yes"`, `"true"`, `"1"`, `"on"`, `"0"`,
   `"no"`, `"off"`, `1`, `0` para `active` (probado `"yes"` → `true`, `"0"` →
   `false`). `z.boolean()` los rechaza.
5. **Fuga por tiempo en el login.** Con un correo que no existe no se corre argon2,
   así que responde mucho más rápido: se puede saber qué cuentas existen, aunque el
   mensaje sea el mismo. No hay límite de intentos.
6. **Un admin puede quitarse el rol de admin**, y nada impide quedarse sin
   administradores. Solo se protege `active`.
7. **Una escritura por petición** para extender la sesión. Con SQLite y el stream
   SSE va bien hoy, pero cualquier `GET` escribe. El stream extiende la sesión una
   sola vez, al abrirse.
8. **Las sesiones vencidas no se borran nunca**; tampoco las de cada login nuevo.
9. **El borrado de cookie en logout** no lleva `HttpOnly` ni `Secure`.
10. **`EmailStr` acepta `"Ana <ana@rumbo.ec>"`** y lo convierte en `ana@rumbo.ec`.
11. **Las rutas `api/…` con barra final** se comportan distinto con y sin `dist`
    (307 vs 404/405). Producción tiene `dist`.
12. **`/api` a secas devuelve `index.html`** con `dist` (la comprobación es
    `startswith("api/")`).
13. **`env_file=".env"` es relativo al directorio de trabajo**, no a `backend/`.
    Funciona porque `make` y systemd corren desde `backend/`.
14. **El middleware de localhost también corre en producción.** Inofensivo detrás
    de Caddy, pero confunde al depurar con `curl 127.0.0.1:8083`.
15. **`PATCH /api/vehicles/{id}` usa `CurrentUser`**, no `FleetManager`
    (`api/vehicles.py:91-92`): un mecánico puede editar un vehículo por la API,
    aunque el frontend no le muestra el botón. Es de otra área; lo anoto porque
    el port de roles debe copiarlo tal cual (o corregirlo a conciencia).
16. **`maintenance.py`** usa `datetime.utcnow()` y `date.today()` (zona de la
    máquina), a diferencia del resto que usa `clock.py`. Pytest avisa
    `DeprecationWarning` por `utcnow()`.
17. **`make_user` en los tests no pasa el correo a minúsculas**, a diferencia del
    `POST /api/users`. Los tests de login con mayúsculas funcionan porque el
    correo del fixture ya está en minúsculas.
18. **`/docs`, `/redoc` y `/openapi.json`** quedan públicos en producción.
19. **Vite redirige con 302, la API con 307.** Vite agrega siempre el puerto web;
    la API solo si venía en `Host`.

## 9. Notas para el port a Hono/zod/Drizzle

### El 422 de FastAPI

- Forma: `{"detail": [ {error}, … ]}`. Cada error trae, en este orden:
  `type`, `loc`, `msg`, `input` y, a veces, `ctx`. (El plan solo menciona `loc`,
  `msg` y `type`; el frontend solo lee `msg` del primero.)
- `loc` empieza con `"body"`, `"path"` o `"query"`; después el nombre del campo.
  Cuerpo ausente: `["body"]`. JSON roto: `["body", <posición>]`.
- `input` es el valor recibido (el cuerpo entero si falta un campo; `null` si no
  hubo cuerpo).
- Los mensajes de pydantic **están en inglés**. En esta área no hay ningún mensaje
  de validación en español: el usuario ve, por ejemplo,
  `"String should have at least 8 characters"`. Para que la API no cambie, zod
  debe producir esos textos en inglés, palabra por palabra. Plantillas vistas:
  - `missing`: `Field required`
  - `string_type`: `Input should be a valid string`
  - `string_too_short`: `String should have at least {n} character` (singular con 1) / `characters`, `ctx: {"min_length": n}`
  - `string_too_long`: `String should have at most {n} characters`, `ctx: {"max_length": n}`
  - `literal_error`: `Input should be 'a', 'b' or 'c'`, `ctx: {"expected": "'a', 'b' or 'c'"}`
  - `extra_forbidden`: `Extra inputs are not permitted`
  - `int_parsing`: `Input should be a valid integer, unable to parse string as an integer`
  - `json_invalid`: `JSON decode error`, `ctx: {"error": "<mensaje del parser>"}`
  - `model_attributes_type`: `Input should be a valid dictionary or object to extract fields from`
  - correo: `value_error`, `value is not a valid email address: <razón>`, `ctx: {"reason": …}`
- **Validadores propios** (`field_validator` con `raise ValueError("…")`) salen
  con el prefijo **`"Value error, "`** y `ctx: {"error": {}}`. Probado en otra área:
  `{"type":"value_error","loc":["body","plate"],"msg":"Value error, La placa debe tener el formato ABC-1234","input":"x","ctx":{"error":{}}}`.
  Así que lo que el frontend muestra es `"Value error, La placa …"`, con el
  prefijo. El port debe agregarlo.
- Varios errores salen todos juntos, en el orden de los campos del esquema
  (no se corta en el primero). Path y body se juntan en la misma lista.
- `content-type: application/json`.
- Correo: `z.email()` no coincide con email-validator (nombres reservados como
  `.local`, `.invalid`, `.test`; `Nombre <correo>`; letras con tilde; largo 254).
  Lo más simple: un validador propio que cubra los casos de la sección 2 y genere
  esas razones; los mensajes ricos solo importan si la fase 0 los fija.
- pydantic es laxo en booleanos (ver sección 8). zod no: decidir.
- Body que no es JSON (formulario) debe seguir dando 422, no parsearse.

### Sesión y cookie

- Nombre `rumbo_session`. Atributos exactos: `HttpOnly; Path=/; SameSite=lax` y
  `Secure` si `RUMBO_COOKIE_SECURE`. Sin `Max-Age`/`Expires`. Hono `setCookie`
  escribe `SameSite=Lax` (con mayúscula): los navegadores lo tratan igual, pero si
  la fase 0 compara el texto, hay que fijar el formato.
- Logout: `Set-Cookie: rumbo_session=""; expires=…; Max-Age=0; Path=/; SameSite=lax`.
  Con `deleteCookie` de Hono el texto cambia (`rumbo_session=; Max-Age=0; …`). Da
  lo mismo para el navegador.
- Token: 32 bytes aleatorios en base64url sin relleno (`crypto.randomBytes(32).toString('base64url')`).
- Middleware de sesión: leer cookie → buscar sesión + usuario → 401 si falta, vence
  (`expires_at <= now`) o usuario inactivo → actualizar `last_seen_at` y
  `expires_at = now + session_hours` → seguir. Middleware de rol: 403 con el texto
  exacto. Orden: sesión, rol, validación (el validador de zod de Hono debe correr
  **después** del middleware de rol para conservar 401/403 antes que 422).
- Contraseñas: el plan cambia a `scrypt`. El test
  `test_password_is_not_stored_in_plain_text` mira el prefijo `$argon2`: hay que
  reescribirlo. Mantener la comparación en tiempo constante
  (`crypto.timingSafeEqual`) y, de paso, correr el hash también cuando el correo
  no existe.

### Variables de entorno (`config.py`)

| Variable | Por omisión | Notas |
|---|---|---|
| `RUMBO_DATABASE_PATH` | `<repo>/backend/rumbo.db` | Path |
| `RUMBO_SESSION_HOURS` | `8` | entero |
| `RUMBO_COOKIE_SECURE` | `false` | bool de pydantic: acepta `true/false/1/0/yes/no/on/off` |
| `RUMBO_DEV_HOST` | `<carpeta del repo>.localhost` | destino del 307 |
| `RUMBO_FRONTEND_DIST` | `<repo>/frontend/dist` | si existe, se sirve la SPA |
| `RUMBO_DEVICE_KEY` | `rumbo-dev-gps` | clave del GPS |
| `RUMBO_API_PORT`, `RUMBO_WEB_PORT` | 8000, 5173 | las exporta el `Makefile`; Python las ignora (`extra="ignore"`), Vite las usa |

- `.env` se lee del directorio de trabajo. Las variables del entorno ganan.
- En producción: `RUMBO_DATABASE_PATH=/var/lib/rumbo/rumbo.db`,
  `RUMBO_COOKIE_SECURE=true` (en `rumbo.service`) y `RUMBO_DEVICE_KEY` (en
  `/etc/rumbo.env`). El puerto 8083 va hoy como argumento de uvicorn: en Node
  será `RUMBO_API_PORT=8083` en el servicio.
- La decisión de servir la SPA se toma al arrancar; en Node, igual (mirar si la
  carpeta existe en `createApp` o en `server.ts`).

### Qué hace cada script, paso a paso, y qué cambia

**`scripts/free_ports.py`** (lo llama `make dev` con `uv run --no-project`):
1. Recibe dos puertos base (8000 y 5173).
2. Para `n` de 0 a 99, intenta `bind` en `127.0.0.1` de `api+n` y de `web+n` con
   `SO_REUSEADDR` (un puerto en `TIME_WAIT` cuenta como libre).
3. Imprime el primer par libre como `"8001 5174"` y sale con 0.
4. Si ninguno: imprime en stderr `No hay puertos libres desde 8000 y 5173.` y sale con 1.
- Node: `net.createServer().listen({port, host: '127.0.0.1'})` y cerrar; Node ya
  pone `SO_REUSEADDR` en Linux. Misma salida.

**`make dev`:** toma el par libre, imprime
`==> Rumbo en http://<carpeta>.localhost:<web> (API en el puerto <api>)`, lanza
`make api` (uvicorn `--reload` en 127.0.0.1) y `make web` (Vite) en paralelo con
`trap 'kill 0'`. En Node: `node --watch server/src/server.ts` (o similar) y Vite,
con `RUMBO_API_PORT`/`RUMBO_WEB_PORT` en el entorno.

**`make setup`:** `uv sync`, `alembic upgrade head`, `python -m app.seed`,
`npm ci` del frontend. **`make worktree`** depende de `make setup` y de
`make prod-db` (hay un `scripts/worktree` nuevo sin commit).

**`deploy/deploy.sh`** (`make deploy`):
1. `git fetch origin main`; exige estar en `main`, sin cambios, e igual a `origin/main`.
2. `npm run build` del frontend en la máquina local.
3. `rsync --delete` de `backend/` y `deploy/` a `/opt/rumbo/` (excluye `.venv`,
   `__pycache__`, `*.db`, `.env`, cachés), y de `frontend/dist` a
   `/opt/rumbo/frontend/`. Dueño `root`.
4. En el servidor por SSH: instala `uv` si falta; crea el usuario de sistema
   `rumbo` y `/var/lib/rumbo` (750).
5. `uv sync --frozen --no-dev` en `/opt/rumbo/backend`.
6. Si la base no existe, la marca como nueva. Corre `alembic upgrade head` como
   `rumbo`; si era nueva, corre el seed.
7. Si no existe `/etc/rumbo.env`, lo crea (umask 077) con
   `RUMBO_DEVICE_KEY=<openssl rand -hex 24>`.
8. Instala `rumbo.service` y `rumbo-simulator.service`, `daemon-reload`,
   `enable`, `restart` de los dos.
9. Instala el Caddyfile como `/etc/caddy/sites/rumbo.caddy`, `caddy validate` y
   `reload`.
- **Para Node:** instalar Node 24 en vez de `uv` (y verificar versión); copiar
  `server/` (excluyendo `node_modules`, `*.db`, `.env`) en vez de `backend/`;
  `npm ci --omit=dev` en `/opt/rumbo/server`; migrar (al arrancar, según el plan,
  o con un `node src/db/migrate.ts` explícito antes del seed) y sembrar con
  `node src/seed.ts` si la base es nueva. El cambio de backend pide base nueva
  (decisión 10): el script debe mover la base de Python a un lado antes, o la
  detección «¿existe el archivo?» no la sembrará. Con `rsync --delete` de
  `/opt/rumbo/`, `backend/` vieja queda hasta que se borre a mano.
- **`rumbo.service`:** `WorkingDirectory=/opt/rumbo/server`,
  `ExecStart=/usr/bin/node src/server.ts` (ruta real de node),
  `Environment=RUMBO_API_PORT=8083`, mantener `RUMBO_DATABASE_PATH`,
  `RUMBO_COOKIE_SECURE=true`, `EnvironmentFile=/etc/rumbo.env`,
  `ReadWritePaths=/var/lib/rumbo`, `ProtectSystem=strict`, `PrivateTmp`. Ojo con
  `MemoryMax=256M`: Node arranca con más memoria que uvicorn; medir o fijar
  `--max-old-space-size`. SQLite en WAL/journal escribe junto a la base: ya está
  permitido en `/var/lib/rumbo`.
- **`rumbo-simulator.service`:** `ExecStart=… node src/simulator.ts --url http://127.0.0.1:8083 --speed 1`,
  `Restart=always`, `MemoryMax=128M` (revisar para Node). Lee `RUMBO_DEVICE_KEY`
  de `/etc/rumbo.env`. Habla solo con `/api/telemetry/*`, que no se redirige.
- **Caddyfile:** no cambia. `/api/live/stream` va sin compresión y con
  `flush_interval -1`; el resto con `encode zstd gzip`. El proxy pasa el `Host`
  público, así que el middleware de localhost no actúa.

**`deploy/prod-db.sh`** (`make prod-db`):
1. Por SSH, como `rumbo`, con el Python del venv: abre
   `/var/lib/rumbo/rumbo.db` en solo lectura (`?mode=ro`) y copia con la API de
   backup de SQLite a un temporal (`mktemp`, `chown rumbo`); hace `cat` del
   temporal a la salida; el `trap` lo borra.
2. Localmente lo guarda en `backend/rumbo.db.descargando`; si los primeros 15
   bytes no son `SQLite format 3`, lo borra y falla con
   `Lo que llegó no es una base SQLite.`
3. Si hay `backend/rumbo.db`, la mueve a `backend/rumbo-antes-AAAAMMDD-HHMMSS.db`.
4. Renombra la descarga a `backend/rumbo.db`.
5. `uv run alembic upgrade head` para llevarla a la rama actual.
- **Para Node:** en el servidor no habrá venv. Usar
  `node -e` con `node:sqlite` (`new DatabaseSync(path, {readOnly: true})` y la
  función `backup()` de `node:sqlite`, disponible en Node 24) o el CLI `sqlite3`
  si está instalado. Destino local `server/rumbo.db` y `server/rumbo-antes-….db`.
  Migrar con el comando de migración de Drizzle en vez de alembic. Una base de la
  era Python no se puede migrar con Drizzle (otro formato de fechas y dinero):
  hasta el cambio, `prod-db` solo sirve para `backend/`.

### Otros detalles para el port

- `PRAGMA foreign_keys = ON` en cada conexión (también en tests).
- `GET /api/health` sin base y sin sesión.
- SPA: replicar las reglas de la sección 2 (`api/` → 404 `"No encontrado"`, `GET`
  y `HEAD`, archivos de `dist` sin salir de la carpeta, `/assets` sin caer a
  `index.html`). `serveStatic` de `@hono/node-server` sirve, con un `notFound`
  propio para el resto.
- Middleware de localhost: 307, conservar ruta y query, puerto solo si venía, y la
  excepción por prefijo `/api/telemetry/`.
- Decidir y anotar si se replican: el 500 de `PATCH` con `null`, el nombre vacío
  tras `strip`, el 405/404 de barra final con `dist`, `/docs` (no hace falta).
- En `PATCH /api/users`, el chequeo de «desactivarse a sí mismo» compara contra
  `active === false` explícito; `active` ausente o `true` no lo dispara.
