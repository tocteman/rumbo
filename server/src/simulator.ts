// Simulador del GPS de la flota.
//
// Hace de los equipos GPS de los camiones: mueve los viajes abiertos por sus
// carreteras, manda una posición cada pocos segundos, avisa al pasar por cada pueblo,
// reporta incidentes (derrumbes y neblina en la sierra, controles, llantas ponchadas),
// cierra el viaje al llegar y despacha camiones nuevos siguiendo las reglas de los
// viajes.
//
// Habla con la API por HTTP, como lo haría un equipo de verdad, con la clave del
// equipo:
//
//     npm --prefix server run simulate -- --speed 30 --url http://127.0.0.1:8000
//
// --speed acelera el tiempo simulado: a 30× un viaje de 4 horas dura 8 minutos. Con la
// misma --seed y los mismos ticks, el simulador toma las mismas decisiones. Un
// administrador puede además acelerarlo una hora desde «En vivo»: cada pocos segundos
// el simulador pregunta a la API a qué velocidad ir (GET /api/telemetry/simulation).
//
// No toca la base: solo habla con /api/telemetry.

import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { LOCAL_TZ } from "./clock.ts";
import { createRng, type Rng } from "./random.ts";
import { roundHalfEven } from "./round.ts";
import * as roads from "./services/roads.ts";
import type { Road } from "./services/roads.ts";

// Puntos de la sierra donde se cierra la neblina y caen derrumbes.
const HOTSPOTS = ["Tres Cruces", "Molleturo", "Saraguro", "Oña", "Uzhcurrumi"];
const HOTSPOT_RADIUS_KM = 15;
// Incidentes por km recorrido.
const INCIDENT_RATE = 0.0012;
const HOTSPOT_FACTOR = 5;

// [detalle, demora mínima y máxima en minutos, cuánto avanza mientras dura: 0 detenido]
type IncidentKind = readonly [detail: string, low: number, high: number, pace: number];
const MOUNTAIN_INCIDENTS: readonly IncidentKind[] = [
  ["Derrumbe en la vía, paso a un carril", 20, 55, 0.0],
  ["Neblina densa", 10, 25, 0.4],
];
const ROAD_INCIDENTS: readonly IncidentKind[] = [
  ["Control policial", 8, 20, 0.0],
  ["Llanta ponchada", 25, 50, 0.0],
  ["Parada no programada", 15, 35, 0.0],
];

// Al despachar: horario (hora de Ecuador) y cuántos camiones en ruta busca mantener.
const FIRST_DEPARTURE_HOUR = 5;
const LAST_DEPARTURE_HOUR = 19;
const TARGET_ON_ROAD = [6, 9] as const;
// En promedio, cada cuánto sale un camión si faltan camiones en ruta (segundos simulados).
const DEPARTURE_EVERY = 10 * 60;
// Descanso al llegar, de 1 a 3 horas simuladas.
const REST_AFTER_ARRIVAL = [3600, 3 * 3600] as const;
// Cada cuánto (tiempo real) vuelve a pedir el estado: viajes abiertos o cerrados a mano.
const REFRESH_EVERY_MS = 300_000;
// Cada cuánto (tiempo real) pregunta si un administrador lo aceleró desde «En vivo».
const SPEED_EVERY_MS = 5_000;
// Lo que puede avanzar un viaje sin posiciones al retomarlo: no llega solo.
const MAX_ESTIMATED_PROGRESS = 0.9;
const MAX_BACKOFF_SECONDS = 30;

// ---------------------------------------------------------------------------
// La API

/** La API no está: error de red, timeout o 5xx. Se reintenta. */
export class ApiDown extends Error {}

/** La API respondió un 4xx: la petición no sirve tal como está. */
export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(`${status}: ${detail}`);
    this.status = status;
    this.detail = detail;
  }
}

export type Api = { call(method: string, path: string, payload?: unknown): Promise<unknown> };

function detailOf(body: unknown, fallback: string): string {
  if (body !== null && typeof body === "object" && "detail" in body) {
    const { detail } = body;
    return typeof detail === "string" ? detail : JSON.stringify(detail);
  }
  return fallback;
}

/** La API de verdad, por HTTP, con la clave del equipo. */
export function httpApi(url: string, key: string): Api {
  const base = url.replace(/\/+$/, "");
  return {
    async call(method, path, payload) {
      let res: Response;
      let text: string;
      try {
        res = await fetch(`${base}/api/telemetry${path}`, {
          method,
          headers: { "X-Device-Key": key, "Content-Type": "application/json" },
          body: payload === undefined ? undefined : JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
        });
        text = await res.text();
      } catch (error) {
        // fetch dice solo «fetch failed»; la causa dice qué pasó (ECONNREFUSED…).
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        throw new ApiDown(cause instanceof Error ? cause.message : String(cause), { cause: error });
      }
      if (res.status >= 400) {
        let body: unknown = null;
        try {
          body = JSON.parse(text);
        } catch {
          // Sin JSON: queda el texto del estado.
        }
        const detail = detailOf(body, res.statusText);
        if (res.status >= 500) throw new ApiDown(`${res.status} ${detail}`);
        throw new ApiError(res.status, detail);
      }
      return text === "" ? null : JSON.parse(text);
    },
  };
}

// ---------------------------------------------------------------------------
// Lo que devuelve GET /api/telemetry/state

export type StateIncident = { id: number; detail: string; delay_minutes: number | null };
export type StateTrip = {
  id: number;
  vehicle_id: number;
  plate: string;
  vehicle_type: string;
  base: string;
  origin: string;
  destination: string;
  departed_at: string;
  km: number | null;
  incidents: StateIncident[];
};
export type StateVehicle = {
  id: number;
  plate: string;
  type: string;
  base: string;
  city: string;
  has_driver: boolean;
  last_arrived_at: string | null;
};
export type TelemetryState = { trips: StateTrip[]; vehicles: StateVehicle[] };

type DepartedTrip = {
  id: number;
  plate: string;
  vehicle_id: number;
  vehicle_type: string;
  origin: string;
  destination: string;
  cargo: string;
  weight_kg: number;
};

// Las fechas de la API llevan zona; si alguna no la trae, es UTC.
function parseTime(value: string | null): Date | null {
  if (!value) return null;
  return new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`);
}

// ---------------------------------------------------------------------------
// El simulador

export type Incident = {
  id: number;
  detail: string;
  left: number; // segundos simulados hasta que se despeje
  pace: number; // 0: detenido; 0.4: avanza despacio
};

/** Un viaje en curso, tal como lo lleva el simulador. */
export type Run = {
  tripId: number;
  plate: string;
  vehicleId: number;
  vehicleType: string;
  base: string;
  road: Road;
  km: number;
  speeds: number[]; // km/h de cada tramo entre puntos
  incident: Incident | null;
  speedKmh: number;
};

export type Idle = {
  vehicleId: number;
  plate: string;
  vehicleType: string;
  base: string;
  city: string;
  hasDriver: boolean;
  rest: number; // segundos simulados de descanso que le quedan
};

/** El tramo en el que va: el índice del punto de partida del tramo. */
export function segmentOf(run: Run): number {
  const points = run.road.points;
  for (let i = 1; i < points.length; i++) {
    if (run.km < (points[i] as roads.Point).km) return i - 1;
  }
  return points.length - 2;
}

function newRun(fields: Omit<Run, "incident" | "speedKmh" | "speeds">, speeds: number[]): Run {
  return { ...fields, speeds, incident: null, speedKmh: 0 };
}

const localClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: LOCAL_TZ,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function localHour(at: Date): number {
  return Number(localClock.formatToParts(at).find((part) => part.type === "hour")?.value);
}

/** Como el `:g` de Python para las velocidades: `30`, `1.5`. */
function formatSpeed(speed: number): string {
  return String(speed);
}

export class Simulator {
  api: Api;
  speed: number;
  rng: Rng;
  // Siempre la hora real: la velocidad solo hace correr más rápido los viajes, los
  // incidentes y los descansos, que se llevan como cuentas regresivas.
  clock: () => Date;
  /** Escribe una línea en la consola. */
  out: (line: string) => void;
  idle = new Map<number, Idle>(); // Map, no objeto: conserva el orden de inserción
  runs = new Map<number, Run>();
  nextTarget = 7;

  constructor(opts: { api: Api; speed: number; rng: Rng; clock?: () => Date; say?: (m: string) => void }) {
    this.api = opts.api;
    this.speed = opts.speed;
    this.rng = opts.rng;
    this.clock = opts.clock ?? (() => new Date());
    this.out = opts.say ?? ((line) => console.log(line));
  }

  /** Un mensaje con la hora de Ecuador delante. */
  say(message: string): void {
    this.out(`${localClock.format(this.clock())}  ${message}`);
  }

  // --- Estado -------------------------------------------------------------------

  /**
   * Velocidad de cada tramo: más rápido en la costa, más lento en la sierra, con el
   * total ajustado a lo que tarda la carretera.
   */
  segmentSpeeds(road: Road): number[] {
    const weights: number[] = [];
    const lengths: number[] = [];
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1] as roads.Point;
      const b = road.points[i] as roads.Point;
      const coast = a.lon < -79.45 && b.lon < -79.45;
      weights.push(coast ? 1.4 : 0.85);
      lengths.push(b.km - a.km);
    }
    const scale = lengths.reduce((sum, n, i) => sum + n / (weights[i] as number), 0) / road.hours;
    return weights.map((w) => scale * w);
  }

  load(state: TelemetryState): void {
    const now = this.clock();
    const openIds = new Set<number>();
    for (const trip of state.trips) {
      openIds.add(trip.id);
      if (this.runs.has(trip.id)) continue;
      const road = roads.road(trip.origin, trip.destination);
      if (road === null) continue;
      let km = trip.km;
      if (km === null) {
        const departed = parseTime(trip.departed_at) as Date;
        const hours = (now.getTime() - departed.getTime()) / 3_600_000;
        km = Math.min(Math.max(hours, 0) * roads.averageKmh(road), road.km * MAX_ESTIMATED_PROGRESS);
      }
      const run = newRun(
        {
          tripId: trip.id,
          plate: trip.plate,
          vehicleId: trip.vehicle_id,
          vehicleType: trip.vehicle_type,
          base: trip.base,
          road,
          km,
        },
        this.segmentSpeeds(road),
      );
      // Con varios incidentes abiertos, sigue el último, como hoy.
      for (const incident of trip.incidents) {
        const minutes = incident.delay_minutes || this.rng.randint(5, 15);
        run.incident = { id: incident.id, detail: incident.detail, left: minutes * 60, pace: 0 };
      }
      this.runs.set(trip.id, run);
      this.say(`${run.plate} en ruta ${road.origin} → ${road.destination}, km ${roundHalfEven(km)}`);
    }
    for (const tripId of [...this.runs.keys()]) {
      if (!openIds.has(tripId)) this.runs.delete(tripId);
    }

    const known = this.idle;
    this.idle = new Map();
    for (const vehicle of state.vehicles) {
      const arrived = parseTime(vehicle.last_arrived_at);
      let rest = 0;
      const before = known.get(vehicle.id);
      if (before) rest = before.rest;
      else if (arrived) rest = Math.max(0, (arrived.getTime() + 3_600_000 - now.getTime()) / 1000);
      this.idle.set(vehicle.id, {
        vehicleId: vehicle.id,
        plate: vehicle.plate,
        vehicleType: vehicle.type,
        base: vehicle.base,
        city: vehicle.city,
        hasDriver: vehicle.has_driver,
        rest,
      });
    }
  }

  async refresh(): Promise<void> {
    this.load((await this.api.call("GET", "/state")) as TelemetryState);
  }

  // --- Un viaje -------------------------------------------------------------------

  async rollIncident(run: Run, kmFrom: number, kmTo: number): Promise<void> {
    const travelled = kmTo - kmFrom;
    const hot = run.road.points.some((p) => Math.abs(p.km - kmTo) <= HOTSPOT_RADIUS_KM && HOTSPOTS.includes(p.name));
    const rate = INCIDENT_RATE * (hot ? HOTSPOT_FACTOR : 1);
    if (this.rng.random() >= rate * travelled) return;
    const choices = hot ? [...MOUNTAIN_INCIDENTS, ...ROAD_INCIDENTS] : ROAD_INCIDENTS;
    const [detail, low, high, pace] = this.rng.choice(choices);
    const delayMinutes = this.rng.randint(low, high);
    const place = roads.placeNear(run.road, kmTo);
    const event = (await this.api.call("POST", "/events", {
      trip_id: run.tripId,
      kind: "incident",
      place,
      detail,
      delay_minutes: delayMinutes,
    })) as { id: number };
    run.incident = { id: event.id, detail, left: delayMinutes * 60, pace };
    this.say(`${run.plate} reporta ${detail.toLowerCase()} cerca de ${place} (+${delayMinutes} min)`);
  }

  async clearIncident(run: Run): Promise<void> {
    const incident = run.incident as Incident;
    run.incident = null;
    try {
      await this.api.call("POST", "/events", {
        trip_id: run.tripId,
        kind: "incident_cleared",
        incident_id: incident.id,
      });
    } catch (error) {
      // Ya despejado (por ejemplo, desde otra instancia).
      if (!(error instanceof ApiError)) throw error;
    }
    this.say(`${run.plate}: se despejó ${incident.detail.toLowerCase()}`);
  }

  async advance(run: Run, seconds: number): Promise<void> {
    if (run.incident) {
      run.incident.left -= seconds;
      if (run.incident.left <= 0) await this.clearIncident(run);
    }
    const base = run.speeds[segmentOf(run)] as number;
    // uniform se llama siempre, haya incidente o no: así la semilla da lo mismo.
    let target = base * this.rng.uniform(0.85, 1.12);
    if (run.incident) target = base * run.incident.pace;
    // La velocidad cambia de a poco, no a saltos.
    run.speedKmh += (target - run.speedKmh) * 0.5;
    const kmFrom = run.km;
    run.km = Math.min(run.km + (run.speedKmh * seconds) / 3600, run.road.km);

    for (const point of run.road.points.slice(1, -1)) {
      if (kmFrom < point.km && point.km <= run.km) {
        await this.api.call("POST", "/events", { trip_id: run.tripId, kind: "passed", place: point.name });
      }
    }
    if (run.incident === null && run.km < run.road.km) await this.rollIncident(run, kmFrom, run.km);

    if (run.km >= run.road.km) {
      await this.arrive(run);
      return;
    }
    const [lat, lon] = roads.positionAt(run.road, run.km);
    await this.api.call("POST", "/positions", {
      trip_id: run.tripId,
      lat,
      lon,
      km: roundHalfEven(run.km, 2),
      speed_kmh: roundHalfEven(run.speedKmh, 1),
    });
  }

  async arrive(run: Run): Promise<void> {
    try {
      await this.api.call("POST", "/arrivals", { trip_id: run.tripId });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.say(`${run.plate}: no se pudo cerrar el viaje (${error.detail})`);
    }
    this.runs.delete(run.tripId);
    const [low, high] = REST_AFTER_ARRIVAL;
    this.idle.set(run.vehicleId, {
      vehicleId: run.vehicleId,
      plate: run.plate,
      vehicleType: run.vehicleType,
      base: run.base,
      city: run.road.destination,
      hasDriver: true,
      rest: low + (high - low) * this.rng.random(),
    });
    this.say(`${run.plate} llegó a ${run.road.destination}`);
  }

  // --- Despachos --------------------------------------------------------------------

  inServiceHours(): boolean {
    if (this.speed > 1) return true; // acelerado: que la demo no se quede sin camiones de noche
    const hour = localHour(this.clock());
    return FIRST_DEPARTURE_HOUR <= hour && hour < LAST_DEPARTURE_HOUR;
  }

  pickDestination(vehicle: Idle): string | null {
    const options = roads.destinationsFrom(vehicle.city);
    if (options.length === 0) return null;
    const names = options.map((r) => r.destination);
    if (vehicle.city !== vehicle.base) {
      if (names.includes(vehicle.base) && this.rng.random() < 0.85) return vehicle.base;
      return this.rng.choice(names);
    }
    const weights = roads.ROUTE_WEIGHTS[vehicle.city] ?? {};
    return this.rng.choices(
      names,
      names.map((n) => weights[n] ?? 1),
    );
  }

  async maybeDepart(seconds: number): Promise<void> {
    if (!this.inServiceHours() || this.runs.size >= TARGET_ON_ROAD[1]) return;
    if (this.runs.size >= this.nextTarget) return;
    const chance = seconds / DEPARTURE_EVERY;
    if (this.rng.random() >= chance) return;
    const ready = [...this.idle.values()].filter((v) => v.hasDriver && v.rest <= 0);
    if (ready.length === 0) return;
    const vehicle = this.rng.choice(ready);
    const destination = this.pickDestination(vehicle);
    if (destination === null) {
      vehicle.rest = 3600;
      return;
    }
    let trip: DepartedTrip;
    try {
      trip = (await this.api.call("POST", "/departures", {
        vehicle_id: vehicle.vehicleId,
        destination,
      })) as DepartedTrip;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.say(`${vehicle.plate} no sale: ${error.detail}`);
      vehicle.rest = 3600;
      return;
    }
    const road = roads.road(trip.origin, trip.destination);
    // La API solo abre viajes por carreteras que existen.
    if (road === null) throw new Error(`No hay carretera de ${trip.origin} a ${trip.destination}`);
    this.idle.delete(vehicle.vehicleId);
    this.runs.set(
      trip.id,
      newRun(
        {
          tripId: trip.id,
          plate: trip.plate,
          vehicleId: trip.vehicle_id,
          vehicleType: trip.vehicle_type,
          base: vehicle.base,
          road,
          km: 0,
        },
        this.segmentSpeeds(road),
      ),
    );
    this.nextTarget = this.rng.randint(...TARGET_ON_ROAD);
    // Como hoy, el punto de miles es una coma que luego pasa a punto, en todo el texto.
    const weight = String(trip.weight_kg).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    this.say(
      `${trip.plate} salió de ${trip.origin} hacia ${trip.destination}` +
        ` con ${trip.cargo.toLowerCase()} (${weight} kg)`.replaceAll(",", "."),
    );
  }

  // --- Bucle ------------------------------------------------------------------------

  /** Avanza `seconds` de tiempo simulado (los reales por la velocidad). */
  async tick(seconds: number): Promise<void> {
    for (const vehicle of this.idle.values()) vehicle.rest -= seconds;
    for (const run of [...this.runs.values()]) {
      try {
        await this.advance(run, seconds);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        // El viaje se cerró o cambió desde la app: se retoma con el próximo estado.
        this.say(`${run.plate}: ${error.detail}`);
        this.runs.delete(run.tripId);
      }
    }
    await this.maybeDepart(seconds);
  }
}

/**
 * La velocidad pedida desde «En vivo», o la propia si nadie lo aceleró. Si la API no
 * conoce el control (responde 4xx), sigue con la propia.
 */
export async function requestedSpeed(api: Api, fallback: number): Promise<number> {
  let speed: unknown;
  try {
    speed = ((await api.call("GET", "/simulation")) as { speed: number | null }).speed;
  } catch (error) {
    if (error instanceof ApiError) return fallback;
    throw error;
  }
  return speed === null || speed === undefined ? fallback : Number(speed);
}

/**
 * El bucle del proceso: pide el estado, pregunta la velocidad, duerme `tick` segundos
 * y avanza lo que pasó en tiempo real por la velocidad. Si la API no está, o responde
 * un 4xx al pedir el estado (una clave mal puesta), reintenta con espera creciente
 * (§8.25: antes, el 4xx mataba el proceso). Termina cuando `signal` se aborta.
 */
export async function runLoop(opts: {
  sim: Simulator;
  api: Api;
  speed: number;
  tick: number;
  sleep: (ms: number) => Promise<void>;
  monotonic: () => number;
  signal: AbortSignal;
}): Promise<void> {
  const { sim, api, sleep, monotonic, signal } = opts;
  let backoff = 1;
  let loaded = false;
  let lastRefresh = monotonic();
  let lastTick = monotonic();
  // -Infinity: la primera vuelta pregunta la velocidad enseguida.
  let lastSpeedCheck = -Infinity;
  while (!signal.aborted) {
    try {
      if (!loaded || monotonic() - lastRefresh > REFRESH_EVERY_MS) {
        try {
          await sim.refresh();
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          sim.out(`La API respondió ${error.status} (${error.detail}); reintento en ${backoff} s`);
          await sleep(backoff * 1000);
          backoff = Math.min(backoff * 2, MAX_BACKOFF_SECONDS);
          loaded = false;
          continue;
        }
        if (!loaded) sim.say(`${sim.runs.size} viajes en ruta, ${sim.idle.size} vehículos libres`);
        loaded = true;
        lastRefresh = monotonic();
        lastTick = monotonic();
      }
      if (monotonic() - lastSpeedCheck > SPEED_EVERY_MS) {
        const speed = await requestedSpeed(api, opts.speed);
        if (speed !== sim.speed) {
          sim.say(`Velocidad: ${formatSpeed(speed)}×`);
          sim.speed = speed;
        }
        lastSpeedCheck = monotonic();
      }
      await sleep(opts.tick * 1000);
      if (signal.aborted) return;
      const now = monotonic();
      await sim.tick(((now - lastTick) / 1000) * sim.speed);
      lastTick = now;
      backoff = 1;
    } catch (error) {
      if (!(error instanceof ApiDown)) throw error;
      sim.out(`La API no responde (${error.message}); reintento en ${backoff} s`);
      await sleep(backoff * 1000);
      backoff = Math.min(backoff * 2, MAX_BACKOFF_SECONDS);
      loaded = false; // al volver, retoma desde el estado de la API
    }
  }
}

// ---------------------------------------------------------------------------
// La línea de comandos

export type Options = { url: string; key: string; speed: number; tick: number; seed: number };

/** Un error de la línea de comandos: se imprime y se sale con código 2. */
export class UsageError extends Error {}

function numberOption(name: string, value: string, integer = false): number {
  const n = Number(value);
  if (value.trim() === "" || !Number.isFinite(n) || (integer && !Number.isInteger(n))) {
    throw new UsageError(`--${name} tiene que ser un número${integer ? " entero" : ""}`);
  }
  return n;
}

export function parseOptions(argv: string[], env: Record<string, string | undefined>): Options {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        url: { type: "string", default: `http://127.0.0.1:${env.RUMBO_API_PORT ?? 8000}` },
        key: { type: "string", default: env.RUMBO_DEVICE_KEY ?? "rumbo-dev-gps" },
        speed: { type: "string", default: "1" },
        tick: { type: "string", default: "2" },
        seed: { type: "string", default: "2026" },
      },
    }));
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const options = {
    url: values.url,
    key: values.key,
    speed: numberOption("speed", values.speed),
    tick: numberOption("tick", values.tick),
    seed: numberOption("seed", values.seed, true),
  };
  if (options.speed <= 0) throw new UsageError("--speed tiene que ser mayor que cero");
  return options;
}

async function main(): Promise<void> {
  let options: Options;
  try {
    options = parseOptions(process.argv.slice(2), process.env);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    process.exit(2);
  }
  const api = httpApi(options.url, options.key);
  const sim = new Simulator({ api, speed: options.speed, rng: createRng(options.seed) });
  console.log(`Simulador del GPS de Rumbo → ${options.url} a ${formatSpeed(options.speed)}×. Ctrl-C para detener.`);

  const controller = new AbortController();
  // systemd detiene con SIGTERM: que salga igual que con Ctrl-C, sin esperar a fetch.
  const stop = () => {
    controller.abort();
    console.log("\nSimulador detenido.");
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  await runLoop({
    sim,
    api,
    speed: options.speed,
    tick: options.tick,
    sleep: (ms) => delay(ms, undefined, { signal: controller.signal }).catch(() => undefined),
    monotonic: () => performance.now(),
    signal: controller.signal,
  });
}

if (import.meta.main) {
  await main();
}
