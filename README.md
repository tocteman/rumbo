# Rumbo

Gestión de flota de Transportes Rumbo Austral: los vehículos de sus sedes en Cuenca
y Guayaquil, sus conductores, el mantenimiento, el taller y los viajes por el Austro.

Producción: <https://rumbo.167-233-243-251.sslip.io>

## Qué hace

| Pantalla | Para qué |
|---|---|
| Hoy | El resumen del día: vehículos disponibles, servicios vencidos, órdenes abiertas, incidentes y licencias por resolver, gasto del último mes |
| Órdenes de trabajo | Las reparaciones del taller, de abiertas a completadas, con mecánico, mano de obra y repuestos |
| Incidentes | Lo que se daña o detiene a un vehículo y la decisión: abrir una orden, sumarlo a una abierta o cerrarlo con una nota |
| Mantenimiento | Los planes preventivos de cada vehículo y cuándo vence cada uno, por km o por fecha |
| Vehículos | La flota con su estado y su desgaste; la ficha de cada uno con su historia y su costo por km |
| En vivo | El mapa con los camiones en ruta, su hora estimada de llegada y la bitácora |
| Viajes | Cada viaje con su conductor, cliente, carga y peso |
| Conductores | Datos, cédula, licencia y vehículo asignado |
| Usuarios | Solo para administradores |

Hay tres roles: **administrador** (todo), **jefe de flota** (gestiona la flota y
decide sobre incidentes) y **mecánico** (ve el taller y trabaja sus órdenes).

«En vivo» se alimenta hoy de un simulador de GPS que mueve los camiones por las
carreteras reales. La API ya recibe datos de equipos de verdad en `/api/telemetry`.

## Empezar

Necesitas Node 24 (la versión exacta está en `.node-version`).

```sh
npm run setup   # instala server/ y frontend/, crea la base y la siembra
npm run dev     # levanta la API y el frontend
```

Abre <http://rumbo.localhost:5173>. Si `localhost` a secas te redirige, es a
propósito: cada copia del repo se sirve en `<carpeta>.localhost` para que las
cookies de sesión de dos copias no se pisen. Si el puerto está ocupado, `npm run
dev` toma el siguiente par libre y lo dice en la consola.

Usuarios demo, todos con la contraseña `rumbo2026`:

| Correo | Rol |
|---|---|
| `admin@rumbo.ec` | Administrador |
| `flota@rumbo.ec` | Jefe de flota |
| `taller@rumbo.ec` | Mecánico |

Los datos demo se calculan a partir de hoy, así el tablero siempre tiene algo que
mostrar. Para ver los camiones moverse en «En vivo», corre en otra terminal el
comando del simulador que `npm run dev` muestra al arrancar (`npm run simulate --
--url …`, con el puerto de la API). Un administrador puede acelerarlo desde la
misma pantalla.

## Comandos

```sh
npm run setup              # instala, crea la base y siembra
npm run dev                # API y frontend
npm run seed               # rehace la base desde cero
npm run simulate           # simulador del GPS
npm test                   # tests de server/ y frontend/
npm run lint               # TypeScript y oxlint
npm run check              # tests y lint, como la CI
npm run test:e2e           # Playwright (antes: npm ci --prefix e2e)
npm run build              # compila el frontend
npm start                  # producción en local
npm run deploy             # publica en el servidor
npm run prod-db            # trae una copia de la base de producción
npm run worktree -- <rama> # otra rama en ../rumbo-<rama>
```

## Cómo está hecho

| Pieza | Qué usamos |
|---|---|
| Servidor | Node 24, [Hono](https://hono.dev), [zod](https://zod.dev) |
| Base de datos | SQLite con `node:sqlite` y [Drizzle](https://orm.drizzle.team) |
| Frontend | React 19, Vite, React Router, TanStack Query, Tailwind 4 |
| Diseño | [Kumo](https://github.com/cloudflare/kumo), el sistema de diseño de Cloudflare, y Schibsted Grotesk |
| Tiempo real | Server-Sent Events (`/api/live/stream`) |
| Pruebas | vitest y Playwright |
| CI | GitHub Actions: tests en Linux, Windows y macOS, y control de migraciones |
| Servidor de producción | Un VPS con systemd y Caddy |

En producción, un solo proceso de Node sirve la API y el frontend compilado. El
simulador del GPS corre aparte y le habla a la API por HTTP, como lo haría un
equipo real.

```
frontend/   la app en React
server/     la API, el esquema, las migraciones, el seed y el simulador
e2e/        pruebas de punta a punta con Playwright
deploy/     el despliegue: script, servicios de systemd y Caddy
scripts/    npm run dev y npm run worktree
docs/       el material del curso y capturas
plans/      planes ya ejecutados: la migración de Python a Node y los worktrees
```

### Los datos

Todo cuelga del vehículo: sus planes de mantenimiento y servicios hechos, sus
lecturas de kilometraje, sus asignaciones de conductor, sus órdenes de trabajo y
sus viajes, con las posiciones del GPS y los eventos. Los incidentes son eventos de
viaje. El diagrama completo y las reglas que no se ven a simple vista están en
[`AGENTS.md`](AGENTS.md).

## Configuración

El servidor lee variables de entorno, o de `server/.env` si existe. Ninguna es
obligatoria para desarrollar.

| Variable | Por omisión | Para qué |
|---|---|---|
| `RUMBO_DATABASE_PATH` | `server/rumbo.db` | La base |
| `RUMBO_API_PORT` | `8000` | El puerto de la API |
| `RUMBO_SESSION_HOURS` | `8` | Horas sin uso hasta que vence la sesión |
| `RUMBO_COOKIE_SECURE` | `false` | `true` detrás de HTTPS |
| `RUMBO_DEVICE_KEY` | `rumbo-dev-gps` | La clave con la que el GPS le habla a la API |
| `RUMBO_FRONTEND_DIST` | `frontend/dist` | El frontend compilado que sirve en producción |
| `RUMBO_DEV_HOST` | `<carpeta>.localhost` | El host al que se redirige `localhost` |

## Desplegar

`npm run deploy` publica en el servidor. Solo funciona desde `main`, sin cambios
pendientes e igual a `origin/main`, y no sube nada si `npm run check` falla. En el
servidor respalda la base, aplica las migraciones y reinicia la app y el
simulador. Necesitas tu llave SSH autorizada en el servidor.

## Contribuir

Una rama por cambio y un pull request a `main`. Antes de pedir revisión, `npm run
check` tiene que pasar. Las convenciones de código, idioma, tests y commits están
en [`AGENTS.md`](AGENTS.md), que sirve igual para personas y para agentes.
