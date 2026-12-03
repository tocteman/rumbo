# Varias ramas a la vez: plan

Escrito el 2026-12-02 para quien lo implementa sin haber visto la conversación
donde se decidió. Este archivo es la visión general; cada fase tiene su documento
en esta carpeta. Lee este archivo entero, luego el de tu fase, y síguelo de arriba
abajo. Cada fase termina en una compuerta. No empieces la siguiente hasta que pase.

Si encuentras una contradicción con este plan o con el de la migración que ninguno
de los dos resuelve, detente y pregunta.

## 1. Lee esto, en este orden

1. [`../README.md`](../README.md): convenciones de idioma y de commits, y el orden
   entre este plan y el de la migración.
2. Este archivo.
3. [`../migracion/plan.md`](../migracion/plan.md), entero. Este plan se apoya en sus
   decisiones (Node 24, Drizzle, vitest, el `package.json` de la raíz) y en sus
   fases 2, 3, 4 y 6.
4. El `README.md` de la raíz del repo y el `Makefile`.
5. El documento de tu fase.

Un **worktree** es una segunda carpeta de trabajo del mismo repositorio. Cada
carpeta tiene su propia rama sacada, pero las dos comparten la historia de git: un
commit hecho en una se ve enseguida en la otra, sin `push` ni `pull`. Se crea con
`git worktree add` y se borra con `git worktree remove`.

## 2. Por qué

**Varias ramas sin cambiar de rama.** Hoy, para revisar la rama de otra persona o
dejar corriendo un agente en una tarea, hay que guardar lo que tienes a medias,
cambiar de rama, reinstalar y quizás rehacer la base. Con una carpeta por rama,
cada trabajo queda en su sitio y puedes tener dos o tres abiertos a la vez: uno
tuyo, uno de un agente, uno en revisión. Es lo que más se usa en el taller, donde
cada participante prueba varias ramas y varios arneses (Claude Code, otro editor,
otro agente).

**Una base SQLite por carpeta, y no una base de desarrollo compartida.** Muchos
equipos tienen un servidor de base de datos «de desarrollo» que todos usan. Aquí no,
a propósito:

- **Aislada.** La migración de tu rama no rompe la rama de nadie. Puedes borrar
  datos, agregar una columna o sembrar de nuevo sin avisar a nadie.
- **Rápida.** Es un archivo en tu disco. No hay red ni servidor que levantar.
- **Desechable.** Si se daña o se queda vieja, se borra y se rehace en segundos con
  las migraciones y el seed. Nada valioso vive ahí.

Lo que cuesta: los datos demo tienen que estar siempre al día con el esquema, porque
cada carpeta los genera de nuevo. Si alguien agrega una columna y el seed no la
llena, la pantalla nueva se ve vacía en todas las carpetas y nadie lo nota hasta
tarde. Por eso las fases 2 y 3 agregan pruebas que lo detectan solas, y una
integración continua que las corre sin que nadie tenga que acordarse.

## 3. Decisiones tomadas

Están cerradas; no las reabras.

1. **Una carpeta por rama, al lado del repo:** `../rumbo-<rama>`. Una `/` en el
   nombre de la rama pasa a `-` (`feat/viajes` → `../rumbo-feat-viajes`). Sirve para
   una rama nueva (sale de `BASE`, por omisión `main`), para una rama local que ya
   existe y para una que solo está en `origin`. Si la carpeta ya existe, el comando
   solo dice cómo entrar.
2. **Borrar es seguro.** `worktree rm <rama>` borra la carpeta solo si no tiene
   cambios (`git worktree remove`, **nunca** con `--force`) y borra la rama solo si
   está fusionada (`git branch -d`). Si no puede, lo dice y no hace nada más.
3. **Los archivos ignorados que la app necesita** (`.env` y parecidos) se copian a
   la carpeta nueva según `.worktreeinclude`, en la raíz del repo. Tiene el formato
   de `.gitignore`. Solo se copian los archivos que git ignora **y** que calzan con
   un patrón. Es el mismo archivo que lee Claude Code al crear sus worktrees.
4. **Cada carpeta tiene lo suyo:**
   - su base SQLite, porque la ruta por omisión está dentro de la carpeta
     (`backend/rumbo.db` hoy, `server/rumbo.db` después de la migración);
   - sus puertos: `dev` toma el primer par libre desde 8000 (API) y 5173 (web);
   - su host, `<carpeta>.localhost`. Las cookies se separan por host y no por puerto:
     con hosts distintos, iniciar sesión en una carpeta no te saca de otra.
5. **Crear una carpeta corre `setup` una vez:** instala, migra y siembra.
6. **El script está en Node, no en bash:** `scripts/worktree.ts`, que se corre con
   `npm run worktree -- <rama>`. Así funciona en Windows sin bash. No tiene
   dependencias. Hace lo mismo que el script de bash que hoy está sin cometer en
   `scripts/worktree`, que sirve de especificación.
7. **`dev` pone la carpeta al día cada vez que arranca:**
   - instala solo si un `package-lock.json` es más nuevo que el
     `node_modules/.package-lock.json` de al lado (npm escribe ese archivo al
     instalar);
   - aplica las migraciones pendientes;
   - **nunca** vuelve a sembrar. Tus datos de prueba se quedan como los dejaste.
8. **`seed` vuelve a sembrar cuando tú lo pides.** Rehace la base desde cero:
   borra el archivo, migra y siembra (migración, fase 3). Tarda alrededor de un
   segundo.
9. **La base de los tests:**
   - se construye con las migraciones, una vez por corrida de tests;
   - cada test recibe una copia nueva;
   - la copia **sembrada** se construye solo si algún test la pide;
   - no se guarda nada entre corridas. Cuesta un segundo, y reusar una base de una
     corrida anterior lleva a probar contra un esquema viejo sin darse cuenta (la
     trampa clásica del `--reuse-db` de Django).

   La fase 2 de la migración construye la plantilla migrada y la copia por test.
   Este plan agrega la plantilla sembrada y las comprobaciones de la decisión 10.
10. **Pruebas que vigilan los datos demo:**
    - **Cobertura del seed:** después de sembrar, cada tabla tiene filas y cada
      columna tiene al menos un valor no nulo. Las excepciones van en una lista, cada
      una con su razón. Hoy son tres tablas: `sessions` (se crean al iniciar sesión),
      `trip_positions` y `trip_events` (los manda el GPS o el simulador con la app
      andando).
    - **Deriva entre esquema y migraciones:** `drizzle-kit generate` no debe generar
      nada. En la integración continua, además, `server/drizzle/` no cambia.
    - **Prueba de humo:** cada usuario demo (`admin@rumbo.ec`, `flota@rumbo.ec`,
      `taller@rumbo.ec`, contraseña `rumbo2026`) inicia sesión y pide cada ruta `GET`
      sin parámetros de la lista de rutas de la app de Hono, salvo el stream SSE.
      Ninguna responde 5xx. Un 403 está bien.
    - Ningún test comprueba contenidos concretos del seed (cuántos vehículos, qué
      placas): se rompen con cualquier cambio. Los tests de comportamiento siguen
      creando sus propias filas.
11. **Lo que obliga no depende de que alguien se acuerde:**
    - una integración continua en GitHub Actions, en cada `push` y en cada pull
      request, que instala, corre los tests, el lint y la comprobación de deriva;
    - `deploy/deploy.sh` corre lo mismo antes de subir nada.

    Los hooks de git no bastan: no se instalan al clonar.
12. **La garantía se demuestra**, con un ejercicio que reproduce tres casos: una
    columna nueva en el esquema sin migración (falla la deriva), con migración pero
    sin datos demo (la prueba de cobertura nombra la columna) y con datos demo (todo
    en verde).

## 4. Cómo queda

```
rumbo/                    la carpeta principal (rama main, o la que tengas)
  package.json            solo scripts. Fase 1: setup y worktree. Fase 3: check
  .worktreeinclude        qué archivos ignorados se copian a cada carpeta
  .github/workflows/ci.yml  fase 3
  scripts/worktree.ts     fase 1
  server/test/
    setup.ts              de la migración; la fase 2 le agrega la plantilla sembrada
    seed-coverage.test.ts fase 2
    schema-drift.test.ts  fase 2
    smoke.test.ts         fase 2
rumbo-feat-viajes/        otra carpeta, rama feat/viajes, con su base y su .env
rumbo-revision/           otra más
```

El día a día:

```sh
npm run worktree -- feat/viajes        # crea ../rumbo-feat-viajes, instala, migra y siembra
cd ../rumbo-feat-viajes
make dev                               # npm run dev después de la fase 6 de la migración
# … trabajas, haces commit, fusionas …
cd ../rumbo
npm run worktree -- rm feat/viajes     # borra la carpeta y, si está fusionada, la rama
```

## 5. Las fases

| Fase | Documento | Cuándo | Qué deja hecho |
|---|---|---|---|
| 1 | [`fase-1-carpetas.md`](fase-1-carpetas.md) | Cuando quieras, en paralelo con la migración, en la rama `worktrees` | `scripts/worktree.ts`, el `package.json` de la raíz, `make dev` que se pone al día, el README |
| 2 | [`fase-2-base-de-pruebas.md`](fase-2-base-de-pruebas.md) | Después de la compuerta 4 de la migración, en la rama `node` | La plantilla sembrada, las pruebas de cobertura, deriva y humo, y el ejercicio de la compuerta |
| 3 | [`fase-3-ci-y-despliegue.md`](fase-3-ci-y-despliegue.md) | Después de la fase 2 de este plan, antes de la fase 6 de la migración, en la rama `node` | `npm run check`, GitHub Actions y `deploy.sh` que lo corren |

### Cómo se cruza con la migración

- **La fase 1 no depende del backend en Node.** El backend sigue en Python. El
  script `setup` de la raíz encadena con `&&` los comandos de Python y del frontend,
  sin `make`, para que funcione también en Windows.
- **La fase 1 crea el `package.json` de la raíz**, solo con scripts y sin workspaces
  (decisión 7 de la migración). La fase 3 le agrega `check`. La fase 6 de la
  migración le agrega `dev`, `test`, `lint`, `seed` y los demás, reescribe `setup` y
  `check` para Node y **conserva** `worktree`.
- **La regla de `dev` (decisión 7 de este plan) la cumple primero el `Makefile`**
  (fase 1) y después `scripts/dev.ts` (fase 6 de la migración), con los dos
  lockfiles: `server/` y `frontend/`.
- **Las fases 2 y 3 necesitan** el banco de pruebas en Node (fase 2 de la migración),
  el seed en Node (fase 3) y las rutas portadas (fase 4: la prueba de humo pide
  `/api/vehicles` y otras). Por eso empiezan después de la compuerta 4 de la
  migración, en la rama `node`, no en `worktrees`.
- **La fase 6 de la migración** borra `backend/` y `make`. Reescribe lo que la fase 3
  de este plan deja con Python todavía: el script `check` y el paso de Python de la
  CI. La línea de `deploy.sh` que corre `npm run check` no cambia.

## 6. Riesgos

- **Dos ramas, dos migraciones, el mismo padre.** Tú y otra persona salen de `main`
  y cada una genera una migración. La primera se fusiona sin problema. La segunda
  queda con una migración que no conoce a la primera.
  - *Cómo se detecta:* según la versión de Drizzle, git marca un conflicto en
    `server/drizzle/meta/_journal.json`, o no hay conflicto de git pero las dos
    migraciones apuntan al mismo «padre» en su `snapshot.json`. En los dos casos, al
    fusionar `main` en tu rama, la prueba de deriva falla. La
    CI corre los pull requests sobre el resultado de la fusión, así que lo ve antes
    de fusionar. Si las dos tocaron lo mismo (la misma columna), las migraciones ni
    siquiera corren y fallan todos los tests.
  - *Cómo se resuelve:* quien fusiona de segundo borra **su** migración (el `.sql`,
    su snapshot y su entrada del journal, si existe), fusiona `main`, vuelve a correr
    `drizzle-kit generate` y comete la migración nueva. Después rehace su base local
    (siguiente punto), porque ya tenía aplicada la vieja.
- **Una migración reescrita después de aplicarla.** Drizzle anota qué migraciones
  aplicó y no vuelve a correr una que ya corrió, aunque cambie su contenido. Tu base
  queda con un esquema que no es el del código. Arreglo: `npm run seed`, que borra
  la base, migra desde cero y siembra (tus datos de prueba se pierden). Regla para
  evitarlo: no edites una migración que ya está en `main`; agrega otra.
- **Una migración que solo funciona con la base vacía.** Una columna `NOT NULL` sin
  valor por omisión se agrega bien a una tabla vacía, que es lo que tienen los tests,
  y falla en una tabla con filas, que es lo que tiene producción. La base sembrada de
  tu carpeta te avisa: `dev` aplica tu migración sobre datos de verdad. Antes de
  fusionar una migración, levanta `dev` en una carpeta que ya tenía datos (o con
  `prod-db`, una copia de producción). Ojo: hasta la fase 6 de la migración,
  `prod-db` trae la base de Python, que no sirve para `server/` (plan de la
  migración, §9).
- **Pruebas que pasan sin probar nada.** La versión de referencia en Python de la
  prueba de humo leía las rutas de `app.routes`, que en esa versión de FastAPI solo
  trae `/api/health`: pasaba con una sola ruta. La fase 2 exige que la lista incluya
  rutas conocidas y que ninguna respuesta sea una redirección.
- **Windows.** No borra un archivo abierto: los tests deben cerrar cada base antes
  de borrarla, y `worktree rm` falla si un proceso (el servidor de `dev`, el editor)
  tiene abierta la carpeta, y `seed` no puede borrar una base abierta por el
  servidor de `dev`. Lanzar `npm` desde Node necesita cuidado (fase 1, §2.5).
  Las rutas pueden tener espacios.
- **Nombres de rama raros.** La carpeta también es el host (`rumbo-feat-viajes.localhost`).
  Mayúsculas, `_` o caracteres que Windows no acepta en carpetas dan problemas. Usa
  minúsculas, números, `-` y `/`.
- **CI avisa, no bloquea un push directo a `main`.** Hoy se fusiona a `main` en local
  y se hace push. La CI corre después y marca en rojo, pero el código ya está en
  `main`. Lo que sí bloquea es `deploy.sh`, que no sube si los tests fallan. Si el
  equipo pasa a fusionar por pull request, se puede exigir la CI en GitHub (fase 3,
  §4).
