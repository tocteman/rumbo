# Fase 2: el banco de pruebas y la sesión

Al terminar, `server/` tiene lo que los tests de las fases siguientes necesitan para
escribirse como hoy se escriben en Python: una base nueva por test, una app nueva
por test, un cliente que guarda la cookie de sesión, los fixtures de `conftest.py`
portados y una forma de congelar la hora. Tiene además la sesión entera:
`src/auth.ts` (contraseñas, sesiones y los middlewares de sesión y de rol) y las tres
rutas de `/api/auth`, con `test_auth.py` portado. Así el ayudante `login` y el login
de verdad funcionan desde el principio.

Lee antes `backend/tests/conftest.py` (111 líneas), que es la especificación del
andamio, y para la sesión `backend/app/auth.py`, `backend/app/api/auth.py`,
`backend/tests/test_auth.py` y el informe A (§2, rutas de `/api/auth`; §8; §9,
«Sesión y cookie»).

## 1. Qué no entra

Lo que sigue es del plan de worktrees (`../worktrees/`, su fase 2), y llega después
de las fases 2 y 3 de la migración:

- la base plantilla **sembrada** con los datos demo;
- los tests de cobertura del seed;
- la prueba de humo sobre todas las rutas `GET`;
- la comprobación de deriva entre el esquema y las migraciones en la integración
  continua.

Ese plan agrega la plantilla sembrada en `test/setup.ts`, como una función aparte
(`seededDb()`) que se construye solo si un test la pide. Aquí no hace falta dejarle
nada preparado.

## 2. Archivos

```
server/
  vitest.config.ts
  test/
    setup.ts          globalSetup: la plantilla migrada, una por corrida
    each.ts           setupFiles: lo que se limpia después de cada test
    helpers.ts        el `test` con fixtures, el cliente y las fábricas
    harness.test.ts   prueba el andamio mismo
    app.test.ts       errores, 422, redirección, SPA y health (lo de la fase 1)
    auth.test.ts      test_auth.py portado, más los tests nuevos de §6.5
  src/
    auth.ts           contraseñas, sesiones y middlewares (§6)
    api/auth.ts       POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me
    schemas/auth.ts   el cuerpo del login
```

Nombres de archivos de test en `kebab-case` (`work-orders.test.ts`), como los
scripts del plan. Todos van en `server/test/`, también los de la fase 1
(`clock.test.ts`, `money.test.ts`…).

## 3. La plantilla: una base migrada por corrida

`server/vitest.config.ts`:

```ts
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["./test/setup.ts"],
    setupFiles: ["./test/each.ts"],
    restoreMocks: true,
  },
});
```

`test/setup.ts` exporta dos cosas:

```ts
export function buildTemplate(dir: string): string;
export default function setup(project: TestProject): () => void;
```

- `setup` corre **una vez por corrida**, en el proceso principal de vitest, antes
  de cualquier test. Crea un directorio con
  `fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-tests-"))`, llama a
  `buildTemplate(dir)` y publica las rutas con
  `project.provide("testDir", dir)` y `project.provide("templateDb", ruta)`.
  Devuelve la función que borra el directorio entero al terminar.
- `buildTemplate` abre `template.db` en ese directorio con `openDb`, la migra con
  `migrateDb` (fase 1, §8), la cierra y devuelve su ruta.
- Los tipos de lo publicado se declaran una vez:

  ```ts
  declare module "vitest" {
    export interface ProvidedContext { testDir: string; templateDb: string }
  }
  ```

  Los tests los leen con `inject("templateDb")`. **Verifica** la firma de
  `globalSetup` y `provide` en la versión de vitest que instales (probado con la
  5.1).

**Nada se guarda entre corridas.** Cada corrida migra desde cero. Reusar una base de
una corrida anterior lleva a probar contra un esquema viejo sin darse cuenta (es la
trampa del `--reuse-db` de Django). Si la migración falla, falla la corrida entera,
con el error de Drizzle a la vista.

**Por qué migraciones y no el esquema.** Hoy `conftest.py` crea las tablas con
`create_all`, desde los modelos. Así ningún test pasa por las migraciones de
Alembic, y una migración que no calza con los modelos no se nota. En Node, los tests
corren sobre las mismas migraciones que producción.

## 4. Antes de cada test: una base y una app nuevas

Dos fixtures, `db` y `app` (§5), hacen esto en cada test que los pide:

1. Copian la plantilla a un archivo nuevo dentro de `testDir`, con un nombre único
   (`randomUUID()`), con `fs.copyFileSync`. Copiar un archivo de unos cientos de KB
   cuesta menos de un milisegundo; migrar cuesta mucho más.
2. Abren la copia con `openDb` (que registra `fold` y enciende las claves
   foráneas).
3. Crean la app con `createApp(db, { config })` (fase 1, §10.1).
4. Al terminar el test, cierran la base (`db.$client.close()`) y borran la copia.

¿Por qué una app nueva en cada test, y no una para todos?

- **Sin estado compartido.** La app guarda en memoria el difusor del stream y el
  control de velocidad del simulador. Con una app por test, un test no hereda la
  aceleración ni los suscriptores del anterior. Hoy Python tiene que reemplazar
  `simulation.control` con `monkeypatch` para lograrlo.
- **Sin motor global.** Hoy `conftest.py` tiene que fijar `RUMBO_DATABASE_PATH`
  **antes** de importar la app, porque el engine se crea al importar. En Node la
  base entra por parámetro, así que no hay orden de imports que cuidar.
- **Config por test.** Un test con `cookieSecure: true` o `sessionHours: 2` arma su
  app con esa config, sin tocar variables de entorno ni objetos globales.
- **Archivos de test en paralelo.** vitest corre varios archivos a la vez. Como cada
  test tiene su propio archivo de base, no se pisan.

Una alternativa más rápida, si hiciera falta: `DatabaseSync.prototype.serialize()`
y `deserialize()` copian la base en memoria, pero existen desde Node 24.16.
**Verifica** la versión antes de usarlos. Con `copyFileSync` alcanza.

## 5. Los fixtures: `test` con `test.extend`

vitest tiene fixtures como los de pytest: `test.extend`. Cada fixture se crea solo si
el test lo pide, y puede limpiar al terminar. `test/helpers.ts` exporta un `test` ya
extendido, y los archivos de test lo importan en vez del de vitest:

```ts
import { expect } from "vitest";
import { test } from "./helpers.ts";

test("me returns the logged in user", async ({ client, login }) => {
  login();
  const res = await client.get("/api/auth/me");
  expect(res.status).toBe(200);
});
```

### 5.1 Lo de `conftest.py`

| Python (`conftest.py`) | TypeScript (`test/helpers.ts`) |
|---|---|
| `PASSWORD = "secreto123"` | `export const PASSWORD = "secreto123"` |
| `fresh_db` (automático) | el fixture `db` (§4): una copia por test, solo si el test la pide |
| `db` | `db: Db` |
| `client` | `client: Client` (§7), con la `app` del test |
| — | `config: Config`: `TEST_CONFIG`, que se cambia con `test.override` (§5.3) |
| — | `app: Hono`: `createApp(db, { config })` |
| — | `newClient: () => Client`, otro cliente contra la misma app, con su propia cookie (fixture; no confundir con la función `makeClient(app)` de §7) |
| `make_user(email, **kw)` | `makeUser: (email?: string, fields?: Partial<NewUser>) => User` |
| `login(email, **kw)` | `login: (email?: string, fields?: Partial<NewUser>) => User` |
| `on_duty(plate, cedula, base)` | `onDuty: (opts?: { plate?: string; cedula?: string; base?: string }) => { vehicle: Vehicle; driver: Driver }` |

Lo que cada uno hace, igual que hoy:

- **`makeUser`**: inserta un usuario con nombre `"Ana Torres"`, correo
  `"ana@rumbo.ec"` y la contraseña `PASSWORD`, salvo lo que diga `fields`. El rol por
  omisión es el de la tabla (`fleet_manager`). **No** pasa el correo a minúsculas,
  como hoy (informe A, §8.17). Es sincrónico: usa el hash precalculado (§6).
- **`login`**: llama a `makeUser` y deja al `client` con la sesión de ese usuario.
  No pasa por `POST /api/auth/login`: crea la sesión con `createSession` (§6) y
  pone la cookie en el tarro del cliente. Es más rápido, y no calcula ningún hash.
  Los tests del login prueban la ruta por su cuenta, en `auth.test.ts`.
- **`onDuty`**: un Hino «Serie 500 GH» de 2021, `heavy_truck`, `active`, con
  120 000 km, en `base`; el conductor Marco Pesántez, licencia E que vence el
  2030-01-01, en `base`; y su asignación desde `addDays(localToday(), -30)`.
  Por omisión: placa `ABC-1234`, cédula `0103456786`, base `Cuenca`.

`NewUser`, `User`, `Vehicle` y `Driver` son los tipos de Drizzle
(`typeof users.$inferInsert`, `typeof users.$inferSelect`…).

### 5.2 Los de cada archivo de test

En Python, varios archivos definen fixtures propios. Los que se usan en más de un
archivo pasan a `helpers.ts` como funciones; los demás se quedan en su archivo.

| Python | Dónde | TypeScript |
|---|---|---|
| `make_vehicle` (`test_assignments.py`) | `helpers.ts` | `makeVehicle(db: Db, fields?: Partial<NewVehicle>): Vehicle`. Por omisión: `ABC-1234`, Chevrolet NPR 2020, `light_truck`, Cuenca, 100 000 km, `active` |
| `make_driver` (`test_assignments.py`) | `helpers.ts` | `makeDriver(db: Db, fields?: Partial<NewDriver>): Driver`. Por omisión: Marco Pesántez, `0103456786`, licencia C, vence 2030-01-01, Cuenca, activo |
| `vehicle` (`test_roles.py`, `test_work_orders.py`, `test_work_order_states.py`) | cada archivo | `makeVehicle(db, {…})` con los valores de ese archivo |
| `mechanic` (`test_work_orders.py`) | su archivo | `makeUser("taller@rumbo.ec", { name: "Luis Quezada", role: "mechanic" })` |
| `manager`, `logged_in` | su archivo | `login(undefined, { role: "fleet_manager" })`, `login()` |
| `fleet` (`test_dashboard.py`) | su archivo | cuatro `makeVehicle` y un `makeDriver`, como hoy |
| `depart` (`test_telemetry.py`) | `helpers.ts`, en la fase 4 (área «GPS y En vivo») | `depart(client: Client, vehicleId: number, destination = "Guayaquil"): Promise<TestResponse>`; necesita la ruta `/api/telemetry/departures` |
| `KEY` | `helpers.ts` | `DEVICE_HEADERS = { "X-Device-Key": TEST_CONFIG.deviceKey }` |
| `MaintenanceRepository().insert_plan(…)` | `helpers.ts`, en la fase 4 (mantenimiento) | `createPlan(db: Db, vehicleId: number, plan: PlanFields): MaintenancePlan`, que llama al servicio del mantenimiento |
| `frozen_at` (fase 0) | `helpers.ts` | `atEcuador` y `atUtc` (§8) |
| `fresh_control` (`test_simulation_control.py`) | — | no hace falta: el control vive dentro de `createApp` |
| `simulator`, `InProcessApi` (`test_simulator.py`) | `helpers.ts`, en la fase 5 | `inProcessApi(app: Hono): Api`, el simulador hablando con la app sin red |
| `monkeypatch.setattr(settings, …)` | — | `test.override({ config: { …TEST_CONFIG, cookieSecure: true } })` (§5.3) |

### 5.3 Cambiar la config de un test

`config` es un fixture con valor `TEST_CONFIG`. Para un grupo de tests con otra
config:

```ts
describe("with secure cookies", () => {
  test.override({ config: { ...TEST_CONFIG, cookieSecure: true } });
  test("the session cookie is marked secure", async ({ client, login }) => { … });
});
```

En vitest 5, `test.override` reemplaza al viejo `test.scoped`. **Verifica** el
nombre en tu versión.

`TEST_CONFIG` sale de `loadConfig({})` más estos cambios: `databasePath` no se usa
(la base entra por `db`), `frontendDist` apunta a una carpeta que no existe (sin
SPA, salvo en los tests de la SPA, que arman una `dist` de juguete en `testDir`),
`devHost: "rumbo.localhost"` (para no depender del nombre de la carpeta) y
`passwordCost` bajo (§6).

## 6. La sesión: `src/auth.ts` y `/api/auth`

La sesión va aquí, y no con los módulos de la fase 4, porque todo lo demás la usa:
cada ruta de negocio pide sesión y rol, y los tests del seed (fase 3) inician
sesión con los usuarios demo. Los usuarios (`/api/users`) y los roles siguen en la
fase 4.

### 6.1 Lo que exporta `src/auth.ts`

```ts
export const SESSION_COOKIE = "rumbo_session";
export const FLEET_MANAGERS = ["admin", "fleet_manager"] as const;
export function hashPassword(password: string, cost: PasswordCost): Promise<string>;
export function verifyPassword(hash: string, password: string): Promise<boolean>;
export type Passwords = { hash: typeof hashPassword; verify: typeof verifyPassword };
export const FILLER_HASH: string;                         // §6.2, §8.3
export function createSession(db: Db, userId: number, config: Config): UserSession;
export const requireSession: MiddlewareHandler;           // deja el usuario en c.var.user
export function requireRole(...roles: Role[]): MiddlewareHandler;
```

`createApp` deja `db`, `config` y `passwords` en el contexto de Hono (`c.set`) con
un middleware propio, y los de sesión y rol y las rutas los leen de ahí. Así
`auth.ts` no guarda nada global que cambie. Esta fase agrega `passwords?` a
`AppOptions` (plan §6): por omisión `{ hash: hashPassword, verify: verifyPassword }`.
Las rutas siempre verifican y calculan hashes por `passwords`, nunca llamando a
`verifyPassword` directo: así un test puede pasar las suyas y contar llamadas.

### 6.2 Contraseñas

Hoy `conftest.py` cambia el hasher de argon2 por uno barato, porque con los valores
de producción cada hash tarda medio segundo. En Node se hace sin tocar nada global:

- El hash guarda sus parámetros en el texto: `scrypt$<N>$<r>$<p>$<sal>$<hash>`, con
  la sal y el hash en base64url. `verifyPassword` los lee de ahí y compara con
  `crypto.timingSafeEqual`. Así un usuario creado con costo bajo se verifica rápido,
  aunque la app tenga el costo de producción.
- El costo de producción por omisión (`Config.passwordCost`): `N = 2^15`, `r = 8`,
  `p = 1`, con `maxmem` de 64 MiB. **Verifica** que tarde entre 50 y 150 ms en el
  servidor; si no, ajústalo y anota el porqué.
- En los tests: `TEST_CONFIG.passwordCost` es `N = 2^10`, `r = 8`, `p = 1`. Lo usan
  las rutas que crean usuarios (`POST /api/users`, fase 4) en los tests.
- `makeUser` no calcula un hash por usuario: un fixture con `scope: "worker"`
  calcula una vez por proceso el hash de `PASSWORD` con el costo de los tests, y
  todos los usuarios lo comparten.
- **§8.3 del plan:** si el correo no existe, o el usuario está inactivo, el login
  igual llama a `passwords.verify`, contra un hash de relleno. Así el tiempo de
  respuesta no delata qué cuentas existen. El hash de relleno, `FILLER_HASH`, se
  calcula **una vez, al cargar `auth.ts`**, con `scryptSync` y el costo de
  producción: `createApp` es sincrónico y no puede esperar una promesa. Cuesta una
  vez lo mismo que un login.

### 6.3 Sesiones y middlewares

- **Token:** `randomBytes(32).toString("base64url")`, 43 caracteres. Se guarda en
  `sessions` con `created_at`, `last_seen_at` y `expires_at`.
- **Cookie** `rumbo_session`: `HttpOnly; Path=/; SameSite=Lax`, más `Secure` si
  `config.cookieSecure`. Sin `Max-Age` ni `Expires`: dura lo que el navegador, y el
  vencimiento lo lleva el servidor. Hono escribe `Lax` con mayúscula; hoy sale
  `lax`. Los navegadores los tratan igual.
- **Sesión deslizante.** `requireSession` busca el token. Si existe, no venció
  (`expires_at > ahora`) y el usuario está activo, pone `last_seen_at = ahora` y
  `expires_at = ahora + config.sessionHours`, y deja el usuario en `c.var.user`. Si
  no, 401 `"Sesión no válida o expirada"`.
- **`requireRole(...roles)`** va después de `requireSession`. Si el rol no está,
  403 `"No tiene permiso para esta acción"`.
- «Ahora» sale de `utcNow()`, nunca de SQLite (fase 1, §5).

### 6.4 Las rutas (3)

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `POST /api/auth/login` | público | `email` con `trim()` y en minúsculas antes de buscar. Correo que no existe, usuario inactivo y contraseña mala dan el mismo 401, `"Correo o contraseña incorrectos"`. Si entra: borra las sesiones vencidas de todos (§8.5), crea una sesión nueva sin cerrar las anteriores, pone la cookie y responde el usuario |
| `POST /api/auth/logout` | público | Borra la sesión del token, si hay. Borra la cookie con **los mismos** atributos con que se creó (§8.26). 204 siempre, con o sin cookie |
| `GET /api/auth/me` | con sesión | El usuario de la sesión, con la forma de hoy (informe A, §2) |

El cuerpo del login se valida con `validate()` de la fase 1. Ignora los campos de
más, como hoy.

### 6.5 Tests: `test/auth.test.ts`

Los 10 tests de `test_auth.py`, con el mismo nombre (§10), más los de la fase 0 para
la sesión. Uno cambia: `test_password_is_not_stored_in_plain_text` mira el prefijo
`scrypt$` en vez de `$argon2`, y que el hash no contenga la contraseña.

Tests nuevos:

- §8.3: un login con un correo que no existe llama a `verify` una vez, con
  `FILLER_HASH`. El test arma la app con
  `passwords: { hash: hashPassword, verify: contador }`, donde `contador` anota la
  llamada y llama a `verifyPassword`. No uses `vi.spyOn` sobre `node:crypto`: en ESM
  no se puede espiar así. Tampoco midas tiempos.
- §8.5: un login borra las sesiones vencidas, de cualquier usuario, y no toca las
  vivas.
- §8.26: el `Set-Cookie` del logout lleva `HttpOnly`, `Path=/`, `SameSite=Lax` y,
  con `cookieSecure: true` (`test.override`, §5.3), `Secure`. Los mismos atributos
  que el del login.
- Los huecos del informe A (§6): el texto `"Sesión no válida o expirada"`; la sesión
  que vence justo en `expires_at == ahora` (401); un `sessionHours` distinto de 8;
  que cada login crea una sesión sin cerrar las anteriores; logout sin cookie y con
  un token desconocido (204); la cookie sin `Max-Age` ni `Expires`; un usuario
  inactivo con sesión viva recibe 401.
- La sesión que vence se prueba moviendo el reloj (§8), no editando filas.
- Un 422 en español: `POST /api/auth/login` con `{}` da `loc: ["body", "email"]` y
  `msg: "Falta el campo email"`.

## 7. El cliente: `app.request()` con un tarro de cookies

```ts
export interface TestResponse<T = any> {
  status: number;
  headers: Headers;
  body: T;          // el JSON ya leído, o null si no es JSON o no hay cuerpo
  text: string;
}
export interface RequestOptions {
  json?: unknown;                     // pone Content-Type: application/json
  body?: string;                      // cuerpo crudo, para probar JSON roto
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | null | undefined>;
}
export interface Client {
  request(method: string, path: string, opts?: RequestOptions): Promise<TestResponse>;
  get(path: string, opts?: RequestOptions): Promise<TestResponse>;
  post(path: string, json?: unknown, opts?: RequestOptions): Promise<TestResponse>;
  put(path: string, json?: unknown, opts?: RequestOptions): Promise<TestResponse>;
  patch(path: string, json?: unknown, opts?: RequestOptions): Promise<TestResponse>;
  delete(path: string, opts?: RequestOptions): Promise<TestResponse>;
  raw(method: string, path: string, opts?: RequestOptions): Promise<Response>;
  cookies: Map<string, string>;
}
export function makeClient(app: Hono, baseUrl?: string): Client;
```

- Llama a `app.request(url, init)`. No abre puertos ni usa la red.
- **La URL base es `http://testserver`**, como `TestClient`. Con una ruta relativa,
  Hono arma `http://localhost/…` (probado). Hoy no redirige, porque esa petición no
  trae cabecera `Host` (fase 1, §10.4), pero con la base explícita nadie depende de
  ese detalle. Los tests de la redirección pasan una URL absoluta y una cabecera
  `Host` propia; `app.request` las respeta (probado).
- **El cuerpo ya leído.** `body` y `text` se leen antes de devolver, para que el
  test escriba `res.body.detail` y no `(await res.json()).detail`. Un 204 da
  `body: null` y `text: ""`.
- **`query`** sigue la regla del frontend (`api/client.ts`): se omiten `undefined`,
  `null` y `""`; los booleanos van como `"true"` y `"false"`.
- **El tarro.** Después de cada respuesta, lee `res.headers.getSetCookie()`. Por
  cada cookie toma `nombre=valor`. Si trae `Max-Age=0`, un `Expires` pasado o un
  valor vacío, la borra; si no, la guarda. En cada petición manda
  `Cookie: a=1; b=2`. No mira `Path` ni `Domain`: todas las cookies de la app van en
  `/`.
- **`raw`** devuelve la respuesta sin leer el cuerpo. Es para el stream SSE:

  ```ts
  export function readEvents(res: Response, count: number, timeoutMs?: number): Promise<string[]>;
  ```

  lee del `res.body` hasta juntar `count` bloques separados por una línea en blanco
  (o hasta el tiempo límite, 1 s por omisión) y después cancela el lector. Así un
  test lee `retry: 3000` y los primeros eventos, y corta. **Verifica** que cancelar
  el lector cierre el stream de Hono y quite al suscriptor (la fase 4 lo prueba, en
  «En vivo»).

## 8. Congelar la hora

La decisión 16 pide un test entre las 19:00 y las 24:00 de Ecuador por cada cálculo
con fechas, porque a esa hora en UTC ya es el día siguiente. En los tests:

```ts
export function atEcuador(local: string): void;  // "2026-02-28T21:30" → 2026-03-01T02:30:00Z
export function atUtc(iso: string): void;
```

- Las dos llaman a `vi.setSystemTime(…)`. Sin relojes falsos activos, vitest solo
  reemplaza `Date`, que es justo lo que usan `utcNow()` y `localToday()`. Los
  `setTimeout` siguen reales, así que `scrypt` y el stream funcionan.
- `test/each.ts` registra `afterEach(() => vi.useRealTimers())`, que devuelve el
  reloj real. Ningún test deja la hora congelada al siguiente.
- La sesión también se prueba moviendo el reloj, no editando filas: `atUtc(t0)`,
  `login()`, `atUtc(t0 + 8 h)`, y la sesión ya venció.
- Solo los tests del latido del stream (15 s) necesitan relojes falsos de verdad:
  `vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] })`. Esos tests
  no usan `scrypt`.
- Hora de la frontera por convención: **21:30 de Ecuador**, que son las 02:30 UTC
  del día siguiente. Elige un día que además cruce de mes (`2026-02-28T21:30`), así
  el mismo test vigila fin de mes.

`TZ` no se toca. Si el código respeta la decisión 16, la zona de la máquina no
importa. `harness.test.ts` lo comprueba corriendo una vez con `TZ=UTC` y otra con
`TZ=Pacific/Kiritimati` (UTC+14): ver la compuerta.

## 9. De dónde sale cada archivo de test

Los 19 archivos de `backend/tests/`, con los tests que les agregó la fase 0. El nombre
en TypeScript es el de Python sin `test_`, en `kebab-case`.

| Python | TypeScript | Fase | Informe | Nota |
|---|---|---|---|---|
| `test_auth.py` | `auth.test.ts` | 2 | A | §6.5 |
| `test_users.py` | `users.test.ts` | 4 | A | |
| `test_roles.py` | `roles.test.ts` | 4 | A, B y C | crece con cada área: `/me` con los usuarios, vehículos, mantenimiento |
| `test_vehicles.py` | `vehicles.test.ts` | 4 | B | con el odómetro de la fase 0 |
| `test_drivers.py` | `drivers.test.ts` | 4 | B | |
| `test_cedula.py` | `cedula.test.ts` | 3 | B | el seed usa el dígito verificador |
| `test_assignments.py` | `assignments.test.ts` | 4 | B | |
| `test_dashboard.py` | `dashboard.test.ts` | 4 | B | va después del mantenimiento: las alertas usan su estado |
| `test_maintenance.py` | `maintenance.test.ts` | 3 y 4 | C | `addMonths` en la fase 3 (el seed lo usa); el resto en la 4 |
| `test_work_orders.py` | `work-orders.test.ts` | 4 | C | |
| `test_work_order_states.py` | `work-order-states.test.ts` | 4 | C | |
| `test_trips.py` | `trips.test.ts` | 4 | D | |
| `test_roads.py` | `roads.test.ts` | 3 | D | el seed usa las carreteras |
| `test_cargo.py` | `cargo.test.ts` | 3 | D | la semilla `3` de Python no sirve en Node (decisión 15): el test le pasa a `pickCargo` un azar fijo |
| `test_eta.py` | `eta.test.ts` | 4 | D | usa azar: con semilla fija, para que un fallo se repita |
| `test_telemetry.py` | `telemetry.test.ts` | 4 | D | |
| `test_live.py` | `live.test.ts` | 4 | D | el texto SSE exacto cambia: `{"id":7}`, sin espacio (plan §5) |
| `test_simulation_control.py` | `simulation-control.test.ts` | 4 y 5 | D | el caso de `requested_speed` es del simulador: fase 5 |
| `test_simulator.py` | `simulator.test.ts` | 5 | D | con `inProcessApi` |

Y los que no vienen de Python:

| Archivo | Fase | Qué prueba |
|---|---|---|
| `clock.test.ts`, `money.test.ts`, `round.test.ts`, `random.test.ts`, `search.test.ts` | 1 | las funciones de la fase 1 |
| `harness.test.ts` | 2 | el andamio (§11) |
| `app.test.ts` | 2 | health, 500, 404 de `/api`, el 422 (con una app de juguete), la redirección de `localhost` y la SPA |
| `seed.test.ts` | 3 | las reglas de los datos demo |

Los tests `xfail` de la fase 0 se portan como tests normales: en Node tienen que
pasar.

## 10. Cómo se llaman los tests

- En inglés, y se leen como una frase, como hoy.
- **El mismo texto que en Python**, sin `test_` y con espacios:
  `test_plate_must_be_unique` → `test("plate must be unique", …)`. Así
  `grep -rn "plate must be unique"` encuentra los dos, y se puede comprobar que no
  falta ninguno.
- Los parametrizados pasan a `test.each`, con el valor en el nombre:
  `test.each(["AB-1234", "ABC1234"])("rejects badly formatted plates: %s", …)`.
- Un test nuevo que fija una corrección de §8 dice la regla nueva, no el error:
  `"a mechanic cannot edit vehicles"`.
- Un test de la frontera lo dice en el nombre:
  `"the plan status counts days in Ecuador after 19:00"`.
- `describe` solo cuando agrupa una config distinta (`test.override`) o una ruta con
  muchos casos. No anides más de un nivel.

## 11. `harness.test.ts`

Prueba el andamio antes de que lo use nadie:

- Dos tests seguidos que insertan el mismo usuario no chocan: cada uno tiene su
  base.
- La plantilla tiene las 12 tablas y la tabla de migraciones de Drizzle.
- Una base de test tiene `foreign_keys` encendido y la función `fold`.
- `login()` deja una cookie `rumbo_session` en el tarro, y el tarro la manda en la
  petición siguiente (una ruta de juguete que devuelve la cabecera `Cookie`).
- Una respuesta con `Max-Age=0` borra la cookie del tarro.
- `atEcuador("2026-02-28T21:30")` hace que `localToday()` sea `"2026-02-28"` y
  `utcNow().toISOString()` sea `"2026-03-01T02:30:00.000Z"`; el test siguiente ya
  ve la hora real.
- `makeUser` con el hash precalculado y `verifyPassword(hash, PASSWORD)` da `true`.
- Al terminar la corrida, `testDir` ya no existe (lo comprueba la compuerta, no un
  test).

## 12. Commits

- «Agrega el banco de pruebas de server: plantilla migrada y una base por test».
- «Agrega los ayudantes de los tests: cliente con cookies, usuarios y sesiones».
  Incluye las contraseñas y `createSession` de §6, que `login` necesita.
- «Agrega tests de los errores, la redirección y la SPA».
- «Porta la sesión a Node: login, logout y me»: el resto de §6, con
  `auth.test.ts`. El cuerpo nombra las correcciones §8.3, §8.5 y §8.26.

## Compuerta 2

- [ ] `npm --prefix server test` pasa entero: los tests de la fase 1,
      `harness.test.ts`, `app.test.ts` y `auth.test.ts`.
- [ ] `npm --prefix server run lint` no da errores.
- [ ] Los 10 tests de `test_auth.py` tienen su test con el mismo nombre en
      `auth.test.ts` (compruébalo con `grep` de cada nombre), y hay un test por cada
      corrección de la sesión: §8.3, §8.5 y §8.26.
- [ ] `TZ=UTC npm --prefix server test` y `TZ=Pacific/Kiritimati npm --prefix
      server test` también pasan.
- [ ] Después de la corrida no queda ningún `rumbo-tests-*` en el directorio
      temporal (`ls "${TMPDIR:-/tmp}" | grep rumbo-tests` no muestra nada).
- [ ] La plantilla se construye **una** vez por corrida: con un `console.count` de
      prueba en `buildTemplate`, sale `1` aunque haya varios archivos de test.
- [ ] Ningún archivo de `test/` lee `process.env` ni importa `server.ts`.
- [ ] `helpers.ts` exporta `test`, `PASSWORD`, `TEST_CONFIG`, `DEVICE_HEADERS`,
      `makeClient`, `makeVehicle`, `makeDriver`, `atEcuador`, `atUtc` y
      `readEvents`, y el `test` trae los fixtures `db`, `config`, `app`, `client`,
      `newClient`, `makeUser`, `login` y `onDuty`, con las firmas de §5.
- [ ] `make dev` y `make test` siguen como antes: `backend/app` y `frontend` no
      cambiaron (`git diff $(git merge-base main HEAD) -- backend/app frontend` está vacío).
