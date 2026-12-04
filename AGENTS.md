# AGENTS.md

Rumbo es la aplicación de gestión de flota de Transportes Rumbo Austral (sedes en
Cuenca y Guayaquil). Una sola app en TypeScript: la API en Node (Hono, Drizzle,
`node:sqlite`) sirve también el frontend en React. Este archivo es la guía para
trabajar en la repo; manda sobre lo que digan `plans/` y los comentarios viejos.

## Comandos

```sh
npm run setup              # instala server/ y frontend/, crea la base y siembra
npm run dev                # API y frontend en el primer par de puertos libres
npm run check              # tests y lint: lo mismo que la CI. Córrelo antes de terminar
npm --prefix server test -- test/trips.test.ts   # un archivo de tests
npm run seed               # rehace la base demo desde cero
npm run simulate           # el simulador del GPS (alimenta «En vivo»)
npm run test:e2e           # Playwright, a pedido (antes: npm ci --prefix e2e)
npm run worktree -- <rama> # otra rama en ../rumbo-<rama>, lista para npm run dev
```

La app corre en `http://<carpeta>.localhost:5173` (no en `localhost` a secas: las
cookies de dos copias se pisarían). Usuario demo: `admin@rumbo.ec` / `rumbo2026`;
también `flota@rumbo.ec` (jefe de flota) y `taller@rumbo.ec` (mecánico).

No corras `npm run deploy` ni `npm run prod-db` sin que te lo pidan: publican en el
servidor de producción o traen su base.

## Mapa

- `server/src/api/` las rutas, una por área; `server/src/services/` las reglas;
  `server/src/schemas/` la validación con zod.
- `server/src/db/schema.ts` el esquema; `server/drizzle/` las migraciones.
- `server/src/seed.ts` los datos demo; `server/src/simulator.ts` el GPS simulado.
- `server/test/` los tests de la API (vitest, una base por test).
- `frontend/src/pages/` las pantallas; `frontend/src/rumbo/` los componentes propios
  sobre Kumo; `frontend/src/lib/format.ts` todo el formato de fechas, km y dinero.
- `e2e/` Playwright. `deploy/` el despliegue (rsync, systemd, Caddy).
- `plans/` planes ya ejecutados (la migración de Python a Node, los worktrees).
  Son historia: no los sigas como instrucciones.

## El dominio

Todo cuelga del vehículo:

```mermaid
erDiagram
    users ||--o{ sessions : "abre"
    users |o--o{ work_orders : "asignada a (mecánico)"
    vehicles ||--o{ odometer_readings : "registra"
    vehicles ||--o{ maintenance_plans : "tiene"
    vehicles ||--o{ maintenance_records : "recibe"
    maintenance_plans |o--o{ maintenance_records : "cumple"
    vehicles ||--o{ assignments : "se asigna"
    drivers ||--o{ assignments : "se asigna"
    vehicles ||--o{ work_orders : "entra al taller"
    maintenance_plans |o--o{ work_orders : "cumple"
    vehicles ||--o{ trips : "hace"
    drivers ||--o{ trips : "maneja"
    trips ||--o{ trip_positions : "GPS"
    trips |o--o{ trip_events : "bitácora"
    vehicles ||--o{ trip_events : "incidentes"
    work_orders |o--o{ trip_events : "resuelve"
```

Roles: `admin`, `fleet_manager` (jefe de flota) y `mechanic`. El mecánico solo ve
sus órdenes y solo cambia sus costos; decidir sobre incidentes, cancelar órdenes y
editar la flota es de `FLEET_MANAGERS` (`server/src/auth.ts`).

### Lo que no se ve a simple vista

- **Un incidente es una fila de `trip_events`** con `kind = 'incident'`, no una
  tabla aparte. Puede no tener viaje (`trip_id` vacío: pasó en la sede). Los
  mecánicos esperan una decisión (`pending` → `ordered` o `closed`); los de vía se
  cierran solos al llegar.
- **El estado que ve el taller se calcula, nunca se guarda**: detenido, en taller,
  en ruta, operativo o dado de baja sale de `vehicles.status`, los incidentes, las
  órdenes y los viajes (`services/fleet.ts`). No agregues una columna para eso.
- **Las reglas se encadenan dentro de una transacción.** Completar una orden con
  plan registra el servicio, reinicia el plan y sube el odómetro
  (`services/work-orders.ts`); empezarla deja el vehículo `in_shop`. Si cambias una
  regla, revisa a quién llama.
- **El odómetro nunca retrocede** y no salta más de 20 000 km de una vez
  (`services/odometer.ts`). Viajes, servicios y lecturas manuales pasan por ahí.
- **Asignaciones:** un conductor vigente por vehículo y viceversa; un camión pesado
  exige licencia tipo E. Lo garantiza `services/assignments.ts`, no la base.
- **Un mantenimiento vence por km o por fecha**, lo que ocurra primero; «por
  vencer» es a 15 días o 1000 km.
- **El GPS entra por `/api/telemetry`** con la cabecera `X-Device-Key`, sin sesión,
  y pasa por las mismas reglas de los viajes. «En vivo» se reparte por
  Server-Sent Events desde la memoria del proceso: la app asume un solo proceso.

### Datos

- **Fechas.** Los instantes se guardan en UTC como texto ISO con `Z`. Las fechas
  del negocio (`YYYY-MM-DD`) son de Ecuador (`America/Guayaquil`, UTC−5 sin horario
  de verano). «Hoy» sale solo de `localToday()` y la fecha de un instante, solo de
  `toLocalDate()` (`server/src/clock.ts`). Nunca `new Date().toISOString().slice(0, 10)`.
- **Dinero** en céntimos enteros (`*_cents`). La API lo devuelve como texto con dos
  decimales (`"12.50"`, campos `*_usd`) con `toCents` y `fromCents` (`money.ts`).
- **La API usa snake_case**, igual que las columnas: no lo conviertas a camelCase.
- **Errores** con `fail(status, mensaje)`: responden `{"detail": "…"}`, en español.

### Cambiar el esquema

1. Edita `server/src/db/schema.ts`.
2. `cd server && npx drizzle-kit generate` y comete la carpeta nueva de `drizzle/`.
3. Actualiza `seed.ts`: un test exige que los datos demo llenen cada tabla y columna.

La CI falla si el esquema y las migraciones no coinciden.

## Tests

- Toda regla nueva lleva su test en `server/test/`. Usa el `test` de
  `test/helpers.ts`: cada test recibe su propia base migrada, un `client` con
  cookies, `login` y `makeUser` para entrar con el rol que haga falta, y `onDuty`
  para un vehículo con su conductor asignado.
- El reloj se controla con `vi.setSystemTime`. Prueba la frontera del día en
  Ecuador (las 19:00 en UTC−5 son las 00:00 UTC) cuando una regla dependa de «hoy».
- La CI corre los tests de `server/` también en Windows y macOS: usa `path.join` y
  nada de bash en los scripts.

## Frontend

- Componentes de Kumo y tokens de color de Kumo (`text-kumo-subtle`), nunca colores
  sueltos de Tailwind (`text-slate-500`): `npm run lint` lo rechaza.
- Fechas, km y dinero, solo con `frontend/src/lib/format.ts` (`es-EC`, hora de
  Ecuador). La raya «—» marca un valor vacío.
- Revisa cada pantalla a 390 px de ancho antes de darla por terminada.

## Idioma y estilo

- **Código en inglés**: nombres, archivos, tablas, columnas, rutas y valores
  guardados (`"heavy_truck"`, `"in_shop"`). Lo del dominio sin traducción natural,
  en español: `cedula`, `"Cuenca"`.
- **En español, lo que lee una persona**: interfaz, mensajes de error, comentarios,
  documentación y commits. Español de Ecuador: llanta, cédula, sede, placa,
  kilometraje, llanta ponchada.
- **La interfaz** usa frases sin persona («Nuevo vehículo», «Sin conductor
  asignado»); si hay que hablarle al usuario, de usted. Los errores de la API son
  cortos, sin disculpas ni signos de exclamación, sin punto final: «Vehículo no
  encontrado», «Un camión pesado requiere licencia tipo E».
- **Los comentarios** explican el porqué, no el qué, en oraciones completas.
- Tildes siempre, también en mayúsculas. Comillas latinas para pantallas y botones:
  «En vivo».

## Commits y pull requests

- Una rama por cambio y un pull request a `main`; nunca directo a `main`.
- Commits en español, en tercera persona, en presente, sin punto final y en 72
  caracteres o menos: «Agrega…», «Corrige…», «Permite…». El cuerpo, si hace falta,
  explica por qué.
- Los commits los firma quien conduce la sesión, con su propio usuario de git. Los
  hechos con un agente terminan con su línea `Co-Authored-By`.
- `npm run check` pasa antes de cada commit. Si se rompe algo que no es tuyo, no lo
  silencies: avísalo.
