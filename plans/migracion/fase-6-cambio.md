# Fase 6: el cambio a Node y el borrado de Python

Hasta aquí, `make dev` seguía levantando el backend en Python. En esta fase el repo
pasa a Node de una vez: npm en vez de make, el despliegue con Node, una base nueva
en producción, y se borran `backend/`, el `Makefile` y todo lo de Python y uv. Al
terminar, el único requisito para trabajar en Rumbo es Node 24.

Antes de empezar, la compuerta 5 pasó y el plan de worktrees ya hizo sus fases 1, 2
y 3, con la fase 1 ya traída a `node` desde `main` (ver el orden en
[`../README.md`](../README.md)). Lee también `plans/worktrees/plan.md`: esta fase
toca archivos que ese plan creó.

## 1. Quién llega primero: el `package.json` de la raíz

El plan de worktrees corre **antes** que esta fase. Su fase 1 deja en la raíz un
`package.json` con `"setup"` (los comandos de Python y del frontend encadenados con
`&&`, sin `make`) y `"worktree"` (`node scripts/worktree.ts`), y agrega al `dev` del
`Makefile` la revisión de los lockfiles. Su fase 2 agrega los tests de la base y del
seed. Su fase 3 agrega el script `"check"` (tests, lint y deriva, todavía con
Python), la CI que lo corre y la línea de `deploy.sh` que lo corre antes de subir.

Esta fase **toma el relevo**:

- reescribe `"setup"`, `"dev"` y `"check"` para Node;
- agrega los scripts que faltan;
- **conserva** `"worktree"` y `scripts/worktree.ts` tal como los dejó ese plan,
  salvo cambiar `make dev` por `npm run dev` en lo que imprime;
- conserva la línea de `deploy.sh` que corre `npm run check`: no cambia, porque lo
  que cambia es el script;
- quita de la CI lo de Python (§5.6).

Si al llegar aquí falta algo de lo que ese plan prometía, no lo inventes: avisa.

## 2. `package.json` de la raíz

Solo scripts, **sin workspaces** (decisión 7 del plan): `server/` y `frontend/`
siguen con su propio `package.json` y su propio `package-lock.json`. La raíz no
tiene dependencias ni lockfile.

```json
{
  "name": "rumbo",
  "private": true,
  "type": "module",
  "engines": { "node": ">=24" },
  "scripts": {
    "setup": "npm ci --prefix server && npm ci --prefix frontend && npm --prefix server run seed",
    "dev": "node scripts/dev.ts",
    "test": "npm --prefix server test && npm --prefix frontend test",
    "lint": "npm --prefix server run lint && npm --prefix frontend run lint",
    "check": "npm test && npm run lint",
    "seed": "npm --prefix server run seed",
    "simulate": "node server/src/simulator.ts",
    "build": "npm --prefix frontend run build",
    "start": "npm --prefix server start",
    "deploy": "bash deploy/deploy.sh",
    "prod-db": "bash deploy/prod-db.sh",
    "worktree": "node scripts/worktree.ts"
  }
}
```

- `"type": "module"` hace que Node cargue `scripts/*.ts` como módulos ES.
- `&&` funciona igual en la terminal de Windows (npm usa `cmd.exe` ahí).
- `setup` siembra siempre, como hoy `make setup`: es para una carpeta nueva. El
  seed borra la base, migra y siembra (fase 3, §2.2).
- `check` es lo que corren la CI y `deploy.sh`. Los tests de `server/` ya incluyen
  la prueba de deriva del esquema (plan de worktrees, fase 2), y la CI agrega su
  paso de git (`npx drizzle-kit generate` y `git diff --exit-code` /
  `git status --porcelain` sobre `server/drizzle`). No se usa `drizzle-kit check`.
- `simulate` va directo a `node` para que los argumentos pasen tal cual:
  `npm run simulate -- --speed 30`.
- `deploy` y `prod-db` siguen en bash: corren en una máquina con SSH al servidor.
  En Windows, desde WSL o Git Bash.
- El `lint` de `server/` existe desde la fase 1. Los `scripts/*.ts` de la raíz
  también se revisan con TypeScript: agrega `"../scripts"` al `include` de
  `server/tsconfig.json` y comprueba que `npm --prefix server run lint` los ve.

## 3. `scripts/free-ports.ts`

Port de `scripts/free_ports.py`. Busca el primer par libre a partir de dos puertos.

```ts
export function isFree(port: number): Promise<boolean>;
export function freePair(api: number, web: number, tries = 100): Promise<[number, number]>;
```

- `isFree` crea un `net.Server`, hace `listen({ port, host: "127.0.0.1", exclusive: true })`
  y lo cierra. Si `listen` da error (`EADDRINUSE` o `EACCES`), el puerto está ocupado.
- **La misma regla que hoy.** Python pone `SO_REUSEADDR` para que un puerto recién
  liberado (en `TIME_WAIT`) cuente como libre, igual que lo ven uvicorn y Vite. En
  Node no hay que pedirlo: en Linux y macOS, libuv pone `SO_REUSEADDR` en todo
  servidor TCP. En Windows ese problema no existe para un puerto que escucha, y
  libuv no usa `SO_REUSEADDR` ahí (en Windows significa otra cosa: dejaría
  «robar» un puerto ocupado). Resultado: la misma respuesta en los tres sistemas,
  sin código especial.
- Python solo hace `bind`; Node tiene que hacer `listen`. Para esta pregunta da lo
  mismo.
- Como programa: `node scripts/free-ports.ts 8000 5173` imprime `8000 5173` (o
  `8001 5174`…). Sin par libre, imprime en stderr
  `No hay puertos libres desde 8000 y 5173.` y sale con 1.
- Test en `server/test/free-ports.test.ts`: elige un par alto al azar `(p, q)` (por
  ejemplo, entre 40000 y 50000, con `q = p + 1000`), ocupa `p` y `q` con dos
  servidores, y comprueba que `freePair(p, q)` da `[p + 1, q + 1]`. Así no choca con
  un `npm run dev` abierto en 8000 y 5173.

## 4. `scripts/dev.ts`: `npm run dev`

Hace lo que hacía `make dev`, más ponerse al día, sin bash:

1. **Dependencias al día.** Para `server/` y `frontend/`: si `node_modules/.package-lock.json`
   no existe, o si `package-lock.json` es más nuevo que él, corre `npm ci` en esa
   carpeta. npm reescribe `node_modules/.package-lock.json` en cada instalación, así
   que sirve de marca de «instalé con este lockfile». Al cambiar de rama, git deja el
   lockfile con la hora del cambio: si cambió, se reinstala; si no, no. Un falso
   positivo solo cuesta un `npm ci`.
2. **Migraciones.** No hace nada aparte: el servidor aplica las pendientes al
   arrancar (fase 1, §10.7).
3. **Nunca siembra.** Si la base (`RUMBO_DATABASE_PATH`, por omisión `server/rumbo.db`)
   no existe, imprime `==> No hay base todavía: corre npm run seed` y sigue.
4. **Puertos.** `freePair(RUMBO_API_PORT ?? 8000, RUMBO_WEB_PORT ?? 5173)`.
5. **El aviso.** Imprime
   `==> Rumbo en http://<carpeta>.localhost:<web> (API en el puerto <api>)` y, en
   otra línea, `==> Simulador: npm run simulate -- --url http://127.0.0.1:<api>`.
   `<carpeta>` es el nombre de la carpeta del repo, como en `vite.config.ts`.
6. **Los dos procesos.** Con `child_process.spawn` de `process.execPath` (el mismo
   `node`), no de `npm`, porque en Windows `npm` es un `.cmd` que no se lanza sin
   shell:
   - el servidor: `node --watch src/server.ts`, en `server/`;
   - Vite: `node node_modules/vite/bin/vite.js`, en `frontend/`;
   - los dos con `stdio: "inherit"` y `RUMBO_API_PORT` y `RUMBO_WEB_PORT` en el
     entorno.
7. **Al salir, los dos.** Con Ctrl+C (`SIGINT`), con `SIGTERM`, o si uno de los dos
   termina solo, mata al otro y sale con el código del que terminó. Es lo que hacía
   `trap 'kill 0'`.

Comprueba en Windows que, tras Ctrl+C, los dos puertos quedan libres (que
`node --watch` no deja a su hijo vivo). Si queda, anótalo en el README y en el
commit.

## 5. `deploy/`

### 5.1 Node en el servidor: el repositorio de NodeSource

Se instala con el repositorio apt de NodeSource para la rama 24:

```sh
if ! node --version 2>/dev/null | grep -q '^v24\.'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
```

Por qué este y no el tarball oficial: el servidor ya usa apt (Caddy). Con el
repositorio, los parches de seguridad de Node 24 llegan con el `apt upgrade` de
siempre, sin que nadie se acuerde de bajarlos, y `node` queda en `/usr/bin/node`,
la ruta que usan los servicios de systemd. El tarball fija una versión exacta, pero
cada parche sería un paso a mano.

### 5.2 `deploy.sh`

Lo que se conserva: las comprobaciones locales (en `main`, sin cambios, igual a
`origin/main`), la línea que corre `npm run check` antes de subir (la agregó la
fase 3 del plan de worktrees), el build del frontend en la máquina local, el
usuario `rumbo`, `/var/lib/rumbo`, la clave del GPS en `/etc/rumbo.env` (no se
regenera) y el Caddyfile.

Lo que cambia, en orden:

1. `rsync` de `server/` (sin `node_modules`, `*.db`, `.env`) y `deploy/` a
   `/opt/rumbo/`, y de `frontend/dist` como hoy.
2. En el servidor: Node 24 (§5.1) en vez de uv.
3. `cd /opt/rumbo/server && npm ci --omit=dev`. Migrar no necesita `drizzle-kit`: el
   migrador está en `drizzle-orm` (fase 1, §8).
4. `systemctl stop rumbo-simulator rumbo` antes de tocar la base.
5. **La base de Python se guarda y se empieza de cero** (decisión 10). Si
   `/var/lib/rumbo/rumbo.db` existe y tiene la tabla `alembic_version`, es la de
   Python: se mueve a `/var/lib/rumbo/rumbo-python-AAAAMMDD.db` (con su
   `-journal`, si hay). La comprobación, con `node:sqlite` en solo lectura:

   ```sh
   node --input-type=module -e '
     import { DatabaseSync } from "node:sqlite";
     const db = new DatabaseSync(process.argv[1], { readOnly: true });
     const py = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get("alembic_version");
     process.exit(py ? 0 : 1);
   ' /var/lib/rumbo/rumbo.db
   ```

   Va con un comentario: «Solo para el paso de Python a Node; se puede quitar
   después». Nunca borra la base vieja.
6. Como `rumbo`, con `RUMBO_DATABASE_PATH=/var/lib/rumbo/rumbo.db`: si la base no
   existe (ahora, tampoco tras moverla), `node src/seed.ts`, que la crea, la migra y
   la siembra; si existe, `node src/db/migrate.ts`. Por ejemplo,
   `runuser -u rumbo -- env RUMBO_DATABASE_PATH=… node src/db/migrate.ts`.
7. Borra lo de Python en el servidor: `rm -rf /opt/rumbo/backend` y
   `rm -f /usr/local/bin/uv /usr/local/bin/uvx`.
8. Instala las unidades, `daemon-reload`, `enable`, `start` de las dos (ya estaban
   paradas) y recarga Caddy, como hoy.

### 5.3 Los servicios

`rumbo.service`:

```ini
WorkingDirectory=/opt/rumbo/server
Environment=RUMBO_DATABASE_PATH=/var/lib/rumbo/rumbo.db
Environment=RUMBO_COOKIE_SECURE=true
Environment=RUMBO_API_PORT=8083
Environment=RUMBO_FRONTEND_DIST=/opt/rumbo/frontend/dist
EnvironmentFile=/etc/rumbo.env
ExecStart=/usr/bin/node src/server.ts
```

El puerto 8083, que hoy va como argumento de uvicorn, pasa a `RUMBO_API_PORT`. El
resto (usuario, `Restart`, `MemoryMax=256M`, el endurecimiento,
`ReadWritePaths=/var/lib/rumbo`) no cambia.

`rumbo-simulator.service`:

```ini
WorkingDirectory=/opt/rumbo/server
EnvironmentFile=/etc/rumbo.env
ExecStart=/usr/bin/node src/simulator.ts --url http://127.0.0.1:8083 --speed 1
```

`MemoryMax=128M` puede quedar justo para Node. Tras el despliegue, mira la memoria
con `systemctl status rumbo-simulator` después de una hora. Si pasa de 100 MB, súbelo
a 192M en el mismo commit.

### 5.4 Caddy

El `Caddyfile` no cambia: `/api/live/stream` sigue sin comprimir y con
`flush_interval -1`, y el resto con `encode zstd gzip`. El puerto sigue siendo 8083.

### 5.5 `prod-db.sh`

Hasta esta fase, `make prod-db` trae la base de Python, que no se puede migrar con
Drizzle: no sirve para `server/` (plan §9). Desde aquí trae la base nueva. Igual que
hoy, con tres cambios:

- La copia en el servidor usa la función `backup(sourceDb, path)` de `node:sqlite`
  (existe desde Node 23.8; devuelve una promesa). Corre como `rumbo`, con la base
  abierta en solo lectura:

  ```sh
  runuser -u rumbo -- node --input-type=module -e '
    import { DatabaseSync, backup } from "node:sqlite";
    const src = new DatabaseSync("/var/lib/rumbo/rumbo.db", { readOnly: true });
    await backup(src, process.argv[1]);
    src.close();
  ' "$tmp"
  ```

- El destino local es `server/rumbo.db`, y la base que había queda como
  `server/rumbo-antes-AAAAMMDD-HHMMSS.db`.
- Migra con `node server/src/db/migrate.ts` en vez de alembic.

La comprobación de `SQLite format 3` y el resto quedan igual.

### 5.6 La CI

En `.github/workflows/ci.yml` (plan de worktrees, fase 3), quita lo de Python: el
paso de `astral-sh/setup-uv` y `cd backend && uv sync --frozen`. El resto queda:
instala `server/` y `frontend/`, corre `npm run check` y el paso de deriva de git.

## 6. El frontend: `formatDate`

La decisión 16 del plan pide corregir `formatDate` en `frontend/src/lib/format.ts`:
hoy lee `"2026-03-01"` como medianoche UTC y muestra `28/02/2026`. Va aquí, en su
propio commit, y es el único cambio en `frontend/` de toda la migración:

- Si el valor es una fecha sin hora (`/^\d{4}-\d{2}-\d{2}$/`), se arma
  `DD/MM/AAAA` con sus partes, sin pasar por `Date`.
- Si trae hora (`opened_at` también pasa por `formatDate`), se formatea como hoy, en
  `America/Guayaquil`.
- Tests en `format.test.ts`, en la frontera de las 19:00–24:00 de Ecuador, cuando
  en UTC ya es el día siguiente:
  - `formatDate("2026-03-01")` da `01/03/2026`;
  - `formatDate("2026-03-02T00:00:00Z")` (19:00 del 1 en Ecuador) da `01/03/2026`;
  - `formatDate("2026-03-02T02:30:00Z")` (21:30 del 1) da `01/03/2026`;
  - `formatDate("2026-03-02T04:59:00Z")` (23:59 del 1) da `01/03/2026`;
  - `formatDate("2026-03-02T05:00:00Z")` (00:00 del 2) da `02/03/2026`.

  Los cinco pasan con cualquier zona del proceso:
  `TZ=America/Guayaquil npm --prefix frontend test` y
  `TZ=Asia/Tokyo npm --prefix frontend test`.

## 7. El borrado

- `backend/` entero, el `Makefile`, `scripts/free_ports.py` y el `scripts/worktree`
  en bash si todavía existe (el plan de worktrees lo pasó a `.ts`).
- Lo de uv y Python que quede: `pyproject.toml`, `uv.lock`, `.python-version`.
- `.gitignore`: quita el bloque `# Python`. El comentario de la base pasa a «se
  genera con npm run setup». `*.db` cubre `server/rumbo.db`.
- `.worktreeinclude` no cambia: `.env` y `.env.*` cubren `server/.env`.
- Busca restos: `git grep -n -E 'make |uv run|backend/|alembic|pytest|ruff'` fuera
  de `plans/` no debe dar nada.

## 8. El README

Se reescribe para Node. Lo que lleva:

- La descripción de la app, igual. En «Tecnología», el backend pasa a «Node 24,
  Hono, Drizzle, SQLite (`node:sqlite`)».
- **Requisitos:** Node 24. Nada más. (fnm, nvm o mise leen `.node-version`.)
- **Puesta en marcha:** `npm run setup` y `npm run dev`. `npm run dev` se pone al
  día solo (dependencias y migraciones) y toma el par de puertos libre siguiente.
- La tabla de usuarios demo, como está, con la contraseña `rumbo2026`.
  `npm run seed` rehace la base desde cero: la borra, la migra y la siembra. Detén
  `npm run dev` antes (en Windows no se puede borrar una base abierta).
- **Worktrees:** `npm run worktree -- <rama>` y cómo se borra, con el texto que dejó
  el plan de worktrees.
- **Simulador:** `npm run simulate` y `npm run simulate -- --speed 30`, con la
  URL que imprime `npm run dev` si el puerto no es el 8000.
- **Tests y lint:** `npm test` (vitest en los dos), `npm run lint` y
  `npm run check`, con el texto que dejó la fase 3 del plan de worktrees.
- **Estructura:** la de `server/` (§6 del plan) en vez de la de `backend/`.
- **Despliegue:** `npm run build`, `npm start`, `npm run deploy` y `npm run prod-db`,
  con lo que dice hoy (base en `/var/lib/rumbo/rumbo.db`, clave en `/etc/rumbo.env`)
  y la base de Python guardada en `/var/lib/rumbo/rumbo-python-<fecha>.db`.
- Ya no hace falta un bloque aparte para Windows: los comandos son los mismos.
  Solo una línea: `deploy` y `prod-db` piden bash (WSL o Git Bash).

## 9. Commits

- «Pasa los comandos del repo de make a npm»: `package.json` de la raíz (con
  `check`), `scripts/free-ports.ts`, `scripts/dev.ts` y el cambio en
  `scripts/worktree.ts`.
- «Corrige formatDate, que mostraba un día antes»: §6, con sus tests.
- «Despliega con Node y guarda la base de Python»: `deploy/` y la CI sin Python.
- «Borra el backend en Python»: §7.
- «Reescribe el README para Node».

Después, la fusión y el despliegue, en el orden de la compuerta.

## Compuerta 6

Va en dos partes, en este orden. Primero, todo en local, en la rama `node`. Después,
la fusión y el despliegue.

**En local, en `node`:**

- [ ] **Clon nuevo:** `git clone -b node <repo>` en una carpeta vacía,
      `npm run setup` y `npm run dev`. Abre `http://<carpeta>.localhost:5173`, entra
      con `admin@rumbo.ec` / `rumbo2026` y recorre las pantallas.
- [ ] `npm run dev` otra vez, sin cambios: no corre `npm ci`. Tras tocar
      `server/package-lock.json` (`touch`), sí, y solo en `server/`.
- [ ] **Dos worktrees a la vez:** `npm run worktree -- prueba --base node`,
      `npm run dev` en las dos carpetas. La segunda toma 8001 y 5174; las dos
      funcionan y no se pisan la sesión. Ctrl+C deja los cuatro puertos libres.
      Después, `npm run worktree -- rm prueba` y `git branch -D prueba`.
- [ ] `npm run simulate -- --speed 30` mueve «En vivo».
- [ ] `npm run check` pasa: es `npm test` y `npm run lint`.
      `grep -n make package.json` no encuentra nada.
- [ ] Los tests de `formatDate` de §6 pasan con `TZ=America/Guayaquil` y con
      `TZ=Asia/Tokyo`, y `git diff $(git merge-base main HEAD) -- frontend` solo
      muestra `src/lib/format.ts` y su test.
- [ ] Un push de `node` corre la CI sin Python y queda en verde.
- [ ] «(persona o CI)» En Windows: `npm run setup` y `npm run dev` funcionan sin
      bash. El trabajo `server-os` de la CI cuenta para los tests de `server/`; el
      `dev` lo prueba una persona.
- [ ] **Nada de Python en el repo:** `git ls-files | grep -E '\.py$|pyproject|uv.lock'`
      no imprime nada.

**Después, la fusión y el despliegue,** cuando todo lo anterior está marcado:

1. En `main`: `git merge --no-ff node` con el mensaje «Fusiona node: el backend en
   Node», y `git push origin main`.
2. Desde `main`, `npm run deploy`. `deploy.sh` exige estar en `main`, igual a
   `origin/main`: por eso no se despliega desde `node`.

- [ ] **Despliegue:** `npm run deploy` corre `npm run check` antes, sube, guarda
      `/var/lib/rumbo/rumbo-python-<fecha>.db`, crea una base nueva sembrada, y
      <https://rumbo.167-233-243-251.sslip.io> funciona con los usuarios demo.
      `systemctl status rumbo rumbo-simulator` muestra los dos activos con `node`,
      y «En vivo» se mueve (de 05:00 a 19:00 de Ecuador salen camiones).
- [ ] Un segundo `npm run deploy` no toca la base.
- [ ] `npm run prod-db` trae la base nueva a `server/rumbo.db`.
- [ ] En el servidor no existe `/opt/rumbo/backend`.
