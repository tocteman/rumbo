import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { asc, eq } from "drizzle-orm";
import type { Hono } from "hono";
import { expect } from "vitest";
import type { Db } from "../src/db/index.ts";
import { trip_events, trip_positions, trips } from "../src/db/schema.ts";
import { createRng, type Rng } from "../src/random.ts";
import { roads } from "../src/services/roads.ts";
import {
  ApiDown,
  ApiError,
  parseOptions,
  requestedSpeed,
  runLoop,
  Simulator,
  type Api,
  type Idle,
  type StateTrip,
  type StateVehicle,
  type TelemetryState,
} from "../src/simulator.ts";
import { depart, inProcessApi, test } from "./helpers.ts";

const SERVER_DIR = path.resolve(import.meta.dirname, "..");
const HOUR_MS = 60 * 60 * 1000;

/** Un simulador contra la app de verdad, sin red, con el estado ya cargado. */
async function simulator(app: Hono<any>, { speed = 60, seed = 1 } = {}): Promise<Simulator> {
  const sim = new Simulator({ api: inProcessApi(app), speed, rng: createRng(seed), say: () => {} });
  await sim.refresh();
  return sim;
}

function eventsOf(db: Db, tripId: number) {
  return db.select().from(trip_events).where(eq(trip_events.trip_id, tripId)).orderBy(asc(trip_events.id)).all();
}

// ---------------------------------------------------------------------------
// Los de test_simulator.py, contra la API en el mismo proceso

test("segment speeds add up to the road time", async ({ app }) => {
  const sim = await simulator(app);
  for (const road of roads()) {
    const speeds = sim.segmentSpeeds(road);
    let hours = 0;
    for (let i = 1; i < road.points.length; i++) {
      hours += (road.points[i]!.km - road.points[i - 1]!.km) / speeds[i - 1]!;
    }
    expect(hours).toBeCloseTo(road.hours, 9);
    expect(speeds).toHaveLength(road.points.length - 1);
  }
});

test("a truck departs drives the road and arrives", async ({ app, db, onDuty }) => {
  const { vehicle } = onDuty();
  const sim = await simulator(app);
  sim.nextTarget = 1;
  expect(sim.idle.has(vehicle.id)).toBe(true);

  while (sim.runs.size === 0) await sim.maybeDepart(600);
  const [run] = [...sim.runs.values()];
  const tripId = run!.tripId;

  for (let i = 0; i < 400; i++) {
    const current = sim.runs.get(tripId);
    if (!current) break;
    current.incident = null; // sin incidentes: que llegue en la prueba
    await sim.advance(current, 120);
  }

  const trip = db.select().from(trips).where(eq(trips.id, tripId)).get();
  expect(trip?.arrived_at).not.toBeNull();
  const kinds = eventsOf(db, tripId).map((e) => e.kind);
  expect(kinds[0]).toBe("departed");
  expect(kinds.at(-1)).toBe("arrived");
  expect(kinds.filter((k) => k === "passed")).toHaveLength(run!.road.points.length - 2);
  const positions = db.select().from(trip_positions).where(eq(trip_positions.trip_id, tripId)).all();
  expect(positions.length).toBeGreaterThan(3);
  expect(sim.idle.get(vehicle.id)?.city).toBe(run!.road.destination);
});

test("a seeded trip without positions is resumed mid road", async ({ app, client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Guayaquil")).body;
  const row = db.select().from(trips).where(eq(trips.id, trip.id)).get()!;
  db.update(trips)
    .set({ departed_at: new Date(row.departed_at.getTime() - 2 * HOUR_MS) })
    .where(eq(trips.id, trip.id))
    .run();

  const sim = await simulator(app);

  const run = sim.runs.get(trip.id)!;
  expect(run.km).toBeGreaterThanOrEqual(95);
  expect(run.km).toBeLessThanOrEqual(100);
  expect(run.base).toBe("Cuenca");
});

test("incidents happen and clear", async ({ app, client, db, onDuty }) => {
  const { vehicle } = onDuty();
  await depart(client, vehicle.id, "Loja");
  const sim = await simulator(app, { seed: 4 });
  const [run] = [...sim.runs.values()];

  for (let i = 0; i < 2000; i++) {
    await sim.rollIncident(run!, run!.km, run!.km + 50);
    if (run!.incident) break;
  }
  expect(run!.incident).not.toBeNull();
  await sim.advance(run!, 2 * 3600); // pasan dos horas simuladas: el incidente se despeja

  const events = eventsOf(db, run!.tripId);
  expect(events.find((e) => e.kind === "incident")?.cleared_at).not.toBeNull();
  expect(events.filter((e) => e.kind === "incident_cleared")).toHaveLength(1);
});

test("away from base a truck mostly heads home", async ({ app, onDuty }) => {
  onDuty();
  const sim = await simulator(app, { seed: 9 });
  const vehicle = [...sim.idle.values()][0]!;
  vehicle.city = "Loja";

  let picks = Array.from({ length: 50 }, () => sim.pickDestination(vehicle));
  expect(picks.filter((p) => p === "Cuenca")).toHaveLength(50); // de Loja solo hay carretera a Cuenca

  vehicle.city = "Machala";
  picks = Array.from({ length: 200 }, () => sim.pickDestination(vehicle));
  expect(picks.filter((p) => p === "Cuenca").length).toBeGreaterThan(150);
});

test("no departures at night in real time", async ({ app, onDuty }) => {
  onDuty();
  const sim = await simulator(app, { speed: 1 });
  sim.clock = () => new Date("2026-12-01T05:00:00Z"); // 00:00 en Ecuador

  expect(sim.inServiceHours()).toBe(false);
  sim.speed = 30;
  expect(sim.inServiceHours()).toBe(true);
});

// ---------------------------------------------------------------------------
// Los de requested_speed, de test_simulation_control.py

test("the simulator asks for the speed", async () => {
  const api = (speed: number | null): Api => ({
    async call(method, path) {
      expect([method, path]).toEqual(["GET", "/simulation"]);
      return { speed };
    },
  });

  expect(await requestedSpeed(api(null), 1)).toBe(1);
  expect(await requestedSpeed(api(60), 1)).toBe(60);
  expect(await requestedSpeed(api(null), 30)).toBe(30);
});

test("the simulator keeps its speed if the api refuses", async () => {
  const api: Api = {
    async call() {
      throw new ApiError(404, "No encontrado");
    },
  };

  expect(await requestedSpeed(api, 10)).toBe(10);
});

// ---------------------------------------------------------------------------
// Los de la fase 0 de test_simulator.py: el bucle, la línea de comandos y las
// decisiones del simulador, con una API de mentira

const NOW = new Date("2026-12-04T15:00:00Z"); // 10:00 en Ecuador

type Call = [path: string, payload: unknown];

/** Una API de mentira que responde lo justo y anota cada llamada. */
class FakeApi implements Api {
  state: TelemetryState;
  speed: number | null;
  calls: Call[] = [];
  down = 0; // cuántas veces /state responde que la API no está
  refuse = new Map<string, Error>();
  nextId = 100;
  // Se llama antes de responder, como el envoltorio de Python en el test de recarga.
  before: (path: string) => void = () => {};

  constructor(state?: TelemetryState, speed: number | null = null) {
    this.state = state ?? { trips: [], vehicles: [] };
    this.speed = speed;
  }

  async call(_method: string, path: string, payload?: unknown): Promise<unknown> {
    this.before(path);
    this.calls.push([path, payload ?? null]);
    const refused = this.refuse.get(path);
    if (refused) throw refused;
    if (path === "/state") {
      if (this.down > 0) {
        this.down -= 1;
        throw new ApiDown("sin conexión");
      }
      return this.state;
    }
    if (path === "/simulation") return { speed: this.speed };
    if (path === "/departures") {
      const vehicleId = (payload as { vehicle_id: number }).vehicle_id;
      this.nextId += 1;
      return {
        id: this.nextId,
        plate: plateOf("PLA", vehicleId),
        vehicle_id: vehicleId,
        vehicle_type: "van",
        origin: this.state.vehicles.find((v) => v.id === vehicleId)?.city,
        destination: (payload as { destination: string }).destination,
        cargo: "Electrodomésticos, línea blanca",
        weight_kg: 1750,
      };
    }
    if (path === "/events") {
      this.nextId += 1;
      return { id: this.nextId };
    }
    return null;
  }
}

function plateOf(prefix: string, n: number): string {
  return `${prefix}-${String(n).padStart(4, "0")}`;
}

function idle(vehicleId = 1, city = "Cuenca", base = "Cuenca"): StateVehicle {
  return {
    id: vehicleId,
    plate: plateOf("PLA", vehicleId),
    type: "van",
    base,
    city,
    has_driver: true,
    last_arrived_at: null,
  };
}

function openTrip(
  tripId = 1,
  { km = null, incidents = [], destination = "Loja" }: Partial<Pick<StateTrip, "km" | "incidents" | "destination">> = {},
): StateTrip {
  return {
    id: tripId,
    vehicle_id: 50 + tripId,
    plate: plateOf("VIA", tripId),
    vehicle_type: "heavy_truck",
    base: "Cuenca",
    origin: "Cuenca",
    destination,
    departed_at: new Date(NOW.getTime() - 2 * HOUR_MS).toISOString(),
    km,
    incidents,
  };
}

/** Un simulador con la API de mentira; `lines` junta lo que imprime. */
function offline(api: Api, { seed = 1, speed = 60, rng }: { seed?: number; speed?: number; rng?: Rng } = {}) {
  const lines: string[] = [];
  const sim = new Simulator({
    api,
    speed,
    rng: rng ?? createRng(seed),
    clock: () => NOW,
    say: (line) => lines.push(line),
  });
  return { sim, lines };
}

/**
 * Corre el bucle con un reloj de mentira hasta el sleep número `sleepsBeforeStop`,
 * que lo detiene como el Ctrl-C del test de Python. Ticks de 200 s.
 */
async function loop(api: FakeApi, sleepsBeforeStop: number, speed = 30) {
  const { sim, lines } = offline(api, { speed });
  const controller = new AbortController();
  let clock = 1_000_000;
  const sleeps: number[] = [];
  await runLoop({
    sim,
    api,
    speed,
    tick: 200,
    monotonic: () => clock,
    signal: controller.signal,
    async sleep(ms) {
      sleeps.push(ms / 1000);
      if (sleeps.length >= sleepsBeforeStop) controller.abort();
      else clock += ms;
    },
  });
  return { sim, sleeps, lines };
}

test("the speed flag must be positive", async () => {
  const run = promisify(execFile)(process.execPath, ["src/simulator.ts", "--speed", "0"], { cwd: SERVER_DIR });

  const error = await run.then(
    () => null,
    (e: { code: number; stderr: string }) => e,
  );
  expect(error?.code).toBe(2);
  expect(error?.stderr).toContain("--speed tiene que ser mayor que cero");
});

test("the command line defaults", () => {
  expect(parseOptions([], {})).toEqual({
    url: "http://127.0.0.1:8000",
    key: "rumbo-dev-gps",
    speed: 1,
    tick: 2,
    seed: 2026,
  });
  // El puerto y la clave de la carpeta, como los deja `npm run dev`.
  expect(parseOptions(["--speed", "1.5"], { RUMBO_API_PORT: "8010", RUMBO_DEVICE_KEY: "otra" })).toMatchObject({
    url: "http://127.0.0.1:8010",
    key: "otra",
    speed: 1.5,
  });
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`ctrl c and sigterm stop it cleanly (${signal})`, async ({ skip }) => {
    // En Windows no hay señales entre procesos: child.kill() termina el proceso de
    // golpe (TerminateProcess), sin que el simulador alcance a despedirse, y el Ctrl-C
    // de la consola no se le puede mandar a un hijo desde Node. Allí no hay qué probar.
    skip(process.platform === "win32", "sin señales POSIX en Windows");
    // Una API que no existe: el simulador queda reintentando hasta la señal.
    const child = spawn(process.execPath, ["src/simulator.ts", "--url", "http://127.0.0.1:9", "--speed", "30"], {
      cwd: SERVER_DIR,
    });
    let out = "";
    child.stdout.setEncoding("utf8");
    const retrying = new Promise<void>((resolve) => {
      child.stdout.on("data", (chunk: string) => {
        out += chunk;
        if (out.includes("reintento")) resolve();
      });
    });
    const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));

    await retrying;
    child.kill(signal);

    expect(await exited).toBe(0);
    expect(out.startsWith("Simulador del GPS de Rumbo → http://127.0.0.1:9 a 30×. Ctrl-C para detener.\n")).toBe(true);
    expect(out.endsWith("\nSimulador detenido.\n")).toBe(true);
  });
}

// El mensaje de arranque lo imprime main(), no el bucle: aquí las líneas empiezan una
// antes que en el test de Python.
test("the loop backs off while the api is down", async () => {
  const api = new FakeApi();
  api.down = 7;

  const { sleeps, lines } = await loop(api, 8);

  expect(sleeps).toEqual([1, 2, 4, 8, 16, 30, 30, 200]);
  expect(lines[0]).toBe("La API no responde (sin conexión); reintento en 1 s");
  expect(lines[5]).toBe("La API no responde (sin conexión); reintento en 30 s");
  expect(lines[7]).toMatch(/^\d{2}:\d{2} {2}0 viajes en ruta, 0 vehículos libres$/);
});

test("the loop reloads the state every five minutes", async () => {
  const api = new FakeApi(undefined, 60);
  // Ticks de 200 s: la recarga toca en la tercera vuelta (400 s > 300 s). Ahí la API
  // se cae, y el reintento empieza otra vez en 1 s porque hubo ticks buenos.
  api.before = (path) => {
    if (path === "/state" && api.calls.filter(([p]) => p === "/state").length === 1) api.down = 1;
  };

  const { sleeps, lines } = await loop(api, 4);

  expect(sleeps).toEqual([200, 200, 1, 200]);
  expect(api.calls.filter(([p]) => p === "/state")).toHaveLength(3);
  expect(lines[1]).toMatch(/ {2}Velocidad: 60×$/);
  expect(lines[2]).toBe("La API no responde (sin conexión); reintento en 1 s");
});

// §8.25: antes, un 4xx al pedir el estado mataba el proceso.
test("a 4xx on state is retried not fatal", async () => {
  const api = new FakeApi({ trips: [], vehicles: [idle(1)] });
  let asked = 0;
  api.before = (path) => {
    if (path !== "/state") return;
    asked += 1;
    if (asked === 1) api.refuse.set("/state", new ApiError(401, "Clave de equipo no válida"));
    else if (asked === 2) api.refuse.set("/state", new ApiDown("503 Service Unavailable"));
    else api.refuse.delete("/state");
  };

  const { sim, sleeps, lines } = await loop(api, 3);

  expect(sleeps).toEqual([1, 2, 200]);
  expect(lines[0]).toBe("La API respondió 401 (Clave de equipo no válida); reintento en 1 s");
  expect(lines[1]).toBe("La API no responde (503 Service Unavailable); reintento en 2 s");
  expect(lines[2]).toMatch(/ {2}0 viajes en ruta, 1 vehículos libres$/);
  expect(sim.idle.has(1)).toBe(true);
});

test("loading resumes trips and their incidents", async () => {
  const api = new FakeApi({
    trips: [
      openTrip(1, {
        incidents: [
          { id: 7, detail: "Neblina densa", delay_minutes: 20 },
          { id: 8, detail: "Control policial", delay_minutes: null },
        ],
      }),
      openTrip(2, { km: 12.5, destination: "Azogues" }),
      // Sin carretera: el simulador no lo mueve.
      { ...openTrip(3), origin: "Loja", destination: "Machala" },
    ],
    vehicles: [],
  });
  const { sim } = offline(api, { seed: 5 });

  await sim.refresh();

  expect([...sim.runs.keys()].sort()).toEqual([1, 2]);
  const first = sim.runs.get(1)!;
  expect(first.km).toBeCloseTo(Math.min((2 * 205) / 4.5, 205 * 0.9), 9);
  // Con varios incidentes abiertos, sigue el último; sin demora, una al azar de 5 a 15.
  const expected = createRng(5).randint(5, 15) * 60;
  expect(first.incident).toEqual({ id: 8, detail: "Control policial", left: expected, pace: 0 });
  expect(sim.runs.get(2)!.km).toBe(12.5);

  api.state = { trips: [openTrip(2, { km: 20, destination: "Azogues" })], vehicles: [] };
  await sim.refresh();
  expect([...sim.runs.keys()]).toEqual([2]);
  expect(sim.runs.get(2)!.km).toBe(12.5); // uno que ya llevaba sigue con lo suyo
});

test("loading sets the rest of idle vehicles", async () => {
  const recent = { ...idle(1), last_arrived_at: new Date(NOW.getTime() - HOUR_MS / 2).toISOString() };
  const rested = { ...idle(2), last_arrived_at: new Date(NOW.getTime() - 2 * HOUR_MS).toISOString() };
  const api = new FakeApi({ trips: [], vehicles: [recent, rested, idle(3)] });
  const { sim } = offline(api);

  await sim.refresh();

  expect([1, 2, 3].map((i) => sim.idle.get(i)!.rest)).toEqual([1800, 0, 0]);
  sim.idle.get(3)!.rest = 999;
  await sim.refresh();
  expect(sim.idle.get(3)!.rest).toBe(999); // uno que ya conocía conserva su descanso
});

test("at its base a truck picks by the route weights", () => {
  let seen: [string[], number[]] | null = null;
  const recording: Rng = {
    ...createRng(1),
    choices<T>(items: readonly T[], weights: readonly number[]): T {
      seen = [[...items] as string[], [...weights]];
      return items[0] as T;
    },
  };
  const { sim } = offline(new FakeApi(), { rng: recording });
  const truck = (city: string): Idle => ({
    vehicleId: 1,
    plate: "PLA",
    vehicleType: "van",
    base: city,
    city,
    hasDriver: true,
    rest: 0,
  });

  sim.pickDestination(truck("Cuenca"));
  expect(seen).toEqual([
    ["Guayaquil", "Machala", "Loja", "Azogues", "Paute", "Gualaceo"],
    [4, 2, 2, 3, 2, 2],
  ]);
  sim.pickDestination(truck("Guayaquil"));
  expect(seen).toEqual([
    ["Cuenca", "Machala"],
    [3, 4],
  ]);
});

test("a departure sets the next target and says so", async () => {
  const api = new FakeApi({ trips: [], vehicles: [idle(1)] });
  const { sim, lines } = offline(api);
  await sim.refresh();

  while (sim.runs.size === 0) await sim.maybeDepart(600);

  expect(sim.nextTarget).toBeGreaterThanOrEqual(6);
  expect(sim.nextTarget).toBeLessThanOrEqual(9);
  const [run] = [...sim.runs.values()];
  expect([run!.km, run!.base]).toEqual([0, "Cuenca"]);
  expect(lines.at(-1)).toBe(
    `10:00  PLA-0001 salió de Cuenca hacia ${run!.road.destination} con electrodomésticos. línea blanca (1.750 kg)`,
  );
});

test("a refused departure rests the truck an hour", async () => {
  const api = new FakeApi({ trips: [], vehicles: [idle(1)] });
  api.refuse.set("/departures", new ApiError(409, "El vehículo PLA-0001 ya está en un viaje"));
  const { sim, lines } = offline(api);
  await sim.refresh();

  while (sim.idle.get(1)!.rest <= 0) await sim.maybeDepart(600);

  expect(sim.idle.get(1)!.rest).toBe(3600);
  expect(lines.at(-1)).toBe("10:00  PLA-0001 no sale: El vehículo PLA-0001 ya está en un viaje");
});

test("a refused tick drops the trip until the next load", async () => {
  const api = new FakeApi({ trips: [openTrip(1, { km: 10 })], vehicles: [] });
  api.refuse.set("/positions", new ApiError(409, "El viaje ya está cerrado"));
  const { sim, lines } = offline(api, { speed: 1 });
  sim.clock = () => new Date("2026-12-04T05:00:00Z"); // de noche: nadie sale
  await sim.refresh();
  sim.runs.get(1)!.incident = null;

  await sim.tick(1);

  expect(sim.runs.size).toBe(0);
  expect(lines.at(-1)).toBe("00:00  VIA-0001: El viaje ya está cerrado");
});

// El de Python se llama test_the_same_seed_makes_the_same_decisions.
test("the same seed makes the same moves", async () => {
  async function calls(seed: number): Promise<Call[]> {
    const api = new FakeApi({
      trips: [openTrip(1, { km: 0 }), openTrip(2, { km: 0, destination: "Guayaquil" })],
      vehicles: [idle(10), idle(11), { ...idle(12), city: "Loja" }],
    });
    const { sim } = offline(api, { seed });
    await sim.refresh();
    for (let i = 0; i < 60; i++) await sim.tick(120);
    return api.calls;
  }

  expect(await calls(3)).toEqual(await calls(3));
  expect(await calls(3)).not.toEqual(await calls(4));
});
