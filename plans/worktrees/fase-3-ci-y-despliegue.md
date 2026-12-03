# Fase 3: la CI y el despliegue corren las pruebas

Al terminar, cada `push` y cada pull request a GitHub corre los tests, el lint y la
comprobación de deriva, y `deploy/deploy.sh` no sube nada si algo de eso falla.
Nadie tiene que acordarse de correr nada.

Empieza cuando pasó la compuerta 2 de este plan, en la rama `node`. Termina antes de
la fase 6 de la migración: en este momento el backend que corre en producción
todavía es Python, `make` existe y `server/` también. Las pruebas cubren los dos.

Los hooks de git (por ejemplo, `pre-push`) no se usan para esto: viven en
`.git/hooks`, no se clonan, y cada persona tendría que instalarlos.

## 1. Un solo comando: `npm run check`

La CI y `deploy.sh` corren exactamente lo mismo. Para que no se separen con el
tiempo, eso vive en un solo lugar: un script `check` en el `package.json` de la raíz.
Esta fase lo crea; la fase 6 de la migración lo reescribe para Node.

Mientras dure la migración, sin `make` (como `setup`, fase 1, §3):

```json
"check": "npm --prefix frontend test && npm --prefix frontend run lint && npm --prefix server test && npm --prefix server run lint && cd backend && uv run pytest && uv run ruff check ."
```

- Son los tests y el lint de las tres partes. La deriva del esquema va dentro de
  `npm --prefix server test` (fase 2, §5). No se usa `drizzle-kit check`.
- `&&` funciona igual en `sh` y en el `cmd` de Windows, que es lo que usa npm para
  correr scripts. Python va al final para que el único `cd` sea el último.
- La fase 6 de la migración lo reescribe como `npm test && npm run lint`, cuando
  `test` y `lint` de la raíz ya cubren `server/` y `frontend/`. La línea de `deploy.sh` (§3) y el paso de la CI que lo corre no
  cambian.

## 2. `.github/workflows/ci.yml`

Un workflow, en español en sus nombres visibles (`name:` de los pasos):

- **Cuándo:** `on: push` (todas las ramas) y `on: pull_request`. Con
  `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }`, un push
  nuevo cancela la corrida vieja de la misma rama.
- **Permisos:** `permissions: { contents: read }`. No hace falta ningún secreto, así
  que funciona también en pull requests desde un fork, como los de los participantes
  del taller.

### 2.1 Trabajo `check`, en `ubuntu-latest`

1. `actions/checkout`.
2. `actions/setup-node` con `node-version-file: .node-version` (lo agrega la fase 1 de
   la migración) y caché de npm con `cache-dependency-path` apuntando a
   `frontend/package-lock.json` y `server/package-lock.json`.
3. `astral-sh/setup-uv`, y Python desde `backend/.python-version`. Este paso se va en
   la fase 6 de la migración.
4. Instalar: `npm ci --prefix frontend`, `npm ci --prefix server`,
   `cd backend && uv sync --frozen`.
5. `npm run check`.
6. **Deriva, del lado de git:** en `server/`, `npx drizzle-kit generate`, y después
   `git diff --exit-code -- server/drizzle` (archivos cambiados) y
   `git status --porcelain -- server/drizzle` vacío (archivos nuevos: `git diff` no
   los ve, y una migración que falta es justo un archivo nuevo). Si alguno falla,
   el paso falla con el mensaje «Falta una migración: corre npx drizzle-kit
   generate en server/ y comete el resultado».

Antes de escribirlo, revisa en la página de cada acción cuál es su versión mayor
actual y fíjala (`@v4`, `@v5`…).

### 2.2 Trabajo `server-os`: Windows y macOS

Una matriz con `windows-latest` y `macos-latest` que instala solo `server/` y corre
`npm --prefix server test`. Es donde se notan los problemas de cada sistema: una base
que quedó abierta y no se puede borrar en Windows, rutas con `\`, permisos de la
carpeta temporal. No corre Python ni el frontend, para que sea rápido.

Los participantes del taller usan los tres sistemas. Si este trabajo se pone en rojo
y en Linux todo está verde, el error es real: no lo desactives, arréglalo.

## 3. `deploy/deploy.sh`

Agrega, **después** de las comprobaciones de git (estar en `main`, sin cambios, igual
a `origin/main`) y **antes** de `npm run build`:

```sh
echo "==> Tests, lint y deriva del esquema"
(cd "$REPO" && npm run check) || no "las pruebas fallan."
```

- Va después de las comprobaciones de git para probar exactamente lo que se va a
  subir.
- Usa la función `no` que ya existe: mismo formato de mensaje.
- Asume las dependencias instaladas, como hoy asume las del frontend para el build.
  Si falta `server/node_modules`, el error de npm lo dice.
- No agregues una opción para saltarse las pruebas. Si hace falta desplegar algo
  urgente con un test roto, se arregla o se borra el test en un commit, a la vista.

La fase 6 de la migración reescribe el resto de `deploy.sh` para Node. Esta línea se
queda igual.

## 4. Exigir la CI en GitHub (opcional)

Hoy se fusiona a `main` en local (`git merge`, el commit «Fusiona…») y se hace push.
La CI corre después del push: avisa, pero no impide. Lo que impide que algo roto
llegue a producción es `deploy.sh`.

Si el equipo pasa a fusionar con pull requests, en GitHub se puede exigir que el
trabajo `check` esté en verde antes de fusionar (*Settings → Rules → Rulesets*, regla
«Require status checks to pass»). No lo actives en esta fase sin preguntar: con esa
regla, un push directo a `main` con un commit de fusión hecho en local se rechaza,
y cambia la forma de trabajar del equipo. Anota la opción en el README.

## 5. README

En «Tests y lint», agrega:

- `npm run check` corre todo lo que corre la CI.
- La CI corre en cada push y en cada pull request, en GitHub Actions. Las pruebas del
  servidor también corren en Windows y macOS.
- `make deploy` corre `npm run check` antes de subir, y no sube si falla.
- Las pruebas de los datos demo: qué hacer cuando `every column has demo data` falla
  (darle datos en el seed o anotarla en `NO_DEMO_DATA` con el porqué), y cuando
  falla la deriva (generar la migración).

## 6. Commits

- «Agrega npm run check: todo lo que corre la CI, en un comando».
- «Agrega la integración continua en GitHub Actions».
- «Hace que deploy.sh corra las pruebas antes de subir».

## Compuerta 3

- [ ] Un push a una rama de prueba corre la CI y los tres trabajos (`check`, Windows,
      macOS) quedan en verde.
- [ ] **El ejercicio de la fase 2 (§6), ahora en GitHub**, en una rama
      `prueba/ci-compuerta` salida de `node`
      (`npm run worktree -- prueba/ci-compuerta --base node`, y ahí
      `npm ci --prefix server`), con un pull request contra `node`:
      - con la columna sin migración: `check` en rojo, y el registro de la CI muestra
        el mensaje de la deriva (el del test y el del paso de git);
      - con la migración y sin datos demo: rojo, con `["vehicles.color"]` en el
        registro;
      - con datos demo: verde.

      Después, cierra el pull request sin fusionar y borra la rama, en local y en
      `origin`.
- [ ] Un push nuevo a la misma rama cancela la corrida anterior.
- [ ] `npm run check` en local corre lo mismo que la CI y pasa.
- [ ] «(persona o CI)» En Windows (PowerShell), `npm --prefix server test` pasa,
      igual que en el trabajo `server-os` (que cuenta como prueba), y
      `npm run check` corre sin `make` (con uv instalado).
- [ ] `deploy.sh` corre `npm run check` después de las comprobaciones de git y antes
      del build: se ve leyendo el diff. No se despliega desde `node`
      (`deploy.sh` exige estar en `main`, igual a `origin/main`). Para ver que el
      paso nuevo se detiene, sin desplegar: copia el script a
      `deploy/deploy-prueba.sh` (sin cometer; así calcula bien la raíz del repo),
      borra en la copia las comprobaciones de git y todo lo que viene después de
      la línea de las pruebas, rompe un test a propósito sin cometer y córrela. Debe terminar con «No se despliega: las pruebas fallan.» y
      código distinto de 0. Con el test arreglado, termina con 0. Borra la copia.
- [ ] El primer despliegue de verdad con este paso es el de la fase 6 de la
      migración, después de fusionar `node` a `main` (su compuerta lo comprueba).
- [ ] El README explica `npm run check`, la CI y qué hacer cuando fallan las pruebas
      de los datos demo.
