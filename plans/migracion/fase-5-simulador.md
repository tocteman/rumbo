# Fase 5: el simulador del GPS en Node

Al terminar, `server/` tiene su propio simulador del GPS. Con el seed (fase 3), las
rutas del GPS y «En vivo» (fase 4) y el simulador, la app en Node se usa como hoy:
entras con un usuario demo, ves la flota y la pantalla «En vivo» se mueve. El
backend en Python sigue siendo el de `make dev` hasta la fase 6. Esta fase no toca
`backend/` ni `frontend/`.

Necesita las rutas de `/api/telemetry/*` y de `/api/live` portadas (fase 4, área de
GPS y En vivo): el simulador habla con ellas. Lee antes el informe D
(`inventario/d-viajes-y-gps.md`, «Simulador», §6 y §9), y ten abiertos
`backend/app/simulator.py` y `backend/tests/test_simulator.py`: son la
especificación.

## 1. El simulador: `server/src/simulator.ts`

Un proceso aparte, como hoy. Solo habla HTTP con `/api/telemetry/*`, con `fetch`.
Importa `services/roads.ts` (fase 3), `random.ts` y `roundHalfEven` (fase 1); nada de
la base.

### 1.1 La línea de comandos

```sh
node src/simulator.ts [--url URL] [--key CLAVE] [--speed N] [--tick S] [--seed N]
```

| Opción | Por omisión | Qué es |
|---|---|---|
| `--url` | `http://127.0.0.1:${RUMBO_API_PORT ?? 8000}` | La API |
| `--key` | `RUMBO_DEVICE_KEY` o `rumbo-dev-gps` | Clave del GPS (`X-Device-Key`) |
| `--speed` | `1` | 1 = tiempo real; 30 = un viaje de 4 h dura 8 min |
| `--tick` | `2` | Segundos reales entre posiciones |
| `--seed` | `2026` | Semilla del azar |

- Usa `parseArgs` de `node:util`. `--speed` menor o igual a cero imprime
  `--speed tiene que ser mayor que cero` y sale con código 2, como hoy.
- En `server/package.json`: `"simulate": "node src/simulator.ts"`. Se pasa la
  velocidad así: `npm --prefix server run simulate -- --speed 30`.
- Al arrancar imprime
  `Simulador del GPS de Rumbo → {url} a {speed}×. Ctrl-C para detener.`
  (la velocidad sin decimales sobrantes: `30`, `1.5`).
- `SIGINT` y `SIGTERM`: imprime `\nSimulador detenido.` y sale con 0. systemd para
  el servicio con `SIGTERM`.

### 1.2 Las piezas

```ts
export class ApiDown extends Error {}                     // red, timeout o 5xx
export class ApiError extends Error { status: number; detail: string }  // 4xx
export type Api = { call(method: string, path: string, payload?: unknown): Promise<unknown> };
export function httpApi(url: string, key: string): Api;   // fetch + AbortSignal.timeout(10_000)
export class Simulator {
  constructor(opts: { api: Api; speed: number; rng: Rng; clock?: () => Date; say?: (m: string) => void });
  idle: Map<number, Idle>;     // Map, no objeto: conserva el orden de inserción
  runs: Map<number, Run>;
  nextTarget: number;
  segmentSpeeds(road: Road): number[];
  load(state: TelemetryState): void;
  refresh(): Promise<void>;
  rollIncident(run: Run, kmFrom: number, kmTo: number): Promise<void>;
  clearIncident(run: Run): Promise<void>;
  advance(run: Run, seconds: number): Promise<void>;
  arrive(run: Run): Promise<void>;
  inServiceHours(): boolean;
  pickDestination(vehicle: Idle): string | null;
  maybeDepart(seconds: number): Promise<void>;
  tick(seconds: number): Promise<void>;
}
export function requestedSpeed(api: Api, fallback: number): Promise<number>;
export function runLoop(opts: { sim: Simulator; api: Api; speed: number; tick: number;
  sleep: (ms: number) => Promise<void>; monotonic: () => number; signal: AbortSignal }): Promise<void>;
```

Todo lo que llama a la API es `async`, porque `fetch` lo es. `httpApi`: 2xx con
cuerpo → JSON; 2xx sin cuerpo (204) → `null`; 4xx → `ApiError` con el `detail` del
JSON (o el texto del estado); 5xx, error de red o timeout → `ApiDown`.

### 1.3 Lo que hace, igual que hoy

Todo esto está en el informe D, «Simulador», con los números exactos. En resumen:

- **Cadencia.** `runLoop` duerme `--tick` segundos y luego llama a
  `tick((ahora − último) × velocidad)` en segundos simulados. El reloj es siempre
  la hora real UTC: la velocidad solo acelera el avance y las cuentas regresivas.
  `performance.now()` hace de reloj monótono.
- **Estado.** `GET /state` al empezar y cada 300 s reales. Retoma los viajes
  abiertos; uno sin posiciones (como los 4 del seed) se ubica por el tiempo desde
  la salida, sin pasar del 90 % de la carretera.
- **Velocidad de cada tramo** con `segmentSpeeds` (costa 1.4, sierra 0.85), que
  suma justo las horas de la carretera.
- **Avance.** En cada paso, `target = base × uniform(0.85, 1.12)` (se llama
  siempre, haya incidente o no), la velocidad se acerca a la mitad del camino, y se
  manda `POST /positions` con `km` redondeado a 2 decimales y `speed_kmh` a 1, con
  `roundHalfEven`.
- **Pueblos.** Un `POST /events` `passed` por cada punto intermedio que se cruza.
- **Incidentes.** Tasa 0,0012 por km, ×5 a 15 km o menos de Tres Cruces, Molleturo,
  Saraguro, Oña o Uzhcurrumi. Los de montaña solo cerca de esos puntos. Cada uno
  con su demora y su ritmo (informe D). Al acabarse la demora, `incident_cleared`.
- **Llegada.** `POST /arrivals`, descanso de 1 a 3 h simuladas, y el vehículo queda
  libre en la ciudad de destino.
- **Salidas.** Con probabilidad `segundos / 600`, si hay menos de `nextTarget` en
  ruta (empieza en 7; después, `randint(6, 9)`). Lejos de su sede vuelve a casa el
  85 % de las veces; en la sede elige con los pesos de `ROUTE_WEIGHTS`.
- **Regla de noche.** A velocidad 1 solo despacha entre las 05:00 y las 19:00 de
  Ecuador. Con velocidad mayor que 1 (por `--speed` o por el admin), a cualquier
  hora.
- **Velocidad pedida por el admin.** Cada 5 s reales, `GET /api/telemetry/simulation`.
  Si `speed` es `null` o la API responde 4xx, usa su `--speed`. Si cambia, imprime
  `Velocidad: {speed}×`.
- **Mensajes.** Los mismos textos en la consola, con la hora de Ecuador delante
  (`HH:MM  mensaje`). En el de salida, el peso lleva punto de miles, como hoy.

### 1.4 La corrección de §8, punto 25: no morir por un 4xx

Hoy, un 401 o un 404 en `GET /state` mata el proceso, y systemd lo levanta cada 10
segundos. En Node, `runLoop` trata `ApiError` en `/state` igual que `ApiDown`:
imprime `La API respondió {status} ({detail}); reintento en {n} s`, duerme con el
mismo backoff (1, 2, 4… hasta 30 s) y vuelve a pedir el estado. Un 401 por una
clave mal puesta queda en el registro cada 30 s, en vez de un proceso que se
reinicia sin parar. Nada más cambia: los `ApiError` dentro de `tick` se siguen
tratando como hoy.

### 1.5 Tests: `server/test/simulator.test.ts`

Port de `backend/tests/test_simulator.py`, más el test de `requestedSpeed` de
`test_simulation_control.py`. En vez de HTTP, la API va en el mismo proceso, con
`inProcessApi` en `test/helpers.ts` (fase 2, §5.2):

```ts
function inProcessApi(app: Hono): Api; // app.request(`/api/telemetry${path}`, { method,
// headers: { ...DEVICE_HEADERS, "Content-Type": "application/json" }, body })
// status >= 400 → ApiError(status, detail); cuerpo vacío → null
```

Los seis tests de hoy, con el mismo nombre (fase 2, §10):
`segment speeds add up to the road time`, `a truck departs drives the road and arrives`,
`a seeded trip without positions is resumed mid road`, `incidents happen and clear`,
`away from base a truck mostly heads home`, `no departures at night in real time`
(con `clock` fijado a las 00:00 de Ecuador). Y tres nuevos:

- `the same seed makes the same moves`: dos simuladores con la misma semilla y los
  mismos `tick` mandan la misma lista de llamadas (una `Api` que las anota).
- `a 4xx on state is retried not fatal`: una `Api` falsa responde 401 y luego 503
  en `/state`, y después el estado bueno. `runLoop` con un `sleep` falso duerme 1 y
  2 s y carga el estado. Se detiene con el `AbortSignal`.
- `the speed flag must be positive`: `--speed 0` sale con código 2.

**Las semillas 1, 4 y 9.** Los tests de hoy usan esas semillas, elegidas para el
generador de Python. Con mulberry32 puede que alguna ya no sirva. Si un test falla
solo por la semilla:

1. Comprueba primero que no es un error del port: el test debe fallar por azar, no
   por una regla mal portada. Por ejemplo, «vuelve a casa» con 85 % da unas 170 de
   200; si ves 100, el error es tuyo.
2. Prueba semillas desde 1 hacia arriba y quédate con la primera que pase.
3. Deja un comentario al lado con la razón:
   `// Semilla 12: con mulberry32 la 9 da 148 de 200 (el umbral es 150).`
4. Si ninguna de las primeras 50 pasa, el umbral del test está mal elegido: no
   sigas buscando, revisa la regla.

## 2. Commits

- «Porta el simulador del GPS a Node»: `simulator.ts`, el script `simulate` y sus
  tests. El cuerpo nombra la corrección de §8, punto 25, y las semillas que
  cambiaron.

## Compuerta 5

- [ ] `npm --prefix server test` y `npm --prefix server run lint` pasan, y
      `make test` también.
- [ ] Los 6 tests de `test_simulator.py` y `test_the_simulator_asks_for_the_speed`
      tienen su test con el mismo nombre en `server/test/`, más los tres nuevos de
      §1.5.
- [ ] Con una base recién sembrada (`npm --prefix server run seed`) y
      `npm --prefix server start`, `npm --prefix server run simulate -- --speed 30`
      contra ese servidor: los 4 viajes en ruta avanzan en «En vivo» (con el
      frontend apuntado a ese puerto, como en la fase 4, §10), aparecen incidentes y
      salidas, y llega al menos un viaje en unos minutos.
- [ ] Con una clave mala (`--key x`), el simulador imprime el 401 y reintenta; no se
      muere. Ctrl-C imprime `Simulador detenido.` y sale con 0.
- [ ] Las semillas que cambiaron tienen su comentario.
- [ ] `backend/app` y `frontend` no cambiaron: `git diff $(git merge-base main HEAD) -- backend/app frontend` está vacío.
