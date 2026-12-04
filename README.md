# Rumbo

Gestión de flota de **Transportes Rumbo Austral**, para nuestras sedes de Cuenca
y Guayaquil:

- **Hoy:** el estado de la flota, lo que hay que decidir, los servicios más
  atrasados, lo que está en el taller y en ruta.
- **Órdenes de trabajo:** el trabajo del taller, de abierta a completada.
- **Incidentes:** lo que se rompe o detiene a un vehículo, en la vía o en la base,
  y qué se hace con él: abrir una orden, sumarlo a una abierta o cerrarlo.
- **Mantenimiento:** los servicios de toda la flota, agrupados por estado, vehículo o servicio; planes por kilometraje o por tiempo y su historial.
- **Vehículos:** la flota en tarjetas o en tabla, con su estado y su peor servicio;
  la ficha con su desgaste, su historia, conductores, órdenes y viajes.
- **En vivo:** los camiones en ruta, y el panel de cada uno.
- **Viajes** y **Conductores:** salidas y llegadas con cliente, carga y peso, cada viaje se abre en su fila; licencias y asignaciones.
- **Usuarios:** administrador, jefe de flota y mecánico, cada uno con sus permisos.

El estado de un vehículo (operativo, en ruta, en taller, detenido) no se guarda: se
deduce de su estado, sus órdenes, su viaje y sus incidentes (`server/src/services/fleet.ts`).
Los incidentes son eventos `incident` de `trip_events`.

Tecnología:

- **Backend:** Node 24, Hono, Drizzle, SQLite (`node:sqlite`), en `server/`.
- **Frontend:** React, TypeScript, Vite, Tailwind CSS y [Kumo](https://kumo-ui.com) (sistema de diseño). Los componentes compartidos están en `src/components/` (`ui.tsx` reúne los controles); `npm run lint` rechaza colores sueltos de Tailwind: usa los tokens de Kumo.

## Requisitos

- Node.js 24. Nada más. fnm, nvm o mise toman la versión de `.node-version`.

## Puesta en marcha

```sh
npm run setup   # instala dependencias, crea la base y carga los datos de prueba
npm run dev     # levanta API (puerto 8000) y frontend (puerto 5173), o el par libre siguiente
```

`npm run dev` se pone al día solo: instala `server/` o `frontend/` si cambió su
`package-lock.json`, y el servidor aplica las migraciones pendientes al arrancar.

Abre <http://rumbo.localhost:5173> e ingresa con uno de los usuarios demo; la
contraseña de todos es `rumbo2026`:

| Usuario | Correo | Rol |
|---|---|---|
| Gabriela Peña | `admin@rumbo.ec` | Administrador |
| Jorge Calle | `flota@rumbo.ec` | Jefe de flota |
| Luis Quezada | `taller@rumbo.ec` | Mecánico |

`npm run seed` rehace la base desde cero: la borra, la migra y carga los datos de
prueba. Detén `npm run dev` antes: en Windows no se puede borrar una base abierta.

Si clonaste el repo en otra carpeta, el host es `<carpeta>.localhost`.

Los comandos son los mismos en Windows, macOS y Linux. Solo `npm run deploy` y
`npm run prod-db` piden bash: en Windows, desde WSL o Git Bash.

## Trabajar en varias ramas

Un *worktree* es una segunda carpeta del mismo repositorio, con otra rama sacada.
Comparte la historia de git con la principal: un commit hecho en una se ve
enseguida en la otra. Así tienes varias ramas abiertas a la vez sin cambiar de rama.

```sh
npm run worktree -- <rama>                 # crea (o reabre) ../rumbo-<rama>, instala, migra y siembra
npm run worktree -- <rama> --base <otra>   # rama nueva desde <otra> en vez de main
npm run worktree -- rm <rama>              # borra la carpeta y, si está fusionada, la rama
```

Los tres corren igual en Windows, macOS y Linux. El `--` es de npm: sin él, npm se
queda con las opciones. Una `/` en la rama pasa a `-` en la carpeta:
`feat/viajes` → `../rumbo-feat-viajes`. Usa minúsculas, números, `-` y `/`.

Cada carpeta tiene lo suyo:

- **Su base**, `server/rumbo.db`: migra o borra datos sin afectar a las demás.
- **Sus puertos:** `npm run dev` toma el primer par libre desde 8000 y 5173.
- **Su host:** `http://rumbo-<rama>.localhost:<puerto>`. Las cookies se separan
  por host y no por puerto: con hosts distintos, iniciar sesión en una carpeta no
  te saca de otra.

Al crearla, se copian los archivos ignorados que la app necesita (`.env` y
parecidos) según `.worktreeinclude`.

`npm run dev` pone la carpeta al día cada vez que arranca: instala `server/` y
`frontend/` si cambió su `package-lock.json` y aplica las migraciones pendientes.
Nunca vuelve a sembrar: tus datos de prueba se quedan como los dejaste. Para datos
frescos, `npm run seed`. Para datos de producción, entra a la carpeta y corre
`npm run prod-db`.

`rm` no borra una carpeta con cambios sin cometer ni una rama sin fusionar: te
dice qué pasó y no hace nada más. Córrelo desde otra carpeta, no desde la que
borras.

Otros arneses, como Claude Code (`claude --worktree`), crean sus worktrees en otra
parte. Ahí corre `npm run setup` una vez.

## Simulador del GPS

La pantalla **En vivo** muestra los viajes en curso a medida que los camiones mandan
su posición. Sin camiones de verdad, el simulador hace de GPS: mueve los viajes
abiertos por sus carreteras, reporta incidentes (derrumbes y neblina en la sierra,
controles, llantas ponchadas), cierra los viajes al llegar y despacha camiones nuevos.

```sh
npm run dev                        # en una terminal
npm run simulate                   # en otra: tiempo real
npm run simulate -- --speed 30     # acelerado: un viaje de 4 horas dura 8 minutos
```

Si `npm run dev` tomó otro puerto que el 8000, pásale al simulador la URL que
imprime al arrancar: `npm run simulate -- --url http://127.0.0.1:8001`.

Habla con la API por HTTP con la clave del equipo, `RUMBO_DEVICE_KEY` (en desarrollo,
`rumbo-dev-gps`). En producción la clave se define en el entorno del servicio y el
simulador la lee de la misma variable.

## Conectar un agente

Rumbo tiene un servidor MCP en `/mcp`: herramientas que un agente (Claude Code, por
ejemplo) puede llamar para consultar la flota. Solo leen. Cada herramienta actúa como
el usuario dueño del token, con los permisos de su rol.

`npm run dev` imprime el comando para conectar un agente a esta carpeta, con su
puerto:

```sh
claude mcp add --transport http rumbo http://127.0.0.1:8000/mcp --header "Authorization: Bearer rumbo-dev-flota"
```

**Si tu base es de antes del MCP,** no tiene los tokens y el agente recibe 401
(`npm run dev` lo avisa). Detén `npm run dev`, corre `npm run seed`, que rehace los
datos de prueba, y vuelve a arrancarlo.

El seed deja un token fijo para cada usuario demo, como su contraseña:
`rumbo-dev-admin`, `rumbo-dev-flota` y `rumbo-dev-taller`. Para otro usuario, crea uno:

```sh
npm run token -- byron.guaman@rumbo.ec "Claude Code de Byron"
```

El token se muestra una sola vez; en la base queda solo su SHA-256.

**Prueba desde otra sesión, en otra carpeta.** Dentro del repo, el agente puede leer
el código o la base y contestar sin usar la herramienta. En una carpeta vacía, la
herramienta es lo único que tiene. `claude mcp add` registra el servidor solo para la
carpeta donde lo corres:

```sh
mkdir ~/gerencia
cd ~/gerencia
claude mcp add --transport http rumbo http://127.0.0.1:8000/mcp --header "Authorization: Bearer rumbo-dev-flota"
claude
```

**Después de cambiar una herramienta**, el servidor se reinicia solo, pero la sesión
del agente guarda la lista vieja: en Claude Code, `/mcp` y reconecta.

**Sin agente**, para ver qué devuelve una herramienta:
`npx @modelcontextprotocol/inspector`, con la URL y la cabecera.

### Reporte semanal

La tool `weekly_report` devuelve los indicadores de los últimos siete días, la
comparación con los siete anteriores y un resumen ejecutivo narrativo. Sin fechas usa
los 7 días completos hasta ayer; acepta `from`, `to`, `base` y `vehicle_type`. Solo la
pueden usar administradores y jefes de flota.

La misma información está en `/reportes/semanal` para quien prefiera verla en la app.
Para generar el reporte desde un cron:

```sh
npm run report:weekly
npm run report:weekly -- --from 2026-12-01 --to 2026-12-07 --base Cuenca
npm run report:weekly -- --json > reporte.json
```

La narrativa usa `RUMBO_LLM_BASE_URL`, `RUMBO_LLM_API_KEY` y `RUMBO_LLM_MODEL` de
`server/.env`. Si faltan o el gateway falla, el reporte se genera igual con un resumen
automático basado en las cifras.

### Escribir una herramienta

Una por archivo en `server/src/mcp/tools/`, agregada a la lista de
`server/src/mcp/tools/index.ts`. `search-vehicles.ts` es el ejemplo.

- El nombre, en inglés y en `snake_case`: `search_vehicles`.
- La descripción, y la de cada parámetro, en español: las lee un modelo al que le
  hablan en español. Di qué devuelve y cuándo usarla.
- Los parámetros, con zod.
- La lógica no se copia de la ruta: llama a la misma función de `server/src/services/`
  que usa la ruta REST.
- Los permisos son los de la ruta REST equivalente: si la ruta pide un rol, usa
  `forbidden(user, roles)` de `server/src/mcp/server.ts`.
- Solo lee: `annotations: { readOnlyHint: true }`. Un test falla si una herramienta
  no lo dice.
- Devuelve con `jsonResult(…)`, con las mismas claves que la API.

### En producción

La URL es `https://rumbo.167-233-243-251.sslip.io/mcp`. La base de producción no se
vuelve a sembrar al desplegar: no tiene los tokens fijos de los usuarios demo. Cada
token se crea en el servidor, con la base de producción y con el usuario `rumbo`:

```sh
ssh root@167.233.243.251 'cd /opt/rumbo/server && runuser -u rumbo -- env RUMBO_DATABASE_PATH=/var/lib/rumbo/rumbo.db node src/token.ts <correo> "<para qué es>"'
```

Sin `RUMBO_DATABASE_PATH`, el script crearía una base vacía al lado del código.

## Tests y lint

```sh
npm test       # Vitest, en server/ y en frontend/
npm run lint   # TypeScript y oxlint, en server/ y en frontend/
npm run check  # todo lo que corre la CI: npm test y npm run lint
```

La integración continua (CI) corre en GitHub Actions en cada push y en cada pull
request: `npm run check` en Linux, más la comprobación de que no falta ninguna
migración (`.github/workflows/ci.yml`). Los tests de `server/` corren también en
Windows y macOS. La CI avisa, pero no impide un push directo a `main`. Lo que impide
subir algo roto es `npm run deploy`: corre `npm run check` antes de subir, y no sube
si falla.

Si el equipo pasa a fusionar con pull requests, se puede exigir en GitHub que el
trabajo `check` esté en verde antes de fusionar (*Settings → Rules → Rulesets*,
«Require status checks to pass»). Con esa regla, un push directo a `main` con una
fusión hecha en local se rechaza: cambia la forma de trabajar del equipo.

Los tests de `server/` vigilan que los datos demo sigan al día con el esquema:

- **`every column has demo data`** (o `every table has demo data`) nombra la columna
  o la tabla que quedó vacía después de sembrar. Dale datos en `server/src/seed.ts`,
  o anótala en `NO_DEMO_DATA` (`server/test/seed-coverage.test.ts`) con el porqué.
- **`the migrations match the schema`** dice «Falta una migración» y muestra el SQL
  que falta: cambiaste `server/src/db/schema.ts` sin generar la migración. Corre
  `npx drizzle-kit generate` en `server/` y comete lo que genere.
- **La prueba de humo** (`server/test/smoke.test.ts`) entra con cada usuario demo y
  abre cada ruta `GET` sin parámetros. Si una responde 5xx, dice cuál.

## Pruebas en el navegador

`e2e/` tiene pruebas de punta a punta: un Chromium de verdad, manejado por
[Playwright](https://playwright.dev), recorre la app como la usa cada rol. Entra y
sale, crea vehículos y conductores, asigna, abre y completa órdenes, registra
viajes, crea usuarios y mira «En vivo». No son parte de `npm test`, de
`npm run check`, de la CI ni de `npm run deploy`: córrelas cuando quieras.

```sh
npm ci --prefix e2e   # una vez: instala Playwright
npm run test:e2e      # levanta su propia app y corre las pruebas
```

Sin nada más, `npm run test:e2e` compila el frontend y siembra una base nueva en una
carpeta temporal, y levanta el servidor de Node en un puerto libre, en
`http://rumbo-e2e.localhost:<puerto>`. Al terminar, detiene el servidor y borra la
carpeta. No toca `server/rumbo.db` ni `frontend/dist`.

Con `E2E_BASE_URL` no levanta nada: corre contra esa app, por ejemplo la de
`npm run dev`. Cada prueba crea sus propios datos con nombres únicos y no cuenta con
los del seed: puedes correrlas mientras usas la app. La prueba del GPS necesita la
clave del equipo en `E2E_DEVICE_KEY`; sin ella, se salta.

```sh
E2E_BASE_URL=http://rumbo.localhost:5173 E2E_DEVICE_KEY=rumbo-dev-gps npm run test:e2e
npm run test:e2e -- --grep-invert @node-only    # contra el backend antiguo en Python
npm run test:e2e -- --headed tests/trips.spec.ts  # una sola, viendo el navegador
```

Las pruebas marcadas `@node-only` prueban correcciones del paso a Node (el plan de la
migración, §8, y `formatDate`): contra Python fallan, y está bien. Si una prueba
falla, `npx playwright show-report` (dentro de `e2e/`) muestra qué vio el navegador
en cada paso.

Playwright busca su Chromium en `~/.cache/ms-playwright`. Si no está, bájalo con
`npx playwright install chromium` dentro de `e2e/`.

## Estructura

```
package.json        solo scripts: setup, dev, test, lint, check, seed, simulate, test:e2e…
server/
  drizzle/          migraciones .sql generadas por drizzle-kit
  src/config.ts     las variables RUMBO_* y server/.env
  src/clock.ts      la hora y el «hoy» de Ecuador
  src/db/           esquema de Drizzle, conexión y migrador
  src/api/          rutas de Hono por módulo
  src/schemas/      esquemas de zod de lo que entra
  src/services/     reglas de negocio
  src/app.ts        la app de Hono, sin escuchar puertos
  src/server.ts     lee la config, migra la base y escucha
  src/seed.ts       datos demo
  src/simulator.ts  simulador del GPS de la flota
  test/
frontend/
  src/pages/        pantallas
  src/components/   componentes compartidos
  src/api/          cliente de la API y tipos
e2e/                pruebas en el navegador (Playwright), con su package.json
scripts/            dev.ts, free-ports.ts y worktree.ts
deploy/             servicios systemd, Caddy, deploy.sh y prod-db.sh
```

## Despliegue

En producción corre un solo proceso: el servidor de Node sirve la API y el frontend
compilado.

```sh
npm run build   # compila el frontend en frontend/dist
npm start       # http://rumbo.localhost:8000
```

`npm run deploy` lo publica en <https://rumbo.167-233-243-251.sslip.io>: corre
`npm run check` (si falla, no sube nada), compila el frontend, copia el código al
servidor, instala Node 24 si hace falta, migra la base y reinicia el servicio y el
simulador del GPS, que en el servidor corre a velocidad real (`rumbo-simulator`). Los
archivos del servidor (sitio de Caddy y servicios systemd) están en `deploy/`. La clave
del GPS se genera en el servidor la primera vez, en `/etc/rumbo.env`. La base vive en
`/var/lib/rumbo/rumbo.db`; los datos de prueba se cargan solo cuando no hay base. La
base del backend en Python no se migró: quedó guardada en
`/var/lib/rumbo/rumbo-python-<fecha>.db`.

Con acceso SSH al servidor, `npm run prod-db` trae una copia de esa base a
`server/rumbo.db` y la migra a la rama actual; la base que había queda al lado,
como `server/rumbo-antes-<fecha>.db`. Se ingresa con los usuarios de producción.
