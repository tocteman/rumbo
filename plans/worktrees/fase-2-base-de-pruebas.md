# Fase 2: la base de pruebas y las pruebas que vigilan el seed

Al terminar, `npm --prefix server test` comprueba, además de todo lo que ya
comprobaba, tres cosas que nadie tiene que acordarse de revisar: que el esquema y
las migraciones coinciden, que los datos demo llenan cada tabla y cada columna, y
que cada usuario demo puede abrir cada lista sin un error del servidor.

Empieza cuando pasó la compuerta 4 de la migración: el banco de pruebas en Node
(`server/test/setup.ts`, con su plantilla migrada y su copia por test), el seed en
Node (`server/src/seed.ts`, con `seedDemo`) y las rutas portadas ya existen. Se trabaja en la
rama `node`, donde están, después de traerle `main` con la fase 1 de este plan
(`git merge main`; ver `plans/README.md`). Lee los dos documentos de la
migración antes de escribir nada: esta fase se apoya en lo que dejaron, con los
nombres que les pusieron.

Hay una versión de referencia en Python de todo esto (un `conftest.py` y un
`test_seed.py` de prueba, que no se cometieron). La idea funcionó, con una salvedad:
su prueba de humo pasaba con una sola ruta (§4). Aquí no se porta nada de Python; se
escribe para vitest.

## 1. Lo que ya hay y lo que falta

De la fase 2 de la migración:

- Una **plantilla migrada**: una base vacía construida con `server/drizzle/`, una vez
  por corrida, en una carpeta temporal.
- Una **copia por test** de esa plantilla, que se abre con `openDb` y se le pasa a
  `createApp(db, { config })`.
- Los **ayudantes** de `server/test/helpers.ts`: iniciar sesión, crear usuarios…

Lo que agrega esta fase:

- La **plantilla sembrada**, construida solo si algún test la pide (§2).
- Tres archivos de tests (§3, §4, §5).
- El ejercicio de la compuerta (§6).

Si el arnés de la migración no cumple alguna de estas reglas, corrígelo aquí, en un
commit aparte, y anótalo: la plantilla se construye con las migraciones (no
creando las tablas desde el esquema), no se reusa entre corridas, y cada test cierra
su base antes de que se borre.

## 2. La plantilla sembrada

En `server/test/setup.ts` (o donde la migración puso la plantilla migrada), agrega:

```ts
/** Una copia nueva de la base con los datos demo, la misma que deja `npm run setup`.
 *  La plantilla sembrada se construye la primera vez que un test la pide. */
export function seededDb(): Promise<Db>;
```

Reglas:

- **Se construye desde la plantilla migrada**, no desde cero: se copia la plantilla
  migrada, se abre y se le corre el seed **como función**, no como proceso:
  `await seedDemo(db, { today: localToday(), now: utcNow() })` (migración, fase 3,
  §2.1). Es asíncrona por el hash de la contraseña; por eso `seededDb` también.
- **Una vez por corrida, aunque la pidan varios archivos.** vitest vuelve a cargar
  los módulos para cada archivo de tests, así que una variable en memoria no basta.
  Guarda la plantilla en la carpeta temporal de la corrida con un nombre fijo
  (`seeded.db`). Para construirla, escribe en un nombre propio
  (`seeded-<pid>-<azar>.db`) y renómbralo a `seeded.db` al final. Si `seeded.db` ya
  existe, úsalo. Si el renombrado falla porque otro proceso llegó antes (pasa en
  Windows), borra la tuya y usa la otra.
- **Nunca se construye si nadie la pide.** Nada en `globalSetup` la construye.
- **No sobrevive a la corrida.** La carpeta temporal de la corrida se crea en
  `os.tmpdir()` y se borra al terminar (`globalSetup` devuelve la función que la
  borra). Si una corrida se interrumpe, queda en la carpeta temporal del sistema, que
  el sistema limpia.
- **Cada test que la usa recibe su copia**, igual que con la plantilla migrada, y la
  cierra al terminar (`afterEach`). En Windows, una base abierta no se puede borrar.
- Los tests con la base sembrada no usan `vi.setSystemTime`: el seed se corrió con la
  hora real.

## 3. `server/test/seed-coverage.test.ts`

Un comentario arriba que lo explique a quien llega por un test en rojo:

> Los datos demo siguen al día con el esquema. Si agregas una tabla o una columna y
> el seed no la llena, estos tests fallan: dale datos demo en `src/seed.ts`, o
> anótala abajo en `NO_DEMO_DATA` con el porqué.

```ts
// Tablas ("tabla") o columnas ("tabla.columna") que los datos demo dejan vacías a
// propósito. Cada una, con su razón.
const NO_DEMO_DATA: Record<string, string> = {
  sessions: "se crean al iniciar sesión",
  trip_positions: "las manda el GPS (o el simulador) con la app andando",
  trip_events: "los genera el GPS (o el simulador) con la app andando",
};
```

Tres tests:

1. **Cada tabla tiene filas** (`every table has demo data`).
2. **Cada columna tiene al menos un valor no nulo** (`every column has demo data`),
   salvo las tablas y columnas de `NO_DEMO_DATA`.
3. **Cada excepción existe** (`every exception names a real table or column`). Si se
   borra una tabla o se cambia el nombre de una columna, su excepción no se queda
   olvidada en la lista.

Cómo:

- Lee las tablas y columnas **de la base**, no de `schema.ts`: `sqlite_schema` (solo
  `type = 'table'`) y `pragma_table_info(<tabla>)`. Deja fuera las tablas internas
  (`sqlite_%`) y la tabla donde Drizzle anota las migraciones aplicadas (busca su
  nombre; suele ser `__drizzle_migrations`). Leer la base, que salió de las
  migraciones, hace que cada test vea una sola cosa: si el esquema tiene una columna
  que las migraciones no crearon, eso lo dice la prueba de deriva (§5), no esta.
- Cuenta con `SELECT count(<columna>) FROM <tabla>`, que solo cuenta los no nulos.
  Escribe los nombres entre comillas dobles: salen de la base, no de un usuario,
  pero una columna puede llamarse como una palabra reservada.
- Junta **todos** los nombres que fallan y compara la lista con `[]`, en un solo
  `expect`. Así el mensaje dice `["vehicles.color"]` de una vez, en vez de parar en
  el primero.
- No compruebes cuántas filas hay ni qué valores tienen.

## 4. `server/test/smoke.test.ts`

Cada usuario demo abre cada lista sin errores del servidor.

```ts
const DEMO_USERS = ["admin@rumbo.ec", "flota@rumbo.ec", "taller@rumbo.ec"];
// Rutas GET que no se pueden llamar así nomás. Cada una, con su razón.
const NO_SMOKE: Record<string, string> = {
  "/api/live/stream": "es un stream: no termina",
};
```

- Un test por usuario (`test.each(DEMO_USERS)`), con su propia copia sembrada.
- Inicia sesión con `POST /api/auth/login` y la contraseña demo, `DEMO_PASSWORD`,
  importada de `src/seed.ts`. Usa el cliente de la migración (la función
  `makeClient(app)`, fase 2, §7), que guarda la cookie del login.
- **Las rutas salen de la app de Hono**, no de una lista escrita a mano:
  `createApp(db, { config }).routes` trae `{ method, path }` por cada ruta y por
  cada middleware.
  Quédate con `method === "GET"`, sin `:` (parámetros) ni `*` (comodines), sin las de
  `NO_SMOKE` y sin repetidas. Verifica que las rutas de las subapps montadas con
  `app.route()` aparecen con su ruta completa.
- Manda también la cabecera `X-Device-Key` con la clave de desarrollo, para que las
  rutas `GET` de `/api/telemetry/*` se prueben de verdad y no se queden en un 401.
- **Ninguna respuesta es 5xx.** Junta las que fallan en un objeto `{ ruta: código }`
  y compáralo con `{}`.
- **Para que no pase sin probar nada:**
  - ninguna respuesta es 3xx (una redirección de `localhost` a `<carpeta>.localhost`
    haría que todo «pase» sin llegar a la ruta);
  - la lista incluye por lo menos `/api/vehicles`, `/api/dashboard`,
    `/api/maintenance/plans` y `/api/trips`. Hoy en Python son 17 rutas `GET` sin
    parámetros, contando `/api/health` y el stream.
  - En Python, la referencia leía `app.routes` de FastAPI, que en esa versión solo
    traía `/api/health`, y pasaba con una sola ruta. Por eso estas dos condiciones.
- Un 401, un 403 o un 422 están bien: el test solo busca errores del servidor.

## 5. `server/test/schema-drift.test.ts`

El esquema (`src/db/schema.ts`) y las migraciones (`drizzle/`) dicen lo mismo.

- Copia `server/drizzle/` a una carpeta temporal y corre `drizzle-kit generate` con
  `--out` apuntando a la copia. Exige que no aparezca ningún archivo nuevo ni
  cambie ninguno. Lanza el proceso como en la fase 1 de este plan (§2.5): sin shell
  armado a mano, con rutas en arreglo. Es lo mismo que hace la CI del lado de git
  (fase 3, §2.1): `npx drizzle-kit generate`, y después `git diff --exit-code
  server/drizzle` y `git status --porcelain server/drizzle` vacío.
- **El mensaje dice qué falta**: las sentencias SQL que se generarían, o los
  archivos nuevos, y la frase «Falta una migración: corre `npx drizzle-kit generate`
  en `server/`».
- `drizzle-kit generate` pregunta en la terminal cuando no sabe si una columna se
  renombró o es nueva. En un test no hay terminal: que falle, no que se quede
  esperando (`stdin` cerrado y un tiempo límite).
- No uses `drizzle-kit check`: no se sabe si la versión instalada lo trae ni qué
  revisa. Las migraciones que chocan (Riesgos, en `plan.md`) las detecta esta misma
  prueba al fusionar `main`.

## 6. El ejercicio de la compuerta

Demuestra que la garantía funciona. Hazlo en una carpeta aparte, que es justo para
lo que sirve la fase 1. La rama sale de `node` (por omisión saldría de `main`, que
todavía no tiene `server/`), y el `setup` de la era de Python no instala `server/`:

```sh
npm run worktree -- prueba/compuerta --base node
cd ../rumbo-prueba-compuerta
npm ci --prefix server
```

1. **Una columna sin migración.** Agrega `color: text("color")` a `vehicles` en
   `server/src/db/schema.ts`. Corre `npm --prefix server test`.
   Debe fallar `schema-drift.test.ts`, con un mensaje que nombre `vehicles` y
   `color` y diga cómo generar la migración. `seed-coverage.test.ts` pasa, porque
   la base sale de las migraciones.
2. **Con migración, sin datos demo.** En `server/`, `npx drizzle-kit generate --name
   color`. Corre los tests. Debe pasar la deriva y fallar `every column has demo
   data` con exactamente `["vehicles.color"]`.
3. **Con datos demo.** Haz que `src/seed.ts` le ponga un color a cada vehículo. Corre
   los tests: todo en verde.
4. **Una tabla nueva**, igual: sin migración falla la deriva; con migración y sin
   seed, `every table has demo data` la nombra.

Anota en el commit de esta fase la salida de cada paso (el mensaje del test en
rojo). Al terminar, descarta los cambios (`git checkout -- .` y borra la migración
nueva) y `npm run worktree -- rm prueba/compuerta` desde la carpeta principal. La
rama no está fusionada: bórrala con `git branch -D prueba/compuerta`.

## 7. Commits

- «Agrega la base sembrada a los tests, construida solo si se pide».
- «Agrega pruebas de que los datos demo llenan cada tabla y columna».
- «Agrega una prueba de humo con cada usuario demo y cada lista».
- «Agrega una prueba de que el esquema y las migraciones coinciden».

## Compuerta 2

- [ ] `npm --prefix server test` pasa entero.
- [ ] El ejercicio de §6 da los tres resultados esperados, con mensajes que dicen qué
      hacer. La salida está en el mensaje del commit.
- [ ] Correr solo un archivo que no usa la base sembrada (por ejemplo
      `npx vitest run test/clock.test.ts` en `server/`) no la construye: mide el
      tiempo o pon un `console.log` temporal en la construcción.
- [ ] Con los tres archivos de esta fase, la plantilla sembrada se construye una sola
      vez por corrida.
- [ ] Después de una corrida, no queda nada de los tests en `os.tmpdir()`.
- [ ] Una segunda corrida seguida construye todo de nuevo: no reusa nada.
- [ ] La prueba de humo prueba más de 10 rutas por usuario. Si quitas el filtro de
      `NO_SMOKE`, se queda colgada en el stream o falla: eso prueba que el stream
      estaba en la lista.
- [ ] Ningún test nuevo compara cantidades ni valores concretos del seed.
- [ ] Los tests nuevos agregan menos de 3 segundos a la corrida.
- [ ] «(persona o CI)» En Windows: `npm --prefix server test` pasa y no deja
      archivos en la carpeta temporal (aquí se ve si alguna base quedó abierta). Cuando
      exista, el trabajo `server-os` de la CI (fase 3) cuenta como prueba.
- [ ] «(persona o CI)» En macOS: `npm --prefix server test` pasa. Igual: vale el
      trabajo `server-os`.
- [ ] `make test` y `make lint` siguen pasando.
