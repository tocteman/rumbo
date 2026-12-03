# Rumbo

Gestión de flota de **Transportes Rumbo Austral**, para nuestras sedes de Cuenca
y Guayaquil:

- **Tablero:** estado de la flota, mantenimientos por atender y vehículos sin conductor.
- **Vehículos:** ficha con kilometraje, mantenimiento, conductores, órdenes y viajes.
- **Mantenimiento:** planes por kilometraje o por tiempo y su historial.
- **Órdenes de trabajo:** el trabajo del taller, de abierta a completada.
- **Conductores:** licencias y asignación a vehículos.
- **Viajes:** salidas y llegadas entre ciudades.
- **Usuarios:** administrador, jefe de flota y mecánico, cada uno con sus permisos.

Tecnología:

- **Backend:** Python 3.12, FastAPI, SQLAlchemy 2, SQLite.
- **Frontend:** React, TypeScript, Vite, Tailwind CSS y [Kumo](https://kumo-ui.com) (sistema de diseño). Los componentes compartidos están en `src/components/` (`ui.tsx` reúne los controles); `npm run lint` rechaza colores sueltos de Tailwind: usa los tokens de Kumo.

## Requisitos

- [uv](https://docs.astral.sh/uv/) (instala Python 3.12 si hace falta)
- Node.js 24 o superior
- `make` (opcional; abajo están los comandos sin `make`)

## Puesta en marcha

```sh
make setup   # instala dependencias, crea la base y carga los datos de prueba
make dev     # levanta API (puerto 8000) y frontend (puerto 5173), o el par libre siguiente
```

Abre <http://rumbo.localhost:5173> e ingresa con uno de los usuarios demo; la
contraseña de todos es `rumbo2026`:

| Usuario | Correo | Rol |
|---|---|---|
| Gabriela Peña | `admin@rumbo.ec` | Administrador |
| Jorge Calle | `flota@rumbo.ec` | Jefe de flota |
| Luis Quezada | `taller@rumbo.ec` | Mecánico |

`make seed` vuelve a cargar los datos de prueba desde cero.

Si clonaste el repo en otra carpeta, el host es `<carpeta>.localhost`.

Sin `make` (por ejemplo, en Windows):

```sh
cd backend
uv sync
uv run alembic upgrade head
uv run python -m app.seed
uv run uvicorn app.main:app --reload --port 8000

# en otra terminal
cd frontend
npm ci
npm run dev
```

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

- **Su base**, `backend/rumbo.db`: migra o borra datos sin afectar a las demás.
- **Sus puertos:** `make dev` toma el primer par libre desde 8000 y 5173.
- **Su host:** `http://rumbo-<rama>.localhost:<puerto>`. Las cookies se separan
  por host y no por puerto: con hosts distintos, iniciar sesión en una carpeta no
  te saca de otra.

Al crearla, se copian los archivos ignorados que la app necesita (`.env` y
parecidos) según `.worktreeinclude`.

`make dev` pone la carpeta al día cada vez que arranca: instala el frontend si
cambió su `package-lock.json` y aplica las migraciones pendientes. Nunca vuelve a
sembrar: tus datos de prueba se quedan como los dejaste. Para datos frescos,
`make seed`. Para datos de producción, entra a la carpeta y corre `make prod-db`.

`rm` no borra una carpeta con cambios sin cometer ni una rama sin fusionar: te
dice qué pasó y no hace nada más. Córrelo desde otra carpeta, no desde la que
borras.

En Windows, sin `make`, `npm run worktree` crea la carpeta y la deja lista igual
(pide uv y Node). Para levantar la app ahí, usa los comandos de «Sin `make`».

Otros arneses, como Claude Code (`claude --worktree`), crean sus worktrees en otra
parte. Ahí corre `npm run setup` una vez.

## Simulador del GPS

La pantalla **En vivo** muestra los viajes en curso a medida que los camiones mandan
su posición. Sin camiones de verdad, el simulador hace de GPS: mueve los viajes
abiertos por sus carreteras, reporta incidentes (derrumbes y neblina en la sierra,
controles, llantas ponchadas), cierra los viajes al llegar y despacha camiones nuevos.

```sh
make dev               # en una terminal
make simulate          # en otra: tiempo real
make simulate SPEED=30 # acelerado: un viaje de 4 horas dura 8 minutos
```

Habla con la API por HTTP con la clave del equipo, `RUMBO_DEVICE_KEY` (en desarrollo,
`rumbo-dev-gps`). En producción la clave se define en el entorno del servicio y el
simulador la lee de la misma variable.

## Tests y lint

```sh
make test      # pytest y Vitest
make lint      # ruff y oxlint
npm run check  # todo lo que corre la CI: tests y lint del frontend, de server/ y del backend
```

`npm run check` no pide `make`: corre igual en Windows (con uv instalado).

La integración continua (CI) corre en GitHub Actions en cada push y en cada pull
request: `npm run check` en Linux, más la comprobación de que no falta ninguna
migración (`.github/workflows/ci.yml`). Los tests de `server/` corren también en
Windows y macOS. La CI avisa, pero no impide un push directo a `main`. Lo que impide
subir algo roto es `make deploy`: corre `npm run check` antes de subir, y no sube si
falla.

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

## Estructura

```
backend/
  app/api/          endpoints por módulo
  app/models/       modelos SQLAlchemy
  app/schemas/      esquemas Pydantic
  app/services/     reglas de negocio
  app/maintenance.py  planes y registros de mantenimiento
  app/simulator.py  simulador del GPS de la flota
  migrations/       migraciones de Alembic
  tests/
frontend/
  src/pages/        pantallas
  src/components/   componentes compartidos
  src/api/          cliente de la API y tipos
```

## Despliegue

En producción corre un solo proceso: FastAPI sirve la API y el frontend compilado.

```sh
make build   # compila el frontend en frontend/dist
make start   # http://rumbo.localhost:8000
```

`make deploy` lo publica en <https://rumbo.167-233-243-251.sslip.io>: corre
`npm run check` (si falla, no sube nada), compila el frontend, copia el código al servidor, migra la base y reinicia el servicio y el
simulador del GPS, que en el servidor corre a velocidad real (`rumbo-simulator`). Los
archivos del servidor (sitio de Caddy y servicios systemd) están en `deploy/`. La clave
del GPS se genera en el servidor la primera vez, en `/etc/rumbo.env`. La
base vive en `/var/lib/rumbo/rumbo.db`; los datos de prueba se cargan solo la
primera vez.

Con acceso SSH al servidor, `make prod-db` trae una copia de esa base a
`backend/rumbo.db` y la migra a la rama actual; la base que había queda al lado,
como `backend/rumbo-antes-<fecha>.db`. Se ingresa con los usuarios de producción.
