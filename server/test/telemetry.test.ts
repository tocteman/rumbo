import { eq } from "drizzle-orm";
import { describe, expect, vi } from "vitest";
import { utcNow } from "../src/clock.ts";
import type { Db } from "../src/db/index.ts";
import { assignments, odometer_readings, trip_events, trip_positions, trips, vehicles } from "../src/db/schema.ts";
import {
  atEcuador,
  atUtc,
  depart,
  DEVICE_HEADERS,
  makeDriver,
  makeVehicle,
  test,
  type Client,
  type TestResponse,
} from "./helpers.ts";

const BAD_KEY = "Clave de equipo no válida";
const ZONE_REQUIRED = "La fecha y hora debe incluir la zona horaria, por ejemplo -05:00";
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function post(client: Client, path: string, body: unknown): Promise<TestResponse> {
  return client.post(`/api/telemetry${path}`, body, { headers: DEVICE_HEADERS });
}

function getState(client: Client) {
  return client.get("/api/telemetry/state", { headers: DEVICE_HEADERS });
}

function assertUtc(value: string): void {
  expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
}

function tripRow(db: Db, tripId: number) {
  return db.select().from(trips).where(eq(trips.id, tripId)).get();
}

function odometer(db: Db, vehicleId: number) {
  return db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).get()?.odometer_km;
}

function moveTrip(db: Db, tripId: number, fields: Partial<typeof trips.$inferInsert>): void {
  db.update(trips).set(fields).where(eq(trips.id, tripId)).run();
}

function removeAssignments(db: Db, vehicleId: number): void {
  db.delete(assignments).where(eq(assignments.vehicle_id, vehicleId)).run();
}

// ---------------------------------------------------------------------------
// Los de test_telemetry.py

test("without the device key nothing gets in", async ({ client }) => {
  expect((await client.get("/api/telemetry/state")).status).toBe(401);
  expect((await client.get("/api/telemetry/state", { headers: { "X-Device-Key": "otra" } })).status).toBe(401);
});

test("a departure opens the trip with its driver and cargo", async ({ client, db, onDuty }) => {
  const { vehicle, driver } = onDuty();

  const res = await depart(client, vehicle.id, "Guayaquil");

  expect(res.status).toBe(201);
  const trip = res.body;
  expect([trip.origin, trip.destination]).toEqual(["Cuenca", "Guayaquil"]);
  expect(trip.driver_name).toBe(`${driver.first_name} ${driver.last_name}`);
  expect(trip.cargo && trip.client).toBeTruthy();
  expect(trip.weight_kg).toBeGreaterThan(0);
  expect(trip.weight_kg).toBeLessThanOrEqual(12_000);
  expect(trip.km_total).toBe(195);
  const events = db.select().from(trip_events).all();
  expect(events.map((e) => [e.kind, e.place])).toEqual([["departed", "Cuenca"]]);
});

test("the next departure leaves from where the last trip ended", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Machala")).body;
  await post(client, "/arrivals", { trip_id: trip.id });

  const again = await depart(client, vehicle.id, "Cuenca");

  expect(again.status).toBe(201);
  expect(again.body.origin).toBe("Machala");
});

test("no departure without a road", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();

  const res = await depart(client, vehicle.id, "Cuenca");

  expect(res.status).toBe(409);
});

test("no departure without a driver today", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  removeAssignments(db, vehicle.id);

  const res = await depart(client, vehicle.id, "Loja");

  expect(res.status).toBe(409);
  expect(res.body.detail).toContain("conductor");
});

test("a truck on the road cannot leave again", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  await depart(client, vehicle.id, "Loja");

  expect((await depart(client, vehicle.id, "Azogues")).status).toBe(409);
});

test("positions are stored and never in the future", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;

  const res = await post(client, "/positions", {
    trip_id: trip.id,
    lat: -2.8,
    lon: -79.2,
    km: 40.5,
    speed_kmh: 52,
    recorded_at: new Date(utcNow().getTime() + 3 * HOUR_MS).toISOString(),
  });

  expect(res.status).toBe(204);
  const [position, ...rest] = db.select().from(trip_positions).all();
  expect(rest).toEqual([]);
  expect(position?.km).toBe(40.5);
  expect(position?.recorded_at.getTime()).toBeLessThanOrEqual(utcNow().getTime());
});

test("an incident stays open until cleared", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;

  const incident = (
    await post(client, "/events", {
      trip_id: trip.id,
      kind: "incident",
      place: "Molleturo",
      detail: "Derrumbe",
      delay_minutes: 25,
    })
  ).body;

  let state = (await getState(client)).body;
  expect(state.trips[0].incidents[0].id).toBe(incident.id);
  expect(incident.message).toBe("ABC-1234 reporta derrumbe cerca de Molleturo, +25 min");

  const cleared = await post(client, "/events", {
    trip_id: trip.id,
    kind: "incident_cleared",
    incident_id: incident.id,
  });
  expect(cleared.status).toBe(201);
  expect(cleared.body.message).toBe("ABC-1234: se despejó derrumbe cerca de Molleturo");
  state = (await getState(client)).body;
  expect(state.trips[0].incidents).toEqual([]);

  const again = await post(client, "/events", { trip_id: trip.id, kind: "incident_cleared", incident_id: incident.id });
  expect(again.status).toBe(409);
});

test("another trips incident cannot be cleared", async ({ client, onDuty }) => {
  const { vehicle: first } = onDuty();
  const { vehicle: second } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });
  const trip = (await depart(client, first.id)).body;
  const other = (await depart(client, second.id, "Loja")).body;
  const incident = (await post(client, "/events", { trip_id: trip.id, kind: "incident", detail: "Neblina" })).body;

  const res = await post(client, "/events", { trip_id: other.id, kind: "incident_cleared", incident_id: incident.id });

  expect(res.status).toBe(404);
});

test("arrival closes the trip and its incidents", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  await post(client, "/events", { trip_id: trip.id, kind: "incident", detail: "Control policial" });

  const res = await post(client, "/arrivals", { trip_id: trip.id });

  expect(res.status).toBe(200);
  expect(res.body.message.startsWith("ABC-1234 llegó a Azogues · 33 km en")).toBe(true);
  expect(tripRow(db, trip.id)?.end_km).toBe(120_033);
  expect(odometer(db, vehicle.id)).toBe(120_033);
  const [incident] = db.select().from(trip_events).where(eq(trip_events.kind, "incident")).all();
  expect(incident?.cleared_at).not.toBeNull();
  expect((await post(client, "/arrivals", { trip_id: trip.id })).status).toBe(409);
});

test("positions of trips that ended long ago are pruned", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const { vehicle: other } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });
  const old = (await depart(client, vehicle.id, "Azogues")).body;
  await post(client, "/positions", { trip_id: old.id, lat: -2.8, lon: -78.9, km: 10 });
  await post(client, "/arrivals", { trip_id: old.id });
  const ended = tripRow(db, old.id);
  const threeDays = 3 * 24 * HOUR_MS;
  moveTrip(db, old.id, {
    departed_at: new Date((ended?.departed_at.getTime() ?? 0) - threeDays),
    arrived_at: new Date((ended?.arrived_at?.getTime() ?? 0) - threeDays),
  });

  const recent = (await depart(client, other.id, "Paute")).body;
  await post(client, "/arrivals", { trip_id: recent.id });

  expect(db.select().from(trip_positions).all()).toEqual([]);
});

test("state lists idle vehicles where they are", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Loja")).body;
  await post(client, "/arrivals", { trip_id: trip.id });

  const state = (await getState(client)).body;

  expect(state.trips).toEqual([]);
  const [idle] = state.vehicles;
  expect([idle.city, idle.has_driver]).toEqual(["Loja", true]);
  expect(idle.last_arrived_at).not.toBeNull();
});

test("the device api is not redirected from bare localhost", async ({ client }) => {
  const headers = { Host: "127.0.0.1:8000" };

  expect((await client.get("http://127.0.0.1:8000/api/health", { headers })).status).toBe(307);
  const res = await client.get("http://127.0.0.1:8000/api/telemetry/state", {
    headers: { ...headers, ...DEVICE_HEADERS },
  });
  expect(res.status).toBe(200);
});

// ---------------------------------------------------------------------------
// Los de la fase 0

describe("every device route needs the key", () => {
  const routes = [
    ["GET", "/simulation"],
    ["GET", "/state"],
    ["POST", "/positions"],
    ["POST", "/events"],
    ["POST", "/departures"],
    ["POST", "/arrivals"],
  ] as const;
  const keys: Record<string, string>[] = [{}, { "X-Device-Key": "" }, { "X-Device-Key": "otra" }];

  test.for(routes.flatMap(([method, path]) => keys.map((headers) => [method, path, headers] as const)))(
    "%s %s with %o",
    async ([method, path, headers], { client }) => {
      // La clave se comprueba antes que el cuerpo: un cuerpo vacío da 401, no 422.
      // GET no lleva cuerpo en fetch; Python mandaba `{}` también ahí.
      const body = method === "GET" ? {} : { json: {} };
      const res = await client.request(method, `/api/telemetry${path}`, { ...body, headers });

      expect([res.status, res.body]).toEqual([401, { detail: BAD_KEY }]);
    },
  );
});

test("a session is not a device key", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.get("/api/telemetry/state");

  expect([res.status, res.body]).toEqual([401, { detail: BAD_KEY }]);
});

test("the state has this shape", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const { vehicle: idle } = onDuty({ plate: "XYZ-9876", cedula: "0102030405", base: "Guayaquil" });
  const trip = (await depart(client, vehicle.id, "Loja")).body;
  await post(client, "/positions", { trip_id: trip.id, lat: -3.1, lon: -79.1, km: 10.5 });
  const incident = (
    await post(client, "/events", {
      trip_id: trip.id,
      kind: "incident",
      place: "Oña",
      detail: "Neblina densa",
      delay_minutes: 10,
    })
  ).body;

  const state = (await getState(client)).body;

  assertUtc(state.server_time);
  const [shown] = state.trips;
  assertUtc(shown.departed_at);
  assertUtc(shown.incidents[0].occurred_at);
  expect(shown).toEqual({
    id: trip.id,
    vehicle_id: vehicle.id,
    plate: "ABC-1234",
    vehicle_type: "heavy_truck",
    base: "Cuenca",
    origin: "Cuenca",
    destination: "Loja",
    departed_at: shown.departed_at,
    km: 10.5,
    incidents: [
      {
        id: incident.id,
        place: "Oña",
        detail: "Neblina densa",
        delay_minutes: 10,
        occurred_at: shown.incidents[0].occurred_at,
      },
    ],
  });
  expect(state.vehicles).toEqual([
    {
      id: idle.id,
      plate: "XYZ-9876",
      type: "heavy_truck",
      base: "Guayaquil",
      city: "Guayaquil",
      has_driver: true,
      last_arrived_at: null,
    },
  ]);
});

test("the state reports the last position or none", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Loja")).body;
  expect((await getState(client)).body.trips[0].km).toBeNull();
  const now = utcNow().getTime();
  for (const [km, at] of [
    [30, now - MINUTE_MS],
    [20, now - 5 * MINUTE_MS],
  ] as const) {
    await post(client, "/positions", {
      trip_id: trip.id,
      lat: -3,
      lon: -79,
      km,
      recorded_at: new Date(at).toISOString(),
    });
  }

  // La última por hora de registro, no por orden de llegada.
  expect((await getState(client)).body.trips[0].km).toBe(30);
});

test("the state leaves out vehicles that are not active", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  db.update(vehicles).set({ status: "in_shop" }).where(eq(vehicles.id, vehicle.id)).run();

  expect((await getState(client)).body.vehicles).toEqual([]);
});

// Frontera (decisión 16): a las 22:30 del 28 de febrero en Ecuador, en UTC ya es el
// 1 de marzo. «Hoy» es el 28.
describe("at 22:30 of february 28 in Ecuador, already march 1 in UTC", () => {
  function truckFrom(db: Db, startsOn: string) {
    const vehicle = makeVehicle(db, { type: "heavy_truck", odometer_km: 1000 });
    const driver = makeDriver(db, { license_type: "E" });
    db.insert(assignments).values({ driver_id: driver.id, vehicle_id: vehicle.id, starts_on: startsOn }).run();
    return vehicle;
  }

  test("the state uses the ecuador date for the driver", async ({ client, db }) => {
    atEcuador("2026-02-28T22:30");
    const vehicle = truckFrom(db, "2026-03-01");

    const state = (await getState(client)).body;
    const departure = await post(client, "/departures", { vehicle_id: vehicle.id, destination: "Loja" });

    expect(state.vehicles[0].has_driver).toBe(false);
    expect([departure.status, departure.body]).toEqual([
      409,
      { detail: "El vehículo ABC-1234 no tiene conductor asignado hoy" },
    ]);
  });

  test("a driver assigned on the 28th is on duty today", async ({ client, db }) => {
    atEcuador("2026-02-28T22:30");
    const vehicle = truckFrom(db, "2026-02-28");

    const state = (await getState(client)).body;
    const departure = await post(client, "/departures", { vehicle_id: vehicle.id, destination: "Loja" });

    expect(state.vehicles[0].has_driver).toBe(true);
    expect(departure.status).toBe(201);
    expect(departure.body.departed_at).toBe("2026-03-01T03:30:00.000Z");
  });
});

test("a departure has this shape", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();

  const trip = (await depart(client, vehicle.id, "Azogues")).body;

  assertUtc(trip.departed_at);
  assertUtc(trip.eta);
  expect(trip.client && trip.cargo).toBeTruthy();
  expect(trip.weight_kg).toBeGreaterThan(0);
  const { id, departed_at, eta, client: _client, cargo: _cargo, weight_kg: _weight, ...rest } = trip;
  expect([typeof id, typeof departed_at, typeof eta]).toEqual(["number", "string", "string"]);
  expect(rest).toEqual({
    vehicle_id: vehicle.id,
    plate: "ABC-1234",
    vehicle_type: "heavy_truck",
    driver_name: "Marco Pesántez",
    origin: "Cuenca",
    destination: "Azogues",
    km_done: 0,
    km_total: 33,
    lat: -2.897,
    lon: -79.004,
    speed_kmh: null,
    last_seen_at: null,
    near: "Cuenca",
    incidents: [],
  });
  // El orden de las claves es el del stream, que no las reordena.
  expect(Object.keys(trip)).toEqual([
    "id",
    "vehicle_id",
    "plate",
    "vehicle_type",
    "driver_name",
    "origin",
    "destination",
    "departed_at",
    "client",
    "cargo",
    "weight_kg",
    "km_done",
    "km_total",
    "lat",
    "lon",
    "speed_kmh",
    "last_seen_at",
    "near",
    "eta",
    "incidents",
  ]);
});

test("a departure starts at the odometer", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();

  const trip = (await depart(client, vehicle.id, "Azogues")).body;

  expect(tripRow(db, trip.id)?.start_km).toBe(120_000);
  const events = db.select().from(trip_events).all();
  expect(events.map((e) => [e.kind, e.place, e.detail])).toEqual([["departed", "Cuenca", "hacia Azogues"]]);
});

test("a departure needs a known vehicle", async ({ client }) => {
  const res = await depart(client, 999);

  expect([res.status, res.body]).toEqual([404, { detail: "Vehículo no encontrado" }]);
});

test("a departure needs a road from where the truck is", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();

  const same = await depart(client, vehicle.id, "Cuenca");

  // 409, no el 422 del alta manual (plan §8.19): el GPS lo comprueba antes.
  expect([same.status, same.body]).toEqual([409, { detail: "No hay carretera de Cuenca a Cuenca" }]);
});

test("a departure from loja only goes to cuenca", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Loja")).body;
  await post(client, "/arrivals", { trip_id: trip.id });

  const res = await depart(client, vehicle.id, "Machala");

  expect([res.status, res.body]).toEqual([409, { detail: "No hay carretera de Loja a Machala" }]);
});

test("departure errors have these texts", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  removeAssignments(db, vehicle.id);
  const { vehicle: busy } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });
  await depart(client, busy.id, "Loja");
  const { vehicle: parked } = onDuty({ plate: "PBA-1111", cedula: "0104567891" });
  db.update(vehicles).set({ status: "in_shop" }).where(eq(vehicles.id, parked.id)).run();

  expect((await depart(client, vehicle.id, "Loja")).body).toEqual({
    detail: "El vehículo ABC-1234 no tiene conductor asignado hoy",
  });
  expect((await depart(client, busy.id, "Azogues")).body).toEqual({
    detail: "El vehículo XYZ-9876 ya está en un viaje",
  });
  expect((await depart(client, parked.id, "Loja")).body).toEqual({
    detail: "El vehículo PBA-1111 no está disponible para viajar",
  });
});

test.for([
  [{ vehicle_id: 1, destination: "Quito" }, ["body", "destination"]],
  [{ destination: "Loja" }, ["body", "vehicle_id"]],
  [{ vehicle_id: 1, destination: "Loja", x: 1 }, ["body", "x"]],
] as const)("a bad departure body is refused: %o", async ([body, loc], { client }) => {
  const res = await post(client, "/departures", body);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

test("positions and events need an open trip", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  await post(client, "/arrivals", { trip_id: trip.id });
  const position = { lat: -2.8, lon: -79, km: 1 };
  const event = { kind: "passed", place: "Challuabamba" };

  for (const [path, body] of [
    ["/positions", position],
    ["/events", event],
    ["/arrivals", {}],
  ] as const) {
    const unknown = await post(client, path, { trip_id: 999, ...body });
    const closed = await post(client, path, { trip_id: trip.id, ...body });
    expect([unknown.status, unknown.body]).toEqual([404, { detail: "Viaje no encontrado" }]);
    expect([closed.status, closed.body]).toEqual([409, { detail: "El viaje ya está cerrado" }]);
  }
});

test("clearing on a closed trip says the trip is closed", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  const incident = (await post(client, "/events", { trip_id: trip.id, kind: "incident" })).body;
  await post(client, "/arrivals", { trip_id: trip.id });

  const res = await post(client, "/events", { trip_id: trip.id, kind: "incident_cleared", incident_id: incident.id });

  expect([res.status, res.body]).toEqual([409, { detail: "El viaje ya está cerrado" }]);
});

test.for([
  [{ trip_id: 1, lat: -91, lon: 0, km: 0 }, ["body", "lat"]],
  [{ trip_id: 1, lat: 0, lon: 181, km: 0 }, ["body", "lon"]],
  [{ trip_id: 1, lat: 0, lon: 0, km: -1 }, ["body", "km"]],
  [{ trip_id: 1, lat: 0, lon: 0, km: 0, speed_kmh: -1 }, ["body", "speed_kmh"]],
  [{ trip_id: 1, lat: 0, lon: 0 }, ["body", "km"]],
  [{ trip_id: 1, lat: 0, lon: 0, km: 0, x: 1 }, ["body", "x"]],
] as const)("a bad position is refused: %o", async ([body, loc], { client }) => {
  const res = await post(client, "/positions", body);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

test("a position without time is stamped now", async ({ client, db, onDuty }) => {
  atUtc("2026-12-02T15:00:00Z");
  const now = utcNow();
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;

  const res = await post(client, "/positions", { trip_id: trip.id, lat: -2.8, lon: -79.2, km: 40 });
  const old = new Date(now.getTime() - 2 * 24 * HOUR_MS);
  await post(client, "/positions", { trip_id: trip.id, lat: -2.8, lon: -79.2, km: 1, recorded_at: old.toISOString() });

  expect([res.status, res.text]).toEqual([204, ""]);
  const [first, second] = db.select().from(trip_positions).orderBy(trip_positions.id).all();
  expect([first?.recorded_at.getTime(), first?.speed_kmh]).toEqual([now.getTime(), 0]);
  // Una posición vieja, aun de antes de la salida, se guarda tal cual.
  expect(second?.recorded_at.getTime()).toBe(old.getTime());
});

test.for([
  [{ trip_id: 1, kind: "arrived" }, ["body", "kind"]],
  [{ trip_id: 1, kind: "passed", place: "x".repeat(61) }, ["body", "place"]],
  [{ trip_id: 1, kind: "passed", detail: "x".repeat(201) }, ["body", "detail"]],
  [{ trip_id: 1, kind: "incident", delay_minutes: -1 }, ["body", "delay_minutes"]],
  [{ trip_id: 1, kind: "incident", delay_minutes: 1441 }, ["body", "delay_minutes"]],
  [{ trip_id: 1, kind: "passed", x: 1 }, ["body", "x"]],
] as const)("a bad event is refused: %o", async ([body, loc], { client }) => {
  const res = await post(client, "/events", body);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

test("an event has this shape", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;

  const res = await post(client, "/events", { trip_id: trip.id, kind: "passed", place: "Molleturo", delay_minutes: 30 });

  expect(res.status).toBe(201);
  const { id, occurred_at, ...event } = res.body;
  expect(typeof id).toBe("number");
  assertUtc(occurred_at);
  // La demora solo se guarda en los incidentes.
  expect(event).toEqual({
    trip_id: trip.id,
    plate: "ABC-1234",
    kind: "passed",
    place: "Molleturo",
    detail: "",
    delay_minutes: null,
    message: "ABC-1234 pasó por Molleturo",
  });
});

test("incident messages", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;
  const incident = async (fields: Record<string, unknown> = {}) =>
    (await post(client, "/events", { trip_id: trip.id, kind: "incident", ...fields })).body;

  const zero = await incident({ place: "Durán", detail: "Control policial", delay_minutes: 0 });
  const empty = await incident();

  expect(zero.delay_minutes).toBe(0);
  expect(zero.message).toBe("ABC-1234 reporta control policial cerca de Durán");
  expect(empty.message).toBe("ABC-1234 reporta  cerca de ");
});

test("clearing copies the place and detail of the incident", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;
  const incident = (
    await post(client, "/events", { trip_id: trip.id, kind: "incident", place: "Molleturo", detail: "Derrumbe" })
  ).body;

  const own = (
    await post(client, "/events", {
      trip_id: trip.id,
      kind: "incident_cleared",
      incident_id: incident.id,
      place: "Tres Cruces",
      detail: "Vía abierta",
      delay_minutes: 5,
    })
  ).body;

  expect([own.place, own.detail, own.delay_minutes]).toEqual(["Tres Cruces", "Vía abierta", null]);
  expect(own.message).toBe("ABC-1234: se despejó vía abierta cerca de Tres Cruces");
});

test.for(["none", "unknown", "not_an_incident"] as const)(
  "clearing needs an incident of the trip: %s",
  async (which, { client, onDuty }) => {
    const { vehicle } = onDuty();
    const trip = (await depart(client, vehicle.id)).body;
    const passed = (await post(client, "/events", { trip_id: trip.id, kind: "passed" })).body;
    const incidentId = { none: null, unknown: 999, not_an_incident: passed.id }[which];

    const res = await post(client, "/events", { trip_id: trip.id, kind: "incident_cleared", incident_id: incidentId });

    expect([res.status, res.body]).toEqual([404, { detail: "Incidente no encontrado" }]);
  },
);

test("an incident is cleared once", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;
  const incident = (await post(client, "/events", { trip_id: trip.id, kind: "incident" })).body;
  const clear = { trip_id: trip.id, kind: "incident_cleared", incident_id: incident.id };
  await post(client, "/events", clear);

  const res = await post(client, "/events", clear);

  expect([res.status, res.body]).toEqual([409, { detail: "El incidente ya estaba despejado" }]);
});

test("an arrival with its own km", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;

  const res = await post(client, "/arrivals", { trip_id: trip.id, end_km: 120_040 });

  expect(res.status).toBe(200);
  const { id, occurred_at, ...event } = res.body;
  expect(typeof id).toBe("number");
  assertUtc(occurred_at);
  expect(event).toEqual({
    trip_id: trip.id,
    plate: "ABC-1234",
    kind: "arrived",
    place: "Azogues",
    detail: "",
    delay_minutes: null,
    message: "ABC-1234 llegó a Azogues · 40 km en 0 min",
  });
  expect(tripRow(db, trip.id)?.end_km).toBe(120_040);
  expect(odometer(db, vehicle.id)).toBe(120_040);
  const readings = db.select().from(odometer_readings).where(eq(odometer_readings.source, "trip")).all();
  expect(readings.map((r) => r.reading_km)).toEqual([120_040]);
});

test("the arrival message counts hours and minutes", async ({ client, db, onDuty }) => {
  atUtc("2026-12-02T15:00:00Z");
  const now = utcNow();
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  moveTrip(db, trip.id, { departed_at: new Date(now.getTime() - 65 * MINUTE_MS) });

  const event = (await post(client, "/arrivals", { trip_id: trip.id })).body;

  expect(event.message).toBe("ABC-1234 llegó a Azogues · 33 km en 1 h 05 min");
});

test("an arrival cannot come before the departure", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  moveTrip(db, trip.id, { departed_at: new Date(utcNow().getTime() + HOUR_MS) });

  const res = await post(client, "/arrivals", { trip_id: trip.id });

  expect([res.status, res.body]).toEqual([409, { detail: "La llegada no puede ser anterior a la salida" }]);
});

test("a bad arrival body is refused", async ({ client }) => {
  for (const [body, loc] of [
    [{ trip_id: 1, end_km: -1 }, ["body", "end_km"]],
    [{ trip_id: 1, x: 1 }, ["body", "x"]],
    [{}, ["body", "trip_id"]],
  ] as const) {
    const res = await post(client, "/arrivals", body);
    expect(res.status).toBe(422);
    expect(res.body.detail[0].loc).toEqual(loc);
  }
});

test("the gps publishes event then trip or closed", async ({ client, onDuty, broadcaster }) => {
  const publish = vi.spyOn(broadcaster, "publish");
  const { vehicle } = onDuty();

  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  await post(client, "/positions", { trip_id: trip.id, lat: -2.8, lon: -79, km: 5 });
  await post(client, "/events", { trip_id: trip.id, kind: "passed" });
  await post(client, "/arrivals", { trip_id: trip.id });

  expect(publish.mock.calls.map(([name]) => name)).toEqual(["event", "trip", "trip", "event", "trip", "event", "closed"]);
  expect(publish.mock.calls.at(-1)).toEqual(["closed", { id: trip.id }]);
});

// ---------------------------------------------------------------------------
// Errores conocidos (plan §8): en Python eran xfail; en Node pasan.

test("a position without a time zone is refused", async ({ client, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;

  const res = await post(client, "/positions", {
    trip_id: trip.id,
    lat: -2.8,
    lon: -79.2,
    km: 10,
    recorded_at: "2026-12-02T10:00:00",
  });

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toMatchObject({ loc: ["body", "recorded_at"], msg: ZONE_REQUIRED });
});

test("an arrival cannot wind the odometer back", async ({ client, db, onDuty, broadcaster }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  const publish = vi.spyOn(broadcaster, "publish");

  const res = await post(client, "/arrivals", { trip_id: trip.id, end_km: 5 });

  expect([res.status, res.body]).toEqual([422, { detail: "El kilometraje final no puede ser menor que el inicial" }]);
  // Nada cambia: ni el viaje, ni el odómetro, ni la bitácora, ni el stream.
  expect(tripRow(db, trip.id)?.arrived_at).toBeNull();
  expect(odometer(db, vehicle.id)).toBe(120_000);
  expect(db.select().from(trip_events).where(eq(trip_events.kind, "arrived")).all()).toEqual([]);
  expect(publish).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------
// Nuevos en Node

test("a bad latitude is refused in spanish", async ({ client }) => {
  const res = await post(client, "/positions", { trip_id: 1, lat: -300, lon: 0, km: 0 });

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toMatchObject({ loc: ["body", "lat"], msg: "lat debe ser mayor o igual que -90" });
});

test("the simulation speed needs the device key", async ({ client }) => {
  const res = await client.get("/api/telemetry/simulation");

  expect([res.status, res.body]).toEqual([401, { detail: BAD_KEY }]);
});

test("a delay is kept only on incidents", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;

  await post(client, "/events", { trip_id: trip.id, kind: "passed", place: "Sayausí", delay_minutes: 10 });
  await post(client, "/events", { trip_id: trip.id, kind: "incident", place: "Molleturo", delay_minutes: 10 });

  const rows = db.select().from(trip_events).orderBy(trip_events.id).all();
  expect(rows.map((e) => [e.kind, e.delay_minutes])).toEqual([
    ["departed", null],
    ["passed", null],
    ["incident", 10],
  ]);
});

test("an arrival keeps the incidents cleared at the arrival time", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  await post(client, "/events", { trip_id: trip.id, kind: "incident", detail: "Llanta ponchada" });

  await post(client, "/arrivals", { trip_id: trip.id });

  const arrivedAt = tripRow(db, trip.id)?.arrived_at?.getTime();
  const [incident] = db.select().from(trip_events).where(eq(trip_events.kind, "incident")).all();
  expect(incident?.cleared_at?.getTime()).toBe(arrivedAt);
  // Sin evento de despeje: la llegada los cierra en silencio.
  expect(db.select().from(trip_events).where(eq(trip_events.kind, "incident_cleared")).all()).toEqual([]);
});

test("positions of recent trips are kept", async ({ client, db, onDuty }) => {
  const { vehicle } = onDuty();
  const { vehicle: other } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });
  const first = (await depart(client, vehicle.id, "Azogues")).body;
  await post(client, "/positions", { trip_id: first.id, lat: -2.8, lon: -78.9, km: 10 });
  await post(client, "/arrivals", { trip_id: first.id });
  const ended = tripRow(db, first.id);
  // Terminó hace 47 horas: todavía no se poda.
  moveTrip(db, first.id, {
    departed_at: new Date((ended?.departed_at.getTime() ?? 0) - 47 * HOUR_MS),
    arrived_at: new Date((ended?.arrived_at?.getTime() ?? 0) - 47 * HOUR_MS),
  });

  const second = (await depart(client, other.id, "Paute")).body;
  await post(client, "/arrivals", { trip_id: second.id });

  expect(db.select().from(trip_positions).all()).toHaveLength(1);
});
