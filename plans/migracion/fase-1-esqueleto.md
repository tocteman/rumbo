# Fase 1: el esqueleto de `server/`

Al terminar, `server/` arranca, migra su base y responde a `/api/health`. Todavía no
tiene ninguna ruta de negocio, pero ya tiene todo lo que las fases siguientes dan
por hecho: la config, el reloj, el dinero, el redondeo, el azar con semilla, el
esquema, la búsqueda sin tildes (`fold`), la forma de los errores, la redirección de
`localhost` y el lint. El backend en Python sigue siendo el que usa `make dev`.

Donde este documento dice **verifica**, la afirmación salió de la documentación o de
una prueba con una versión concreta, y puede haber cambiado. Compruébala con la
versión que instales y, si no calza, anota en el commit qué hiciste.

## 1. Versiones

- **Node 24 como mínimo.** Agrega `.node-version` en la raíz con `24`. Lo leen fnm,
  nvm (con `--use-on-cd`), mise y las acciones de GitHub. En `server/package.json`,
  pon `"engines": { "node": ">=24" }`. En el `README.md` de la raíz, reemplaza la
  línea de requisitos de Node, diga lo que diga, por: «Node.js 24 o superior».
  Antes de nada, **verifica** cuál es la 24.x vigente y que en ella funciona lo que
  usa el plan (plan §9, «Qué Node 24»).
- **`node:sqlite`.** En algunas versiones imprime una advertencia de «experimental»
  al cargarse. Una advertencia no es un error (plan §9). **Verifica** qué hace la
  versión que instales y anótalo en el README de `server/` si molesta.
- **Drizzle 1.0, con la versión fija.** El driver `drizzle-orm/node-sqlite` está en
  la 1.0, que todavía se publica como *release candidate*. No uses la etiqueta
  `@rc`: instala la versión probada,
  `npm i --save-exact drizzle-orm@1.0.0-rc.6`, y `drizzle-kit` con
  `npm i -D --save-exact drizzle-kit@<versión>`, donde `<versión>` es la que se
  publicó junto a esa rc (**verifica** con `npm view drizzle-kit time` y las notas
  de versión de Drizzle). Si ya hay una 1.0 más nueva, actualizar es un commit
  aparte, después de esta fase.
- Las demás, en su última versión estable: `hono`, `@hono/node-server`, `zod`
  (la 4), y de desarrollo `vitest`, `typescript` y `@types/node`. No hace falta
  `@hono/zod-validator`: el validador de §10.3 es propio y corto.
- **`oxlint`**, de desarrollo, con la misma versión que tiene `frontend/`. El lint de
  `server/` es como el del frontend: TypeScript sin emitir y `oxlint`.

Antes de escribir código, lee la página de Drizzle para `node:sqlite`
(<https://orm.drizzle.team/docs/connect-node-sqlite>) y la de `node:sqlite` de Node 24
(<https://nodejs.org/docs/latest-v24.x/api/sqlite.html>). Las dos cambian rápido.

## 2. `server/package.json`

```json
{
  "name": "rumbo-server",
  "private": true,
  "type": "module",
  "engines": { "node": ">=24" },
  "scripts": {
    "dev": "node --watch src/server.ts",
    "start": "node src/server.ts",
    "migrate": "node src/db/migrate.ts",
    "db:generate": "drizzle-kit generate",
    "test": "vitest run",
    "lint": "tsc --noEmit && oxlint"
  }
}
```

Más adelante se agregan `seed` (fase 3) y `simulate` (fase 5). El `setup` de la raíz
todavía no instala `server/`: lo hace la fase 6. Mientras tanto,
`npm ci --prefix server`.

## 3. `server/tsconfig.json`

Node quita los tipos al cargar los `.ts`; TypeScript solo revisa. Por eso:

```json
{
  "compilerOptions": {
    "target": "esnext",
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "types": ["node"]
  },
  "include": ["src", "test", "scripts", "drizzle.config.ts", "vitest.config.ts"]
}
```

`erasableSyntaxOnly` hace que TypeScript rechace lo que Node no sabe quitar (`enum`,
`namespace`, parámetros-propiedad). Para listas cerradas, usa arreglos `as const`:

```ts
export const VEHICLE_TYPES = ["heavy_truck", "light_truck", "van", "pickup"] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];
```

## 4. `src/config.ts`

Las mismas variables que `backend/app/config.py`, con el prefijo `RUMBO_`
(informe A, «Variables de entorno»):

| Variable | Por omisión | Para qué |
|---|---|---|
| `RUMBO_DATABASE_PATH` | `server/rumbo.db` | La base |
| `RUMBO_SESSION_HOURS` | `8` | Duración de la sesión desde la última consulta |
| `RUMBO_COOKIE_SECURE` | `false` | Cookie solo por HTTPS (en producción, `true`) |
| `RUMBO_DEV_HOST` | `<carpeta del repo>.localhost` | Destino de la redirección de `localhost` |
| `RUMBO_FRONTEND_DIST` | `frontend/dist` | El build que sirve producción, si existe |
| `RUMBO_DEVICE_KEY` | `rumbo-dev-gps` | Clave del GPS |
| `RUMBO_API_PORT` | `8000` | Puerto. Hoy se pasa a uvicorn con `--port`; en Node lo lee la config |

`RUMBO_WEB_PORT` es de Vite: la config del servidor no la lee.

- **Una función pura.** `loadConfig(env: Record<string, string | undefined>): Config`
  recibe las variables y devuelve un objeto con nombres en `camelCase`
  (`databasePath`, `sessionHours`, `cookieSecure`, `devHost`, `frontendDist`,
  `deviceKey`, `apiPort`). No lee `process.env` por su cuenta. Así los tests arman
  la config que quieran sin tocar el entorno.
- **`.env`.** `server.ts` lee `server/.env` si existe, con `util.parseEnv()` sobre
  el texto del archivo, y llama a `loadConfig({ ...delArchivo, ...process.env })`:
  las variables del entorno ganan, como hoy. Así no depende de lo que haga
  `process.loadEnvFile()` con las variables que ya existen.
- **Booleanos de entorno.** `RUMBO_COOKIE_SECURE` acepta lo mismo que hoy acepta
  pydantic: `true/false/1/0/yes/no/on/off`, sin distinguir mayúsculas. (§8.12 del
  plan habla de los cuerpos de la API, no del entorno.)
- **Validación.** Con zod. Si algo no calza, el proceso termina al arrancar con un
  mensaje que dice qué variable está mal.
- **Rutas relativas.** `RUMBO_DATABASE_PATH` y `RUMBO_FRONTEND_DIST` son relativas a
  la **raíz del repo** (por omisión, `server/rumbo.db` y `frontend/dist`). Se
  resuelven desde donde está `config.ts`
  (`path.resolve(import.meta.dirname, "../..", valor)`), nunca desde la carpeta
  donde se corre el comando. Una ruta absoluta queda como está. Hoy se resuelven
  desde `backend/`, porque `make` y systemd corren ahí (informe A, §8.13).
- **Un campo sin variable de entorno:** `passwordCost`, el costo de `scrypt`
  (`{ N, r, p }`). Su valor por omisión lo fija la fase 2, que escribe
  `hashPassword` (fase 2, §6). Existe para que los tests lo bajen, como hoy
  `conftest.py` baja el de argon2.

La base de desarrollo pasa de `backend/rumbo.db` a `server/rumbo.db`. El `*.db` del
`.gitignore` ya la cubre.

## 5. `src/clock.ts`

```ts
export const LOCAL_TZ = "America/Guayaquil";
export function utcNow(): Date;
export function localToday(): string;               // "YYYY-MM-DD" en hora de Ecuador
export function toLocalDate(at: Date): string;      // la fecha de Ecuador de un instante
export function addDays(day: string, n: number): string;    // aritmética de calendario
export function daysBetween(from: string, to: string): number;
```

- `localToday()` es `toLocalDate(utcNow())`. `toLocalDate` usa
  `Intl.DateTimeFormat("en-CA", { timeZone: LOCAL_TZ })`, que da `YYYY-MM-DD`.
- `addDays` y `daysBetween` trabajan con fechas sin hora. Por dentro usan
  `Date.UTC(año, mes - 1, día)` y nunca la zona de la máquina.
- **Regla (decisión 16):** nada en `server/` saca «hoy» de otro lado, ni usa
  `getDate()`, `getHours()`, `toLocaleDateString()` sin zona o `new Date("YYYY-MM-DD")`.
  Tampoco usa las funciones de tiempo de SQLite (`CURRENT_TIMESTAMP`, `date('now')`):
  la hora siempre sale de `utcNow()`, para que los tests puedan congelarla.
- `utcNow()` es `new Date()`. Los tests la controlan con `vi.setSystemTime`
  (fase 2, §8).

Tests en `server/test/clock.test.ts`: a las 23:30 de Ecuador (04:30 UTC del día
siguiente) `localToday()` es todavía hoy; a las 00:30 de Ecuador ya es mañana;
`addDays` cruza fin de mes y de año; `daysBetween` da negativo si `to` es anterior.

## 6. `src/money.ts`, `src/round.ts` y `src/random.ts`

### 6.1 Dinero (plan §4.14, §5 y §8.15)

```ts
export function toCents(value: unknown): number | null;   // lanza MoneyError
export function fromCents(cents: number): string;          // 1250 → "12.50"
export class MoneyError extends Error {}
```

- `toCents` lee el **texto** directamente, sin pasar por un número con decimales:
  separa la parte entera y la decimal y las suma como enteros.
- Acepta número o texto, con espacios a los lados. `""`, `null` y `undefined`
  devuelven `null` (vacío). Un número se convierte con `String(value)` antes.
- Acepta: `"12"`, `"12.5"`, `"12.50"`, `"0"`, `12.5`. Rechaza con `MoneyError`:
  más de dos decimales (`"2.675"`), negativos, notación científica (`"1E+3"`),
  `"nan"`, `"inf"`, texto que no es número, y lo que pase de
  `Number.MAX_SAFE_INTEGER` céntimos.
- ¿`".5"` y `"5."`? Hoy Python los acepta (`float(".5")`). Acéptalos y pon un test.
- `MoneyError` no lleva mensaje para el usuario: cada ruta lo traduce al suyo
  (`"Kilometraje o costo inválido"` en el mantenimiento, el de zod en las órdenes).
- `fromCents` formatea con enteros (`Math.trunc(c / 100)` y `c % 100` con dos
  dígitos), sin `toFixed` sobre un decimal.

### 6.2 Redondeo como Python (plan §9)

```ts
export function roundHalfEven(x: number, decimals = 0): number;
```

Python redondea el valor **exacto** del número binario y, en un empate exacto, va al
par. `Math.round(x * 10 ** d) / 10 ** d` falla en los dos sentidos. Una forma que
funciona: `x.toFixed(d)` ya redondea el valor exacto, y solo se equivoca en los
empates exactos, donde va hacia arriba. Detecta el empate con más dígitos exactos
(`x.toFixed(d + 25)` termina en `5` seguido solo de ceros) y corrige al par.

Con `decimals` negativo (el seed usa `round(km, -1)`), redondea a decenas,
centenas…: divide por `10 ** -decimals` (un número exacto cuando `x` es entero),
redondea a 0 decimales con la misma regla y multiplica de vuelta.

Tests (cada valor sale de `python3 -c "print(round(…))"`):

| Llamada | Python |
|---|---|
| `roundHalfEven(40.5)` | `40` |
| `roundHalfEven(41.5)` | `42` |
| `roundHalfEven(2.5)` | `2` |
| `roundHalfEven(0.25, 1)` | `0.2` |
| `roundHalfEven(0.35, 1)` | `0.3` |
| `roundHalfEven(195.25, 1)` | `195.2` |
| `roundHalfEven(2.675, 2)` | `2.67` |
| `roundHalfEven(1.005, 2)` | `1.0` |
| `roundHalfEven(0.125, 2)` | `0.12` |
| `roundHalfEven(125, -1)` | `120` |
| `roundHalfEven(135, -1)` | `140` |
| `roundHalfEven(5, -1)` | `0` |
| `roundHalfEven(123456, -1)` | `123460` |

Se usa donde Python usa `round()`: velocidades, `km_done`, peso de la carga,
duraciones, km de los puntos (informe D, §8.11) y el kilometraje del seed. Nunca
para dinero.

### 6.3 Azar con semilla

El seed (fase 3), la carga de los viajes (fase 4) y el simulador (fase 5) necesitan
números al azar que se repitan con la misma semilla. `Math.random()` no acepta
semilla, así que va un generador propio, sin dependencias: **mulberry32**. Guarda
32 bits de estado, es rápido y cabe en diez líneas. Su período (unos 4.000 millones
de números) sobra: el seed consume unas pocas decenas de miles.

```ts
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // [0, 1)
  };
}
```

Encima, un objeto con los nombres de Python, para que el port se lea igual:

```ts
export type Rng = {
  random(): number;                                  // [0, 1)
  uniform(a: number, b: number): number;            // a + (b - a) * random()
  randint(a: number, b: number): number;            // entero en [a, b], ambos incluidos
  randrange(a: number, b: number): number;          // entero en [a, b)
  choice<T>(items: readonly T[]): T;
  choices<T>(items: readonly T[], weights: readonly number[]): T; // uno, con pesos
  sample<T>(items: readonly T[], k: number): T[];   // k distintos, sin repetir
};
export function createRng(seed: number): Rng;
```

- `randint` y `randrange` usan `Math.floor(random() * n)`. No hace falta el rechazo
  de CPython: el sesgo con `n` chicos es despreciable.
- `choices` suma los pesos, saca `random() * total` y toma el primer acumulado mayor.
- `sample` copia la lista y hace un Fisher–Yates parcial de `k` pasos.
- Donde no hace falta repetir (la carga de un viaje creado por la API), se usa
  `createRng(Date.now())`.

Tests en `server/test/random.test.ts`: la misma semilla da la misma secuencia;
`randint(1, 6)` cae siempre en `[1, 6]` y sale cada valor; `sample` no repite;
`choices` con peso 0 nunca elige ese elemento.

## 7. `src/db/schema.ts`

Las 12 tablas de `backend/app/models/`, una por una (el informe E, §2, las tiene
tabla por tabla), con estas reglas (plan §4):

- La propiedad de TypeScript se llama igual que la columna, en `snake_case`.
- Mismas restricciones: `NOT NULL`, `UNIQUE`, claves foráneas con su `ON DELETE`
  (`CASCADE` y `SET NULL` donde Python los tiene, ninguna acción en el resto), y
  los índices con **los mismos nombres** (`ix_<tabla>_<columna>` y el compuesto
  `ix_trip_positions_trip_id_recorded_at`).
- `integer("id").primaryKey()` sin `autoIncrement`, como hoy.
- Mismos valores por omisión. Los de la base (`users.role` `'fleet_manager'`,
  `trips.client` y `cargo` `''`, `trips.weight_kg` `0`) van con `.default()`. Los
  que en Python son de la aplicación (`default=`), con `$defaultFn`.
- **Fecha-hora:** un tipo propio, `utcDateTime`, con `customType`. Guarda
  `date.toISOString()` (`2026-12-02T15:04:05.123Z`) y devuelve `Date`. Si recibe un
  `Date` inválido, lanza un error. Ese texto ordena bien, así que las comparaciones
  en SQL (`recorded_at >= ?`) funcionan.
- **Fecha:** `text`, `YYYY-MM-DD`.
- **Dinero:** `integer`, columnas `cost_cents`, `labor_cents` y `parts_cents`.
- **Booleanos:** `integer({ mode: "boolean" })`.
- **Listas cerradas:** `text({ enum: VEHICLE_TYPES })`.

## 8. `src/db/index.ts` y `src/db/migrate.ts`

```ts
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";

export function openDb(path: string) {
  const sqlite = new DatabaseSync(path);
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.function("fold", { deterministic: true }, fold);   // §8.1
  return drizzle({ client: sqlite });
}
export type Db = ReturnType<typeof openDb>;
```

- **Drizzle 1.0 no recibe `schema`** en `drizzle()` (plan, decisión 4): sus opciones
  son `client`, `relations`, `logger`, `jit` y `paramsInErrors`. Las consultas se
  escriben con las tablas importadas de `schema.ts`. Si alguna área quiere
  `db.query…`, se le pasan `relations` definidas con `defineRelations`.
- `db.$client` es el `DatabaseSync`. Los tests lo cierran con `db.$client.close()`.
- `foreign_keys = ON` como hoy (`backend/app/db.py`). En Node 24 ya viene encendido
  por omisión (`enableForeignKeyConstraints: true`), pero el `PRAGMA` explícito
  deja la intención escrita. No cambies `journal_mode` ni otros pragmas.
- **Sincrónico.** `node:sqlite` es sincrónico, y con este driver `.all()`, `.get()`
  y `.run()` devuelven el resultado directamente, sin promesa (probado). Úsalos en
  todo `server/`. Las transacciones son `db.transaction((tx) => { … })` con una
  función **no** `async`: Drizzle lo exige en los drivers sincrónicos.
- `migrate.ts` exporta `migrateDb(db: Db): number`, que llama a `migrate(db,
  { migrationsFolder })` de `drizzle-orm/node-sqlite/migrator` (existe en
  `1.0.0-rc.6` y es sincrónico) y devuelve cuántas migraciones aplicó: cuenta las
  filas de la tabla donde Drizzle las anota antes y después (**verifica** su
  nombre; suele ser `__drizzle_migrations`). `server.ts` y el programa imprimen
  `==> Migraciones aplicadas: N`; los tests no imprimen nada. `migrationsFolder` se resuelve desde
  `import.meta.dirname`, no desde la carpeta de trabajo. Corrido como programa
  (`node src/db/migrate.ts [ruta]`), migra la base de la ruta que recibe o la de
  `RUMBO_DATABASE_PATH`. `server.ts` y los tests (fase 2) usan `migrateDb`.
  `drizzle-kit` sigue en `devDependencies`: producción no lo necesita.

### 8.1 Búsqueda sin mayúsculas ni tildes (plan §8.14)

En `src/db/search.ts`:

```ts
export function fold(text: string | null): string | null;  // quita tildes, pasa a minúsculas
export function containsPattern(q: string): string;         // "%" + escapado + "%"
```

- `fold`: `text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()`. `null`
  devuelve `null`. También convierte `ñ` en `n`: «pena» encuentra a «Peña». Está
  aceptado (plan §8.14); fíjalo en un test para que nadie lo cambie sin decidirlo.
- `containsPattern` aplica `fold` a la búsqueda y escapa `%`, `_` y `!` poniendo
  `!` delante de cada uno.
- Las consultas buscan así: `` sql`fold(${col}) LIKE ${containsPattern(q)} ESCAPE '!'` ``.
  El escape es `!` y no `\`: dentro de una plantilla de JavaScript, `'\'` se
  convierte en `''` y la consulta se rompe.
  Siempre con parámetros, nunca pegando texto en el SQL (§8.1 del plan).
- La función se registra con `DatabaseSync.prototype.function(name, options, fn)`
  (en Node desde la 22.13 y la 23.5; probado en la 22). Hay que registrarla en
  **cada** conexión: por eso va en `openDb`, que es la única forma de abrir la base.
  `drizzle-kit` no la necesita.

Tests en `server/test/search.test.ts`: «Pesántez» calza con `pesantez`, `PESÁ` y
`sánt`; «Peña» calza con `pena`; `%`, `_` y `!` buscan esos caracteres y no todo; `null`
no revienta.

## 9. La primera migración

```sh
cd server && npx drizzle-kit generate --name inicial
```

`drizzle.config.ts`: `dialect: "sqlite"`, `schema: "./src/db/schema.ts"`,
`out: "./drizzle"` y `dbCredentials.url` desde la config. Lee el `.sql` generado
entero antes de cometerlo.

### Comparar con el esquema de Python

Escribe `server/scripts/compare-schema.ts`: abre dos bases y compara, tabla por tabla,
lo que dicen `PRAGMA table_info`, `index_list`, `index_info` y `foreign_key_list`.
Córrelo entre una base migrada por Alembic y una migrada por Drizzle:

```sh
tmp=$(mktemp -d)
(cd backend && RUMBO_DATABASE_PATH="$tmp/py.db" uv run alembic upgrade head)
node server/src/db/migrate.ts "$tmp/node.db"
node server/scripts/compare-schema.ts "$tmp/py.db" "$tmp/node.db"
```

Diferencias que el script conoce y marca como esperadas:

- dinero en céntimos: nombre y tipo de esas tres columnas;
- fecha-hora (`DATETIME`) y fecha (`DATE`) como `text`;
- booleanos (`BOOLEAN`) como `integer`;
- `VARCHAR(n)` como `text` (SQLite no hace cumplir el largo; lo valida zod);
- índices automáticos de SQLite (`sqlite_autoindex_*`): se comparan por columnas y
  si son únicos, no por nombre. **Verifica** cómo los nombra cada lado.

Todo lo demás es un error del esquema.

## 10. `src/errors.ts`, `src/app.ts` y `src/server.ts`

### 10.1 `createApp`

La firma es la de §6 del plan: `createApp(db, options?)`, con
`{ config?, broadcaster?, simulation?, heartbeatMs?, passwords? }`. En esta fase
`AppOptions` solo tiene `config`, porque lo demás todavía no existe. La fase 2
agrega `passwords` al escribir `auth.ts`, y la fase 4 agrega `broadcaster`,
`simulation` y `heartbeatMs` cuando escribe esas clases (en las áreas Viajes y
«GPS y En vivo»), sin cambiar la firma.

- Devuelve la app **sin** escuchar puertos. Los tests la usan con `app.request()`, y
  `server.ts` la sirve.
- **Todo lo que vive en memoria se crea aquí dentro** si no viene en `options`, nunca
  al importar un módulo. Así dos apps no comparten nada. Hoy los tests de Python
  tienen que reemplazar `simulation.control` con `monkeypatch` por eso mismo.
- Decide al crearse si sirve la SPA (§10.6), mirando si existe
  `config.frontendDist`.

### 10.2 Errores

`app.onError` y `app.notFound`:

- `HTTPException` de Hono → `{"detail": mensaje}` con su código. Para los errores
  propios, un ayudante `fail(status, mensaje): never` que lanza la excepción.
- Cualquier otro error → 500 con `{"detail": "Error interno"}` (plan §5), y el error
  completo en la consola con `console.error`. Hoy es el texto plano «Internal
  Server Error».
- Ruta de `/api/…` que no existe → 404 `{"detail": "No encontrado"}`. Es lo que hoy
  responde producción (con `frontend/dist`). Un método que la ruta no tiene, o una
  barra final, también dan este 404, y `HEAD` responde como el `GET`: son las
  diferencias aceptadas de §5 del plan.

### 10.3 Validación y el 422

Un solo ayudante, `validate({ param?, query?, json? })`, que valida las tres partes
con zod y, si alguna falla, responde 422 con **todos** los errores juntos, en ese
orden (ruta, query, cuerpo), como hoy:

```json
{"detail": [{"loc": ["body", "plate"], "msg": "…", "type": "value_error"}]}
```

- **Forma.** Cada error trae `loc`, `msg` y `type` (plan §5). Ya no trae `input` ni
  `ctx`: el frontend solo lee el `msg` del primero.
- **`loc`.** Empieza con `"path"`, `"query"` o `"body"`, y sigue con la ruta de zod.
  Un campo de más (`unrecognized_keys` de zod, que viene con ruta vacía y una lista
  de `keys`) se abre en un error por clave, con `loc: ["body", clave]`.
- **`type`.** Uno corto y fijo: `missing` (el campo no vino), `extra_forbidden`
  (campo de más), `json_invalid` (el cuerpo no es JSON) y `value_error` para todo
  lo demás. El frontend no lo lee.
- **`msg` en español.** Cada esquema puede dar su propio texto (con el parámetro
  `error` de zod 4). Los mensajes propios de hoy se copian palabra por palabra, sin
  el prefijo `"Value error, "` (plan §5): `"La placa debe tener el formato ABC-1234"`.
  Para lo que no tenga texto propio, `errors.ts` define uno por omisión con
  `z.config({ customError })`. No uses `z.locales.es()`: sus textos son confusos
  («Inválido dirección de correo electrónico»). Estos son los textos; los que vienen
  de §8 del plan están en su tabla «Los mensajes nuevos», y aquí se repiten tal
  cual:

  | Caso | `msg` |
  |---|---|
  | Falta el campo | `Falta el campo {campo}` |
  | Texto vacío (`min(1)`, §8.11) | `{campo} no puede estar vacío` |
  | Texto corto | `{campo} debe tener al menos {n} caracteres` |
  | Texto largo | `{campo} admite como mucho {n} caracteres` |
  | No es texto | `{campo} debe ser texto` |
  | No es entero | `{campo} debe ser un número entero` |
  | Menor o mayor que el límite | `{campo} debe ser mayor o igual que {n}` / `menor o igual que {n}` |
  | Fuera de la lista | `{campo} debe ser uno de: a, b, c` |
  | Booleano (§8.12) | `{campo} debe ser true o false` |
  | `null` donde no se acepta (§8.9) | `{campo} no puede ser nulo` |
  | Campo de más | `Campo no permitido: {campo}` |
  | Fecha | `{campo} debe ser una fecha AAAA-MM-DD` |
  | Fecha-hora sin zona (§8.7) | `La fecha y hora debe incluir la zona horaria, por ejemplo -05:00` |
  | Sin cuerpo | `Falta el cuerpo de la petición` |
  | JSON roto | `El cuerpo no es JSON válido` |
  | El cuerpo no es un objeto | `El cuerpo debe ser un objeto JSON` |
  | Correo mal escrito | `Correo electrónico inválido` |

  `{campo}` es el nombre de la clave tal cual (`plate`).
- **Falta o `null`: se decide en `customError`.** zod 4 da el mismo código
  (`invalid_type`) para un campo que no vino y para uno que vino `null`. La función
  `customError` de `errors.ts` mira `iss.input`: si es `undefined`, el texto es
  `Falta el campo {campo}` y el `type` es `missing`; si es `null`, el texto es
  `{campo} no puede ser nulo`. Ese es el único lugar donde se distinguen.
- **El cuerpo.** Solo las rutas que lo piden pasan `json` a `validate()`. Para
  ellas, siempre con `loc: ["body"]`:
  - sin cuerpo → `Falta el cuerpo de la petición` (`type: "missing"`);
  - `Content-Type` que no es `application/json`, o un texto que no se puede leer
    como JSON → `El cuerpo no es JSON válido` (`type: "json_invalid"`);
  - JSON que no es un objeto (una lista, un número, `null`) →
    `El cuerpo debe ser un objeto JSON` (`type: "value_error"`).

  Exigir `application/json` conserva una defensa de hoy: un `<form>` HTML no puede
  mandar JSON, así que no sirve para un ataque CSRF (informe A, §2). Las rutas que no
  llevan cuerpo (`POST /api/auth/logout`,
  `POST /api/maintenance/vehicles/{vehicle_id}/plans/defaults`) no validan `json` e
  ignoran lo que llegue.
- **Orden.** Primero la sesión (401), después el rol (403), después la validación
  (422). En Hono, los middlewares corren en el orden en que se escriben en la ruta:
  `app.post(ruta, requireSession, requireRole(…), validate({…}), handler)`.

`errors.ts` no sabe nada de rutas. Sus tests (fase 2) usan una app de juguete con
un esquema de prueba.

### 10.4 Redirección de `localhost` (`backend/app/main.py`, informe A)

Un middleware, el primero de la app, con las reglas exactas de hoy:

- Lee la cabecera `Host`. Si no viene, no hace nada.
- Si el nombre (sin el puerto) es `localhost` o `127.0.0.1`, y la ruta **no**
  empieza con `/api/telemetry/`, responde **307** con
  `Location: http://<devHost>[:puerto]<ruta>[?query]`.
- El puerto va solo si venía en `Host`: `Host: localhost:8000` →
  `http://rumbo.localhost:8000/api/health`; `Host: 127.0.0.1` →
  `http://rumbo.localhost/vehiculos?x=1`.
- El esquema es el de la petición (en la práctica, `http`).
- Corre para todas las rutas, también el stream y la SPA.
- **También en producción**, como hoy. Detrás de Caddy el `Host` es el dominio
  público y no aplica. Pero un `curl http://127.0.0.1:8083/api/health` **en el
  servidor** recibe 307. Para probar a mano, manda el host:
  `curl -H 'Host: rumbo.localhost' http://127.0.0.1:8083/api/health`.

Ojo para los tests: `app.request("/x")` arma la URL `http://localhost/x` **sin**
cabecera `Host` (probado con Hono). Por la primera regla, no redirige.

### 10.5 `GET /api/health`

`{"status": "ok"}`. Sin sesión y sin tocar la base.

### 10.6 La SPA en producción (`main.py`, informe A, «SPA y estáticos»)

Solo si `config.frontendDist` es una carpeta al crear la app:

- `/assets/*`: el archivo de `dist/assets`. Si no existe, 404
  `{"detail": "No encontrado"}` (hoy dice `Not Found`: diferencia aceptada, plan
  §5), sin caer a `index.html`.
- `GET` y `HEAD` de cualquier otra ruta:
  - si empieza con `/api/` → 404 `{"detail": "No encontrado"}`;
  - si es un archivo dentro de `dist`, resuelto sin salir de la carpeta → ese
    archivo con su `content-type`;
  - si no → `dist/index.html`. `/..%2Fsecret.txt` devuelve `index.html`.
- `/api` a secas devuelve hoy `index.html` (la comprobación es «empieza con
  `api/`»). Consérvalo: no hace daño y es lo que hay.

`serveStatic` de `@hono/node-server` sirve para los archivos. **Verifica** que no
deje salir de la carpeta con `..` codificado.

### 10.7 `src/server.ts`

Lee `.env` y la config (§4), abre la base, **aplica las migraciones pendientes**
con `migrateDb`, crea la app y escucha en `127.0.0.1:<apiPort>` con
`@hono/node-server`. Migrar al arrancar hace lo que hoy hace a mano
`alembic upgrade head`.

## 11. Commits

- «Agrega el esqueleto del backend en Node»: versiones, `package.json`, `tsconfig`,
  lint, config, reloj, dinero, redondeo y health, con sus tests.
- «Agrega el azar con semilla del backend en Node»: `random.ts` y sus tests.
- «Agrega el esquema de la base en Drizzle y su primera migración», con `openDb`,
  `migrateDb` y `fold`.
- «Agrega un script que compara el esquema con el de Python».
- «Agrega los errores, la validación, la redirección de localhost y la SPA».

## Compuerta 1

- [ ] `node --version` es 24.x (o más nueva). `npm ci --prefix server` instala sin compilar nada
      (sin `node-gyp` en la salida).
- [ ] `npm --prefix server run lint` no da errores (TypeScript y `oxlint`).
- [ ] `npm --prefix server start` arranca, crea `server/rumbo.db` y la migra.
      `curl -s -H 'Host: rumbo.localhost' 127.0.0.1:8000/api/health` responde
      `{"status":"ok"}`, y sin la cabecera `Host` propia responde 307.
- [ ] La primera vez imprime `==> Migraciones aplicadas: 1`; la segunda,
      `==> Migraciones aplicadas: 0`.
- [ ] `npx drizzle-kit generate` (en `server/`) dice que no hay cambios.
- [ ] `compare-schema.ts` no reporta diferencias, salvo las esperadas de §9.
- [ ] `npm --prefix server test` pasa, con tests de `clock.ts` (incluida la hora de
      la frontera: 23:30 en Ecuador es todavía hoy, aunque en UTC ya es mañana),
      `money.ts`, `round.ts` (la tabla de §6.2 entera), `random.ts` y `search.ts`.
- [ ] `grep -rnE "getDate\(|getHours\(|CURRENT_TIMESTAMP|date\('now'\)" server/src`
      no encuentra nada.
- [ ] `make dev` y `make test` siguen como antes: `backend/app` y `frontend` no
      cambiaron (`git diff $(git merge-base main HEAD) -- backend/app frontend`
      está vacío).
