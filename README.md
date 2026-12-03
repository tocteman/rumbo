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
- Node.js 22 o superior (o 20.19+)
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

Para trabajar en varias ramas a la vez, `make worktree name=<rama>` crea
`../rumbo-<rama>` con su propia base y la deja lista; ahí `make dev` toma el par
de puertos libre siguiente. Al fusionar la rama, `git worktree remove` la borra.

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
make test    # pytest y Vitest
make lint    # ruff y oxlint
```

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

`make deploy` lo publica en <https://rumbo.167-233-243-251.sslip.io>: compila el
frontend, copia el código al servidor, migra la base y reinicia el servicio y el
simulador del GPS, que en el servidor corre a velocidad real (`rumbo-simulator`). Los
archivos del servidor (sitio de Caddy y servicios systemd) están en `deploy/`. La clave
del GPS se genera en el servidor la primera vez, en `/etc/rumbo.env`. La
base vive en `/var/lib/rumbo/rumbo.db`; los datos de prueba se cargan solo la
primera vez.

Con acceso SSH al servidor, `make prod-db` trae una copia de esa base a
`backend/rumbo.db` y la migra a la rama actual; la base que había queda al lado,
como `backend/rumbo-antes-<fecha>.db`. Se ingresa con los usuarios de producción.
