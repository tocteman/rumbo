import { eq } from "drizzle-orm";
import { describe, expect } from "vitest";
import type { Db } from "../src/db/index.ts";
import {
  assignments,
  maintenance_records,
  trip_events,
  vehicles,
  work_orders,
  type MaintenanceKind,
  type VehicleStatus,
} from "../src/db/schema.ts";
import { atEcuador, atUtc, createPlan, depart, makeDriver, makeVehicle, test, type Vehicle } from "./helpers.ts";

// Los de test_dashboard.py, más los nuevos de la fase 4. Los que en Python estaban
// marcados xfail (plan §8.6) aquí pasan.

/** Cuatro vehículos a 50000 km: dos activos, uno en taller y uno dado de baja. El primero tiene conductor. */
function makeFleet(db: Db): Vehicle[] {
  const statuses: VehicleStatus[] = ["active", "active", "in_shop", "retired"];
  const fleet = statuses.map((status, i) =>
    makeVehicle(db, {
      plate: `ABC-100${i + 1}`,
      make: "Hino",
      model: "Dutro 300",
      year: i === 3 ? 2012 : 2020,
      type: "light_truck",
      base: "Cuenca",
      odometer_km: 50000,
      status,
    }),
  );
  const driver = makeDriver(db, { first_name: "Marco", last_name: "Pesántez", cedula: "0103456786", license_type: "C" });
  db.insert(assignments)
    .values({ driver_id: driver.id, vehicle_id: (fleet[0] as Vehicle).id, starts_on: "2026-08-01" })
    .run();
  return fleet;
}

function addPlan(
  db: Db,
  vehicle: Vehicle,
  kind: MaintenanceKind,
  intervalKm: number | null,
  intervalMonths: number | null,
  lastDoneOn: string,
  lastDoneKm: number,
): number {
  return createPlan(db, vehicle.id, {
    kind,
    interval_km: intervalKm,
    interval_months: intervalMonths,
    last_done_on: lastDoneOn,
    last_done_km: lastDoneKm,
  }).id;
}

function setStatus(db: Db, vehicle: Vehicle, status: VehicleStatus): void {
  db.update(vehicles).set({ status }).where(eq(vehicles.id, vehicle.id)).run();
}

function plates(items: { plate: string }[]): string[] {
  return items.map((item) => item.plate);
}

test("counts vehicles by status", async ({ db, client, login }) => {
  makeFleet(db);
  login(undefined, { role: "fleet_manager" });

  const data = (await client.get("/api/dashboard")).body;

  expect(data.vehicles_by_status).toEqual({ active: 2, in_shop: 1, retired: 1 });
});

test("lists working vehicles without driver", async ({ db, client, login }) => {
  makeFleet(db);
  login(undefined, { role: "fleet_manager" });

  const data = (await client.get("/api/dashboard")).body;

  expect(plates(data.vehicles_without_driver)).toEqual(["ABC-1002", "ABC-1003"]);
});

test("mechanic only sees maintenance", async ({ db, client, login }) => {
  makeFleet(db);
  login(undefined, { role: "mechanic" });

  const data = (await client.get("/api/dashboard")).body;

  expect(Object.keys(data)).toEqual(["maintenance", "most_overdue", "in_shop"]);
});

test("reports the due soon threshold", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  const data = (await client.get("/api/dashboard")).body;

  expect(data.maintenance.due_soon_days).toBe(15);
  expect(data.maintenance.due_soon_km).toBe(1000);
});

// ---------------------------------------------------------------------------
// Fase 0: lo que hace el backend de Python, fijado antes del port

// Mediodía en Ecuador y la misma fecha en UTC: el estado de los planes no depende de
// la zona de la máquina.
const NOON = "2026-06-15T17:00:00Z";

/** Planes con hoy = 2026-06-15 y los vehículos a 50000 km. */
function makePlans(db: Db, fleet: Vehicle[]) {
  const [active, other, inShop, retired] = fleet as [Vehicle, Vehicle, Vehicle, Vehicle];
  return {
    // Al día por fecha (139 días) y por km (8000).
    ok: addPlan(db, active, "oil", 10000, 6, "2026-05-01", 48000),
    // Justo en el umbral de 1000 km, sin fecha.
    due_km: addPlan(db, active, "brakes", 20000, null, "2026-01-01", 31000),
    // Justo en el umbral de 15 días, sin km.
    due_days: addPlan(db, inShop, "clutch", null, 1, "2026-05-30", 0),
    // Vencido hace 5 días, sin km.
    overdue_days: addPlan(db, other, "tires", null, 6, "2025-12-10", 0),
    // Vencido por 1000 km, sin fecha.
    overdue_km: addPlan(db, active, "alignment", 10000, null, "2026-01-01", 39000),
    // Vencido por los dos: 14 días y 5000 km.
    overdue_both: addPlan(db, active, "general", 20000, 12, "2025-06-01", 25000),
    // Vencido, pero de un vehículo dado de baja: no alerta.
    retired: addPlan(db, retired, "oil", 5000, 1, "2025-01-01", 0),
  };
}

test("an empty fleet has no alerts", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const data = (await client.get("/api/dashboard")).body;

  expect(data).toMatchObject({
    maintenance: { overdue: 0, due_soon: 0, items: [], due_soon_days: 15, due_soon_km: 1000 },
    vehicles_by_status: {},
    vehicles_without_driver: [],
    fleet: { total: 0, by_state: { stopped: 0, in_shop: 0, on_route: 0, operational: 0 }, available: 0 },
    overdue: { plans: 0, vehicles: 0, top_kinds: [] },
    orders: { open: 0, average_days: null, unassigned: [] },
    to_decide: { incidents: [], licenses: [] },
    most_overdue: { total: 0, items: [] },
    in_shop: [],
    on_route: [],
  });
});

test.for(["admin", "fleet_manager"] as const)("managers get the full dashboard: %s", async (role, { db, client, login }) => {
  atUtc(NOON);
  const fleet = makeFleet(db);
  login(undefined, { role });
  addPlan(db, fleet[0] as Vehicle, "oil", 10000, null, "2026-01-01", 39000);

  const data = (await client.get("/api/dashboard")).body;

  expect(Object.keys(data)).toEqual(["maintenance", "vehicles_by_status", "vehicles_without_driver", "fleet_value", "fleet", "overdue", "orders", "spend", "to_decide", "most_overdue", "in_shop", "on_route"]);
  expect(Object.keys(data.maintenance)).toEqual(["overdue", "due_soon", "items", "due_soon_days", "due_soon_km"]);
  expect([data.maintenance.overdue, data.maintenance.due_soon]).toEqual([1, 0]);
  expect(data.vehicles_by_status).toEqual({ active: 2, in_shop: 1, retired: 1 });
  expect(data.vehicles_without_driver).toEqual([
    { id: (fleet[1] as Vehicle).id, plate: "ABC-1002", make: "Hino", model: "Dutro 300", base: "Cuenca" },
    { id: (fleet[2] as Vehicle).id, plate: "ABC-1003", make: "Hino", model: "Dutro 300", base: "Cuenca" },
  ]);
});

test("a mechanic gets the same maintenance as a manager", async ({ db, client, login }) => {
  atUtc(NOON);
  makePlans(db, makeFleet(db));
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const managerView = (await client.get("/api/dashboard")).body;
  client.cookies.clear();
  login("taller@rumbo.ec", { role: "mechanic" });

  const data = (await client.get("/api/dashboard")).body;

  expect(data).toEqual({
    maintenance: managerView.maintenance,
    most_overdue: managerView.most_overdue,
    in_shop: managerView.in_shop,
  });
});

test("alerts are the plans not ok by urgency", async ({ db, client, login }) => {
  atUtc(NOON);
  const plans = makePlans(db, makeFleet(db));
  login(undefined, { role: "fleet_manager" });

  const maintenance = (await client.get("/api/dashboard")).body.maintenance;

  expect(maintenance.items.map((item: { id: number }) => item.id)).toEqual([
    plans.overdue_both,
    plans.overdue_days,
    plans.overdue_km,
    plans.due_days,
    plans.due_km,
  ]);
  expect(maintenance.items.map((item: { status: string }) => item.status)).toEqual([
    "overdue",
    "overdue",
    "overdue",
    "due_soon",
    "due_soon",
  ]);
  expect([maintenance.overdue, maintenance.due_soon]).toEqual([3, 2]);
});

test("an alert has the plan, the vehicle and the status", async ({ db, client, login }) => {
  atUtc(NOON);
  const fleet = makeFleet(db);
  const plans = makePlans(db, fleet);
  login(undefined, { role: "fleet_manager" });

  const items = (await client.get("/api/dashboard")).body.maintenance.items;

  const [first, daysOnly, kmOnly] = items;
  // created_at sale en ISO con Z, como en el área «Mantenimiento».
  expect(first.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  const { created_at: _, ...rest } = first;
  expect(rest).toEqual({
    id: plans.overdue_both,
    vehicle_id: (fleet[0] as Vehicle).id,
    kind: "general",
    interval_km: 20000,
    interval_months: 12,
    last_done_on: "2025-06-01",
    last_done_km: 25000,
    plate: "ABC-1001",
    make: "Hino",
    model: "Dutro 300",
    odometer_km: 50000,
    kind_label: "Revisión general",
    next_due_on: "2026-06-01",
    next_due_km: 45000,
    days_left: -14,
    km_left: -5000,
    status: "overdue",
  });
  // El orden de las claves, como en la flota del mantenimiento.
  expect(Object.keys(first)).toEqual([
    "id",
    "vehicle_id",
    "kind",
    "interval_km",
    "interval_months",
    "last_done_on",
    "last_done_km",
    "created_at",
    "plate",
    "make",
    "model",
    "odometer_km",
    "kind_label",
    "next_due_on",
    "next_due_km",
    "days_left",
    "km_left",
    "status",
  ]);
  expect([daysOnly.plate, daysOnly.next_due_on, daysOnly.days_left]).toEqual(["ABC-1002", "2026-06-10", -5]);
  expect([daysOnly.next_due_km, daysOnly.km_left]).toEqual([null, null]);
  expect([kmOnly.next_due_on, kmOnly.days_left]).toEqual([null, null]);
  expect([kmOnly.next_due_km, kmOnly.km_left]).toEqual([49000, -1000]);
});

test("alerts include vehicles in the shop and out of service", async ({ db, client, login }) => {
  atUtc(NOON);
  const fleet = makeFleet(db) as [Vehicle, Vehicle, Vehicle, Vehicle];
  login(undefined, { role: "fleet_manager" });
  setStatus(db, fleet[1], "out_of_service");
  addPlan(db, fleet[1], "oil", 10000, null, "2026-01-01", 39000);
  addPlan(db, fleet[2], "oil", 10000, null, "2026-01-01", 39500);

  const items = (await client.get("/api/dashboard")).body.maintenance.items;

  expect(plates(items)).toEqual(["ABC-1002", "ABC-1003"]);
});

test("alerts are cut at 15 but counted in full", async ({ db, client, login }) => {
  atUtc(NOON);
  const [active] = makeFleet(db) as [Vehicle];
  login(undefined, { role: "fleet_manager" });
  // 17 planes vencidos, cada uno por un km más que el anterior, y 2 por vencer.
  for (let n = 0; n < 17; n++) addPlan(db, active, "oil", 10000, null, "2026-01-01", 39000 - n);
  addPlan(db, active, "brakes", 10000, null, "2026-01-01", 40500);
  addPlan(db, active, "brakes", 10000, null, "2026-01-01", 40600);

  const maintenance = (await client.get("/api/dashboard")).body.maintenance;

  expect(maintenance.items).toHaveLength(15);
  expect([maintenance.overdue, maintenance.due_soon]).toEqual([17, 2]);
  expect(maintenance.items.map((item: { km_left: number }) => item.km_left)).toEqual(
    Array.from({ length: 15 }, (_, n) => -1016 + n),
  );
});

test("an out of service vehicle is not listed without driver", async ({ db, client, login }) => {
  const fleet = makeFleet(db) as [Vehicle, Vehicle];
  login(undefined, { role: "fleet_manager" });
  setStatus(db, fleet[1], "out_of_service");

  const data = (await client.get("/api/dashboard")).body;

  expect(plates(data.vehicles_without_driver)).toEqual(["ABC-1003"]);
  expect(data.vehicles_by_status).toEqual({ active: 1, in_shop: 1, out_of_service: 1, retired: 1 });
  // Las claves salen ordenadas por estado.
  expect(Object.keys(data.vehicles_by_status)).toEqual(["active", "in_shop", "out_of_service", "retired"]);
});

test("a vehicle whose assignment ended has no driver", async ({ db, client, login }) => {
  const [first] = makeFleet(db) as [Vehicle];
  login(undefined, { role: "fleet_manager" });
  db.update(assignments).set({ ends_on: "2026-08-31" }).where(eq(assignments.vehicle_id, first.id)).run();

  const data = (await client.get("/api/dashboard")).body;

  expect(plates(data.vehicles_without_driver)).toEqual(["ABC-1001", "ABC-1002", "ABC-1003"]);
});

test("the dashboard requires a session", async ({ client }) => {
  const res = await client.get("/api/dashboard");

  expect(res.status).toBe(401);
  expect(res.body).toEqual({ detail: "Sesión no válida o expirada" });
});

// 02:30 UTC del 1 de marzo son las 21:30 del 28 de febrero en Ecuador.
const EVENING_IN_ECUADOR = "2026-03-01T02:30:00Z";

test("days left count from Ecuador's date (plan §8.6)", async ({ db, client, login }) => {
  atUtc(EVENING_IN_ECUADOR);
  const [active] = makeFleet(db) as [Vehicle];
  login(undefined, { role: "fleet_manager" });
  // Vence el 1 de marzo: mañana en Ecuador.
  addPlan(db, active, "oil", null, 1, "2026-02-01", 0);

  const [item, ...rest] = (await client.get("/api/dashboard")).body.maintenance.items;

  expect(rest).toEqual([]);
  expect([item.next_due_on, item.days_left, item.status]).toEqual(["2026-03-01", 1, "due_soon"]);
});

test("a plan due today in Ecuador is due soon (plan §8.6)", async ({ db, client, login }) => {
  atUtc(EVENING_IN_ECUADOR);
  const [active] = makeFleet(db) as [Vehicle];
  login(undefined, { role: "fleet_manager" });
  // Vence el 28 de febrero: hoy en Ecuador.
  addPlan(db, active, "oil", null, 1, "2026-01-28", 0);

  const maintenance = (await client.get("/api/dashboard")).body.maintenance;

  expect([maintenance.overdue, maintenance.due_soon]).toEqual([0, 1]);
  const [item] = maintenance.items;
  expect([item.next_due_on, item.days_left, item.status]).toEqual(["2026-02-28", 0, "due_soon"]);
});

// ---------------------------------------------------------------------------
// Nuevos de la fase 4

test("at 20:00 in Ecuador a plan due tomorrow has one day left (plan §8.6)", async ({ db, client, login }) => {
  // Las 20:00 del 2 de diciembre en Ecuador: en UTC ya es el 3.
  atEcuador("2026-12-02T20:00");
  const [active] = makeFleet(db) as [Vehicle];
  login(undefined, { role: "mechanic" });
  // Vence el 3 de diciembre: mañana en Ecuador.
  addPlan(db, active, "oil", null, 1, "2026-11-03", 0);

  const [item] = (await client.get("/api/dashboard")).body.maintenance.items;

  expect([item.next_due_on, item.days_left, item.status]).toEqual(["2026-12-03", 1, "due_soon"]);
});

// ---------------------------------------------------------------------------
// «Hoy»

describe("hoy", () => {
  test("counts the fleet by derived state and what is available", async ({ db, client, login, onDuty }) => {
    makeFleet(db);
    makeVehicle(db, { plate: "OUT-0001", status: "out_of_service" });
    const { vehicle } = onDuty({ plate: "RUN-0001", cedula: "0102030405" });
    await depart(client, vehicle.id);
    login(undefined, { role: "fleet_manager" });

    const data = (await client.get("/api/dashboard")).body;

    // makeFleet: dos activos (uno con conductor), uno en taller, uno dado de baja.
    expect(data.fleet).toEqual({
      total: 5,
      by_state: { stopped: 1, in_shop: 1, on_route: 1, operational: 2 },
      available: 3,
    });
    expect(data.on_route).toEqual([
      expect.objectContaining({ vehicle: expect.objectContaining({ plate: "RUN-0001" }), state: "on_route" }),
    ]);
  });

  test("overdue services: count, vehicles, top kinds and the most late", async ({ db, client, login }) => {
    atUtc(NOON);
    const fleet = makeFleet(db);
    makePlans(db, fleet);
    login(undefined, { role: "fleet_manager" });

    const data = (await client.get("/api/dashboard")).body;

    // Vencidos: tires (other), alignment y general (active). El del dado de baja no cuenta.
    expect(data.overdue).toEqual({
      plans: 3,
      vehicles: 2,
      top_kinds: [
        { label: "Alineación y balanceo", count: 1 },
        { label: "Llantas", count: 1 },
        { label: "Revisión general", count: 1 },
      ],
    });
    expect(data.most_overdue.total).toBe(3);
    expect(data.most_overdue.items.map((i: { service: { kind: string } }) => i.service.kind)).toEqual([
      "general",
      "tires",
      "alignment",
    ]);
  });

  test("open orders: average age and the ones without a mechanic", async ({ db, client, login }) => {
    atUtc(NOON);
    const [vehicle] = makeFleet(db) as [Vehicle];
    const opened = (days: number) => new Date(new Date(NOON).getTime() - days * 86_400_000);
    db.insert(work_orders)
      .values([
        { number: 1, vehicle_id: vehicle.id, description: "A", opened_at: opened(2) },
        { number: 2, vehicle_id: vehicle.id, description: "B", opened_at: opened(4), status: "in_progress" },
        { number: 3, vehicle_id: vehicle.id, description: "C", status: "completed" },
      ])
      .run();
    login(undefined, { role: "fleet_manager" });

    const data = (await client.get("/api/dashboard")).body;

    expect(data.orders).toEqual({
      open: 2,
      average_days: 3,
      unassigned: [
        { id: expect.any(Number), code: "OT-0001" },
        { id: expect.any(Number), code: "OT-0002" },
      ],
    });
    expect(data.in_shop).toEqual([
      expect.objectContaining({ vehicle: expect.objectContaining({ plate: "ABC-1001" }), days: 4 }),
      expect.objectContaining({ vehicle: expect.objectContaining({ plate: "ABC-1003" }) }),
    ]);
  });

  test("licences expired or due within 30 days, with their vehicle", async ({ db, client, login }) => {
    atUtc(NOON);
    makeFleet(db); // Marco Pesántez, vence en 2030, maneja ABC-1001.
    const expired = makeDriver(db, { first_name: "Kléber", last_name: "Uyaguari", cedula: "0102030405", license_expires_on: "2026-06-01" });
    makeDriver(db, { first_name: "Ana", last_name: "Soto", cedula: "0104567891", license_expires_on: "2026-07-10" });
    makeDriver(db, { first_name: "Luis", last_name: "Mora", cedula: "0105678909", license_expires_on: "2026-08-01" });
    login(undefined, { role: "fleet_manager" });

    const data = (await client.get("/api/dashboard")).body;

    expect(data.to_decide.licenses.map((l: { name: string; days_left: number }) => [l.name, l.days_left])).toEqual([
      ["Kléber Uyaguari", -14],
      ["Ana Soto", 25],
    ]);
    expect(data.to_decide.licenses[0]).toMatchObject({ driver_id: expired.id, vehicle: null });
  });

  test("spend of the last complete month against the one before", async ({ db, client, login }) => {
    atUtc("2026-12-03T17:00:00Z");
    const [vehicle] = makeFleet(db) as [Vehicle];
    db.insert(maintenance_records)
      .values([
        { vehicle_id: vehicle.id, kind: "oil", performed_on: "2026-11-30", odometer_km: 1, shop: "X", cost_cents: 10_000 },
        { vehicle_id: vehicle.id, kind: "oil", performed_on: "2026-10-01", odometer_km: 1, shop: "X", cost_cents: 5_000 },
        { vehicle_id: vehicle.id, kind: "oil", performed_on: "2026-12-01", odometer_km: 1, shop: "X", cost_cents: 99_900 },
      ])
      .run();
    // Completada el 30/11 a las 23:00 de Ecuador (01/12 en UTC): es de noviembre.
    db.insert(work_orders)
      .values({
        number: 1,
        vehicle_id: vehicle.id,
        description: "Reparación",
        status: "completed",
        labor_cents: 2_000,
        parts_cents: 500,
        completed_at: new Date("2026-12-01T04:00:00Z"),
      })
      .run();
    login(undefined, { role: "fleet_manager" });

    const data = (await client.get("/api/dashboard")).body;

    expect(data.spend).toEqual({ month: "2026-11", usd: "125.00", previous_month: "2026-10", previous_usd: "50.00" });
  });

  test("pending mechanical incidents go first by severity; road ones are not to decide", async ({ db, client, login }) => {
    const [a, b, c] = makeFleet(db) as [Vehicle, Vehicle, Vehicle];
    const incident = (vehicle: Vehicle, fields: Partial<typeof trip_events.$inferInsert>) =>
      db
        .insert(trip_events)
        .values({ vehicle_id: vehicle.id, kind: "incident", status: "pending", source: "driver", ...fields })
        .run();
    incident(a, { incident_kind: "electrical", severity: "can_continue", detail: "Stop" });
    incident(b, { incident_kind: "overheating", severity: "must_stop", detail: "Frenos" });
    incident(c, { incident_kind: "road_blocked", severity: "can_continue", detail: "Derrumbe" });
    login(undefined, { role: "fleet_manager" });

    const data = (await client.get("/api/dashboard")).body;

    expect(data.to_decide.incidents.map((i: { detail: string }) => i.detail)).toEqual(["Frenos", "Stop"]);
    expect(data.to_decide.incidents[0]).toMatchObject({ code: expect.stringMatching(/^INC-/), vehicle: { plate: "ABC-1002" } });
  });

  test("every pending mechanical incident is to decide, not only the vehicle's worst", async ({ db, client, login }) => {
    const [a, b] = makeFleet(db) as [Vehicle, Vehicle];
    const incident = (vehicle: Vehicle, fields: Partial<typeof trip_events.$inferInsert>) =>
      db
        .insert(trip_events)
        .values({ vehicle_id: vehicle.id, kind: "incident", status: "pending", source: "driver", ...fields })
        .run();
    incident(a, { incident_kind: "tire", severity: "can_continue", detail: "Llanta", occurred_at: new Date("2026-12-01T10:00:00Z") });
    incident(a, { incident_kind: "road_blocked", severity: "out_of_service", detail: "Derrumbe", occurred_at: new Date("2026-12-02T10:00:00Z") });
    incident(b, { incident_kind: "electrical", severity: "must_stop", detail: "Luces" });
    incident(b, { incident_kind: "overheating", severity: "must_stop", detail: "Motor" });
    login(undefined, { role: "fleet_manager" });

    const data = (await client.get("/api/dashboard")).body;
    const counts = (await client.get("/api/dashboard/counts")).body;

    expect(data.to_decide.incidents.map((i: { detail: string }) => i.detail).sort()).toEqual(["Llanta", "Luces", "Motor"]);
    expect(counts.pending_incidents).toBe(3);
  });

  test("the nav counts", async ({ db, client, login, onDuty }) => {
    const [vehicle] = makeFleet(db) as [Vehicle];
    const mechanic = login("taller@rumbo.ec", { role: "mechanic" });
    db.insert(work_orders)
      .values([
        { number: 1, vehicle_id: vehicle.id, description: "Mía", assignee_id: mechanic.id },
        { number: 2, vehicle_id: vehicle.id, description: "Otra" },
      ])
      .run();
    db.insert(trip_events)
      .values({ vehicle_id: vehicle.id, kind: "incident", status: "pending", incident_kind: "tire", severity: "must_stop" })
      .run();
    makeDriver(db, { cedula: "0102030405", license_expires_on: "2020-01-01" });
    const { vehicle: driving } = onDuty({ plate: "RUN-0001", cedula: "0104567891" });
    await depart(client, driving.id);

    expect((await client.get("/api/dashboard/counts")).body).toEqual({
      open_orders: 1,
      pending_incidents: 1,
      live_trips: 1,
      license_problems: 1,
    });
  });
});
