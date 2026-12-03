# Fase 3: los datos demo en Node

Al terminar, `npm --prefix server run seed` deja en `server/rumbo.db` una base nueva,
migrada y llena con los datos demo, y los usuarios demo entran con `rumbo2026`.
Desde aquí, cada área de la fase 4 se prueba en pantalla con datos, en vez de
crearlos a mano. El backend en Python sigue siendo el de `make dev` hasta la fase 6.
Esta fase no toca `backend/` ni `frontend/`.

El seed solo necesita el esquema (fase 1), el azar con semilla (fase 1, §6.3),
`roundHalfEven` (fase 1, §6.2), el reloj (fase 1, §5) y `hashPassword` (fase 2, §6).
Además usa cuatro piezas de lógica pura, sin rutas, que se portan aquí con sus
tests (§1). La fase 4 las encuentra hechas.

Lee antes el informe E (`inventario/e-seed-migraciones-y-contrato.md`, §4 y §8).
Ten abiertos `backend/app/seed.py` y las cuatro piezas de §1: son la especificación.
Si el informe recomienda algo que contradice `plan.md` (por ejemplo, tests que
cuentan filas), gana `plan.md` (§1 del plan).

## 1. La lógica que el seed usa

`seed.py` importa de `maintenance.py`, `services/roads.py`, `services/cargo.py` y
`services/cedula.py`. Pórtalas primero, cada una con sus tests de Python:

| Python | Node | Qué se porta aquí | Tests |
|---|---|---|---|
| `services/roads.py` | `src/services/roads.ts` | todo: carreteras, `ROUTE_WEIGHTS`, `CITY_COORDINATES`, `haversineKm`, `road`, `roads`, `destinationsFrom`, `positionAt`, `placeNear` | `test_roads.py` → `roads.test.ts` |
| `services/cargo.py` | `src/services/cargo.ts` | todo: `CAPACITY_KG`, `GOODS`, `pickCargo(rng, origin, vehicleType)` | `test_cargo.py` → `cargo.test.ts` |
| `services/cedula.py` | `src/services/cedula.ts` | todo: `checkDigit`, `isValidCedula` | `test_cedula.py` → `cedula.test.ts` |
| `maintenance.py` | `src/services/maintenance.ts` | solo `KINDS`, `DEFAULT_PLANS` y `addMonths(date, months)`; el resto lo agrega la fase 4 | los de `add_months` de `test_maintenance.py` → `maintenance.test.ts` |

Reglas de cada una (los detalles están en los informes B, C y D, §3):

- **Carreteras.** Los km de cada punto, la forma de armar el sentido inverso y los
  valores que deben salir están en §3 del informe D. `haversineKm` con R = 6371.
  Donde Python usa `round()`, `roundHalfEven`.
- **Carga.** `pickCargo` recibe un `Rng` (fase 1, §6.3) y llama al azar en este
  orden: elige la carga, luego el peso
  (`roundHalfEven(capacidad * uniform(0.45, 0.95) / 50) * 50`), luego el cliente. El
  orden importa: el seed y el simulador dependen de él. `GOODS` se copia letra por
  letra de `cargo.py`: los textos se ven en la pantalla.
  `test_paute_ships_flowers` usa la semilla 3 de Python, que en Node no sirve: pásale
  a `pickCargo` un `Rng` que devuelve una lista fija de números, y comprueba lo
  mismo (la carga es de la lista de Paute y hay cliente).
- **Cédula.** `trim()`, `/^\d{10}$/` (solo dígitos ASCII, §8.13 del plan), provincia
  01–24 o 30, tercer dígito menor que 6, verificador módulo 10 con coeficientes
  `2,1,2,1,2,1,2,1,2`. Agrega el caso de §8.13: `"٠١٠٣٤٥٦٧٨٦"` (dígitos
  arábigo-índicos) no es válida.
- **`addMonths`** recorta al fin de mes: 31 de enero + 1 = 28 de febrero (29 en año
  bisiesto); 29 de febrero de 2028 + 12 = 28 de febrero de 2029. Trabaja con los
  números del texto `YYYY-MM-DD`, sin pasar por un `Date`.
- **`KINDS`** (con su orden) y **`DEFAULT_PLANS`** están en §3 del informe C. Cópialos
  tal cual.

## 2. El seed: `server/src/seed.ts`

### 2.1 Forma

```ts
export function seedDemo(db: Db, at: { today: string; now: Date }): Promise<SeedSummary>;
// today: "YYYY-MM-DD" en Ecuador; now: el instante UTC.
// SeedSummary: cuántas filas quedaron en cada tabla, para imprimir.
export const DEMO_PASSWORD = "rumbo2026";
```

- `seedDemo` recibe una base **abierta, migrada y vacía**, y la llena. No abre ni
  borra archivos, y **no** lee el reloj: recibe `today` y `now`, así los tests pueden
  sembrar a cualquier hora (informe E, §8). El plan de worktrees la llama así, sobre
  una copia de la plantilla de los tests. La semilla es fija: `createRng(2026)`, como
  en Python.
- Es `async` por una sola razón: `hashPassword` lo es. Calcula el hash de los
  usuarios **antes** de abrir la transacción. Lo demás va en **una** transacción
  (`db.transaction((tx) => …)`, sincrónica). Si algo falla, la base queda vacía.
- Donde Python hace `flush` para tener los ids, en Drizzle inserta con
  `.returning()`.
- Las constantes (`FLEET`, `KM_PER_YEAR`, `SHOPS`, `COSTS`, `COST_FACTOR`,
  `FIRST_NAMES`, `SURNAMES`, `CEDULA_PROVINCES`, `PLATE_PROVINCES`, `REPAIRS`,
  `TRIP_GAP_DAYS`, `GO_LIVE = "2026-01-26"`) se copian tal cual de `seed.py`.

### 2.2 Como programa: la base, desde cero

`node src/seed.ts` (en `server/package.json`: `"seed": "node src/seed.ts"`; se
corre con `npm --prefix server run seed`) hace esto, en orden:

1. Lee la config (fase 1, §4) y toma `databasePath`.
2. **Borra el archivo de la base**, y sus compañeros `-journal`, `-wal` y `-shm` si
   existen. Si no se puede borrar (en Windows, porque otro proceso, como el servidor
   de desarrollo, la tiene abierta), sale con código 1 y este mensaje:
   `No se pudo borrar <ruta>: ¿está corriendo el servidor? Detenlo y vuelve a sembrar.`
3. Abre la base nueva con `openDb` y la migra con `migrateDb` (fase 1, §8).
4. Llama a `await seedDemo(db, { today: localToday(), now: utcNow() })`.
5. Imprime el resumen y la línea de hoy:
   `Datos de prueba cargados. Contraseña de los usuarios demo: rumbo2026`.

Por qué desde cero, y no vaciando tablas como hoy: si alguien reescribió una
migración que tu base ya tenía aplicada, Drizzle no la vuelve a correr, y tu esquema
queda distinto del código. Borrar el archivo y migrar de nuevo lo arregla. Así,
`seed` siempre deja una base igual a la de una carpeta recién creada.

En Linux y macOS el archivo se borra aunque el servidor esté corriendo, pero el
servidor sigue con la base vieja abierta. Reinícialo después de sembrar. El
`README` lo dirá en la fase 6.

Para saber si el archivo corre como programa, usa `import.meta.main` si tu Node 24
lo trae (compruébalo con `node -p "import.meta.main"` en un `.mjs`); si no, compara
`process.argv[1]` con `fileURLToPath(import.meta.url)`.

### 2.3 Pasos, en el mismo orden que Python

`seed.py` empieza con `reset`, que vacía las tablas. En Node no hace falta: la base
llega vacía. Lo demás va en el orden de Python:

1. `seedUsers`: los 5 usuarios, con **un** hash de `DEMO_PASSWORD` calculado una vez
   con `hashPassword` (con el costo por omisión de producción: es un solo hash) y
   reutilizado:

   | Nombre | Correo | Rol |
   |---|---|---|
   | Gabriela Peña | `admin@rumbo.ec` | `admin` |
   | Jorge Calle | `flota@rumbo.ec` | `fleet_manager` |
   | Luis Quezada | `taller@rumbo.ec` | `mechanic` |
   | Byron Guamán | `byron.guaman@rumbo.ec` | `mechanic` |
   | Santiago Ochoa | `santiago.ochoa@rumbo.ec` | `mechanic` |

2. `seedVehicles`, 3. `seedMaintenancePlans`, 4. `seedMaintenanceRecords`,
5. `seedOdometerReadings`, 6. `seedDrivers`, 7. `seedAssignments`,
8. `seedWorkOrders`, 9. `seedTrips`. Cada una con las reglas de su función en
   `seed.py`.

**El orden de las llamadas al azar** es el que quede escrito en `seed.ts`. Node solo
tiene que ser determinista (la misma semilla, `today` y `now` dan los mismos datos),
no igual a Python: los números no van a coincidir (decisión 12). Sigue el orden de
las funciones de Python para que el código se lea al lado del de Python, y dilo una
vez en un comentario arriba de `seedDemo`. Si después cambias una llamada al azar,
los datos demo cambian: está bien, y ningún test lo impide.

Detalles que el port debe cuidar:

- Donde Python usa `round()`, usa `roundHalfEven`. Hay dos en el seed:
  `round(km, -1)` en `km_on` y en el kilometraje de los vehículos.
- Dinero en céntimos (decisión 14): `cost_cents`, `labor_cents`, `parts_cents`.
  Donde Python hace `Decimal(f"{x:.2f}")`, el port hace `toCents(x.toFixed(2))`
  (fase 1, §6.1) sobre el `number` del azar. No uses `Math.round`: la fase 4 lo busca
  con `grep` en `server/src`. La mano de obra de una orden que sale de un registro es el
  35 % del costo, en céntimos, y los repuestos son el resto: la suma da el costo
  exacto.
- Fechas-hora con `atLocal(day, hour, minute)`: la hora de Ecuador pasada a UTC.
  Ningún cálculo usa la zona de la máquina.
- `routesFrom(base)` ordena los destinos por peso con un `sort` estable sobre el
  orden de `roads`. `Array.prototype.sort` es estable en Node.
- `vehicles.created_at` se fija en `GO_LIVE` a las 9:xx. Hazlo al crear el
  vehículo, no después dentro de las lecturas (rareza 10 del informe E).
- Los `created_at` que Python deja al default (`users`, planes, registros,
  asignaciones) toman `now`.

### 2.4 Volúmenes de referencia

Con hoy = 2026-12-02, Python deja esto (informe E, §4). Node dará números
parecidos, no iguales. **Ningún test los fija** (decisión 12 del plan): sirven para
mirar a ojo el resumen que imprime el seed, en la compuerta.

| Tabla | Filas en Python |
|---|---|
| `users` | 5 |
| `vehicles` | 40 (2 `retired`, 1 `out_of_service`, 3 `in_shop`) |
| `maintenance_plans` | unos 214 |
| `maintenance_records` | unos 600 |
| `odometer_readings` | unos 430 |
| `drivers` | 40 (2 inactivos) |
| `assignments` | unos 55 |
| `work_orders` | 24 |
| `trips` | unos 3.300, 4 en ruta |
| `sessions`, `trip_positions`, `trip_events` | 0 |

### 2.5 La corrección de §8, punto 8: nada en el futuro

Hoy, si el seed corre a las 8:00, crea órdenes de hoy con `opened_at` a las 10:00 o
`started_at` a las 14:00: horas que todavía no pasaron. La regla nueva: **ninguna
fecha-hora del seed es posterior a `now`**. Cómo:

- **Órdenes en curso y abiertas** (las únicas cuyo día puede ser hoy): primero se
  sacan del azar el día y las horas, como siempre. Si alguna de sus horas queda
  después de `now`, la orden entera pasa al día anterior (las mismas horas, un día
  antes). Así no cambia la cantidad de llamadas al azar ni el orden entre
  `opened_at` y `started_at`.
- **Registros de mantenimiento**: en `seedMaintenancePlans`,
  `days_ago = max(1, …)`. Así ningún registro tiene `performed_on` igual a hoy, y las
  órdenes completadas que salen de ellos tampoco.
- Las lecturas de odómetro y los 4 viajes en ruta ya se calculan hacia atrás desde
  `now`: no cambian.
- Las fechas sin hora siguen saliendo de `today`, que es la fecha de Ecuador. A las
  23:30 de Ecuador, `today` es todavía hoy aunque en UTC ya sea mañana.

## 3. Tests: `server/test/seed.test.ts`

Siembran una base de test (el fixture `db` de la fase 2) con `today` y `now` fijos y
comprueban **reglas**, nunca cantidades ni valores concretos:

- `the demo users log in with rumbo2026`: `POST /api/auth/login` con los tres
  correos de la tabla del README (`admin@`, `flota@`, `taller@`) responde 200.
- `the same today and now give the same data`: siembra dos bases y compara todas
  las filas de todas las tablas, salvo `users.password_hash` (scrypt lleva sal al
  azar).
- `nothing is in the future early in the morning`: `now` = 2026-12-02 a las 07:30
  de Ecuador. Ninguna fecha-hora de ninguna tabla es mayor que `now`.
- `nothing is in the future at the frontier`: `now` = 2026-12-02 a las 23:30 de
  Ecuador (04:30 UTC del día 3) y `today` = `2026-12-02`. Ninguna fecha sin hora pasa
  de `today` y ninguna fecha-hora pasa de `now`.
- Reglas de los datos, una por test o agrupadas por tabla:
  - ningún plan de mantenimiento es de un vehículo `retired`;
  - cada vehículo tiene exactamente una lectura `initial`;
  - ningún conductor ni vehículo tiene dos asignaciones abiertas;
  - un vehículo `heavy_truck` solo se asigna a conductores con licencia `E`;
  - en cada vehículo, los viajes no se pisan, el odómetro de los viajes solo sube,
    y ningún `end_km` pasa del `odometer_km` del vehículo;
  - los números de las órdenes van de 1 a N sin huecos, en el orden de `opened_at`,
    y `code` es `OT-` más el número con cuatro cifras.

El plan de worktrees (`../worktrees/`, fase 2) agrega después un test que comprueba
que el seed llena cada tabla y cada columna, para que una tabla nueva no quede sin
datos demo. No lo escribas aquí; solo deja `seedDemo` exportado con la firma de §2.1.

## 4. Commits

- «Porta las carreteras, la carga, la cédula y el catálogo del mantenimiento a
  Node»: §1, con sus tests.
- «Porta los datos de prueba a Node»: `seed.ts`, el script `seed` y sus tests. El
  cuerpo nombra la corrección de §8, punto 8, y que el seed ahora rehace la base
  desde cero.

## Compuerta 3

- [ ] `npm --prefix server test` y `npm --prefix server run lint` pasan, y
      `make test` también.
- [ ] Los tests de `test_roads.py`, `test_cargo.py`, `test_cedula.py` y los de
      `add_months` tienen su test con el mismo nombre en `server/test/`.
- [ ] `npm --prefix server run seed` termina sin errores e imprime el resumen. Cada
      tabla está cerca de §2.4 (mirado a ojo), y `sessions`, `trip_positions` y
      `trip_events` quedan en 0.
- [ ] Una base con una tabla de más (`sqlite3 server/rumbo.db "CREATE TABLE x (a)"`)
      ya no la tiene después de `npm --prefix server run seed`: el seed rehace la
      base desde cero.
- [ ] Con `npm --prefix server start` sobre esa base,
      `curl -s -H 'Host: rumbo.localhost' -H 'Content-Type: application/json' -d '{"email":"admin@rumbo.ec","password":"rumbo2026"}' 127.0.0.1:8000/api/auth/login`
      responde el usuario Gabriela Peña.
- [ ] `backend/app` y `frontend` no cambiaron: `git diff $(git merge-base main HEAD) -- backend/app frontend` está vacío.
