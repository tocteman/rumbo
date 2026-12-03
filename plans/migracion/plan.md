# Migración del backend a Node: plan

Escrito el 2026-12-02 para quien lo implementa sin haber visto la conversación
donde se decidió. Este archivo es la visión general; cada fase tiene su documento
en esta carpeta. Lee este archivo entero, luego el de tu fase, y síguelo de arriba
abajo. Cada fase termina en una compuerta. No empieces la siguiente hasta que pase.

Autoridad, de mayor a menor: esta carpeta para qué se hace, el backend en Python
(`backend/`) para cómo se comporta hoy la app y la documentación oficial de cada
biblioteca para cómo se usa. Si encuentras una contradicción que este plan no
resuelve, detente y pregunta.

**Los informes de `inventario/` describen el backend de hoy, no el de Node.** Donde
un informe recomienda otra cosa que este archivo (por ejemplo, en su §9 o en sus
notas para el port), gana este archivo. Tres casos conocidos: guardar las
fechas-hora como `"YYYY-MM-DD HH:MM:SS.ffffff"` (aquí van en ISO con `Z`, decisión 14),
conservar los 422 en inglés con «Value error, » delante (aquí van en español, §5) y
escribir tests que cuenten las filas del seed (aquí no, decisión 12).

## 1. Lee esto, en este orden

1. [`../README.md`](../README.md): convenciones de idioma y de commits.
2. Este archivo.
3. El `README.md` de la raíz del repo.
4. El documento de tu fase.
5. El informe de `inventario/` del área que portas. Hay cinco, uno por área:
   `a-nucleo-y-operaciones.md`, `b-flota.md`, `c-mantenimiento-y-ordenes.md`,
   `d-viajes-y-gps.md` y `e-seed-migraciones-y-contrato.md`. Cada uno tiene cada
   ruta con sus mensajes de error palabra por palabra, las reglas, los tests y los
   huecos, sacados del código y de llamadas reales a la API.
6. Del backend en Python, lo que tu fase porta: el código y **sus tests**. Los tests
   son la especificación. Cuando el código y un test no coinciden, manda el test,
   salvo que el test fije uno de los errores de §8.

## 2. Por qué

El equipo trabaja en TypeScript: el frontend ya lo es (React, Vite, vitest, unas
5.200 líneas). El backend en Python obliga a mantener dos lenguajes y tres
herramientas (uv, npm y make) para una app chica. Con Node queda un solo lenguaje y
una sola herramienta (npm). Es el momento más barato para hacerlo: nadie usa la app
todavía, así que no hay datos de producción que conservar.

## 3. Lo que hay hoy

`backend/` tiene unas 4.900 líneas en 54 archivos y unas 2.000 líneas de tests.

**Tablas (12):** `users`, `sessions`, `vehicles`, `odometer_readings`, `drivers`,
`assignments`, `maintenance_plans`, `maintenance_records`, `work_orders`, `trips`,
`trip_events` y `trip_positions`. Hay 12 migraciones de Alembic.

**Rutas (51):** 50 de negocio más `/api/health`. La lista completa, ruta por ruta,
está en las fases 2 (sesión) y 4 (el resto).

| Área | Prefijo | Módulo en Python |
|---|---|---|
| Sesión | `/api/auth` (`login`, `logout`, `me`) | `api/auth.py`, `auth.py` |
| Usuarios | `/api/users` | `api/users.py` |
| Vehículos y kilometraje | `/api/vehicles` | `api/vehicles.py`, `services/odometer.py` |
| Conductores | `/api/drivers` | `api/drivers.py`, `services/cedula.py` |
| Asignaciones | `/api/assignments`, `/api/vehicles/{id}/assignments`, `/api/drivers/{id}/assignments` | `api/assignments.py`, `services/assignments.py` |
| Mantenimiento | `/api/maintenance` | `maintenance.py` (SQL a mano, ver fase 4) |
| Órdenes de trabajo | `/api/work-orders` | `api/work_orders.py`, `services/work_orders.py` |
| Viajes | `/api/trips` | `api/trips.py`, `services/trips.py`, `cargo.py`, `roads.py`, `eta.py` |
| Tablero | `/api/dashboard` | `api/dashboard.py` |
| GPS | `/api/telemetry` (con clave del equipo) | `api/telemetry.py`, `services/telemetry.py` |
| En vivo | `/api/live` (foto, stream SSE, velocidad del simulador) | `api/live.py`, `services/live.py`, `broadcast.py`, `simulation.py` |
| Salud | `/api/health` | `main.py` |

**Tests:** 164, en 19 archivos. **Fuera de la API:** `seed.py` (737 líneas), el
simulador del GPS (`simulator.py`, 506 líneas, un proceso aparte que habla por HTTP),
`scripts/free_ports.py`, el `Makefile`, y `deploy/` (systemd, Caddy, `deploy.sh`,
`prod-db.sh`).

## 4. Decisiones tomadas

Están cerradas; no las reabras.

1. **Node 24** (LTS) en desarrollo y en el servidor. Node corre `.ts` directamente
   (quita los tipos al cargar), así que no hay paso de compilación en el backend.
   Por eso solo se usa TypeScript «borrable»: nada de `enum`, `namespace` ni
   parámetros-propiedad en constructores. Los imports llevan la extensión `.ts`.
2. **Hono** para la API, con `@hono/node-server`. Corre como un proceso normal
   detrás de Caddy, igual que uvicorn hoy.
3. **zod** para validar lo que entra.
4. **Drizzle** para el esquema, las consultas y las migraciones (`drizzle-kit`).
   El esquema es TypeScript y las migraciones son archivos `.sql` legibles. Se usa
   la 1.0, que todavía sale como *release candidate*. Se instala exactamente
   `drizzle-orm@1.0.0-rc.6` con su `drizzle-kit` correspondiente (fase 1, §1).
   Probado al instalar esa versión:
   - `drizzle({ client })` no recibe `schema`: las consultas usan las tablas
     importadas de `schema.ts`;
   - con `node:sqlite`, las consultas devuelven el resultado directamente, sin
     promesa (`.all()`, `.get()`, `.run()`), y las transacciones son sincrónicas;
   - el migrador está en `drizzle-orm/node-sqlite/migrator` y también es
     sincrónico;
   - la función de SQL `fold` (§8.14) se registra con `DatabaseSync.function()`.
5. **`node:sqlite`**, el SQLite que viene con Node, como driver. No se instala nada
   y no hay módulos nativos que compilar en cada laptop. Si da problemas, el plan B
   es `better-sqlite3`, cambiando solo el import del driver.
6. **vitest** para los tests, como el frontend.
7. **npm scripts** en un `package.json` en la raíz, que solo tiene scripts. Sin
   workspaces: `server/` y `frontend/` tienen cada uno su `package.json` y su
   `package-lock.json`, como hoy el frontend. Con workspaces habría un solo lockfile
   en la raíz, y el cambio rompería a mitad de camino `make setup` y el script de
   worktrees. Al final desaparecen `make` y `uv`.
8. **La forma de la API no cambia.** Mismas rutas, mismos códigos de estado, mismas
   claves en el JSON y mismos mensajes de error propios, palabra por palabra. Las
   únicas excepciones son tres, y están decididas:
   - los mensajes de validación (422) pasan al español (§5);
   - los errores conocidos se corrigen (§8);
   - las fechas salen siempre en un solo formato (§5).

   El frontend no se toca, salvo `formatDate` (decisión 16).
9. **Las contraseñas pasan a `scrypt`**, el de `node:crypto`. Así no hay paquete
   nativo de argon2. No hay contraseñas que conservar: la base se crea de nuevo.
10. **Base nueva en producción.** El cambio de backend empieza con una base vacía,
    migrada y sembrada. La de Python se guarda al lado y no se migra.
11. **La carpeta nueva es `server/`.** Convive con `backend/` hasta la fase 6, que
    borra `backend/`.
12. **El seed se porta, no se copia.** Los datos demo serán parecidos, no idénticos:
    el generador de números al azar de JavaScript no reproduce el de Python.
    `npm run seed` rehace la base desde cero: borra el archivo, migra y siembra. Así
    también arregla una base que quedó con una migración vieja. Los tests del seed
    comprueban reglas (nada en el futuro, viajes que no se pisan), nunca cuántas
    filas hay ni qué valores salen.
13. **Las columnas y las claves del JSON van en `snake_case`, también en
    TypeScript.** En el esquema de Drizzle, la propiedad se llama igual que la
    columna (`odometer_km`, no `odometerKm`), porque la API la devuelve con ese
    nombre. Así no hay una capa que traduzca nombres en cada respuesta, ni errores
    por traducirlos mal. El resto del código TypeScript sí usa `camelCase`.
14. **Cómo se guarda cada tipo**, ahora que la base es nueva:
    - Fecha-hora: texto ISO 8601 en UTC con `Z` (`2026-12-02T15:04:05.123Z`).
      Ordena bien como texto y se lee a simple vista.
    - Fecha: texto `YYYY-MM-DD`.
    - Dinero: céntimos enteros, en columnas `*_cents` (`cost_cents`). Hacia la API
      salen como el texto del contrato (`cost_usd: "12.50"`). Hoy no hay sumas de
      dinero en SQL; si aparece una, se suma en céntimos.
    - Valores con lista cerrada (`status`, `type`, `role`): texto con la opción
      `enum` de Drizzle, que limita los valores en TypeScript.
15. **El simulador del GPS también pasa a Node.** Así no quedan Python ni uv en el
    repo ni en el servidor. Con la misma `--seed`, dos corridas en Node dan lo mismo.
    No darán lo mismo que en Python, y no hace falta. Los tests que hoy dependen de
    una semilla concreta pueden necesitar otra.
16. **Todas las fechas, bien en hora de Ecuador.** Rumbo trabaja en
    `America/Guayaquil` (UTC−5, sin horario de verano). Hay cuatro reglas:
    - En el backend, «hoy» sale **solo** de `localToday()`, y la fecha de un instante
      sale solo de `toLocalDate()`. Nada usa la fecha del servidor.
    - La API manda las fechas-hora siempre en ISO con `Z` y las fechas sin hora
      siempre como `YYYY-MM-DD`, en REST y en el stream.
    - En el frontend se corrige `formatDate`, que hoy muestra un día antes las fechas
      sin hora: lee `"2026-03-01"` como medianoche UTC, que en Ecuador todavía es el
      28 de febrero. Es el único cambio en `frontend/` y va en un commit aparte, en
      la fase 6.
    - Cada cálculo con fechas tiene un test entre las 19:00 y las 24:00 de Ecuador,
      cuando en UTC ya es el día siguiente.

## 5. El contrato que no puede cambiar

Lo que el frontend o el GPS ven. Cada fase lo respeta y la fase 0 lo deja escrito
en pruebas de Python.

- **Errores:** `{"detail": "mensaje"}` con el mismo código de estado y el mismo
  mensaje de hoy. Los de validación (422) son
  `{"detail": [{"loc": [...], "msg": "...", "type": "..."}]}`.
  El frontend muestra `detail` si es texto, o el `msg` del primer elemento
  (`frontend/src/api/client.ts`).
  - Hoy esos `msg` son los textos en inglés de pydantic («Field required»), y los de
    los validadores propios llevan delante «Value error, ». En Node, cada `msg` se
    escribe en español en el esquema de zod, sin ese prefijo. Los mensajes propios
    que hoy ya están en español («Placa inválida…») se conservan palabra por palabra.
  - Un error inesperado responde 500 con `{"detail": "Error interno"}`. Hoy responde
    el texto plano «Internal Server Error».
  - Como hoy, primero se comprueba la sesión (401) y el rol (403), y solo después la
    validación (422).
- **Fechas y horas:** la base guarda UTC. La API devuelve las fechas-hora en ISO 8601
  con `Z` (`2026-12-02T15:04:05.123Z`), en todas partes. Hoy no es así: el stream usa
  `+00:00`, algunas respuestas devuelven la zona que mandó el cliente, y el
  mantenimiento devuelve `created_at` sin zona, tal como está en la base. El
  frontend lee bien el formato nuevo. Las fechas sin hora son `YYYY-MM-DD`. «Hoy» es
  hoy en `America/Guayaquil` (decisión 16).
- **Dinero:** `cost_usd`, `labor_usd` y `parts_usd` viajan siempre como **texto con
  dos decimales** (`"12.50"`), en cualquier respuesta. Hoy, al crear o editar una
  orden, sale lo que entró (`"45.5"`, `"0"`, `"1E+3"`). Al entrar se aceptan número o
  texto, porque los formularios mandan texto, y `""` cuenta como vacío.
- **Sesión:** cookie `rumbo_session`, `httpOnly`, `SameSite=Lax`, `path=/`,
  `Secure` cuando `RUMBO_COOKIE_SECURE=true`. La sesión dura `RUMBO_SESSION_HOURS`
  (8) desde la última consulta y se extiende con cada consulta.
- **GPS:** cabecera `X-Device-Key` con `RUMBO_DEVICE_KEY` en `/api/telemetry/*`.
- **En vivo:** `GET /api/live/stream` es Server-Sent Events con los eventos `trip`,
  `event`, `closed` y `simulation`. Empieza con `retry: 3000` y manda un latido
  (`: latido`) cuando no hay nada. Si un navegador no lee, a sus 200 mensajes
  pendientes se le saltan los siguientes, sin bloquear a los demás.
- **Desarrollo:** `localhost` y `127.0.0.1` a secas redirigen (307) a
  `<carpeta>.localhost`, salvo `/api/telemetry/*`.
- **Producción:** el mismo proceso sirve `frontend/dist`. Cualquier ruta que no
  sea `/api/...` devuelve `index.html`, y también responde a `HEAD`.
- **Variables de entorno:** las mismas, con el prefijo `RUMBO_`, y `.env` opcional.

**Diferencias aceptadas.** Además de las tres excepciones de la decisión 8, estas
cambian y está bien. El frontend no usa ninguno de estos casos:

- Un método que la ruta no tiene (`DELETE /api/vehicles`) da 404
  `{"detail": "No encontrado"}`, no 405. Hono no distingue los dos casos.
- Una ruta con barra final (`/api/users/`) da 404, no una redirección 307 a la ruta
  sin barra. Es lo que ya pasa hoy en producción.
- `HEAD` en una ruta `GET` responde como el `GET`, sin cuerpo.
- El JSON del stream se escribe con `JSON.stringify`, sin espacios después de `,` y
  `:`. El test de Python que espera `data: {"id": 7}` pasa a esperar
  `data: {"id":7}`.
- Desaparecen la documentación automática de FastAPI: `/docs`, `/redoc` y
  `/openapi.json`.
- En producción, un archivo de `/assets/…` que no existe da 404
  `{"detail": "No encontrado"}`, no `{"detail": "Not Found"}`.

## 6. Cómo queda

```
rumbo/
  package.json          solo scripts: setup, dev, test, lint, check, seed, simulate…
  server/
    package.json        con su package-lock.json; scripts test, lint, seed…
    drizzle.config.ts
    drizzle/            migraciones .sql generadas por drizzle-kit
    src/
      config.ts         RUMBO_* y .env
      clock.ts          utcNow(), localToday(), toLocalDate(), addDays()…
      money.ts          toCents(), fromCents()
      round.ts          roundHalfEven()
      random.ts         azar con semilla (mulberry32) para el seed y el simulador
      db/
        schema.ts       las 12 tablas
        index.ts        openDb(path): node:sqlite + drizzle, foreign_keys = ON, fold
        migrate.ts      aplica drizzle/ a una base (dev, tests y producción)
        search.ts       fold() y la búsqueda sin tildes
      auth.ts           sesiones, scrypt, middlewares de sesión y de rol
      errors.ts         HTTPException → {"detail": …}; validate() y el 422 con
                        mensajes en español
      app.ts            createApp(db, options?): la app de Hono, sin escuchar puertos
      server.ts         lee la config, abre la base y escucha
      api/              una ruta de Hono por área, como backend/app/api/
      schemas/          los esquemas de zod de cada área
      services/         la lógica, como backend/app/services/
      seed.ts
      simulator.ts      proceso aparte, como hoy
    scripts/
      compare-schema.ts compara el esquema con el de Python (fase 1)
    test/
      setup.ts          globalSetup: la plantilla migrada, una por corrida
      each.ts           lo que se limpia después de cada test (el reloj)
      helpers.ts        el test con fixtures: login, makeUser, onDuty…
      harness.test.ts   prueba el andamio mismo
      app.test.ts       errores, 422, redirección y SPA
      *.test.ts         uno por cada test_*.py, más los de la fase 1 y el seed
  frontend/             sin cambios, salvo formatDate (decisión 16)
  scripts/              free-ports.ts, dev.ts, worktree.ts
  deploy/
```

Una sola firma, en todas las fases:

```ts
export interface AppOptions {
  config?: Config;                  // por omisión, loadConfig(process.env)
  broadcaster?: Broadcaster;        // el difusor del stream «En vivo»
  simulation?: SimulationControl;   // la velocidad que pide el admin
  heartbeatMs?: number;             // el latido del stream; por omisión 15 000
  passwords?: Passwords;            // { hash, verify }; por omisión, scrypt de auth.ts
}
export function createApp(db: Db, options?: AppOptions): Hono;
```

`createApp` recibe la base: los tests le pasan una copia nueva en cada test, sin
variables globales ni rutas fijadas antes de importar, que es la traba de los tests
de hoy. Lo que vive en memoria (`broadcaster`, `simulation`) lo crea `createApp` si
no se lo pasan, así dos apps nunca lo comparten. Los tests pasan `config` siempre;
los de «En vivo», además, su propio `broadcaster` para suscribirse a él; y el de
§8.3, unas `passwords` que cuentan las llamadas a `verify`.

## 7. Las fases

| Fase | Documento | Qué deja hecho |
|---|---|---|
| 0 | [`fase-0-comportamiento.md`](fase-0-comportamiento.md) | Más tests en Python donde hoy hay pocos, y los errores de §8 fijados como `xfail` |
| 1 | [`fase-1-esqueleto.md`](fase-1-esqueleto.md) | `server/`: config, reloj, dinero, redondeo, azar con semilla, esquema, `fold`, primera migración, errores, lint y `/api/health` |
| 2 | [`fase-2-pruebas-y-sesion.md`](fase-2-pruebas-y-sesion.md) | vitest con una base por test y los ayudantes, más la sesión: `auth.ts` y `/api/auth` |
| 3 | [`fase-3-seed.md`](fase-3-seed.md) | Los datos demo en Node: desde aquí, cada pantalla se puede probar con datos |
| 4 | [`fase-4-modulos.md`](fase-4-modulos.md) | Las otras 47 rutas portadas, área por área, con sus tests |
| 5 | [`fase-5-simulador.md`](fase-5-simulador.md) | El simulador del GPS en Node |
| 6 | [`fase-6-cambio.md`](fase-6-cambio.md) | npm en vez de make, despliegue con Node, `formatDate` y el borrado de `backend/` |

Las 51 rutas se reparten así: `/api/health` en la fase 1, las tres de `/api/auth` en
la fase 2 y las otras 47 en la fase 4.

Las fases 0 a 5 no rompen nada: `make dev` sigue levantando el backend en Python
hasta la fase 6.

## 8. Errores que el port corrige

El mapa del backend (`inventario/`) encontró errores. El port **los corrige**, no los
copia. Cada corrección lleva un test que la fija, con un nombre que diga la regla
nueva. La letra entre paréntesis dice qué informe de `inventario/` tiene el detalle.

**Seguridad**

1. La búsqueda `q` de `GET /api/maintenance/plans` se pega dentro del SQL:
   `q=' OR 1=1 --` devuelve todo, y `q=a'b` da 500. En Node, todas las consultas van
   con parámetros. (C)
2. Un mecánico puede editar vehículos con `PATCH /api/vehicles/{id}`, porque la ruta
   solo pide sesión. Pasa a exigir administrador o jefe de flota, como crear. (B)
3. Al iniciar sesión con un correo que no existe no se calcula ningún hash, así que
   el tiempo de respuesta delata qué cuentas existen. El port verifica siempre
   contra un hash, aunque sea uno de relleno. (A)
4. Un administrador puede quitarse a sí mismo el rol de administrador, y la app
   puede quedarse sin administradores. La regla del port es simple: un admin no
   puede desactivarse a sí mismo (el 400 de hoy y su mensaje se quedan) ni quitarse
   su propio rol de administrador (nuevo: 400, con el mismo estilo). Con las dos, la
   API no puede dejar la app sin administradores. (A)
5. Las sesiones vencidas nunca se borran. El port las borra al iniciar sesión. (A)

**Fechas**

6. El mantenimiento usa la fecha del servidor (`date.today()`) en cuatro lugares:
   `compute_status`, `clean_plan`, `create_default_plans` y la comprobación de
   «fecha futura» al registrar un servicio. El port usa `localToday()`. (C)
7. Una fecha-hora sin zona (`departed_at`, `arrived_at`, `recorded_at`) da 500. El
   port responde 422 con un mensaje que pide la zona. (B, D)
8. El seed, corrido de madrugada, puede crear órdenes y registros con hora futura.
   Se corrige en la fase 3. (E)

**Validación**

9. Mandar `null` en un `PATCH` da 500 (usuarios, vehículos, conductores, órdenes).
   El port responde 422. (A, B, C)
10. En el mantenimiento, un cuerpo vacío o que no es JSON, un `kind` que es una
    lista, un `shop` que no es texto o un `cost_usd: "nan"` dan 500. El port responde
    422. Los campos de intervalos aceptan `5.7` (guarda 5) y `true` (guarda 1): el
    port solo acepta enteros, en número o en texto, porque el formulario manda
    texto. (C)
11. Un nombre de usuario con solo espacios se guarda vacío, y el `PATCH` no quita
    los espacios de los extremos. El port los quita siempre y exige texto. (A)
12. Los campos booleanos aceptan `"yes"`, `"on"`, `"0"` y otros textos. El port solo
    acepta `true` y `false`. (A)
13. Una cédula escrita con dígitos que no son ASCII (por ejemplo, arábigo-índicos)
    pasa la validación. El port solo acepta `0`–`9`. (B)
14. Las búsquedas no escapan `%` ni `_`, y no encuentran «Pesántez» si se escribe
    «PESÁ» o «pesantez». El port busca sin distinguir mayúsculas ni tildes, con una
    función de SQL registrada en la conexión (`fold`: quita las tildes y pasa a
    minúsculas), y escapa los comodines. `fold` también convierte la `ñ` en `n`: así
    «pena» encuentra a «Peña». Está aceptado. (B)
15. El dinero se redondea pasando por un número con decimales (`2.675` queda en
    `"2.67"`). El port lee el texto directamente a céntimos y rechaza más de dos
    decimales con un 422. (C)

**Reglas del negocio**

16. El kilometraje compara una lectura nueva con la lectura **más antigua**, así que
    puede retroceder: con 1000 y 5000 registrados, acepta 2500 y el vehículo queda
    en 2500. Además, una lectura con fecha pasada cambia el kilometraje actual. El
    port compara la lectura nueva con la lectura más reciente en su fecha o antes
    (`recorded_at` menor o igual que el de la nueva). Una lectura con fecha anterior
    a la última registrada se guarda en el historial y nunca cambia el kilometraje
    actual del vehículo. (B)
17. Cerrar un viaje no comprueba que `end_km` sea mayor o igual que `start_km`. Con
    `end_km=5` el odómetro retrocede y el viaje marca −995 km. El port responde 422,
    en las dos rutas que cierran viajes. (D)
18. Cerrar un viaje a mano no avisa al stream: «En vivo» lo sigue mostrando hasta
    recargar, y sus incidentes quedan abiertos. El port hace lo mismo que la llegada
    del GPS: publica `closed` y cierra los incidentes. (D)
19. Se puede crear a mano un viaje entre dos ciudades que no tienen carretera. El
    port solo acepta los pares de `roads`, con un 422. (D)
20. `PUT /api/maintenance/plans/{id}` reemplaza el plan entero, y cada campo que
    falta vuelve a su valor por omisión (la fecha de hoy, el kilometraje del
    vehículo) sin avisar. El frontend nunca llama a esta ruta. Regla del port: el
    `PUT` exige los cinco campos del plan (`kind`, `interval_km`,
    `interval_months`, `last_done_on`, `last_done_km`), y responde 422 si falta
    alguno. (C)
21. Completar una orden de trabajo no es atómico: la orden queda completada antes de
    escribir el servicio de mantenimiento, con otra conexión. Si eso falla, la orden
    queda completada sin servicio. El port hace las dos cosas en una sola
    transacción. (C)
22. Empezar una orden pone el vehículo `in_shop` sin mirar su estado, y al terminar
    lo deja `active`: un vehículo dado de baja vuelve a estar activo. El port solo
    pasa de `active` a `in_shop` al empezar, y de `in_shop` a `active` al terminar.
    Cualquier otro estado queda como estaba. (C)
23. Dar de baja un vehículo o desactivar un conductor no cierra su asignación
    abierta. El port la cierra con la fecha de hoy. (B)
24. Las respuestas con dinero no siempre traen dos decimales (§5). (C, E)
25. El simulador muere si `GET /api/telemetry/state` responde un 4xx, y systemd lo
    reinicia cada 10 segundos. El port registra el error y reintenta. (D)
26. La cookie que borra la sesión al salir no lleva `HttpOnly` ni `Secure`. El port
    la borra con los mismos atributos con los que la creó. (A)

Si encuentras otro error mientras portas, no lo copies ni lo arregles en silencio:
agrégalo a esta lista con su test, en el mismo commit.

### Los mensajes nuevos

Estas correcciones necesitan textos que hoy no existen. Son estos, palabra por
palabra; las fases los citan y no inventan otros. `{campo}` es el nombre de la clave
tal cual llega (`name`, `labor_usd`). Los que van en una lista de 422 son el `msg`
del error (§5); los demás, el `detail`.

| §8 | Código | Dónde | Texto |
|---|---|---|---|
| 4 | 400 | `detail` | `No puede quitar su propio rol de administrador` |
| 7 | 422 | `msg` | `La fecha y hora debe incluir la zona horaria, por ejemplo -05:00` |
| 9 | 422 | `msg` | `{campo} no puede ser nulo` |
| 10 | 422 | `msg` | `Falta el cuerpo de la petición`, `El cuerpo no es JSON válido`, `El cuerpo debe ser un objeto JSON` |
| 10 | 422 | `detail` | `Las notas deben ser texto` |
| 11 | 422 | `msg` | `{campo} no puede estar vacío` |
| 12 | 422 | `msg` | `{campo} debe ser true o false` |
| 15 | 422 | `msg` | `{campo} debe ser un monto con hasta dos decimales` (órdenes de trabajo) |
| 17 | 422 | `detail` | `El kilometraje final no puede ser menor que el inicial` |
| 19 | 422 | `detail` | `No hay carretera de {origen} a {destino}` (el mismo texto que ya usa el GPS) |
| 20 | 422 | `detail` | `Falta el campo {campo}` |
| §5 | 500 | `detail` | `Error interno` |
| §5 | 422 | `msg` | `Correo electrónico inválido` (reemplaza los textos de `email-validator`) |

Los demás puntos reutilizan un texto de hoy: §8.2 el 403 `No tiene permiso para esta
acción`; §8.10 `Tipo de mantenimiento inválido`, `Indique el taller`,
`Kilometraje o costo inválido` y `El intervalo en km debe ser un número`; §8.13
`Cédula inválida`; §8.15 en el mantenimiento, `Kilometraje o costo inválido`; §8.16
`La lectura no puede ser menor que la anterior (N km)`. El resto de los 422 genéricos
(falta un campo, texto largo, fuera de la lista…) está en la fase 1, §10.3.

## 9. Riesgos conocidos

- **Fechas y zona horaria.** Python guarda fechas-hora UTC sin zona y las devuelve
  con zona (`UTCDateTime` en `db.py`). Un día calculado en UTC en vez de en hora de
  Ecuador falla solo entre las 19:00 y las 24:00. Prueba esas horas a propósito
  (decisión 16).
- **Redondeo.** Python redondea `.5` al par (`round(40.5) == 40`), y `Math.round` de
  JavaScript hacia arriba (`41`). Donde el código de Python usa `round()`, el port
  usa una función `roundHalfEven`, con sus tests. El simulador manda velocidades como
  `40.5` a menudo. (D)
- **Dinero.** Usa céntimos enteros, nunca `number` con decimales, y devuelve el texto
  de dos decimales del contrato.
- **Mantenimiento.** `maintenance.py` está escrito con SQL a mano y tiene un solo
  test. La fase 0 le agrega tests antes de portarlo.
- **En vivo.** El stream y el control de velocidad del simulador viven en la memoria
  de un solo proceso. Con Node sigue siendo un solo proceso; no agregues nada que lo
  divida.
- **`prod-db` no sirve para `server/` antes del cambio.** Hasta la fase 6,
  `make prod-db` trae la base de producción de Python, migrada con Alembic. Esa base
  no se puede migrar con Drizzle (decisión 10), así que no sirve para probar
  `server/`. Para probar `server/` con datos, usa el seed (fase 3). La fase 6 pasa
  `prod-db` a Node, y desde ahí trae la base nueva.
- **Advertencias de `node:sqlite`.** El módulo es nuevo; en algunas versiones de
  Node imprime una advertencia de «experimental» al cargarse. Comprueba cómo está en
  la versión de Node 24 que se instale. Una advertencia no es un error.
- **Qué Node 24.** Node 24 es el mínimo (decisión 1); a fines de 2026 puede que Node
  26 ya sea el LTS activo y 24 esté en mantenimiento. Al empezar la fase 1, verifica
  cuál es la 24.x vigente y que en ella funcionan `node:sqlite` (con
  `DatabaseSync.function()` y `backup()`), quitar tipos a los `.ts` sin opciones y
  las demás APIs que usa el plan. Node 26 también debería funcionar; la CI puede
  probarlo en su matriz.
