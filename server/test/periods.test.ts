// Las listas por fecha (curso, fase 2): `from` y `to` son días de Ecuador, los dos
// incluidos, en las órdenes de trabajo, los viajes y los registros de mantenimiento.

import { expect } from "vitest";
import type { Db } from "../src/db/index.ts";
import { maintenance_records, trips, work_orders } from "../src/db/schema.ts";
import { makeDriver, makeVehicle, test, type Client, type TestResponse, type Vehicle } from "./helpers.ts";

type NewWorkOrder = typeof work_orders.$inferInsert;

let nextNumber = 1;

/** Una orden directo en la base, con las fechas que el test necesita. */
function addOrder(db: Db, vehicle: Vehicle, fields: Partial<NewWorkOrder> & { opened_at: Date }) {
  return db
    .insert(work_orders)
    .values({ number: nextNumber++, vehicle_id: vehicle.id, description: "Revisar frenos", ...fields })
    .returning()
    .get();
}

function addTrip(db: Db, vehicle: Vehicle, driverId: number, departedAt: Date) {
  return db
    .insert(trips)
    .values({
      vehicle_id: vehicle.id,
      driver_id: driverId,
      origin: "Cuenca",
      destination: "Loja",
      departed_at: departedAt,
      arrived_at: null,
      start_km: 1000,
      end_km: null,
    })
    .returning()
    .get();
}

function addRecord(db: Db, vehicle: Vehicle, performedOn: string, kind: "oil" | "brakes" = "oil") {
  return db
    .insert(maintenance_records)
    .values({
      vehicle_id: vehicle.id,
      kind,
      performed_on: performedOn,
      odometer_km: 90_000,
      shop: "Taller interno",
      cost_cents: 12_550,
    })
    .returning()
    .get();
}

async function idsOf(client: Client, url: string): Promise<number[]> {
  const res = await client.get(url);
  expect({ status: res.status, body: res.body }).toMatchObject({ status: 200 });
  return res.body.items.map((item: { id: number }) => item.id).sort((a: number, b: number) => a - b);
}

function expect422(res: TestResponse, field: string, msg: string): void {
  expect(res.status).toBe(422);
  expect(res.body.detail).toContainEqual(expect.objectContaining({ loc: ["query", field], msg }));
}

// Ecuador es UTC−5: el sábado 29 de noviembre a las 23:59 de Ecuador son las 04:59
// UTC del domingo 30; el lunes 1 de diciembre a las 00:00 son las 05:00 UTC.
const SAT_2359 = new Date("2026-11-30T04:59:00Z");
const SUN_0000 = new Date("2026-11-30T05:00:00Z");
const SUN_2000 = new Date("2026-12-01T01:00:00Z"); // domingo 20:00 en Ecuador, lunes en UTC
const SUN_2359 = new Date("2026-12-01T04:59:59Z");
const MON_0000 = new Date("2026-12-01T05:00:00Z");

// ---------------------------------------------------------------------------
// Órdenes de trabajo

test("a one-day period leaves out 23:59 of the day before and 00:00 of the day after", async ({
  db,
  client,
  login,
}) => {
  login();
  const truck = makeVehicle(db);
  const before = addOrder(db, truck, { opened_at: SAT_2359 });
  const first = addOrder(db, truck, { opened_at: SUN_0000 });
  const last = addOrder(db, truck, { opened_at: SUN_2359 });
  const after = addOrder(db, truck, { opened_at: MON_0000 });

  const ids = await idsOf(client, "/api/work-orders?from=2026-11-30&to=2026-11-30");
  expect(ids).toEqual([first.id, last.id]);
  expect(ids).not.toContain(before.id);
  expect(ids).not.toContain(after.id);
});

test("an order opened at 20:00 on Sunday in Ecuador is from Sunday, although UTC is Monday", async ({
  db,
  client,
  login,
}) => {
  login();
  const order = addOrder(db, makeVehicle(db), { opened_at: SUN_2000 });

  expect(await idsOf(client, "/api/work-orders?from=2026-11-30&to=2026-11-30")).toEqual([order.id]);
  expect(await idsOf(client, "/api/work-orders?from=2026-12-01&to=2026-12-01")).toEqual([]);
});

test("an order enters the period if any of its four dates falls in it", async ({ db, client, login }) => {
  login();
  const truck = makeVehicle(db);
  const lastWeek = new Date("2026-11-20T15:00:00Z");
  const thisWeek = new Date("2026-11-25T15:00:00Z");
  const completedNow = addOrder(db, truck, {
    opened_at: lastWeek,
    started_at: lastWeek,
    completed_at: thisWeek,
    status: "completed",
  });
  const cancelledNow = addOrder(db, truck, { opened_at: lastWeek, cancelled_at: thisWeek, status: "cancelled" });
  const startedNow = addOrder(db, truck, { opened_at: lastWeek, started_at: thisWeek, status: "in_progress" });
  const allBefore = addOrder(db, truck, {
    opened_at: lastWeek,
    started_at: lastWeek,
    completed_at: lastWeek,
    status: "completed",
  });

  const ids = await idsOf(client, "/api/work-orders?from=2026-11-24&to=2026-11-30");
  expect(ids).toEqual([completedNow.id, cancelledNow.id, startedNow.id]);
  expect(ids).not.toContain(allBefore.id);
});

test("from alone, to alone, and neither", async ({ db, client, login }) => {
  login();
  const truck = makeVehicle(db);
  const old = addOrder(db, truck, { opened_at: new Date("2026-11-10T15:00:00Z") });
  const recent = addOrder(db, truck, { opened_at: new Date("2026-11-28T15:00:00Z") });

  expect(await idsOf(client, "/api/work-orders?from=2026-11-20")).toEqual([recent.id]);
  expect(await idsOf(client, "/api/work-orders?to=2026-11-20")).toEqual([old.id]);
  expect(await idsOf(client, "/api/work-orders")).toEqual([old.id, recent.id]);
});

test("the period combines with status, base and the mechanic's own orders", async ({ db, client, login }) => {
  const mechanic = login("taller@rumbo.ec", { role: "mechanic" });
  const cuenca = makeVehicle(db);
  const guayaquil = makeVehicle(db, { plate: "GBA-1001", base: "Guayaquil" });
  const at = new Date("2026-11-26T15:00:00Z");
  const mine = addOrder(db, cuenca, { opened_at: at, assignee_id: mechanic.id });
  addOrder(db, cuenca, { opened_at: at }); // de nadie: el mecánico no la ve
  const mineInGye = addOrder(db, guayaquil, { opened_at: at, assignee_id: mechanic.id, status: "in_progress" });

  const week = "from=2026-11-24&to=2026-11-30";
  expect(await idsOf(client, `/api/work-orders?${week}`)).toEqual([mine.id, mineInGye.id]);
  expect(await idsOf(client, `/api/work-orders?${week}&base=Guayaquil`)).toEqual([mineInGye.id]);
  expect(await idsOf(client, `/api/work-orders?${week}&status=open`)).toEqual([mine.id]);
  const res = await client.get(`/api/work-orders?${week}&base=Cuenca`);
  expect(res.body.total).toBe(1);
});

test("a date that is not YYYY-MM-DD, or does not exist, gives 422", async ({ client, login }) => {
  login();
  expect422(await client.get("/api/work-orders?from=30/11/2026"), "from", "La fecha desde no es válida");
  expect422(await client.get("/api/work-orders?to=2026-02-30"), "to", "La fecha hasta no es válida");
});

test("from after to gives 422", async ({ client, login }) => {
  login();
  expect422(
    await client.get("/api/work-orders?from=2026-12-01&to=2026-11-30"),
    "from",
    "La fecha desde no puede ser posterior a la fecha hasta",
  );
});

test("a base that does not exist gives 422", async ({ client, login }) => {
  login();
  const res = await client.get("/api/work-orders?base=Quito");
  expect(res.status).toBe(422);
});

// ---------------------------------------------------------------------------
// Viajes

test("trips are filtered by the Ecuador day they departed, and by base", async ({ db, client, login }) => {
  login();
  const driver = makeDriver(db);
  const cuenca = makeVehicle(db);
  const guayaquil = makeVehicle(db, { plate: "GBA-1001", base: "Guayaquil" });
  const sundayNight = addTrip(db, cuenca, driver.id, SUN_2000);
  const monday = addTrip(db, guayaquil, driver.id, MON_0000);
  addTrip(db, cuenca, driver.id, SAT_2359);

  expect(await idsOf(client, "/api/trips?from=2026-11-30&to=2026-11-30")).toEqual([sundayNight.id]);
  expect(await idsOf(client, "/api/trips?from=2026-11-30&to=2026-12-01")).toEqual([sundayNight.id, monday.id]);
  expect(await idsOf(client, "/api/trips?from=2026-11-30&base=Guayaquil")).toEqual([monday.id]);
  expect422(await client.get("/api/trips?from=2026-12-02&to=2026-12-01"), "from",
    "La fecha desde no puede ser posterior a la fecha hasta");
});

// ---------------------------------------------------------------------------
// Registros de mantenimiento de toda la flota

test("fleet records filter by date, vehicle, kind and base, with the plate", async ({ db, client, login }) => {
  login();
  const cuenca = makeVehicle(db);
  const guayaquil = makeVehicle(db, { plate: "GBA-1001", base: "Guayaquil" });
  const before = addRecord(db, cuenca, "2026-11-23");
  const first = addRecord(db, cuenca, "2026-11-24", "brakes");
  const last = addRecord(db, guayaquil, "2026-11-30");
  addRecord(db, guayaquil, "2026-12-01");

  const week = "from=2026-11-24&to=2026-11-30";
  expect(await idsOf(client, `/api/maintenance/records?${week}`)).toEqual([first.id, last.id]);
  expect(await idsOf(client, `/api/maintenance/records?${week}&kind=brakes`)).toEqual([first.id]);
  expect(await idsOf(client, `/api/maintenance/records?${week}&base=Guayaquil`)).toEqual([last.id]);
  expect(await idsOf(client, `/api/maintenance/records?vehicle_id=${cuenca.id}`)).toEqual([before.id, first.id]);

  const res = await client.get(`/api/maintenance/records?${week}`);
  expect(res.body.items[0]).toMatchObject({
    id: last.id,
    plate: "GBA-1001",
    performed_on: "2026-11-30",
    cost_usd: "125.50",
    kind_label: expect.any(String),
  });
});

test("fleet records come newest first, paginated", async ({ db, client, login }) => {
  login();
  const truck = makeVehicle(db);
  const days = ["2026-11-20", "2026-11-22", "2026-11-21", "2026-11-22"];
  const made = days.map((day) => addRecord(db, truck, day));

  const page1 = await client.get("/api/maintenance/records?page_size=3");
  expect(page1.body).toMatchObject({ total: 4, page: 1, page_size: 3 });
  // El mismo día, el de id mayor primero.
  expect(page1.body.items.map((r: { id: number }) => r.id)).toEqual([made[3]!.id, made[1]!.id, made[2]!.id]);
  const page2 = await client.get("/api/maintenance/records?page_size=3&page=2");
  expect(page2.body.items.map((r: { id: number }) => r.id)).toEqual([made[0]!.id]);
});

test("fleet records need a session and validate their filters", async ({ client, login }) => {
  expect((await client.get("/api/maintenance/records")).status).toBe(401);
  login();
  expect422(await client.get("/api/maintenance/records?from=ayer"), "from", "La fecha desde no es válida");
  expect((await client.get("/api/maintenance/records?kind=pintura")).status).toBe(422);
});
