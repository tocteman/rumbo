# AGENTS.md

Guía para agentes de código (y personas) que trabajan en Rumbo: la gestión de flota
de Transportes Rumbo Austral (Cuenca y Guayaquil, Ecuador). Léela entera antes de
cambiar algo. Las convenciones completas están en `plans/README.md`.

## Comandos

```sh
npm run setup      # instala server/ y frontend/, crea la base y la siembra
npm run dev        # API y frontend; toma el primer par de puertos libres desde 8000 y 5173
npm run simulate   # el GPS falso, para que «En vivo» se mueva
npm run seed       # borra la base y la rehace desde cero
npm test           # tests de server/ y frontend/
npm run lint       # tsc y oxlint (el frontend también revisa colores)
npm run check      # tests y lint: lo mismo que la CI
npm run test:e2e   # Playwright (antes: npm ci --prefix e2e)
```

Para un solo archivo de tests: `npm --prefix server test -- test/trips.test.ts`.

Usuarios de demo: `admin@rumbo.ec`, `flota@rumbo.ec`, `taller@rumbo.ec`, todos con
`rumbo2026`.

**No corras sin que te lo pidan:** `npm run deploy` (publica en producción) ni
`npm run prod-db` (trae la base de producción). `npm run seed` borra la base local.

## Antes de terminar

- `npm run check` pasa entero. Si un test se rompe por algo que no es tuyo, no lo
  silencies: avisa.
- Si cambiaste `server/src/db/schema.ts`, genera la migración con
  `cd server && npx drizzle-kit generate` y súmala al commit. La CI falla si el
  esquema y `server/drizzle/` no coinciden.
- Si cambiaste lo que devuelve la API, actualiza `frontend/src/api/types.ts`.

## Estructura

```
server/src/
  app.ts        createApp(db): middlewares y rutas, sin escuchar puertos
  auth.ts       sesiones, scrypt, requireSession, requireRole
  errors.ts     fail(), validate() y los 422 en español
  clock.ts      utcNow(), localToday(), toLocalDate(), addDays()…
  money.ts      toCents(), fromCents()
  db/schema.ts  las tablas
  api/          rutas de Hono por área: permisos, validación y respuesta
  schemas/      esquemas de zod por área
  services/     las reglas de negocio
  seed.ts       datos demo
  simulator.ts  proceso aparte; habla con la API por HTTP, no toca la base
server/test/    vitest contra la app entera con app.request()
frontend/src/
  pages/        una por pantalla (rutas en App.tsx, menú en components/nav.ts)
  components/   piezas compartidas
  api/          client.ts y types.ts: el contrato con el backend
  lib/          formato, orden, estado en la URL, «En vivo»
  rumbo/        componentes e íconos de la marca
e2e/            Playwright
plans/          planes de los cambios grandes, por fases
```

Una ruta nueva va en tres capas: el esquema de zod en `schemas/`, la regla en
`services/` y la ruta en `api/`, con su test en `server/test/`.

## Backend

- **Node 24 corre los `.ts` directamente**, sin compilar. Solo TypeScript
  «borrable»: nada de `enum`, `namespace` ni parámetros-propiedad en constructores.
  Los imports llevan la extensión `.ts`.
- **Drizzle con `node:sqlite` es sincrónico:** `.all()`, `.get()` y `.run()`
  devuelven el resultado, y `db.transaction((tx) => …)` no lleva `async`.
- **Columnas y claves JSON en `snake_case`**, también en TypeScript
  (`odometer_km`). El resto del código usa `camelCase`.
- **Fechas.** La empresa trabaja en `America/Guayaquil`. «Hoy» sale solo de
  `localToday()`, y la fecha de un instante, de `toLocalDate()`. Nunca uses la fecha
  del servidor ni `new Date().toISOString().slice(0, 10)`. Las fechas-hora se
  guardan y salen en ISO con `Z`; las fechas sin hora, como `YYYY-MM-DD`. Todo
  cálculo con fechas tiene un test entre las 19:00 y las 24:00 de Ecuador, cuando en
  UTC ya es el día siguiente.
- **Dinero** en céntimos enteros, en columnas `*_cents`. En la API sale como texto
  con dos decimales (`cost_usd: "12.50"`) con `fromCents()`. Nunca sumes dinero con
  decimales.
- **Errores** con `fail(status, "mensaje")`: responden `{"detail": "mensaje"}`. Se
  comprueba primero la sesión (401), luego el rol (403) y después la validación
  (422).
- **Permisos** con `requireRole(...)` en la ruta. Los roles son `admin`,
  `fleet_manager` y `mechanic`. Un mecánico solo ve sus órdenes de trabajo, y en
  ellas solo cambia costos y estado.
- **Las reglas viven en `services/`, no en la base.** Por ejemplo, «un conductor
  vigente por vehículo» o los estados válidos de una orden. Escribe en la base solo
  a través de esos servicios, dentro de una transacción.
- **El estado de un vehículo en el taller se deduce** (`fleetState()` en
  `services/fleet.ts`); no lo guardes.
- **Un solo proceso.** El stream de «En vivo», la velocidad del simulador y el
  bloqueo de login viven en memoria. No agregues nada que obligue a correr dos.
- **El GPS** se autentica con la cabecera `X-Device-Key` en `/api/telemetry/*`, no
  con sesión.
- Las búsquedas usan `fold` (sin tildes ni mayúsculas) de `db/search.ts`, con los
  comodines escapados. Nunca pegues texto del usuario dentro del SQL.

## Frontend

- React 19, React Router, TanStack Query, Tailwind 4 y `@cloudflare/kumo`.
- Fechas, horas, dinero y km en pantalla, siempre con las funciones de
  `frontend/src/lib/format.ts` (`es-EC`, hora de Ecuador). No armes esos formatos a
  mano.
- Los colores pasan por `scripts/check-colors.mjs` en el lint: usa los de la marca.
- El estado de filtros, orden y página va en la URL (`lib/useUrlState.ts`).

## Tests

- Los del servidor prueban la API entera con `app.request()` sobre una base
  temporal. Copia la forma de los que ya hay en `server/test/` (`helpers.ts`).
- Los tests del seed comprueban reglas (nada en el futuro, viajes que no se pisan),
  nunca cuántas filas hay ni qué valores salen.
- Un error corregido lleva un test cuyo nombre dice la regla nueva.

## Idioma y estilo

- **Código en inglés:** nombres, tablas, columnas, rutas y valores guardados
  (`"heavy_truck"`). Los nombres del dominio sin traducción natural van en español
  (`cedula`, `"Cuenca"`).
- **En español, todo lo que lee una persona:** comentarios, mensajes de error,
  textos de la interfaz, README, planes y commits. Español de Ecuador: llanta,
  cédula, sede, placa, kilometraje.
- Interfaz sin persona («Nuevo vehículo») o de usted («No tiene permiso para esta
  acción»). Documentación y comentarios, de tú.
- Mensajes de error cortos, sin disculpas, sin signos de exclamación y sin punto
  final: «Asignación no encontrada». Nombran el campo como lo ve el usuario («la
  placa»), no como en el código (`plate`).
- Comentarios que explican el porqué, en una o dos oraciones completas. Una deuda
  consciente se marca con `shortcut:` y dice cuándo habría que pagarla.
- Tildes siempre, también en mayúsculas; comillas latinas para nombrar pantallas y
  botones: «En vivo», «Guardar».

## Commits

- Título en tercera persona, en presente, sin punto final y de 72 caracteres o
  menos: «Agrega…», «Corrige…», «Mueve…». El cuerpo, si hace falta, explica el
  porqué.
- Un commit por paso con sentido propio, con sus tests.
- No hagas commit ni push si no te lo piden. No trabajes directo en `main`.

## Cambios grandes

Un cambio que toca varias áreas empieza con un plan en `plans/<nombre>/`: un
`plan.md` con la visión general y un documento por fase, cada una con una
«compuerta» (las comprobaciones que tienen que pasar antes de seguir). Mira
`plans/migracion/` como ejemplo. Para trabajar en otra rama sin tocar esta,
`npm run worktree -- <rama>` la abre en `../rumbo-<rama>` con su base y sus puertos.

## Dónde buscar más

- `plans/README.md`: convenciones de idioma y de commits, completas.
- `plans/migracion/plan.md`: las decisiones del backend y los errores corregidos
  (§8).
- `plans/migracion/inventario/`: cada ruta con sus reglas y mensajes, por área.
- `docs/en-vivo/`: cómo se ve y funciona «En vivo».
- `docs/curso/` es material de un curso, no parte de la app.
