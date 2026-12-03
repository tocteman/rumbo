import { and, eq } from "drizzle-orm";
import { describe, expect } from "vitest";
import { utcNow } from "../src/clock.ts";
import type { Db } from "../src/db/index.ts";
import { assignments, odometer_readings, trip_events, trips, vehicles } from "../src/db/schema.ts";
import { CITIES } from "../src/services/trips.ts";
import {
  atEcuador,
  makeDriver,
  makeVehicle,
  test,
  type Client,
  type Driver,
  type NewUser,
  type TestResponse,
  type Vehicle,
} from "./helpers.ts";

const SESSION_EXPIRED = "Sesión no válida o expirada";
const FORBIDDEN = "No tiene permiso para esta acción";
const ZONE_REQUIRED = "La fecha y hora debe incluir la zona horaria, por ejemplo -05:00";
const HOUR_MS = 60 * 60 * 1000;

type NewTrip = typeof trips.$inferInsert;

function assertUtc(value: string): void {
  expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
}

function hoursFromNow(hours: number): Date {
  return new Date(utcNow().getTime() + hours * HOUR_MS);
}

function firstError(res: TestResponse) {
  expect(res.status).toBe(422);
  return res.body.detail[0];
}

function newTrip(client: Client, vehicle: Vehicle, driver: Driver, fields: Record<string, unknown> = {}) {
  return client.post("/api/trips", {
    vehicle_id: vehicle.id,
    driver_id: driver.id,
    origin: "Cuenca",
    destination: "Loja",
    departed_at: utcNow().toISOString(),
    ...fields,
  });
}

function addTrip(
  db: Db,
  vehicle: Vehicle,
  driver: Driver,
  departedAt: Date,
  arrivedAt: Date | null = null,
  fields: Partial<NewTrip> = {},
) {
  return db
    .insert(trips)
    .values({
      vehicle_id: vehicle.id,
      driver_id: driver.id,
      origin: "Cuenca",
      destination: "Loja",
      departed_at: departedAt,
      arrived_at: arrivedAt,
      start_km: 1000,
      end_km: null,
      ...fields,
    })
    .returning()
    .get();
}

function odometer(db: Db, vehicleId: number): number | undefined {
  return db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).get()?.odometer_km;
}

// ---------------------------------------------------------------------------
// Los de test_trips.py

test("a trip carries its cargo", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, {
    origin: "Paute",
    destination: "Cuenca",
    client: "Flores de Paute",
    cargo: "Rosas de exportación",
    weight_kg: 1800,
  });

  expect(res.status).toBe(201);
  expect([res.body.client, res.body.cargo, res.body.weight_kg]).toEqual([
    "Flores de Paute",
    "Rosas de exportación",
    1800,
  ]);
});

test("cargo is optional", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { destination: "Gualaceo" });

  expect(res.status).toBe(201);
  expect(res.body.weight_kg).toBe(0);
});

test("quito is no longer a destination", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { destination: "Quito" });

  expect(res.status).toBe(422);
  expect((await client.get("/api/trips/cities")).body).toContain("Paute");
});

test("old trips to cities no longer offered still list", async ({ client, db, login, onDuty }) => {
  login();
  const { vehicle, driver } = onDuty();
  addTrip(db, vehicle, driver, utcNow(), null, { destination: "Quito" });

  const res = await client.get("/api/trips");

  expect(res.status).toBe(200);
  expect(res.body.items[0].destination).toBe("Quito");
});

test("the cities are the seven offered in order", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  const res = await client.get("/api/trips/cities");

  expect(res.status).toBe(200);
  expect(res.body).toEqual(["Azogues", "Cuenca", "Gualaceo", "Guayaquil", "Loja", "Machala", "Paute"]);
  expect(res.body).toEqual(CITIES);
});

test.for([
  ["GET", "/api/trips/cities"],
  ["GET", "/api/trips"],
  ["POST", "/api/trips"],
  ["POST", "/api/trips/1/close"],
])("trips need a session: %s %s", async ([method, path], { client }) => {
  const res = await client.request(method as string, path as string, method === "GET" ? {} : { json: {} });

  expect(res.status).toBe(401);
  expect(res.body).toEqual({ detail: SESSION_EXPIRED });
});

test("a mechanic cannot open or close trips", async ({ client, login, onDuty }) => {
  login(undefined, { role: "mechanic" });
  const { vehicle, driver } = onDuty();

  const opened = await newTrip(client, vehicle, driver);
  const closed = await client.post("/api/trips/1/close", { arrived_at: utcNow().toISOString(), end_km: 1 });

  expect([opened.status, opened.body]).toEqual([403, { detail: FORBIDDEN }]);
  expect([closed.status, closed.body]).toEqual([403, { detail: FORBIDDEN }]);
});

test("the role is checked before the body", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  expect((await client.post("/api/trips", {})).status).toBe(403);
});

test("a new trip has this shape", async ({ client, login, onDuty }) => {
  login(undefined, { role: "admin" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver);

  expect(res.status).toBe(201);
  const { departed_at: departedAt, id, ...trip } = res.body;
  assertUtc(departedAt);
  expect(id).toEqual(expect.any(Number));
  expect(trip).toEqual({
    vehicle_id: vehicle.id,
    plate: "ABC-1234",
    driver_id: driver.id,
    driver_name: "Marco Pesántez",
    origin: "Cuenca",
    destination: "Loja",
    arrived_at: null,
    start_km: 120_000,
    end_km: null,
    distance_km: null,
    client: "",
    cargo: "",
    weight_kg: 0,
  });
});

test("start km can be given", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { start_km: 119_500 });

  expect(res.body.start_km).toBe(119_500);
});

test.for([
  ["start_km", -1],
  ["weight_kg", -1],
  ["client", "x".repeat(121)],
  ["origin", "Quito"],
  ["extra", 1],
] as const)("a bad trip body is refused: %s", async ([field, value], { client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { [field]: value });

  expect(firstError(res).loc).toEqual(["body", field]);
});

test("a trip without departure is refused", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await client.post("/api/trips", {
    vehicle_id: vehicle.id,
    driver_id: driver.id,
    origin: "Cuenca",
    destination: "Loja",
  });

  expect(firstError(res).loc).toEqual(["body", "departed_at"]);
});

test("a trip needs an existing vehicle then driver", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const noVehicle = await newTrip(client, vehicle, driver, { vehicle_id: 999, driver_id: 999 });
  const noDriver = await newTrip(client, vehicle, driver, { driver_id: 999 });

  expect([noVehicle.status, noVehicle.body]).toEqual([404, { detail: "Vehículo no encontrado" }]);
  expect([noDriver.status, noDriver.body]).toEqual([404, { detail: "Conductor no encontrado" }]);
});

test("origin and destination must differ", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { destination: "Cuenca" });

  expect([res.status, res.body]).toEqual([409, { detail: "El origen y el destino son la misma ciudad" }]);
});

test.for(["in_shop", "out_of_service", "retired"] as const)(
  "only an active vehicle travels: %s",
  async (status, { client, db, login, onDuty }) => {
    login(undefined, { role: "fleet_manager" });
    const { vehicle, driver } = onDuty();
    db.update(vehicles).set({ status }).where(eq(vehicles.id, vehicle.id)).run();

    const res = await newTrip(client, vehicle, driver);

    expect([res.status, res.body]).toEqual([409, { detail: "El vehículo ABC-1234 no está disponible para viajar" }]);
  },
);

test("a vehicle on a trip cannot start another", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();
  await newTrip(client, vehicle, driver);

  const res = await newTrip(client, vehicle, driver, { destination: "Azogues" });

  expect([res.status, res.body]).toEqual([409, { detail: "El vehículo ABC-1234 ya está en un viaje" }]);
});

test("the driver must be assigned to the vehicle", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle } = onDuty();
  const { driver: other } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });

  const res = await newTrip(client, vehicle, other);

  expect([res.status, res.body]).toEqual([
    409,
    { detail: "Marco Pesántez no está asignado a ABC-1234 en esa fecha" },
  ]);
});

test("the assignment is checked on the ecuador date of departure", async ({ client, db, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeVehicle(db, {
    make: "Hino",
    model: "Serie 500 GH",
    year: 2021,
    type: "heavy_truck",
    odometer_km: 1000,
  });
  const driver = makeDriver(db, { license_type: "E" });
  db.insert(assignments).values({ driver_id: driver.id, vehicle_id: vehicle.id, starts_on: "2026-03-01" }).run();

  // 02:30 UTC del 1 de marzo son las 21:30 del 28 de febrero en Ecuador.
  const before = await newTrip(client, vehicle, driver, { departed_at: "2026-03-01T02:30:00Z" });
  const after = await newTrip(client, vehicle, driver, { departed_at: "2026-03-01T05:30:00Z" });

  expect([before.status, before.body]).toEqual([
    409,
    { detail: "Marco Pesántez no está asignado a ABC-1234 en esa fecha" },
  ]);
  expect(after.status).toBe(201);
});

test("trips list newest first with this shape", async ({ client, db, login, onDuty }) => {
  login(undefined, { role: "mechanic" });
  const { vehicle, driver } = onDuty();
  addTrip(db, vehicle, driver, hoursFromNow(-72), hoursFromNow(-48), {
    end_km: 1205,
    client: "Hogar Austral",
    cargo: "Electrodomésticos",
    weight_kg: 1750,
  });
  addTrip(db, vehicle, driver, hoursFromNow(-24), null, { destination: "Azogues" });

  const res = await client.get("/api/trips");

  expect(res.status).toBe(200);
  expect([res.body.total, res.body.page, res.body.page_size]).toEqual([2, 1, 10]);
  const [newest, oldest] = res.body.items;
  expect(newest.destination).toBe("Azogues");
  expect([newest.arrived_at, newest.end_km, newest.distance_km]).toEqual([null, null, null]);
  const { departed_at: departedAt, arrived_at: arrivedAt, id: _id, ...rest } = oldest;
  assertUtc(departedAt);
  assertUtc(arrivedAt);
  expect(rest).toEqual({
    vehicle_id: vehicle.id,
    plate: "ABC-1234",
    driver_id: driver.id,
    driver_name: "Marco Pesántez",
    origin: "Cuenca",
    destination: "Loja",
    start_km: 1000,
    end_km: 1205,
    distance_km: 205,
    client: "Hogar Austral",
    cargo: "Electrodomésticos",
    weight_kg: 1750,
  });
});

test("trips filter by vehicle driver and status", async ({ client, db, login, onDuty }) => {
  login();
  const { vehicle: first, driver: firstDriver } = onDuty();
  const { vehicle: second, driver: secondDriver } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });
  const closed = addTrip(db, first, firstDriver, hoursFromNow(-48), hoursFromNow(-24));
  const openFirst = addTrip(db, first, firstDriver, hoursFromNow(-1));
  const openSecond = addTrip(db, second, secondDriver, hoursFromNow(-2));

  async function ids(query: Record<string, string | number>): Promise<number[]> {
    return (await client.get("/api/trips", { query })).body.items.map((t: { id: number }) => t.id);
  }

  expect(await ids({ vehicle_id: first.id })).toEqual([openFirst.id, closed.id]);
  expect(await ids({ driver_id: secondDriver.id })).toEqual([openSecond.id]);
  expect(await ids({ status: "open" })).toEqual([openFirst.id, openSecond.id]);
  expect(await ids({ status: "closed" })).toEqual([closed.id]);
  expect(await ids({ vehicle_id: first.id, status: "open" })).toEqual([openFirst.id]);
  // Un id 0 cuenta como «sin filtro».
  expect(await ids({ vehicle_id: 0 })).toEqual([openFirst.id, openSecond.id, closed.id]);
  expect(await ids({ driver_id: 0 })).toEqual([openFirst.id, openSecond.id, closed.id]);
  // Un id que no existe da una lista vacía, no un 404.
  expect(await ids({ vehicle_id: 999 })).toEqual([]);
});

test("trips are paged", async ({ client, db, login, onDuty }) => {
  login();
  const { vehicle, driver } = onDuty();
  const made = [0, 1, 2, 3, 4].map((i) =>
    addTrip(db, vehicle, driver, hoursFromNow(-24 * (i + 1)), hoursFromNow(-24 * i)),
  );

  const page = (await client.get("/api/trips", { query: { page: 2, page_size: 2 } })).body;
  const beyond = (await client.get("/api/trips", { query: { page: 9, page_size: 2 } })).body;

  expect(page.items.map((t: { id: number }) => t.id)).toEqual([made[2]?.id, made[3]?.id]);
  expect([page.total, page.page, page.page_size]).toEqual([5, 2, 2]);
  expect([beyond.items, beyond.total]).toEqual([[], 5]);
});

test.for([
  [{ status: "lost" }, ["query", "status"]],
  [{ page: 0 }, ["query", "page"]],
  [{ page_size: 0 }, ["query", "page_size"]],
  [{ page_size: 101 }, ["query", "page_size"]],
  [{ vehicle_id: "x" }, ["query", "vehicle_id"]],
] as const)("bad list parameters are refused: %o", async ([query, loc], { client, login }) => {
  login();

  const res = await client.get("/api/trips", { query });

  expect(firstError(res).loc).toEqual(loc);
});

type Fixtures = {
  client: Client;
  login: (email?: string, fields?: Partial<NewUser>) => unknown;
  onDuty: () => { vehicle: Vehicle; driver: Driver };
};

/** Un viaje abierto a mano, Cuenca → Loja, por un jefe de flota. */
async function openManual({ client, login, onDuty }: Fixtures, fields = {}) {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();
  const trip = (await newTrip(client, vehicle, driver, fields)).body;
  return { vehicle, trip };
}

test("closing a trip sets the odometer and a trip reading", async ({ client, db, login, onDuty }) => {
  const { vehicle, trip } = await openManual({ client, login, onDuty });
  const arrived = hoursFromNow(4);

  // Los campos de más se ignoran al cerrar.
  const res = await client.post(`/api/trips/${trip.id}/close`, {
    arrived_at: arrived.toISOString(),
    end_km: 120_205,
    extra: 1,
  });

  expect(res.status).toBe(200);
  assertUtc(res.body.arrived_at);
  expect([res.body.end_km, res.body.distance_km]).toEqual([120_205, 205]);
  expect(odometer(db, vehicle.id)).toBe(120_205);
  const readings = db.select().from(odometer_readings).where(eq(odometer_readings.source, "trip")).all();
  expect(readings).toHaveLength(1);
  const [reading] = readings;
  expect([reading?.vehicle_id, reading?.reading_km]).toEqual([vehicle.id, 120_205]);
  expect(reading?.recorded_at.getTime()).toBe(arrived.getTime());
});

test("a trip can arrive the same instant it left", async ({ client, login, onDuty }) => {
  const { trip } = await openManual({ client, login, onDuty });

  const res = await client.post(`/api/trips/${trip.id}/close`, { arrived_at: trip.departed_at, end_km: 120_000 });

  expect(res.status).toBe(200);
});

test("closing an unknown trip", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.post("/api/trips/999/close", { arrived_at: utcNow().toISOString(), end_km: 1 });

  expect([res.status, res.body]).toEqual([404, { detail: "Viaje no encontrado" }]);
});

test("a trip closes only once", async ({ client, login, onDuty }) => {
  const { trip } = await openManual({ client, login, onDuty });
  const body = { arrived_at: utcNow().toISOString(), end_km: 120_100 };
  await client.post(`/api/trips/${trip.id}/close`, body);

  const res = await client.post(`/api/trips/${trip.id}/close`, body);

  expect([res.status, res.body]).toEqual([409, { detail: "El viaje ya está cerrado" }]);
});

test("a trip cannot arrive before it left", async ({ client, login, onDuty }) => {
  const { trip } = await openManual({ client, login, onDuty });

  const res = await client.post(`/api/trips/${trip.id}/close`, {
    arrived_at: hoursFromNow(-1).toISOString(),
    end_km: 120_100,
  });

  expect([res.status, res.body]).toEqual([409, { detail: "La llegada no puede ser anterior a la salida" }]);
});

test.for([
  [{ end_km: 1 }, ["body", "arrived_at"]],
  [{ arrived_at: "2026-03-01T10:00:00Z" }, ["body", "end_km"]],
  [{ arrived_at: "2026-03-01T10:00:00Z", end_km: -1 }, ["body", "end_km"]],
] as const)("a bad close body is refused: %o", async ([body, loc], { client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.post("/api/trips/1/close", body);

  expect(firstError(res).loc).toEqual(loc);
});

// Plan §8.7. En Python era un xfail.
test("a departure without a time zone is refused", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();
  const naive = utcNow().toISOString().replace("Z", "");

  const res = await newTrip(client, vehicle, driver, { departed_at: naive });

  const error = firstError(res);
  expect(error.loc).toEqual(["body", "departed_at"]);
  expect(error.msg).toBe(ZONE_REQUIRED);
});

// Plan §8.7. En Python era un xfail.
test("an arrival without a time zone is refused", async ({ client, login, onDuty }) => {
  const { trip } = await openManual({ client, login, onDuty });

  const res = await client.post(`/api/trips/${trip.id}/close`, { arrived_at: "2030-03-01T10:00:00", end_km: 120_100 });

  const error = firstError(res);
  expect(error.loc).toEqual(["body", "arrived_at"]);
  expect(error.msg).toBe(ZONE_REQUIRED);
});

// Plan §8.17. En Python era un xfail.
test("closing a trip cannot wind the odometer back", async ({ client, db, login, onDuty }) => {
  const { vehicle, trip } = await openManual({ client, login, onDuty });

  const res = await client.post(`/api/trips/${trip.id}/close`, { arrived_at: utcNow().toISOString(), end_km: 5 });

  expect([res.status, res.body]).toEqual([422, { detail: "El kilometraje final no puede ser menor que el inicial" }]);
  // Nada cambia: el viaje sigue abierto, sin lectura y con el odómetro de antes.
  expect(odometer(db, vehicle.id)).toBe(120_000);
  expect(db.select().from(trips).where(eq(trips.id, trip.id)).get()?.arrived_at).toBeNull();
  expect(db.select().from(odometer_readings).where(eq(odometer_readings.source, "trip")).all()).toEqual([]);
});

// Plan §8.18. En Python era un xfail; allí el viaje y el incidente salían del GPS,
// que en Node se porta después: aquí van directo a la base.
test("closing a trip by hand clears its incidents", async ({ client, db, login, onDuty }) => {
  const { trip } = await openManual({ client, login, onDuty });
  db.insert(trip_events)
    .values({ trip_id: trip.id, kind: "incident", place: "Oña", detail: "Derrumbe", delay_minutes: 20 })
    .run();
  const arrived = hoursFromNow(1 / 60);

  const res = await client.post(`/api/trips/${trip.id}/close`, { arrived_at: arrived.toISOString(), end_km: 120_205 });

  expect(res.status).toBe(200);
  const [incident] = db.select().from(trip_events).where(eq(trip_events.kind, "incident")).all();
  expect(incident?.cleared_at?.getTime()).toBe(arrived.getTime());
});

describe("closing a trip by hand does what the gps arrival does (plan §8.18)", () => {
  test("publishes closed with the trip id", async ({ client, login, onDuty, broadcaster }) => {
    const { trip } = await openManual({ client, login, onDuty });
    const subscription = broadcaster.subscribe();

    await client.post(`/api/trips/${trip.id}/close`, { arrived_at: utcNow().toISOString(), end_km: 120_205 });

    expect(await subscription.next(0)).toBe(`event: closed\ndata: {"id":${trip.id}}\n\n`);
    subscription.close();
    expect(broadcaster.subscribers).toBe(0);
  });

  test("a refused close publishes nothing", async ({ client, login, onDuty, broadcaster }) => {
    const { trip } = await openManual({ client, login, onDuty });
    const subscription = broadcaster.subscribe();

    await client.post(`/api/trips/${trip.id}/close`, { arrived_at: utcNow().toISOString(), end_km: 5 });

    expect(await subscription.next(0)).toBeNull();
    subscription.close();
  });

  test("only the open incidents of that trip are cleared", async ({ client, db, login, onDuty }) => {
    const { trip } = await openManual({ client, login, onDuty });
    const { vehicle: other, driver: otherDriver } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });
    const otherTrip = addTrip(db, other, otherDriver, hoursFromNow(-1));
    const earlier = hoursFromNow(-0.5);
    const values = [
      { trip_id: otherTrip.id, kind: "incident" as const, place: "Girón", detail: "Neblina" },
      { trip_id: trip.id, kind: "incident" as const, place: "Cumbe", detail: "Control", cleared_at: earlier },
      { trip_id: trip.id, kind: "passed" as const, place: "Cumbe" },
    ];
    db.insert(trip_events).values(values).run();

    await client.post(`/api/trips/${trip.id}/close`, { arrived_at: hoursFromNow(1).toISOString(), end_km: 120_205 });

    const cleared = db
      .select({ trip_id: trip_events.trip_id, kind: trip_events.kind, cleared_at: trip_events.cleared_at })
      .from(trip_events)
      .orderBy(trip_events.id)
      .all();
    expect(cleared).toEqual([
      { trip_id: otherTrip.id, kind: "incident", cleared_at: null },
      { trip_id: trip.id, kind: "incident", cleared_at: earlier },
      { trip_id: trip.id, kind: "passed", cleared_at: null },
    ]);
  });
});

// Plan §8.19. En Python era un xfail.
test("a trip needs a road between its cities", async ({ client, db, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { origin: "Loja", destination: "Machala" });

  expect([res.status, res.body]).toEqual([422, { detail: "No hay carretera de Loja a Machala" }]);
  expect(db.select().from(trips).all()).toEqual([]);
});

// ---------------------------------------------------------------------------
// Nuevos

test("the same city is refused before the missing road (plan §8.19)", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { origin: "Loja", destination: "Loja" });

  expect([res.status, res.body]).toEqual([409, { detail: "El origen y el destino son la misma ciudad" }]);
});

test("a road can be taken in either direction", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  // Solo está declarada Cuenca → Machala.
  const res = await newTrip(client, vehicle, driver, { origin: "Machala", destination: "Cuenca" });

  expect(res.status).toBe(201);
});

describe("at 21:00 of december 2 in Ecuador, already the 3rd in UTC", () => {
  // Un relevo: Marco maneja hasta el 2; Lucía, desde el 3.
  function handover(db: Db) {
    const vehicle = makeVehicle(db);
    const marco = makeDriver(db);
    const lucia = makeDriver(db, { first_name: "Lucía", last_name: "Ordóñez", cedula: "0102030405" });
    db.insert(assignments)
      .values([
        { driver_id: marco.id, vehicle_id: vehicle.id, starts_on: "2026-11-01", ends_on: "2026-12-02" },
        { driver_id: lucia.id, vehicle_id: vehicle.id, starts_on: "2026-12-03" },
      ])
      .run();
    return { vehicle, marco, lucia };
  }

  test("a departure looks for the assignment of the 2nd", async ({ client, db, login }) => {
    atEcuador("2026-12-02T22:30");
    login(undefined, { role: "fleet_manager" });
    const { vehicle, marco, lucia } = handover(db);
    const departedAt = "2026-12-02T21:00:00-05:00";

    const tomorrows = await newTrip(client, vehicle, lucia, { departed_at: departedAt });
    const todays = await newTrip(client, vehicle, marco, { departed_at: departedAt });

    expect([tomorrows.status, tomorrows.body]).toEqual([
      409,
      { detail: "Lucía Ordóñez no está asignado a ABC-1234 en esa fecha" },
    ]);
    expect(todays.status).toBe(201);
    expect(todays.body.departed_at).toBe("2026-12-03T02:00:00.000Z");
  });
});

test("dates sent with -05:00 come back in utc with z", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  // Como las manda el frontend: con desplazamiento y sin milisegundos.
  const opened = await newTrip(client, vehicle, driver, { departed_at: "2026-12-02T08:15:00-05:00" });
  const closed = await client.post(`/api/trips/${opened.body.id}/close`, {
    arrived_at: "2026-12-02T12:40:00-05:00",
    end_km: 120_205,
  });

  expect(opened.body.departed_at).toBe("2026-12-02T13:15:00.000Z");
  expect(closed.body.departed_at).toBe("2026-12-02T13:15:00.000Z");
  expect(closed.body.arrived_at).toBe("2026-12-02T17:40:00.000Z");
});

test("a bad destination is refused in spanish", async ({ client, login, onDuty }) => {
  login(undefined, { role: "fleet_manager" });
  const { vehicle, driver } = onDuty();

  const res = await newTrip(client, vehicle, driver, { destination: "Quito" });

  expect(firstError(res)).toEqual({
    loc: ["body", "destination"],
    msg: "destination debe ser uno de: Azogues, Cuenca, Gualaceo, Guayaquil, Loja, Machala, Paute",
    type: "value_error",
  });
});

test("a trip id that is not a number is refused", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.post("/api/trips/abc/close", { arrived_at: utcNow().toISOString(), end_km: 1 });

  expect(firstError(res).loc).toEqual(["path", "trip_id"]);
});

test("a new trip is not on the odometer until it closes", async ({ client, db, login, onDuty }) => {
  const { vehicle } = await openManual({ client, login, onDuty }, { start_km: 119_000 });

  // Abrir no toca el odómetro ni deja lectura.
  expect(odometer(db, vehicle.id)).toBe(120_000);
  expect(
    db
      .select()
      .from(odometer_readings)
      .where(and(eq(odometer_readings.vehicle_id, vehicle.id), eq(odometer_readings.source, "trip")))
      .all(),
  ).toEqual([]);
});
