# Fase 1: una carpeta por rama

Al terminar, `npm run worktree -- <rama>` crea `../rumbo-<rama>` lista para
`make dev`, en Linux, macOS y Windows, y `make dev` pone la carpeta al día cada vez
que arranca. El backend sigue en Python: esta fase no toca `backend/` ni `server/`.

Corre cuando quieras, en paralelo con la migración. No dependas de nada de
`server/`.

## 1. Antes de empezar

- **Comprueba que `main` tiene lo que este plan da por hecho:**
  `git ls-tree --name-only main -- plans scripts/worktree scripts/free_ports.py .worktreeinclude`
  lista las cuatro rutas. Si falta alguna, detente y avisa: no sigas.
- Trabaja en la rama `worktrees`, nueva, creada desde `main`
  (`git switch -c worktrees main`; ver `plans/README.md`). Al pasar la compuerta, se
  fusiona a `main`.
- **Node 22.18 o más nuevo.** Desde esa versión Node corre archivos `.ts` sin
  opciones extra, quitando los tipos al cargar. La migración pide Node 24 (su
  decisión 1); con 24 también funciona. En Node 20 el script no corre: el README
  lo dice (§7).
- Lee `scripts/worktree`, el script de bash sin cometer. Está probado y es la
  especificación: el script en Node hace lo mismo, con los agregados de §2.3.
- Solo TypeScript «borrable», como en la migración: nada de `enum`, `namespace` ni
  parámetros-propiedad. Los imports de Node con prefijo: `node:child_process`,
  `node:fs`, `node:path`.

## 2. `scripts/worktree.ts`

### 2.1 Uso

```sh
npm run worktree -- <rama>                 # crea o reabre ../rumbo-<rama>
npm run worktree -- <rama> --base <otra>   # rama nueva desde <otra> en vez de main
npm run worktree -- rm <rama>              # borra la carpeta y, si está fusionada, la rama
```

El `--` es de npm: sin él, npm se queda con las opciones. También se lee la
variable `BASE`, como en bash. `--base` existe porque fijar una variable de entorno
es distinto en cada terminal de Windows.

Sin argumentos, o con uno que no se entiende, imprime el uso y sale con código 1.

### 2.2 Qué hace

**Crear** (`<rama>`):

1. La carpeta principal es el padre de `git rev-parse --path-format=absolute
   --git-common-dir`. Así, aunque lo corras desde otro worktree, las carpetas nuevas
   quedan al lado de la principal, y los archivos se copian desde la principal.
2. La carpeta es `<principal>-<rama con "/" cambiado por "-">`.
3. Si la carpeta ya existe, imprime cómo entrar (paso 7) y termina con código 0.
4. Si no existe:
   - si la rama existe en local (`refs/heads/<rama>`) o en `origin`
     (`refs/remotes/origin/<rama>`): `git worktree add <carpeta> <rama>`. Para una
     rama que solo está en `origin`, git crea la rama local que la sigue.
   - si no: `git worktree add -b <rama> <carpeta> <base>`.
5. Copia los archivos de `.worktreeinclude` (§2.4).
6. Corre `npm run setup` dentro de la carpeta nueva. Si falla, no borra nada: dice
   qué falló y que puede correr `npm run setup` ahí cuando lo arregle. Sale con
   código 1.
7. Imprime `==> Listo: cd <carpeta> && make dev`, con la ruta en el formato del
   sistema (barras invertidas en Windows).

**Borrar** (`rm <rama>`):

1. `git worktree remove <carpeta>`, sin `--force`. Si git se niega (cambios sin
   cometer, archivos nuevos sin cometer, un archivo abierto en Windows), muestra el
   mensaje de git, agrega «no se borró nada» y sale con código 1. Los archivos
   ignorados (la base, `node_modules`, `.env`) no cuentan como cambios: se borran
   con la carpeta. Eso es lo que se quiere: son desechables.
2. `git branch -d <rama>`. Si git se niega porque la rama no está fusionada, imprime
   `==> La rama <rama> sigue ahí: no está fusionada.` y sale con código 0, como en
   bash.

### 2.3 Agregados sobre el script de bash

- **Antes de decidir si la rama existe, `git fetch origin --quiet`.** Sin eso, una
  rama de otra persona que todavía no bajaste se crearía como rama nueva desde
  `main`, con el mismo nombre. Si no hay red, sigue con lo que hay y avisa en una
  línea.
- **Antes de `git worktree add`, `git worktree prune`.** Si alguien borró una carpeta
  a mano, git la sigue teniendo registrada y se niega a crearla de nuevo.
- **Si la carpeta existe pero no es un worktree de este repo** (no aparece en
  `git worktree list --porcelain`), avisa y no hace nada.
- **`rm` desde dentro de la carpeta que se borra** no funciona en Windows: si el
  directorio actual está dentro de la carpeta, dilo y pide correrlo desde otra.
- **Nombres:** si, después de cambiar `/` por `-`, el nombre tiene algo fuera de
  `a-z`, `0-9` y `-`, avisa que la carpeta también es el host
  (`<carpeta>.localhost`) y que conviene un nombre en minúsculas. Es un aviso, no un
  error. Los caracteres que Windows no acepta en carpetas (`<>:"|?*\`) sí son un
  error.

### 2.4 Copiar lo de `.worktreeinclude`

Se copia un archivo si **las dos** cosas son ciertas:

- calza con un patrón de `.worktreeinclude`:
  `git -C <principal> ls-files --others --ignored --exclude-from=.worktreeinclude`;
- git lo ignora según `.gitignore`: pasa esa lista por
  `git -C <principal> check-ignore --stdin`, que devuelve solo los ignorados.

El script de bash solo hace lo primero, así que copiaría también un archivo sin
cometer que no está ignorado. Claude Code hace las dos cosas; este script también.

Descarta cualquier ruta dentro de `node_modules/` o `.venv/`. Copia con
`fs.cpSync(origen, destino, { preserveTimestamps: true })`, creando las carpetas
que falten. Imprime una línea por archivo copiado.

### 2.5 Cómo lanzar procesos (Windows)

- `git`: `spawnSync("git", args, { cwd, stdio })` con los argumentos en un arreglo,
  nunca un texto armado a mano. Así funcionan las rutas con espacios.
- `npm`: en Windows es `npm.cmd`, y desde Node 20.12 un `.cmd` no se lanza sin shell.
  Cuando el script corre con `npm run`, npm deja en `process.env.npm_execpath` la ruta
  de su propio programa. Lanza `spawnSync(process.execPath, [npm_execpath, "run",
  "setup"], { cwd: carpeta, stdio: "inherit" })`: es Node lanzando Node, sin shell.
  Si `npm_execpath` no está (alguien corrió `node scripts/worktree.ts` a mano), usa
  `"npm"` con `shell: process.platform === "win32"`.
- Usa `cwd` en vez de `cd`.
- Sale con el código del proceso que falló.

### 2.6 Forma del archivo

Funciones pequeñas, para que se lea de arriba abajo:

```ts
function git(args: string[], opts?: { cwd?: string; capture?: boolean }): { ok: boolean; out: string };
function mainCheckout(): string;                          // la carpeta principal
function folderFor(main: string, branch: string): string; // <principal>-<rama>
function create(branch: string, base: string): number;    // código de salida
function remove(branch: string): number;
function copyIncluded(main: string, dir: string): void;
function runSetup(dir: string): boolean;
```

Comentarios y mensajes en español; nombres en inglés. Un comentario arriba con el
uso, como el de bash. Sin dependencias: solo módulos `node:`.

Cuando el script en Node pase la compuerta, borra `scripts/worktree` (el de bash).
Nunca se cometió.

## 3. El `package.json` de la raíz

```json
{
  "name": "rumbo",
  "private": true,
  "type": "module",
  "scripts": {
    "setup": "npm ci --prefix frontend && cd backend && uv sync && uv run alembic upgrade head && uv run python -m app.seed",
    "worktree": "node scripts/worktree.ts"
  }
}
```

- Solo scripts. Sin `dependencies` y sin `workspaces` (decisión 7 de la migración).
  No hay `package-lock.json` en la raíz; si `npm` crea uno, no lo cometas.
- `"type": "module"` para que Node lea `scripts/*.ts` como módulos de ES.
- `setup` hace lo mismo que `make setup`, pero **sin `make`**: una cadena de comandos
  con `&&`, que funciona igual en `sh` y en el `cmd` de Windows (npm corre los
  scripts con uno u otro). El frontend va primero con `--prefix` para que el único
  `cd` sea el último. Así `npm run worktree` deja la carpeta lista también en
  Windows, con uv y Node instalados. La fase 6 de la migración reescribe `setup`
  para Node.
- Si cambias `make setup` en el `Makefile`, cambia también `setup` aquí: hacen lo
  mismo hasta que la migración borre el `Makefile`.

## 4. `.worktreeinclude`

Comete el archivo que ya existe sin cometer en la raíz:

```
# Archivos ignorados por git que se copian a cada carpeta nueva de
# npm run worktree (y a los worktrees de Claude Code). Mismo formato que .gitignore.
.env
.env.*
```

Solo cambia la primera línea del comentario (`scripts/worktree` → `npm run worktree`).
Sin barra al principio, `.env` calza en cualquier carpeta: `backend/.env` hoy,
`server/.env` después de la migración.

## 5. `make dev` se pone al día

Agrega al comienzo del objetivo `dev` del `Makefile`, antes de buscar puertos:

- **Instalar si cambió el lockfile:** si `frontend/package-lock.json` es más nuevo
  que `frontend/node_modules/.package-lock.json`, o este no existe, corre
  `cd frontend && npm ci`. En el shell de `make`: `[ a -nt b ]`, que es cierto
  también cuando `b` no existe. Imprime una línea que diga por qué instala.
- **El backend no necesita esa comprobación:** `uv run` ya sincroniza el entorno
  con `uv.lock` antes de correr.
- **Migrar:** `cd backend && uv run alembic upgrade head`. Sin cambios pendientes,
  tarda menos de un segundo y no imprime nada importante.
- **Nunca** llamar a `seed` desde `dev`.

Esta es la regla de la decisión 7 del plan. La fase 6 de la migración la pasa a
`scripts/dev.ts`, con los lockfiles de `server/` y `frontend/`.

## 6. `make worktree` apunta al script

Reemplaza el objetivo `worktree` del `Makefile` (y su comentario) por uno que solo
explica el cambio y sale con error:

```
worktree:
	@echo "Ahora es: npm run worktree -- <rama>  (y npm run worktree -- rm <rama>)" >&2; exit 1
```

La opción `prod=1` desaparece. Para trabajar con una copia de producción, entra a la
carpeta y corre `make prod-db`. El README lo dice.

## 7. README

- **Requisitos:** «Node.js 22.18 o superior (24 recomendado)». Es lo que pide
  `scripts/worktree.ts`. La fase 1 de la migración lo cambia a «Node.js 24» cuando
  agrega `.node-version`.
- Reemplaza el párrafo que empieza «Para trabajar en varias ramas a la vez» por una
  sección **«Trabajar en varias ramas»**, después de «Puesta en marcha». Debe
  explicar, en pocas líneas:
  - qué es un worktree (una segunda carpeta del mismo repo, con otra rama);
  - los tres comandos de §2.1 y que corren igual en Windows, macOS y Linux;
  - qué tiene cada carpeta: su base, sus puertos y su host
    (`http://rumbo-<rama>.localhost:<puerto>`), y por qué el host (las cookies);
  - que `.env` y similares se copian según `.worktreeinclude`;
  - que `make dev` instala si cambió un lockfile y migra, pero nunca vuelve a
    sembrar; para datos frescos, `make seed`;
  - que para datos de producción en una carpeta, se corre ahí `make prod-db`;
  - que `rm` no borra nada con cambios sin cometer, ni una rama sin fusionar;
  - en Windows sin `make`: `npm run worktree` crea la carpeta y corre `setup` igual
    (pide uv y Node); para levantar la app, los comandos de «Sin `make`».
  - una nota para otros arneses: Claude Code (`claude --worktree`) y otros crean
    sus worktrees en otra parte; ahí corre `npm run setup` una vez.

## 8. Commits

- «Agrega npm run worktree: una rama en su carpeta, también en Windows»:
  `package.json`, `scripts/worktree.ts`, `.worktreeinclude` y el borrado del script
  de bash.
- «Hace que make dev instale y migre cuando hace falta».
- «Cambia make worktree por npm run worktree»: el `Makefile` y la sección del
  README.

## Compuerta 1

En Linux (o macOS), desde la carpeta principal:

- [ ] `npm run worktree -- prueba/uno` crea `../rumbo-prueba-uno` con la rama nueva
      `prueba/uno` salida de `main`, copia `backend/.env` si existe, corre `setup` y
      termina con «Listo».
- [ ] Ahí, `make dev` levanta en `http://rumbo-prueba-uno.localhost:<puerto>`. Con
      `make dev` corriendo a la vez en la principal, cada una toma su par de
      puertos, y se puede iniciar sesión en las dos sin que una saque a la otra.
- [ ] Repetir `npm run worktree -- prueba/uno` no crea nada: solo dice cómo entrar.
- [ ] `BASE=prueba/uno npm run worktree -- prueba/dos` y
      `npm run worktree -- prueba/tres --base prueba/uno` salen de `prueba/uno`.
- [ ] Una rama que solo existe en `origin` (créala con `git push origin
      main:prueba/remota`) se saca como rama local que sigue a `origin/prueba/remota`.
- [ ] Con un archivo sin cometer y **no** ignorado que calza con `.env.*` (por
      ejemplo `.env.ejemplo`), ese archivo **no** se copia.
- [ ] `npm run worktree -- rm prueba/uno` con un archivo modificado: no borra nada y
      lo dice. Sin cambios: borra la carpeta y dice que la rama no está fusionada.
      Una rama fusionada en `main` se borra también.
- [ ] Una carpeta borrada a mano se vuelve a crear sin error (`prune`).
- [ ] `make worktree` explica el comando nuevo y sale con error.
- [ ] `make dev` con `frontend/node_modules` borrado: instala y arranca. Con
      `touch frontend/package-lock.json`: instala. Sin cambios: no instala.
- [ ] `make dev` con una migración de Alembic pendiente: la aplica. No vuelve a
      sembrar (un vehículo que agregaste a mano sigue ahí).
- [ ] `make test` y `make lint` pasan.
- [ ] Al terminar, no quedan carpetas `../rumbo-prueba-*` ni ramas `prueba/*`, ni en
      local ni en `origin` (`git push origin --delete prueba/remota`).

En **Windows** «(persona)», con PowerShell, Git for Windows y Node, sin `make`, en
una ruta con un espacio. Lo hace una persona con Windows: todavía no hay CI, y
estas pruebas son interactivas.

- [ ] `npm run worktree -- prueba/win` crea la carpeta, copia `.env` y corre
      `setup` sin `make` (con uv instalado): la carpeta queda con su base sembrada
      en `backend/rumbo.db`. Ninguna traza de error de Node.
- [ ] Con uv desinstalado (o fuera del `PATH`), `setup` falla, y el script dice qué
      falló y que puede correr `npm run setup` ahí cuando lo arregle.
- [ ] Repetir el comando dice cómo entrar, con la ruta en formato de Windows.
- [ ] `npm run worktree -- rm prueba/win` borra la carpeta. Con un editor o una
      terminal abiertos en ella, falla con un mensaje claro y no deja la carpeta a
      medio borrar sin decirlo.
- [ ] Con `core.autocrlf=true` (el valor de Git for Windows), `.worktreeinclude` con
      fin de línea CRLF sigue copiando `.env`.

En **macOS** «(persona)»:

- [ ] Crear, reabrir y borrar como en Linux. `http://rumbo-prueba-uno.localhost:<puerto>`
      abre en Chrome y en Firefox. Si Safari no resuelve `*.localhost`, anótalo en el
      README.
