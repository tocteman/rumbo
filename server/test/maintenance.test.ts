import { eq } from "drizzle-orm";
import { describe, expect } from "vitest";
import type { Db } from "../src/db/index.ts";
import {
  maintenance_plans,
  maintenance_records,
  odometer_readings,
  vehicles,
  work_orders,
} from "../src/db/schema.ts";
import {
  addMonths,
  byUrgency,
  computeStatus,
  type MaintenanceStatus,
  urgency,
} from "../src/services/maintenance.ts";
import { atUtc, createPlan, makeVehicle, test, type NewVehicle, type TestResponse } from "./helpers.ts";

// Los de test_maintenance.py, más los nuevos de la fase 4. Los que en Python estaban
// marcados xfail (plan §8.1, §8.6, §8.10, §8.15 y §8.20) aquí pasan.

// Mediodía en Ecuador (17:00 UTC): la fecha de UTC y la de Ecuador coinciden.
const NOON = "2026-06-15T17:00:00Z";
const TODAY = "2026-06-15";

// 21:30 del 28 de febrero en Ecuador, que en UTC ya es 1 de marzo (plan §8.6).
const NIGHT = "2026-03-01T02:30:00Z";

const PLAN_KEYS = [
  "id",
  "vehicle_id",
  "kind",
  "interval_km",
  "interval_months",
  "last_done_on",
  "last_done_km",
  "created_at",
  "kind_label",
];
const STATUS_KEYS = ["next_due_on", "next_due_km", "days_left", "km_left", "status"];
const FLEET_KEYS = [...PLAN_KEYS.slice(0, 8), "plate", "make", "model", "odometer_km", "kind_label", ...STATUS_KEYS];
const RECORD_KEYS = [
  "id",
  "plan_id",
  "vehicle_id",
  "kind",
  "performed_on",
  "odometer_km",
  "shop",
  "cost_usd",
  "notes",
  "created_at",
  "kind_label",
];

/** El vehículo de los tests de Python: ABC-1234, Hino Dutro 300, a 80000 km. */
function makeTruck(db: Db, fields: Partial<NewVehicle> = {}) {
  return makeVehicle(db, {
    plate: "ABC-1234",
    make: "Hino",
    model: "Dutro 300",
    year: 2020,
    type: "light_truck",
    base: "Cuenca",
    odometer_km: 80000,
    status: "active",
    ...fields,
  });
}

function getPlan(db: Db, planId: number) {
  return db.select().from(maintenance_plans).where(eq(maintenance_plans.id, planId)).get();
}

function getVehicle(db: Db, vehicleId: number) {
  return db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).get();
}

function recordBody(planId: unknown, changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    plan_id: planId,
    performed_on: "2026-06-01",
    odometer_km: "81000",
    shop: "Taller Andrade",
    cost_usd: "85",
    notes: "Sin novedad",
    ...changes,
  };
}

function ids(items: { id: number }[]): number[] {
  return items.map((item) => item.id);
}

function assertUtc(value: string): void {
  expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
}

function expectDetail(res: TestResponse, status: number, detail: string): void {
  expect({ status: res.status, body: res.body }).toEqual({ status, body: { detail } });
}

// ---------------------------------------------------------------------------
// GET /kinds

test("kinds are listed in order", async ({ client, login }) => {
  login();

  const res = await client.get("/api/maintenance/kinds");

  expect(res.status).toBe(200);
  expect(res.body).toEqual([
    { value: "oil", label: "Cambio de aceite y filtros" },
    { value: "brakes", label: "Frenos" },
    { value: "clutch", label: "Embrague" },
    { value: "tires", label: "Llantas" },
    { value: "alignment", label: "Alineación y balanceo" },
    { value: "general", label: "Revisión general" },
  ]);
});

// ---------------------------------------------------------------------------
// computeStatus

test("plan far from due is ok", () => {
  const plan = { interval_months: 6, interval_km: 10000, last_done_on: "2026-01-10", last_done_km: 100000 };

  const result = computeStatus(plan, 102000, "2026-02-18");

  expect(result.status).toBe("ok");
  expect(result.next_due_on).toBe("2026-07-10");
  expect(result.next_due_km).toBe(110000);
});

function monthsPlan(months = 1, lastDoneOn = "2026-01-10") {
  return { interval_months: months, interval_km: null, last_done_on: lastDoneOn, last_done_km: 0 };
}

function kmPlan(km = 5000, lastDoneKm = 100000) {
  return { interval_months: null, interval_km: km, last_done_on: "2026-01-10", last_done_km: lastDoneKm };
}

test("plan past its date is overdue", () => {
  const result = computeStatus(monthsPlan(), 0, "2026-02-11");

  expect(result.next_due_on).toBe("2026-02-10");
  expect(result.days_left).toBe(-1);
  expect(result.status).toBe("overdue");
});

test("plan past its km is overdue", () => {
  const result = computeStatus(kmPlan(), 105001, "2026-02-01");

  expect(result.next_due_km).toBe(105000);
  expect(result.km_left).toBe(-1);
  expect(result.status).toBe("overdue");
});

test.for([
  ["2026-01-26", 15, "due_soon"],
  ["2026-01-25", 16, "ok"],
  ["2026-02-10", 0, "due_soon"],
] as const)("due soon threshold by days: %s", ([today, daysLeft, status]) => {
  const result = computeStatus(monthsPlan(), 0, today);

  expect(result.days_left).toBe(daysLeft);
  expect(result.status).toBe(status);
});

test.for([
  [104000, 1000, "due_soon"],
  [103999, 1001, "ok"],
  [105000, 0, "due_soon"],
] as const)("due soon threshold by km: %i", ([currentKm, kmLeft, status]) => {
  const result = computeStatus(kmPlan(), currentKm, "2026-01-11");

  expect(result.km_left).toBe(kmLeft);
  expect(result.status).toBe(status);
});

test("km only plan has no date fields", () => {
  expect(computeStatus(kmPlan(), 100000, "2026-01-11")).toEqual({
    next_due_on: null,
    next_due_km: 105000,
    days_left: null,
    km_left: 5000,
    status: "ok",
  });
});

test("months only plan has no km fields", () => {
  expect(computeStatus(monthsPlan(6), 999999, "2026-01-11")).toEqual({
    next_due_on: "2026-07-10",
    next_due_km: null,
    days_left: 180,
    km_left: null,
    status: "ok",
  });
});

test.for([
  // Vencido por km, al día por fecha.
  [106000, "2026-01-11"],
  // Vencido por fecha, al día por km.
  [100000, "2026-08-01"],
] as const)("plan is overdue when either limit is passed: %i on %s", ([currentKm, today]) => {
  const plan = { interval_months: 6, interval_km: 5000, last_done_on: "2026-01-10", last_done_km: 100000 };

  expect(computeStatus(plan, currentKm, today).status).toBe("overdue");
});

// ---------------------------------------------------------------------------
// addMonths

test.each([
  ["2026-01-31", 1, "2026-02-28"],
  ["2028-01-31", 1, "2028-02-29"],
  ["2028-02-29", 12, "2029-02-28"],
  ["2026-11-15", 3, "2027-02-15"],
  ["2026-12-31", 1, "2027-01-31"],
])("add months clips to the end of the month: %s + %i", (start, months, expected) => {
  expect(addMonths(start, months)).toBe(expected);
});

// El seed cuenta meses hacia atrás.
test.each([
  ["2026-03-31", -1, "2026-02-28"],
  ["2026-01-15", -1, "2025-12-15"],
  ["2026-03-31", -4, "2025-11-30"],
  ["2026-12-02", -24, "2024-12-02"],
])("add months goes back across years: %s %i", (start, months, expected) => {
  expect(addMonths(start, months)).toBe(expected);
});

// ---------------------------------------------------------------------------
// urgency

type UrgencyCase = { name: string; status: MaintenanceStatus; days_left: number | null; km_left: number | null };

test("urgency orders by status then days then km", () => {
  const plans: UrgencyCase[] = [
    { name: "ok_km", status: "ok", days_left: null, km_left: 3000 },
    { name: "ok_days", status: "ok", days_left: 100, km_left: null },
    { name: "soon_km", status: "due_soon", days_left: null, km_left: 500 },
    { name: "soon_days", status: "due_soon", days_left: 10, km_left: null },
    { name: "late_km", status: "overdue", days_left: null, km_left: -10 },
    { name: "late_days", status: "overdue", days_left: -3, km_left: null },
    { name: "late_both", status: "overdue", days_left: -3, km_left: -50 },
  ];

  const ordered = [...plans].sort(byUrgency).map((p) => p.name);

  expect(ordered).toEqual(["late_both", "late_days", "late_km", "soon_days", "soon_km", "ok_days", "ok_km"]);
});

// En Python, solo un days_left nulo cuenta como 99999 (`if days == None`): uno de 0
// vence hoy y va antes que uno de 5.
test("urgency keeps a days left of zero as zero", () => {
  const today: UrgencyCase = { name: "today", status: "due_soon", days_left: 0, km_left: null };
  const later: UrgencyCase = { name: "later", status: "due_soon", days_left: 5, km_left: null };

  expect(urgency(today)).toEqual([1, 0, 9999999]);
  expect([later, today].sort(byUrgency).map((p) => p.name)).toEqual(["today", "later"]);
});

// ---------------------------------------------------------------------------
// GET /vehicles/{id}/plans

test("vehicle plans include status and are ordered by id", async ({ db, client, login }) => {
  atUtc(NOON);
  login();
  const vehicle = makeTruck(db);
  const brakes = createPlan(db, vehicle.id, {
    kind: "brakes",
    interval_km: null,
    interval_months: 6,
    last_done_on: "2026-01-01",
  });
  const oil = createPlan(db, vehicle.id, { kind: "oil", interval_km: 5000, last_done_km: 79500 });

  const res = await client.get(`/api/maintenance/vehicles/${vehicle.id}/plans`);

  expect(res.status).toBe(200);
  expect(ids(res.body)).toEqual([brakes.id, oil.id]);
  for (const plan of res.body) expect(Object.keys(plan)).toEqual([...PLAN_KEYS, ...STATUS_KEYS]);
  const [brakesOut, oilOut] = res.body;
  expect(brakesOut).toMatchObject({
    vehicle_id: vehicle.id,
    kind: "brakes",
    kind_label: "Frenos",
    interval_km: null,
    interval_months: 6,
    last_done_on: "2026-01-01",
    last_done_km: 80000,
    next_due_on: "2026-07-01",
    days_left: 16,
    next_due_km: null,
    km_left: null,
    status: "ok",
  });
  assertUtc(brakesOut.created_at);
  expect(oilOut).toMatchObject({ next_due_on: null, days_left: null, next_due_km: 84500, km_left: 4500 });
});

test("vehicle plans include retired vehicles", async ({ db, client, login }) => {
  login();
  const retired = makeTruck(db, { status: "retired" });
  const plan = createPlan(db, retired.id);

  const res = await client.get(`/api/maintenance/vehicles/${retired.id}/plans`);

  expect(res.status).toBe(200);
  expect(ids(res.body)).toEqual([plan.id]);
});

test("vehicle plans of unknown vehicle", async ({ client, login }) => {
  login();

  expectDetail(await client.get("/api/maintenance/vehicles/999/plans"), 404, "Vehículo no encontrado");
});

test("vehicle id must be an integer", async ({ client, login }) => {
  login();

  const res = await client.get("/api/maintenance/vehicles/abc/plans");

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toMatchObject({ loc: ["path", "vehicle_id"], msg: "vehicle_id debe ser un número entero" });
});

// ---------------------------------------------------------------------------
// GET /plans

test("fleet plans page shape", async ({ db, client, login }) => {
  atUtc(NOON);
  login();
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id);

  const res = await client.get("/api/maintenance/plans");

  expect(res.status).toBe(200);
  expect(Object.keys(res.body).sort()).toEqual(["items", "page", "page_size", "total"]);
  expect(res.body).toMatchObject({ total: 1, page: 1, page_size: 10 });
  const [item] = res.body.items;
  expect(Object.keys(item)).toEqual(FLEET_KEYS);
  expect(item).toMatchObject({
    id: plan.id,
    vehicle_id: vehicle.id,
    plate: "ABC-1234",
    make: "Hino",
    model: "Dutro 300",
    odometer_km: 80000,
    kind_label: "Cambio de aceite y filtros",
    next_due_km: 85000,
    km_left: 5000,
    status: "ok",
  });
  assertUtc(item.created_at);
});

test("fleet plans are ordered by urgency", async ({ db, client, login }) => {
  atUtc(NOON);
  login();
  const { id } = makeTruck(db);
  const okKm = createPlan(db, id, { kind: "oil", interval_km: 10000, last_done_km: 80000 });
  const okMonths = createPlan(db, id, {
    kind: "general",
    interval_km: null,
    interval_months: 12,
    last_done_on: "2026-01-01",
  });
  const soon = createPlan(db, id, { kind: "tires", interval_km: 1000, last_done_km: 79500 });
  const lateKm = createPlan(db, id, { kind: "clutch", interval_km: 5000, last_done_km: 70000 });
  const lateDate = createPlan(db, id, {
    kind: "brakes",
    interval_km: null,
    interval_months: 1,
    last_done_on: "2026-04-01",
  });

  const items = (await client.get("/api/maintenance/plans")).body.items;

  expect(ids(items)).toEqual([lateDate.id, lateKm.id, soon.id, okMonths.id, okKm.id]);
  expect(items.map((p: { status: string }) => p.status)).toEqual(["overdue", "overdue", "due_soon", "ok", "ok"]);
});

// Un plan que vence hoy va antes que uno que vence en cinco días (ver urgency).
test("fleet plans due today come before plans due later", async ({ db, client, login }) => {
  atUtc(NOON);
  login();
  const { id } = makeTruck(db);
  const later = createPlan(db, id, { kind: "oil", interval_km: null, interval_months: 1, last_done_on: "2026-05-20" });
  const today = createPlan(db, id, { kind: "tires", interval_km: null, interval_months: 1, last_done_on: "2026-05-15" });

  const items = (await client.get("/api/maintenance/plans")).body.items;

  expect(items.map((p: { days_left: number }) => p.days_left)).toEqual([0, 5]);
  expect(ids(items)).toEqual([today.id, later.id]);
});

test.for(["abc", "ABC-1234", "c-12", "234"])(
  "fleet plans search plate partially ignoring case: %s",
  async (q, { db, client, login }) => {
    login();
    const wanted = makeTruck(db, { plate: "ABC-1234" });
    const other = makeTruck(db, { plate: "XYZ-9876" });
    const plan = createPlan(db, wanted.id);
    createPlan(db, other.id);

    const body = (await client.get("/api/maintenance/plans", { query: { q } })).body;

    expect(ids(body.items)).toEqual([plan.id]);
    expect(body.total).toBe(1);
  },
);

test("fleet plans filter by status", async ({ db, client, login }) => {
  atUtc(NOON);
  login();
  const { id } = makeTruck(db);
  const late = createPlan(db, id, { kind: "oil", interval_km: 5000, last_done_km: 70000 });
  createPlan(db, id, { kind: "tires", interval_km: 10000, last_done_km: 80000 });

  const body = (await client.get("/api/maintenance/plans", { query: { status: "overdue" } })).body;

  expect(ids(body.items)).toEqual([late.id]);
  expect(body.total).toBe(1);
});

test("fleet plans unknown status gives an empty page", async ({ db, client, login }) => {
  login();
  createPlan(db, makeTruck(db).id);

  const res = await client.get("/api/maintenance/plans", { query: { status: "whatever" } });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ items: [], total: 0, page: 1, page_size: 10 });
});

test("fleet plans paginate after filtering", async ({ db, client, login }) => {
  atUtc(NOON);
  login();
  const { id } = makeTruck(db);
  // Tres vencidos por km, de más a menos urgente, y dos al día.
  const late = [
    createPlan(db, id, { kind: "oil", interval_km: 1000, last_done_km: 70000 }).id,
    createPlan(db, id, { kind: "brakes", interval_km: 2000, last_done_km: 70000 }).id,
    createPlan(db, id, { kind: "clutch", interval_km: 3000, last_done_km: 70000 }).id,
  ];
  createPlan(db, id, { kind: "tires", interval_km: 10000, last_done_km: 80000 });
  createPlan(db, id, { kind: "general", interval_km: 20000, last_done_km: 80000 });

  const first = (await client.get("/api/maintenance/plans", { query: { status: "overdue", page_size: 2 } })).body;
  const second = (await client.get("/api/maintenance/plans", { query: { status: "overdue", page_size: 2, page: 2 } }))
    .body;

  expect(ids(first.items)).toEqual(late.slice(0, 2));
  expect(ids(second.items)).toEqual(late.slice(2));
  expect([first.total, second.total]).toEqual([3, 3]);
  expect(second.page).toBe(2);
  expect(second.page_size).toBe(2);
});

test("fleet plans page out of range", async ({ db, client, login }) => {
  login();
  const { id } = makeTruck(db);
  createPlan(db, id);
  createPlan(db, id, { kind: "tires" });

  const body = (await client.get("/api/maintenance/plans", { query: { page: 5 } })).body;

  expect(body).toEqual({ items: [], total: 2, page: 5, page_size: 10 });
});

test("fleet plans exclude retired vehicles", async ({ db, client, login }) => {
  login();
  const active = makeTruck(db, { plate: "ABC-1234" });
  const retired = makeTruck(db, { plate: "XYZ-9876", status: "retired" });
  const plan = createPlan(db, active.id);
  createPlan(db, retired.id);

  const body = (await client.get("/api/maintenance/plans")).body;

  expect(ids(body.items)).toEqual([plan.id]);
  expect(body.total).toBe(1);
});

test.for([
  [{ page: 0 }, "page"],
  [{ page: "abc" }, "page"],
  [{ page_size: 0 }, "page_size"],
  [{ page_size: 101 }, "page_size"],
] as const)("fleet plans validate pagination: %o", async ([query, field], { client, login }) => {
  login();

  const res = await client.get("/api/maintenance/plans", { query });

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(["query", field]);
});

// Plan §8.1: en Python, q se pegaba dentro del SQL.
test("fleet search cannot inject sql", async ({ db, client, login }) => {
  login();
  createPlan(db, makeTruck(db, { plate: "ABC-1234" }).id);
  createPlan(db, makeTruck(db, { plate: "XYZ-9876" }).id);

  const res = await client.get("/api/maintenance/plans", { query: { q: "' OR 1=1 --" } });

  expect(res.status).toBe(200);
  expect(res.body.items).toEqual([]);
});

test("fleet search accepts a quote", async ({ db, client, login }) => {
  login();
  createPlan(db, makeTruck(db).id);

  const res = await client.get("/api/maintenance/plans", { query: { q: "a'b" } });

  expect(res.status).toBe(200);
  expect(res.body.items).toEqual([]);
});

// Plan §8.14: los comodines de LIKE se buscan tal cual.
test.for(["%", "_"])("fleet search treats wildcards as text: %s", async (q, { db, client, login }) => {
  login();
  createPlan(db, makeTruck(db).id);

  expect((await client.get("/api/maintenance/plans", { query: { q } })).body.total).toBe(0);
});

// ---------------------------------------------------------------------------
// POST /vehicles/{id}/plans

test("create plan", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, {
    kind: "oil",
    interval_km: 5000,
    interval_months: 6,
    last_done_on: "2026-05-01",
    last_done_km: 78000,
  });

  expect(res.status).toBe(201);
  expect(Object.keys(res.body)).toEqual(PLAN_KEYS);
  expect(res.body).toMatchObject({
    vehicle_id: vehicle.id,
    kind: "oil",
    kind_label: "Cambio de aceite y filtros",
    interval_km: 5000,
    interval_months: 6,
    last_done_on: "2026-05-01",
    last_done_km: 78000,
  });
  assertUtc(res.body.created_at);
  expect(getPlan(db, res.body.id)?.kind).toBe("oil");
});

test("create plan defaults to today and the vehicle km", async ({ db, client, login }) => {
  atUtc(NOON);
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, {
    kind: "brakes",
    interval_km: "",
    interval_months: "6",
    last_done_on: "",
    last_done_km: "",
  });

  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({
    interval_km: null,
    interval_months: 6,
    last_done_on: TODAY,
    last_done_km: 80000,
  });
});

test("create plan without optional fields", async ({ db, client, login }) => {
  atUtc(NOON);
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, { kind: "oil", interval_km: 5000 });

  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ interval_months: null, last_done_on: TODAY, last_done_km: 80000 });
});

test("create plan reads numbers written as text", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, {
    kind: "oil",
    interval_km: "5000",
    interval_months: " 3 ",
    last_done_on: "2026-2-3",
    last_done_km: "77000",
  });

  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({
    interval_km: 5000,
    interval_months: 3,
    last_done_on: "2026-02-03",
    last_done_km: 77000,
  });
});

test("create plan allows repeated kinds and negative km", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const url = `/api/maintenance/vehicles/${makeTruck(db).id}/plans`;

  const first = await client.post(url, { kind: "oil", interval_km: 5000 });
  const second = await client.post(url, { kind: "oil", interval_km: 5000, last_done_km: -5 });

  expect([first.status, second.status]).toEqual([201, 201]);
  expect(second.body.last_done_km).toBe(-5);
  expect((await client.get(url)).body.map((p: { kind: string }) => p.kind)).toEqual(["oil", "oil"]);
});

test.for([
  [{ interval_km: 5000 }, "Tipo de mantenimiento inválido"],
  [{ kind: "wash", interval_km: 5000 }, "Tipo de mantenimiento inválido"],
  // El tipo se mira antes que los intervalos.
  [{ kind: "wash", interval_km: "abc" }, "Tipo de mantenimiento inválido"],
  [{ kind: "oil", interval_km: "abc" }, "El intervalo en km debe ser un número"],
  [{ kind: "oil", interval_km: "5.5" }, "El intervalo en km debe ser un número"],
  // El km se mira antes que los meses.
  [{ kind: "oil", interval_km: "abc", interval_months: "abc" }, "El intervalo en km debe ser un número"],
  [{ kind: "oil", interval_km: 0 }, "El intervalo en km debe ser mayor que cero"],
  [{ kind: "oil", interval_km: "-5" }, "El intervalo en km debe ser mayor que cero"],
  [{ kind: "oil", interval_months: "abc" }, "El intervalo en meses debe ser un número"],
  [{ kind: "oil", interval_months: 0 }, "El intervalo en meses debe ser mayor que cero"],
  [{ kind: "oil", interval_km: 5000, interval_months: -1 }, "El intervalo en meses debe ser mayor que cero"],
  [{ kind: "oil" }, "El plan necesita un intervalo en km, en meses o ambos"],
  [{ kind: "oil", interval_km: "", interval_months: null }, "El plan necesita un intervalo en km, en meses o ambos"],
  // Los intervalos se miran antes que la fecha.
  [{ kind: "oil", last_done_on: "2026-13-01" }, "El plan necesita un intervalo en km, en meses o ambos"],
  [{ kind: "oil", interval_km: 5000, last_done_on: "2026-13-01" }, "Fecha inválida: 2026-13-01"],
  [{ kind: "oil", interval_km: 5000, last_done_on: "2026-02-30" }, "Fecha inválida: 2026-02-30"],
  [{ kind: "oil", interval_km: 5000, last_done_on: "01/02/2026" }, "Fecha inválida: 01/02/2026"],
  // La fecha se mira antes que el kilometraje.
  [{ kind: "oil", interval_km: 5000, last_done_on: "x", last_done_km: "abc" }, "Fecha inválida: x"],
  [{ kind: "oil", interval_km: 5000, last_done_km: "abc" }, "El kilometraje debe ser un número"],
  [{ kind: "oil", interval_km: 5000, last_done_km: "1.5" }, "El kilometraje debe ser un número"],
] as const)("create plan messages: %o", async ([body, message], { db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, body);

  expectDetail(res, 422, message);
});

test("create plan for unknown vehicle", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  // El vehículo se busca antes de validar los campos del cuerpo.
  const res = await client.post("/api/maintenance/vehicles/999/plans", { kind: "wash" });

  expectDetail(res, 404, "Vehículo no encontrado");
});

// Plan §8.10: Python guardaba 5 y 1.
test.for([5.7, true])("intervals must be whole numbers: %s", async (value, { db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, { kind: "oil", interval_km: value });

  expectDetail(res, 422, "El intervalo en km debe ser un número");
});

test.for(["5", " 5 "])("intervals accept whole numbers written as text: %j", async (value, { db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, { kind: "oil", interval_km: value });

  expect(res.status).toBe(201);
  expect(res.body.interval_km).toBe(5);
});

// Plan §8.10: en Python, un kind que es una lista daba 500.
test("kind must be text", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, { kind: ["oil"], interval_km: 5000 });

  expectDetail(res, 422, "Tipo de mantenimiento inválido");
});

// ---------------------------------------------------------------------------
// POST /vehicles/{id}/plans/defaults

const EXPECTED_DEFAULTS = {
  heavy_truck: [
    ["oil", 10000, 4],
    ["brakes", 20000, 6],
    ["clutch", 60000, null],
    ["tires", 60000, null],
    ["alignment", 15000, 6],
    ["general", 30000, 12],
  ],
  light_truck: [
    ["oil", 7000, 4],
    ["brakes", 20000, 6],
    ["clutch", 50000, null],
    ["tires", 50000, null],
    ["alignment", 10000, 6],
    ["general", 20000, 12],
  ],
  van: [
    ["oil", 8000, 6],
    ["brakes", 25000, 12],
    ["tires", 45000, null],
    ["alignment", 10000, 6],
    ["general", 20000, 12],
  ],
  pickup: [
    ["oil", 5000, 6],
    ["brakes", 25000, 12],
    ["tires", 45000, null],
    ["alignment", 10000, 6],
    ["general", 20000, 12],
  ],
} as const;

type PlanOut = {
  id: number;
  kind: string;
  interval_km: number | null;
  interval_months: number | null;
  last_done_on: string;
  last_done_km: number;
};

test.for(Object.keys(EXPECTED_DEFAULTS) as (keyof typeof EXPECTED_DEFAULTS)[])(
  "default plans by vehicle type: %s",
  async (type, { db, client, login }) => {
    atUtc(NOON);
    login(undefined, { role: "fleet_manager" });
    const vehicle = makeTruck(db, { type, odometer_km: 123456 });

    const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans/defaults`);

    expect(res.status).toBe(201);
    const plans: PlanOut[] = res.body;
    expect(plans.map((p) => [p.kind, p.interval_km, p.interval_months])).toEqual(EXPECTED_DEFAULTS[type]);
    expect(ids(plans)).toEqual(ids(plans).toSorted((a, b) => a - b));
    for (const plan of plans) expect(Object.keys(plan)).toEqual(PLAN_KEYS);
    expect(new Set(plans.map((p) => p.last_done_on))).toEqual(new Set([TODAY]));
    expect(new Set(plans.map((p) => p.last_done_km))).toEqual(new Set([123456]));
  },
);

test("default plans do not duplicate kinds", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const oil = createPlan(db, vehicle.id, { kind: "oil", interval_km: 1234, last_done_km: 1 });
  const url = `/api/maintenance/vehicles/${vehicle.id}/plans/defaults`;

  const first = await client.post(url);
  const second = await client.post(url);

  expect([first.status, second.status]).toEqual([201, 201]);
  expect(first.body).toEqual(second.body);
  const plans: PlanOut[] = second.body;
  expect(plans.map((p) => p.kind)).toEqual(["oil", "brakes", "clutch", "tires", "alignment", "general"]);
  expect(plans[0]?.id).toBe(oil.id);
  expect(plans[0]?.interval_km).toBe(1234);
});

// La base no limita los tipos de vehículo: uno que no está en DEFAULT_PLANS no
// tiene planes por omisión.
test("default plans for an unknown type create nothing", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db, { type: "bus" as NewVehicle["type"] });

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans/defaults`);

  expect(res.status).toBe(201);
  expect(res.body).toEqual([]);
});

test("default plans work for retired vehicles", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db, { type: "pickup", status: "retired" });

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans/defaults`);

  expect(res.status).toBe(201);
  expect(res.body).toHaveLength(5);
});

test("default plans for unknown vehicle", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  expectDetail(await client.post("/api/maintenance/vehicles/999/plans/defaults"), 404, "Vehículo no encontrado");
});

// ---------------------------------------------------------------------------
// PUT /plans/{id}

const FULL_PLAN: Record<string, unknown> = {
  kind: "brakes",
  interval_km: "20000",
  interval_months: 6,
  last_done_on: "2026-03-04",
  last_done_km: 75000,
};

test("update plan", async ({ db, client, login }) => {
  login(undefined, { role: "admin" });
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id);

  const res = await client.put(`/api/maintenance/plans/${plan.id}`, FULL_PLAN);

  expect(res.status).toBe(200);
  expect(Object.keys(res.body)).toEqual(PLAN_KEYS);
  expect(res.body).toMatchObject({
    id: plan.id,
    vehicle_id: vehicle.id,
    kind: "brakes",
    kind_label: "Frenos",
    interval_km: 20000,
    interval_months: 6,
    last_done_on: "2026-03-04",
    last_done_km: 75000,
  });
  expect(getPlan(db, plan.id)?.kind).toBe("brakes");
});

test("update plan validates like create", async ({ db, client, login }) => {
  login(undefined, { role: "admin" });
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.put(`/api/maintenance/plans/${plan.id}`, {
    kind: "wash",
    interval_km: 5000,
    interval_months: null,
    last_done_on: "2026-03-04",
    last_done_km: 75000,
  });

  expectDetail(res, 422, "Tipo de mantenimiento inválido");
  expect(getPlan(db, plan.id)?.kind).toBe("oil");
});

test("update unknown plan", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  expectDetail(await client.put("/api/maintenance/plans/999", { kind: "wash" }), 404, "Plan no encontrado");
});

// Plan §8.20: en Python, el PUT ponía valores por omisión sin avisar.
test("update plan requires every field", async ({ db, client, login }) => {
  login(undefined, { role: "admin" });
  const plan = createPlan(db, makeTruck(db).id, { last_done_km: 70000 });
  const before = getPlan(db, plan.id);

  const res = await client.put(`/api/maintenance/plans/${plan.id}`, { kind: "oil", interval_months: 3 });

  expectDetail(res, 422, "Falta el campo interval_km");
  expect(getPlan(db, plan.id)).toEqual(before);
});

test.for(["kind", "interval_km", "interval_months", "last_done_on", "last_done_km"])(
  "update plan names the first missing field: %s",
  async (field, { db, client, login }) => {
    login(undefined, { role: "admin" });
    const plan = createPlan(db, makeTruck(db).id);
    const body = { ...FULL_PLAN };
    delete body[field];

    expectDetail(await client.put(`/api/maintenance/plans/${plan.id}`, body), 422, `Falta el campo ${field}`);
  },
);

// Un intervalo puede ir vacío; la fecha y el kilometraje no toman un valor por omisión.
test.for([
  [{ interval_km: "", interval_months: 6 }, null, 6],
  [{ interval_km: 5000, interval_months: null }, 5000, null],
] as const)("update plan accepts one empty interval: %o", async ([changes, km, months], { db, client, login }) => {
  login(undefined, { role: "admin" });
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.put(`/api/maintenance/plans/${plan.id}`, { ...FULL_PLAN, ...changes });

  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ interval_km: km, interval_months: months });
});

test.for([
  [{ interval_km: null, interval_months: "" }, "El plan necesita un intervalo en km, en meses o ambos"],
  [{ last_done_on: "" }, "Falta el campo last_done_on"],
  [{ last_done_on: null }, "Falta el campo last_done_on"],
  [{ last_done_km: "" }, "Falta el campo last_done_km"],
  [{ last_done_km: null }, "Falta el campo last_done_km"],
  [{ last_done_km: "abc" }, "El kilometraje debe ser un número"],
] as const)("update plan rejects empty values: %o", async ([changes, message], { db, client, login }) => {
  login(undefined, { role: "admin" });
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.put(`/api/maintenance/plans/${plan.id}`, { ...FULL_PLAN, ...changes });

  expectDetail(res, 422, message);
});

// ---------------------------------------------------------------------------
// DELETE /plans/{id}

test("delete plan unlinks records and work orders", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id);
  expect((await client.post("/api/maintenance/records", recordBody(plan.id))).status).toBe(201);
  db.insert(work_orders).values({ number: 1, vehicle_id: vehicle.id, plan_id: plan.id, description: "Aceite" }).run();

  const res = await client.delete(`/api/maintenance/plans/${plan.id}`);

  expect(res.status).toBe(204);
  expect(res.text).toBe("");
  expect(
    db
      .select()
      .from(work_orders)
      .all()
      .map((o) => o.plan_id),
  ).toEqual([null]);
  expect(
    db
      .select()
      .from(maintenance_records)
      .all()
      .map((r) => r.plan_id),
  ).toEqual([null]);
  expect((await client.get(`/api/maintenance/vehicles/${vehicle.id}/plans`)).body).toEqual([]);
  const records = (await client.get(`/api/maintenance/vehicles/${vehicle.id}/records`)).body;
  expect(records[0].plan_id).toBeNull();
});

test("delete unknown plan", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  expectDetail(await client.delete("/api/maintenance/plans/999"), 404, "Plan no encontrado");
});

// ---------------------------------------------------------------------------
// Permisos

test.for([
  ["POST", "/api/maintenance/vehicles/{vehicle}/plans", { kind: "oil", interval_km: 1 }],
  ["POST", "/api/maintenance/vehicles/{vehicle}/plans/defaults", undefined],
  ["PUT", "/api/maintenance/plans/{plan}", { kind: "oil", interval_km: 1 }],
  ["DELETE", "/api/maintenance/plans/{plan}", undefined],
] as const)("mechanic cannot change plans: %s %s", async ([method, path, json], { db, client, login }) => {
  login(undefined, { role: "mechanic" });
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id);
  const before = getPlan(db, plan.id);
  const url = path.replace("{vehicle}", String(vehicle.id)).replace("{plan}", String(plan.id));

  const res = await client.request(method, url, { json });

  expectDetail(res, 403, "No tiene permiso para esta acción");
  expect(ids((await client.get(`/api/maintenance/vehicles/${vehicle.id}/plans`)).body)).toEqual([plan.id]);
  expect(getPlan(db, plan.id)).toEqual(before);
});

test.for([
  ["GET", "/api/maintenance/kinds"],
  ["GET", "/api/maintenance/vehicles/1/plans"],
  ["GET", "/api/maintenance/plans"],
  ["POST", "/api/maintenance/vehicles/1/plans"],
  ["POST", "/api/maintenance/vehicles/1/plans/defaults"],
  ["PUT", "/api/maintenance/plans/1"],
  ["DELETE", "/api/maintenance/plans/1"],
  ["GET", "/api/maintenance/vehicles/1/records"],
  ["POST", "/api/maintenance/records"],
] as const)("every route needs a session: %s %s", async ([method, path], { client }) => {
  const json = method === "POST" || method === "PUT" ? {} : undefined;

  expectDetail(await client.request(method, path, { json }), 401, "Sesión no válida o expirada");
});

// ---------------------------------------------------------------------------
// GET /vehicles/{id}/records

test("records are listed newest first", async ({ db, client, login }) => {
  login();
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id, { last_done_on: "2026-01-01" });
  const created: number[] = [];
  for (const performedOn of ["2026-03-01", "2026-05-01", "2026-03-01"]) {
    const res = await client.post("/api/maintenance/records", recordBody(plan.id, { performed_on: performedOn }));
    expect(res.status).toBe(201);
    created.push(res.body.id);
  }
  const [first, second, third] = created;

  const res = await client.get(`/api/maintenance/vehicles/${vehicle.id}/records`);

  expect(res.status).toBe(200);
  expect(res.body.map((r: { id: number; performed_on: string }) => [r.id, r.performed_on])).toEqual([
    [second, "2026-05-01"],
    [third, "2026-03-01"],
    [first, "2026-03-01"],
  ]);
  for (const record of res.body) expect(Object.keys(record)).toEqual(RECORD_KEYS);
});

test("records of unknown vehicle", async ({ client, login }) => {
  login();

  expectDetail(await client.get("/api/maintenance/vehicles/999/records"), 404, "Vehículo no encontrado");
});

// ---------------------------------------------------------------------------
// POST /records

test("create record", async ({ db, client, login }) => {
  login();
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id, { kind: "brakes" });

  const res = await client.post(
    "/api/maintenance/records",
    recordBody(plan.id, { shop: "  Taller Andrade  ", notes: "  Pastillas nuevas  " }),
  );

  expect(res.status).toBe(201);
  expect(Object.keys(res.body)).toEqual(RECORD_KEYS);
  expect(res.body).toMatchObject({
    plan_id: plan.id,
    vehicle_id: vehicle.id,
    kind: "brakes",
    kind_label: "Frenos",
    performed_on: "2026-06-01",
    odometer_km: 81000,
    shop: "Taller Andrade",
    notes: "Pastillas nuevas",
    cost_usd: "85.00",
  });
  assertUtc(res.body.created_at);
  expect((await client.get(`/api/maintenance/vehicles/${vehicle.id}/records`)).body).toEqual([res.body]);
});

// Plan §8.15 y §8.24: el costo sale siempre con dos decimales.
test.for([
  [85, "85.00"],
  ["85", "85.00"],
  ["10.5", "10.50"],
  [10.5, "10.50"],
  ["0", "0.00"],
] as const)("record cost has two decimals: %j", async ([cost, expected], { db, client, login }) => {
  login();
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id);

  const res = await client.post("/api/maintenance/records", recordBody(plan.id, { cost_usd: cost }));

  expect(res.status).toBe(201);
  expect(res.body.cost_usd).toBe(expected);
  expect((await client.get(`/api/maintenance/vehicles/${vehicle.id}/records`)).body[0].cost_usd).toBe(expected);
});

test.for([null, ""])("record without notes: %j", async (notes, { db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.post("/api/maintenance/records", recordBody(plan.id, { notes }));

  expect(res.status).toBe(201);
  expect(res.body.notes).toBe("");
});

test("record without notes key", async ({ db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id);
  const body = recordBody(plan.id);
  delete body.notes;

  const res = await client.post("/api/maintenance/records", body);

  expect(res.status).toBe(201);
  expect(res.body.notes).toBe("");
});

test("record accepts plan id as text", async ({ db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.post("/api/maintenance/records", recordBody(String(plan.id)));

  expect(res.status).toBe(201);
  expect(res.body.plan_id).toBe(plan.id);
});

test.for([
  [{ performed_on: "2026-13-01" }, "Fecha inválida: 2026-13-01"],
  // La fecha se mira antes que el kilometraje.
  [{ performed_on: "ayer", odometer_km: "abc" }, "Fecha inválida: ayer"],
  [{ performed_on: null }, "Falta la fecha del mantenimiento"],
  [{ performed_on: "" }, "Falta la fecha del mantenimiento"],
  [{ performed_on: "2026-06-16" }, "La fecha no puede ser futura"],
  [{ performed_on: "2026-06-16", odometer_km: "abc" }, "La fecha no puede ser futura"],
  [{ odometer_km: "abc" }, "Kilometraje o costo inválido"],
  [{ odometer_km: "1.5" }, "Kilometraje o costo inválido"],
  [{ odometer_km: null }, "Kilometraje o costo inválido"],
  [{ odometer_km: "" }, "Kilometraje o costo inválido"],
  [{ cost_usd: "abc" }, "Kilometraje o costo inválido"],
  [{ cost_usd: null }, "Kilometraje o costo inválido"],
  [{ odometer_km: -1 }, "Kilometraje o costo inválido"],
  [{ cost_usd: "-5" }, "Kilometraje o costo inválido"],
  // El kilometraje y el costo se miran antes que el taller.
  [{ cost_usd: "abc", shop: "" }, "Kilometraje o costo inválido"],
  [{ shop: null }, "Indique el taller"],
  [{ shop: "" }, "Indique el taller"],
  [{ shop: "   " }, "Indique el taller"],
] as const)("create record messages: %o", async ([changes, message], { db, client, login }) => {
  atUtc(NOON);
  login();
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.post("/api/maintenance/records", recordBody(plan.id, changes));

  expectDetail(res, 422, message);
});

test.for([
  recordBody(999),
  recordBody(null),
  { performed_on: "2026-01-01" },
  // El plan se busca antes que todo lo demás.
  recordBody(999, { performed_on: "x", shop: "" }),
])("record for unknown plan: %o", async (body, { client, login }) => {
  login();

  expectDetail(await client.post("/api/maintenance/records", body), 404, "Plan no encontrado");
});

test("record dated today is accepted", async ({ db, client, login }) => {
  atUtc(NOON);
  login();
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.post("/api/maintenance/records", recordBody(plan.id, { performed_on: TODAY }));

  expect(res.status).toBe(201);
});

test("record resets the plan", async ({ db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id, { last_done_on: "2026-01-10", last_done_km: 70000 });

  await client.post("/api/maintenance/records", recordBody(plan.id, { performed_on: "2026-02-01", odometer_km: 75000 }));

  expect(getPlan(db, plan.id)).toMatchObject({ last_done_on: "2026-02-01", last_done_km: 75000 });
});

test("backdated record does not reset the plan", async ({ db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id, { last_done_on: "2026-01-10", last_done_km: 70000 });

  const res = await client.post(
    "/api/maintenance/records",
    recordBody(plan.id, { performed_on: "2026-01-09", odometer_km: 69000 }),
  );

  expect(res.status).toBe(201);
  expect(getPlan(db, plan.id)).toMatchObject({ last_done_on: "2026-01-10", last_done_km: 70000 });
});

test("record on the same day resets the plan even with less km", async ({ db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id, { last_done_on: "2026-01-10", last_done_km: 70000 });

  await client.post("/api/maintenance/records", recordBody(plan.id, { performed_on: "2026-01-10", odometer_km: 65000 }));

  expect(getPlan(db, plan.id)).toMatchObject({ last_done_on: "2026-01-10", last_done_km: 65000 });
});

test("record raises the vehicle km and logs a reading", async ({ db, client, login }) => {
  login();
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id);

  await client.post("/api/maintenance/records", recordBody(plan.id, { odometer_km: 81000 }));

  expect(getVehicle(db, vehicle.id)?.odometer_km).toBe(81000);
  const readings = db.select().from(odometer_readings).where(eq(odometer_readings.vehicle_id, vehicle.id)).all();
  expect(readings).toHaveLength(1);
  expect(readings[0]).toMatchObject({ reading_km: 81000, source: "maintenance" });
  expect(readings[0]?.recorded_at).toBeInstanceOf(Date);
});

test.for([79000, 80000])("record never lowers the vehicle km: %i", async (odometerKm, { db, client, login }) => {
  login();
  const vehicle = makeTruck(db);
  const plan = createPlan(db, vehicle.id);

  const res = await client.post("/api/maintenance/records", recordBody(plan.id, { odometer_km: odometerKm }));

  expect(res.status).toBe(201);
  expect(getVehicle(db, vehicle.id)?.odometer_km).toBe(80000);
  expect(db.select().from(odometer_readings).all()).toEqual([]);
});

// Plan §8.15: en Python, 2.675 se guardaba como 2.67.
test("record cost rejects more than two decimals", async ({ db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.post("/api/maintenance/records", recordBody(plan.id, { cost_usd: "2.675" }));

  expectDetail(res, 422, "Kilometraje o costo inválido");
  expect(db.select().from(maintenance_records).all()).toEqual([]);
});

// Plan §8.10: en Python, los tres primeros daban 500, y 81000.5 y true se guardaban
// como 81000 y 1.
test.for([
  [{ shop: 5 }, "Indique el taller"],
  [{ notes: 5 }, "Las notas deben ser texto"],
  [{ cost_usd: "nan" }, "Kilometraje o costo inválido"],
  [{ cost_usd: "inf" }, "Kilometraje o costo inválido"],
  [{ odometer_km: 81000.5 }, "Kilometraje o costo inválido"],
  [{ odometer_km: true }, "Kilometraje o costo inválido"],
] as const)("record rejects values of the wrong type: %o", async ([changes, message], { db, client, login }) => {
  login();
  const plan = createPlan(db, makeTruck(db).id);

  const res = await client.post("/api/maintenance/records", recordBody(plan.id, changes));

  expectDetail(res, 422, message);
});

// Plan §8.10: en Python, un cuerpo que no es un objeto JSON daba 500.
describe.for(["plans", "records"])("body must be a json object: %s", (route) => {
  test.for([
    [{ body: "" }, "Falta el cuerpo de la petición"],
    [{ body: "{oil" }, "El cuerpo no es JSON válido"],
    [{ json: [1, 2] }, "El cuerpo debe ser un objeto JSON"],
  ] as const)("%o", async ([options, message], { db, client, login }) => {
    login(undefined, { role: "fleet_manager" });
    const vehicle = makeTruck(db);
    const url = route === "plans" ? `/api/maintenance/vehicles/${vehicle.id}/plans` : "/api/maintenance/records";

    const res = await client.request("POST", url, { ...options, headers: { "Content-Type": "application/json" } });

    expect(res.status).toBe(422);
    expect(res.body.detail[0]).toMatchObject({ loc: ["body"], msg: message });
  });
});

// ---------------------------------------------------------------------------
// La fecha de Ecuador (plan §8.6): de noche, en UTC ya es mañana

// Las 21:30 del 28 de febrero (la de Python) y las 20:00 del 2 de diciembre.
const NIGHTS = [
  { at: NIGHT, today: "2026-02-28", tomorrow: "2026-03-01" },
  { at: "2026-12-03T01:00:00Z", today: "2026-12-02", tomorrow: "2026-12-03" },
];

describe.for(NIGHTS)("at night in Ecuador ($today)", ({ at, today, tomorrow }) => {
  test("days left count from the ecuador date", async ({ db, client, login }) => {
    atUtc(at);
    login();
    const vehicle = makeTruck(db);
    createPlan(db, vehicle.id, { interval_km: null, interval_months: 1, last_done_on: addMonths(today, -1) });

    const [plan] = (await client.get(`/api/maintenance/vehicles/${vehicle.id}/plans`)).body;

    expect(plan).toMatchObject({ next_due_on: today, days_left: 0, status: "due_soon" });
  });

  test("new plan defaults to the ecuador date", async ({ db, client, login }) => {
    atUtc(at);
    login(undefined, { role: "fleet_manager" });
    const vehicle = makeTruck(db);

    const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, { kind: "oil", interval_km: 5000 });

    expect(res.body.last_done_on).toBe(today);
  });

  test("default plans use the ecuador date", async ({ db, client, login }) => {
    atUtc(at);
    login(undefined, { role: "fleet_manager" });
    const vehicle = makeTruck(db);

    const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans/defaults`);

    expect(new Set(res.body.map((p: PlanOut) => p.last_done_on))).toEqual(new Set([today]));
  });

  test("record dated tomorrow in ecuador is in the future", async ({ db, client, login }) => {
    atUtc(at);
    login();
    const plan = createPlan(db, makeTruck(db).id);

    const res = await client.post("/api/maintenance/records", recordBody(plan.id, { performed_on: tomorrow }));

    expectDetail(res, 422, "La fecha no puede ser futura");
  });

  test("record dated today in ecuador is accepted", async ({ db, client, login }) => {
    atUtc(at);
    login();
    const plan = createPlan(db, makeTruck(db).id);

    const res = await client.post("/api/maintenance/records", recordBody(plan.id, { performed_on: today }));

    expect(res.status).toBe(201);
  });

  test("plan created at night is reset by a record of that day", async ({ db, client, login }) => {
    atUtc(at);
    login(undefined, { role: "fleet_manager" });
    const vehicle = makeTruck(db);
    const created = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, {
      kind: "oil",
      interval_km: 5000,
    });

    await client.post(
      "/api/maintenance/records",
      recordBody(created.body.id, { performed_on: today, odometer_km: 82000 }),
    );

    expect(getPlan(db, created.body.id)?.last_done_km).toBe(82000);
  });
});
