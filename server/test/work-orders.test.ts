import { eq } from "drizzle-orm";
import { describe, expect, vi } from "vitest";
import { createSession, SESSION_COOKIE } from "../src/auth.ts";
import { localToday } from "../src/clock.ts";
import type { Config } from "../src/config.ts";
import type { Db } from "../src/db/index.ts";
import { maintenance_records, vehicles, work_orders } from "../src/db/schema.ts";
import * as maintenance from "../src/services/maintenance.ts";
import {
  atUtc,
  createPlan,
  makeVehicle,
  test,
  type Client,
  type NewVehicle,
  type TestResponse,
  type User,
} from "./helpers.ts";

// Los de test_work_orders.py, más los nuevos de la fase 4. Los que en Python estaban
// marcados xfail (plan §8.9, §8.21 y §8.24) aquí pasan.

const ORDER_NOT_FOUND = "Orden de trabajo no encontrada";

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

function makeOtherTruck(db: Db) {
  return makeTruck(db, { plate: "XYZ-9999", make: "Isuzu", model: "NPR", year: 2019, base: "Guayaquil", odometer_km: 1000 });
}

function makeMechanic(makeUser: (email?: string, fields?: Partial<User>) => User): User {
  return makeUser("taller@rumbo.ec", { name: "Luis Quezada", role: "mechanic" });
}

/** Un plan de frenos cada 20000 km o 6 meses, como `insert_plan` de los tests de Python. */
function insertPlan(db: Db, vehicleId: number, lastDoneOn = "2026-01-01", lastDoneKm = 70000): number {
  return createPlan(db, vehicleId, {
    kind: "brakes",
    interval_km: 20000,
    interval_months: 6,
    last_done_on: lastDoneOn,
    last_done_km: lastDoneKm,
  }).id;
}

async function createOrder(client: Client, vehicleId: number, extra: Record<string, unknown> = {}) {
  const res = await client.post("/api/work-orders", { vehicle_id: vehicleId, description: "Revisar frenos", ...extra });
  // Con el cuerpo, para ver el porqué si falla.
  expect({ status: res.status, body: res.body }).toMatchObject({ status: 201 });
  return res.body;
}

/** Cierra la sesión actual y entra con otro usuario ya creado. */
function switchTo(ctx: { db: Db; config: Config; client: Client }, user: User): void {
  ctx.client.cookies.clear();
  ctx.client.cookies.set(SESSION_COOKIE, createSession(ctx.db, user.id, ctx.config).token);
}

async function recordsOf(client: Client, vehicleId: number) {
  return (await client.get(`/api/maintenance/vehicles/${vehicleId}/records`)).body;
}

async function vehicleOf(client: Client, vehicleId: number) {
  return (await client.get(`/api/vehicles/${vehicleId}`)).body;
}

function assertUtc(value: string): void {
  expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
}

function expectDetail(res: TestResponse, status: number, detail: string): void {
  expect({ status: res.status, body: res.body }).toEqual({ status, body: { detail } });
}

function ids(items: { id: number }[]): number[] {
  return items.map((item) => item.id);
}

// ---------------------------------------------------------------------------
// Los de antes de la fase 0

test("create order", async ({ db, client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const mechanic = makeMechanic(makeUser);

  const order = await createOrder(client, vehicle.id, { priority: "high", assignee_id: mechanic.id });

  expect(order.code).toBe("OT-0001");
  expect(order.status).toBe("open");
  expect(order.assignee_name).toBe("Luis Quezada");
  expect(order.plate).toBe("ABC-1234");
});

test("order must be assigned to a mechanic", async ({ db, client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const manager = makeUser("otro@rumbo.ec", { role: "fleet_manager" });

  const res = await client.post("/api/work-orders", { vehicle_id: vehicle.id, description: "x", assignee_id: manager.id });

  expect(res.status).toBe(422);
});

test("invalid transition is rejected", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.post(`/api/work-orders/${order.id}/transition`, { to: "completed" });

  expect(res.status).toBe(409);
});

test("mechanic only sees their orders", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const mechanic = makeMechanic(makeUser);
  const other = makeUser("otro@rumbo.ec", { role: "mechanic" });
  const mine = await createOrder(client, vehicle.id, { assignee_id: mechanic.id });
  const theirs = await createOrder(client, vehicle.id, { assignee_id: other.id });
  switchTo({ db, config, client }, mechanic);

  const listed = (await client.get("/api/work-orders")).body.items;

  expect(ids(listed)).toEqual([mine.id]);
  expect((await client.get(`/api/work-orders/${theirs.id}`)).status).toBe(404);
});

test("list is paginated newest first", async ({ db, client, login }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const orders = [];
  for (let i = 0; i < 3; i++) orders.push(await createOrder(client, vehicle.id));

  const page = (await client.get("/api/work-orders", { query: { page_size: 2 } })).body;
  const rest = (await client.get("/api/work-orders", { query: { page_size: 2, page: 2 } })).body;

  expect(page.total).toBe(3);
  expect(ids(page.items)).toEqual([orders[2].id, orders[1].id]);
  expect(ids(rest.items)).toEqual([orders[0].id]);
});

test("the list sorts by any column, newest first breaking ties", async ({ db, client, login }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const truck = makeTruck(db);
  const other = makeOtherTruck(db);
  const low = await createOrder(client, other.id, { priority: "low", description: "Cambiar foco" });
  const high = await createOrder(client, truck.id, { priority: "high", description: "Revisar frenos" });
  const medium = await createOrder(client, truck.id, { priority: "medium", description: "Ajustar espejo" });

  const sorted = async (query: Record<string, string>) => ids((await client.get("/api/work-orders", { query })).body.items);

  expect(await sorted({})).toEqual([medium.id, high.id, low.id]);
  expect(await sorted({ sort: "priority" })).toEqual([high.id, medium.id, low.id]);
  expect(await sorted({ sort: "priority", dir: "desc" })).toEqual([low.id, medium.id, high.id]);
  expect(await sorted({ sort: "plate" })).toEqual([medium.id, high.id, low.id]);
  expect(await sorted({ sort: "description" })).toEqual([medium.id, low.id, high.id]);
  expect(await sorted({ sort: "number" })).toEqual([low.id, high.id, medium.id]);
  expect((await client.get("/api/work-orders", { query: { sort: "color" } })).status).toBe(422);
});

test("mechanic works their order but cannot cancel it", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, makeTruck(db).id, { assignee_id: mechanic.id });
  switchTo({ db, config, client }, mechanic);
  const url = `/api/work-orders/${order.id}`;

  const started = await client.post(`${url}/transition`, { to: "in_progress" });
  const costs = await client.patch(url, { labor_usd: "45.00", parts_usd: "120.50" });
  const reassign = await client.patch(url, { assignee_id: null });
  const cancel = await client.post(`${url}/transition`, { to: "cancelled" });

  expect(started.body.status).toBe("in_progress");
  expect(costs.body.total_usd).toBe("165.50");
  expect(reassign.status).toBe(403);
  expect(cancel.status).toBe(403);
});

test("completing an order with a plan registers the maintenance", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const planId = createPlan(db, vehicle.id, {
    kind: "brakes",
    interval_km: 20000,
    interval_months: 6,
    last_done_on: "2026-03-01",
    last_done_km: 70000,
  }).id;
  const order = await createOrder(client, vehicle.id, { plan_id: planId });
  const url = `/api/work-orders/${order.id}`;
  await client.post(`${url}/transition`, { to: "in_progress" });
  await client.patch(url, { labor_usd: "60", parts_usd: "180" });

  await client.post(`${url}/transition`, { to: "completed", odometer_km: 80500 });

  const records = await recordsOf(client, vehicle.id);
  expect(records).toHaveLength(1);
  expect(records[0].cost_usd).toBe("240.00");
  expect(records[0].odometer_km).toBe(80500);
  expect(records[0].notes.startsWith("OT-0001")).toBe(true);
  const plans = (await client.get(`/api/maintenance/vehicles/${vehicle.id}/plans`)).body;
  expect(plans[0].last_done_km).toBe(80500);
  expect(plans[0].last_done_on <= localToday()).toBe(true);
});

test("plan must belong to the vehicle", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const other = makeTruck(db, { plate: "XYZ-9999", odometer_km: 1000 });
  const planId = createPlan(db, other.id, {
    kind: "oil",
    interval_km: 7000,
    interval_months: 4,
    last_done_on: "2026-03-01",
    last_done_km: 500,
  }).id;

  const res = await client.post("/api/work-orders", { vehicle_id: vehicle.id, description: "Aceite", plan_id: planId });

  expect(res.status).toBe(422);
});

test("closed orders cannot be edited", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);
  await client.post(`/api/work-orders/${order.id}/transition`, { to: "cancelled" });

  const res = await client.patch(`/api/work-orders/${order.id}`, { priority: "low" });

  expect(res.status).toBe(409);
});

// ---------------------------------------------------------------------------
// Fase 0: lo que hace el backend de Python, fijado antes del port

test.for([
  ["GET", "/api/work-orders/mechanics"],
  ["GET", "/api/work-orders"],
  ["POST", "/api/work-orders"],
  ["GET", "/api/work-orders/1"],
  ["PATCH", "/api/work-orders/1"],
  ["POST", "/api/work-orders/1/transition"],
])("every route requires a session: %s %s", async ([method, url], { client }) => {
  // Fetch no deja mandar cuerpo en un GET: solo lo llevan las otras.
  const res = await client.request(method as string, url as string, method === "GET" ? {} : { json: {} });

  expectDetail(res, 401, "Sesión no válida o expirada");
});

// GET /api/work-orders/{id}

test("order has the full shape", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const created = await createOrder(client, vehicle.id);

  const { opened_at: openedAt, ...order } = (await client.get(`/api/work-orders/${created.id}`)).body;

  assertUtc(openedAt);
  // El orden de las claves, como hoy.
  expect(Object.keys(order)).toEqual([
    "id",
    "number",
    "code",
    "vehicle_id",
    "plate",
    "plan_id",
    "description",
    "priority",
    "status",
    "assignee_id",
    "assignee_name",
    "supplier_id",
    "supplier_name",
    "document_type",
    "document_number",
    "document_date",
    "document_subtotal_usd",
    "document_tax_usd",
    "document_total_usd",
    "observations",
    "lines",
    "labor_usd",
    "parts_usd",
    "total_usd",
    "started_at",
    "completed_at",
    "cancelled_at",
  ]);
  expect(order).toEqual({
    id: created.id,
    number: 1,
    code: "OT-0001",
    vehicle_id: vehicle.id,
    plate: "ABC-1234",
    plan_id: null,
    description: "Revisar frenos",
    priority: "medium",
    status: "open",
    assignee_id: null,
    assignee_name: null,
    supplier_id: null,
    supplier_name: null,
    document_type: null,
    document_number: null,
    document_date: null,
    document_subtotal_usd: null,
    document_tax_usd: null,
    document_total_usd: null,
    observations: "",
    lines: [],
    labor_usd: "0.00",
    parts_usd: "0.00",
    total_usd: "0.00",
    started_at: null,
    completed_at: null,
    cancelled_at: null,
  });
});

test("unknown order is not found", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  expectDetail(await client.get("/api/work-orders/999"), 404, ORDER_NOT_FOUND);
});

test("order id must be an integer", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.get("/api/work-orders/abc");

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toEqual({
    loc: ["path", "order_id"],
    msg: "order_id debe ser un número entero",
    type: "value_error",
  });
});

test("a mechanic gets 404 for someone else's order", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, makeTruck(db).id);
  switchTo({ db, config, client }, mechanic);

  const url = `/api/work-orders/${order.id}`;
  const responses = [
    await client.get(url),
    await client.patch(url, { labor_usd: "10" }),
    await client.post(`${url}/transition`, { to: "in_progress" }),
  ];

  for (const res of responses) expectDetail(res, 404, ORDER_NOT_FOUND);
});

// GET /api/work-orders/mechanics

test("mechanics lists active mechanics by name", async ({ client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  const zoila = makeUser("zoila@rumbo.ec", { name: "Zoila Ortiz", role: "mechanic" });
  const luis = makeUser("luis@rumbo.ec", { name: "Luis Quezada", role: "mechanic" });
  makeUser("inactivo@rumbo.ec", { name: "Andrés Mora", role: "mechanic", active: false });
  makeUser("jefe2@rumbo.ec", { name: "Bruno Jara", role: "fleet_manager" });

  const res = await client.get("/api/work-orders/mechanics");

  expect(res.status).toBe(200);
  expect(res.body).toEqual([
    { id: luis.id, name: "Luis Quezada" },
    { id: zoila.id, name: "Zoila Ortiz" },
  ]);
});

test("admin can list mechanics", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  expect((await client.get("/api/work-orders/mechanics")).status).toBe(200);
});

test("a mechanic cannot list mechanics", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  expectDetail(await client.get("/api/work-orders/mechanics"), 403, "No tiene permiso para esta acción");
});

// GET /api/work-orders

test("list has the page shape", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const page = (await client.get("/api/work-orders")).body;

  expect(Object.keys(page).sort()).toEqual(["items", "page", "page_size", "total"]);
  expect([page.total, page.page, page.page_size]).toEqual([1, 1, 10]);
  expect(page.items).toEqual([(await client.get(`/api/work-orders/${order.id}`)).body]);
});

test("list filters by status", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const first = await createOrder(client, vehicle.id);
  const second = await createOrder(client, vehicle.id);
  const third = await createOrder(client, vehicle.id);
  await client.post(`/api/work-orders/${second.id}/transition`, { to: "in_progress" });
  await client.post(`/api/work-orders/${third.id}/transition`, { to: "cancelled" });

  const idsWith = async (status: string) => ids((await client.get("/api/work-orders", { query: { status } })).body.items);

  expect(await idsWith("open")).toEqual([first.id]);
  expect(await idsWith("in_progress")).toEqual([second.id]);
  expect(await idsWith("cancelled")).toEqual([third.id]);
  expect(await idsWith("completed")).toEqual([]);
});

test("list filters by vehicle", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const other = makeOtherTruck(db);
  const mine = await createOrder(client, vehicle.id);
  const theirs = await createOrder(client, other.id);

  const page = (await client.get("/api/work-orders", { query: { vehicle_id: other.id } })).body;
  const ignored = (await client.get("/api/work-orders", { query: { vehicle_id: 0 } })).body;

  expect(ids(page.items)).toEqual([theirs.id]);
  expect(page.total).toBe(1);
  expect(ids(ignored.items)).toEqual([theirs.id, mine.id]);
});

test.for([
  [{ status: "done" }, ["query", "status"]],
  [{ vehicle_id: "abc" }, ["query", "vehicle_id"]],
  [{ page: 0 }, ["query", "page"]],
  [{ page_size: 0 }, ["query", "page_size"]],
  [{ page_size: 101 }, ["query", "page_size"]],
] as const)("list rejects bad query params: %o", async ([query, loc], { client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.get("/api/work-orders", { query });

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

// POST /api/work-orders

test("creating an order returns 201 with the order", async ({ db, client, login, makeUser }) => {
  login(undefined, { role: "admin" });
  const vehicle = makeTruck(db);
  const mechanic = makeMechanic(makeUser);

  const res = await client.post("/api/work-orders", {
    vehicle_id: vehicle.id,
    description: "Revisar frenos",
    assignee_id: mechanic.id,
  });

  expect(res.status).toBe(201);
  const order = res.body;
  expect(order.priority).toBe("medium");
  expect(order.status).toBe("open");
  expect(order.assignee_id).toBe(mechanic.id);
  expect(order.plan_id).toBeNull();
  assertUtc(order.opened_at);
  expect(order.started_at).toBeNull();
});

test("a mechanic cannot create orders", async ({ db, client, login }) => {
  login(undefined, { role: "mechanic" });

  const res = await client.post("/api/work-orders", { vehicle_id: makeTruck(db).id, description: "Frenos" });

  expectDetail(res, 403, "No tiene permiso para esta acción");
});

test("creating an order for an unknown vehicle is 404", async ({ client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  makeMechanic(makeUser);

  // El vehículo se comprueba antes que el mecánico.
  const res = await client.post("/api/work-orders", { vehicle_id: 999, description: "Frenos", assignee_id: 999 });

  expectDetail(res, 404, "Vehículo no encontrado");
});

test("a retired vehicle cannot get orders", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db, { status: "retired" });

  // La baja se comprueba antes que el mecánico.
  const res = await client.post("/api/work-orders", { vehicle_id: vehicle.id, description: "Frenos", assignee_id: 999 });

  expectDetail(res, 409, "El vehículo está dado de baja");
});

test.for(["missing", "inactive", "manager"])(
  "order is assigned to an active mechanic: %s",
  async (assignee, { db, client, login, makeUser }) => {
    login(undefined, { role: "fleet_manager" });
    const vehicle = makeTruck(db);
    const assigneeId =
      assignee === "missing"
        ? 999
        : assignee === "inactive"
          ? makeUser("x@rumbo.ec", { role: "mechanic", active: false }).id
          : makeUser("x@rumbo.ec", { role: "fleet_manager" }).id;

    // El mecánico se comprueba antes que el plan.
    const res = await client.post("/api/work-orders", {
      vehicle_id: vehicle.id,
      description: "Frenos",
      assignee_id: assigneeId,
      plan_id: 999,
    });

    expectDetail(res, 422, "La orden se asigna a un mecánico activo");
  },
);

test.for(["missing", "other_vehicle"])(
  "plan must exist and belong to the vehicle: %s",
  async (plan, { db, client, login }) => {
    login(undefined, { role: "fleet_manager" });
    const vehicle = makeTruck(db);
    const planId = plan === "missing" ? 999 : insertPlan(db, makeOtherTruck(db).id);

    const res = await client.post("/api/work-orders", { vehicle_id: vehicle.id, description: "Frenos", plan_id: planId });

    expectDetail(res, 422, "El plan no corresponde a este vehículo");
  },
);

test("an order can be linked to a plan of its vehicle", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const planId = insertPlan(db, vehicle.id);

  const order = await createOrder(client, vehicle.id, { plan_id: planId });

  expect(order.plan_id).toBe(planId);
});

test("numbers follow the highest one", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);

  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await createOrder(client, vehicle.id)).code);

  expect(codes).toEqual(["OT-0001", "OT-0002", "OT-0003"]);
});

test.for([
  [{ description: "Frenos" }, ["body", "vehicle_id"]],
  [{ vehicle_id: "abc", description: "Frenos" }, ["body", "vehicle_id"]],
  [{ vehicle_id: 1 }, ["body", "description"]],
  [{ vehicle_id: 1, description: "" }, ["body", "description"]],
  [{ vehicle_id: 1, description: "x".repeat(501) }, ["body", "description"]],
  [{ vehicle_id: 1, description: "Frenos", priority: "urgent" }, ["body", "priority"]],
  [{ vehicle_id: 1, description: "Frenos", status: "completed" }, ["body", "status"]],
] as const)("create rejects a bad body: %o", async ([body, loc], { db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  makeTruck(db);

  const res = await client.post("/api/work-orders", body);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

// PATCH /api/work-orders/{id}

test("a manager edits an order", async ({ db, client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const mechanic = makeMechanic(makeUser);
  const planId = insertPlan(db, vehicle.id);
  const order = await createOrder(client, vehicle.id, { assignee_id: mechanic.id });
  const url = `/api/work-orders/${order.id}`;

  const res = await client.patch(url, {
    description: "Cambiar pastillas",
    priority: "high",
    plan_id: planId,
    assignee_id: null,
  });

  expect(res.status).toBe(200);
  const saved = (await client.get(url)).body;
  expect(saved.description).toBe("Cambiar pastillas");
  expect(saved.priority).toBe("high");
  expect(saved.plan_id).toBe(planId);
  expect(saved.assignee_id).toBeNull();
  expect(saved.assignee_name).toBeNull();
});

test("a manager unlinks the plan and assigns a mechanic", async ({ db, client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, vehicle.id, { plan_id: insertPlan(db, vehicle.id) });
  const url = `/api/work-orders/${order.id}`;

  await client.patch(url, { plan_id: null, assignee_id: mechanic.id });

  const saved = (await client.get(url)).body;
  expect(saved.plan_id).toBeNull();
  expect(saved.assignee_name).toBe("Luis Quezada");
});

test("saved costs come back with two decimals", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);
  const url = `/api/work-orders/${order.id}`;

  await client.patch(url, { labor_usd: "60", parts_usd: 45.5 });

  const saved = (await client.get(url)).body;
  expect([saved.labor_usd, saved.parts_usd, saved.total_usd]).toEqual(["60.00", "45.50", "105.50"]);
});

test("an empty patch changes nothing", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);
  const url = `/api/work-orders/${order.id}`;
  const before = (await client.get(url)).body;

  const res = await client.patch(url, {});

  expect(res.status).toBe(200);
  expect(res.body).toEqual(before);
  expect((await client.get(url)).body).toEqual(before);
});

test("a mechanic only records costs", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, makeTruck(db).id, { assignee_id: mechanic.id });
  switchTo({ db, config, client }, mechanic);
  const url = `/api/work-orders/${order.id}`;

  const costs = await client.patch(url, { labor_usd: "10.00" });
  const mixed = await client.patch(url, { labor_usd: "20.00", description: "Otra cosa" });

  expect(costs.status).toBe(200);
  expectDetail(mixed, 403, "Solo puede registrar los costos");
  expect((await client.get(url)).body.labor_usd).toBe("10.00");
});

test("unknown order cannot be edited", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  expectDetail(await client.patch("/api/work-orders/999", { priority: "low" }), 404, ORDER_NOT_FOUND);
});

test.for([["cancelled"], ["in_progress", "completed"]])(
  "closed orders cannot be edited message: %o",
  async (closing, { db, client, login }) => {
    login(undefined, { role: "fleet_manager" });
    const order = await createOrder(client, makeTruck(db).id);
    const url = `/api/work-orders/${order.id}`;
    for (const to of closing) await client.post(`${url}/transition`, { to });

    expectDetail(await client.patch(url, { labor_usd: "5" }), 409, "La orden ya está cerrada");
  },
);

test("a mechanic gets 403 before 409 on a closed order", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, makeTruck(db).id, { assignee_id: mechanic.id });
  await client.post(`/api/work-orders/${order.id}/transition`, { to: "cancelled" });
  switchTo({ db, config, client }, mechanic);

  const res = await client.patch(`/api/work-orders/${order.id}`, { assignee_id: null });

  expectDetail(res, 403, "Solo puede registrar los costos");
});

test("patch checks the assignee", async ({ db, client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  const manager = makeUser("otro@rumbo.ec", { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.patch(`/api/work-orders/${order.id}`, { assignee_id: manager.id });

  expectDetail(res, 422, "La orden se asigna a un mecánico activo");
});

test("patch checks the plan", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.patch(`/api/work-orders/${order.id}`, { plan_id: insertPlan(db, makeOtherTruck(db).id) });

  expectDetail(res, 422, "El plan no corresponde a este vehículo");
});

test.for([
  [{ labor_usd: "1.005" }, ["body", "labor_usd"]],
  [{ labor_usd: -1 }, ["body", "labor_usd"]],
  [{ parts_usd: "abc" }, ["body", "parts_usd"]],
  [{ parts_usd: "NaN" }, ["body", "parts_usd"]],
  [{ description: "" }, ["body", "description"]],
  [{ priority: "urgent" }, ["body", "priority"]],
  [{ status: "completed" }, ["body", "status"]],
] as const)("patch rejects a bad body: %o", async ([body, loc], { db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.patch(`/api/work-orders/${order.id}`, body);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

test.for(["description", "priority", "labor_usd", "parts_usd"])(
  "null in a patch field is rejected (plan §8.9): %s",
  async (field, { db, client, login }) => {
    login(undefined, { role: "fleet_manager" });
    const order = await createOrder(client, makeTruck(db).id);

    const res = await client.patch(`/api/work-orders/${order.id}`, { [field]: null });

    expect(res.status).toBe(422);
    expect(res.body.detail[0]).toEqual({ loc: ["body", field], msg: `${field} no puede ser nulo`, type: "value_error" });
  },
);

test("a mechanic sending null costs gets 422 (plan §8.9)", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, makeTruck(db).id, { assignee_id: mechanic.id });
  switchTo({ db, config, client }, mechanic);

  const res = await client.patch(`/api/work-orders/${order.id}`, { labor_usd: null });

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toEqual({
    loc: ["body", "labor_usd"],
    msg: "labor_usd no puede ser nulo",
    type: "value_error",
  });
});

test("a new order returns money with two decimals (plan §8.24)", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const order = await createOrder(client, makeTruck(db).id);

  expect([order.labor_usd, order.parts_usd, order.total_usd]).toEqual(["0.00", "0.00", "0.00"]);
});

test("a patch returns money with two decimals (plan §8.24)", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.patch(`/api/work-orders/${order.id}`, { labor_usd: "60", parts_usd: 45.5 });

  expect([res.body.labor_usd, res.body.parts_usd, res.body.total_usd]).toEqual(["60.00", "45.50", "105.50"]);
});

// POST /api/work-orders/{id}/transition

test.for([
  [[], "completed", "Una orden abierta no puede pasar a completada"],
  [["in_progress"], "in_progress", "Una orden en curso no puede pasar a en curso"],
  [["in_progress", "completed"], "cancelled", "Una orden completada no puede pasar a cancelada"],
  [["cancelled"], "in_progress", "Una orden cancelada no puede pasar a en curso"],
] as const)("a forbidden transition says why: %o → %s", async ([steps, to, message], { db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);
  const url = `/api/work-orders/${order.id}/transition`;
  for (const step of steps) expect((await client.post(url, { to: step })).status).toBe(200);

  expectDetail(await client.post(url, { to }), 409, message);
});

test("a mechanic cannot cancel message", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, makeTruck(db).id, { assignee_id: mechanic.id });
  switchTo({ db, config, client }, mechanic);

  const res = await client.post(`/api/work-orders/${order.id}/transition`, { to: "cancelled" });

  expectDetail(res, 403, "Solo el jefe de flota cancela órdenes");
});

test("unknown order cannot change status", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.post("/api/work-orders/999/transition", { to: "in_progress" });

  expectDetail(res, 404, ORDER_NOT_FOUND);
});

test.for([
  [{}, ["body", "to"]],
  [{ to: "open" }, ["body", "to"]],
  [{ to: "completed", odometer_km: -1 }, ["body", "odometer_km"]],
  [{ to: "completed", odometer_km: "abc" }, ["body", "odometer_km"]],
] as const)("transition rejects a bad body: %o", async ([body, loc], { db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.post(`/api/work-orders/${order.id}/transition`, body);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

test("transition ignores extra fields", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.post(`/api/work-orders/${order.id}/transition`, { to: "in_progress", foo: 1 });

  expect(res.status).toBe(200);
  expect(res.body.status).toBe("in_progress");
});

test("transition returns the order with its dates", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);
  const url = `/api/work-orders/${order.id}/transition`;

  const started = (await client.post(url, { to: "in_progress" })).body;
  const completed = (await client.post(url, { to: "completed" })).body;

  expect(started.status).toBe("in_progress");
  assertUtc(started.started_at);
  expect(completed.status).toBe("completed");
  assertUtc(completed.completed_at);
  expect(completed.cancelled_at).toBeNull();
});

test("completing without a plan registers nothing", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const order = await createOrder(client, vehicle.id);
  const url = `/api/work-orders/${order.id}/transition`;
  await client.post(url, { to: "in_progress" });

  const res = await client.post(url, { to: "completed", odometer_km: 90000 });

  expect(res.status).toBe(200);
  expect(await recordsOf(client, vehicle.id)).toEqual([]);
  expect((await vehicleOf(client, vehicle.id)).odometer_km).toBe(80000);
});

test("completing with a plan fills the record", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const planId = insertPlan(db, vehicle.id);
  const order = await createOrder(client, vehicle.id, { plan_id: planId, description: "Cambiar pastillas" });
  const url = `/api/work-orders/${order.id}`;
  await client.post(`${url}/transition`, { to: "in_progress" });
  await client.patch(url, { labor_usd: "45.50", parts_usd: "100" });

  await client.post(`${url}/transition`, { to: "completed" });

  const [record, ...rest] = await recordsOf(client, vehicle.id);
  expect(rest).toEqual([]);
  expect(record.plan_id).toBe(planId);
  expect(record.kind).toBe("brakes");
  expect(record.shop).toBe("Taller interno");
  expect(record.performed_on).toBe(localToday());
  // Sin odometer_km, el registro usa el kilometraje del vehículo.
  expect(record.odometer_km).toBe(80000);
  expect(record.cost_usd).toBe("145.50");
  expect(record.notes).toBe("OT-0001: Cambiar pastillas");
});

test("completing with a higher km raises the vehicle km", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const order = await createOrder(client, vehicle.id, { plan_id: insertPlan(db, vehicle.id) });
  const url = `/api/work-orders/${order.id}/transition`;
  await client.post(url, { to: "in_progress" });

  await client.post(url, { to: "completed", odometer_km: 81000 });

  expect((await vehicleOf(client, vehicle.id)).odometer_km).toBe(81000);
});

test("completing with a lower km keeps the vehicle km", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const order = await createOrder(client, vehicle.id, { plan_id: insertPlan(db, vehicle.id) });
  const url = `/api/work-orders/${order.id}/transition`;
  await client.post(url, { to: "in_progress" });

  await client.post(url, { to: "completed", odometer_km: 75000 });

  expect((await vehicleOf(client, vehicle.id)).odometer_km).toBe(80000);
  expect((await recordsOf(client, vehicle.id))[0].odometer_km).toBe(75000);
  const plans = (await client.get(`/api/maintenance/vehicles/${vehicle.id}/plans`)).body;
  expect(plans[0].last_done_km).toBe(75000);
});

test("odometer km is ignored when not completing", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const order = await createOrder(client, vehicle.id, { plan_id: insertPlan(db, vehicle.id) });

  await client.post(`/api/work-orders/${order.id}/transition`, { to: "in_progress", odometer_km: 1 });

  expect(await recordsOf(client, vehicle.id)).toEqual([]);
  expect((await vehicleOf(client, vehicle.id)).odometer_km).toBe(80000);
});

test("completing late in the evening uses Ecuador's date", async ({ db, client, login }) => {
  // 03:30 UTC del 1 de marzo son las 22:30 del 28 de febrero en Ecuador.
  atUtc("2026-03-01T03:30:00Z");
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const order = await createOrder(client, vehicle.id, { plan_id: insertPlan(db, vehicle.id, "2026-01-01") });
  const url = `/api/work-orders/${order.id}/transition`;
  await client.post(url, { to: "in_progress" });

  const res = await client.post(url, { to: "completed", odometer_km: 80500 });

  expect(res.status).toBe(200);
  expect((await recordsOf(client, vehicle.id))[0].performed_on).toBe("2026-02-28");
  const plans = (await client.get(`/api/maintenance/vehicles/${vehicle.id}/plans`)).body;
  expect([plans[0].last_done_on, plans[0].last_done_km]).toEqual(["2026-02-28", 80500]);
});

test("if the record fails the order stays in progress (plan §8.21)", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const order = await createOrder(client, vehicle.id, { plan_id: insertPlan(db, vehicle.id) });
  const url = `/api/work-orders/${order.id}`;
  await client.post(`${url}/transition`, { to: "in_progress" });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const register = vi.spyOn(maintenance, "registerRecord").mockImplementation(() => {
    throw new Error("la base no responde");
  });

  const res = await client.post(`${url}/transition`, { to: "completed" });

  expect(register).toHaveBeenCalledOnce();
  expectDetail(res, 500, "Error interno");
  const saved = (await client.get(url)).body;
  expect([saved.status, saved.completed_at]).toEqual(["in_progress", null]);
  expect(await recordsOf(client, vehicle.id)).toEqual([]);
  expect((await vehicleOf(client, vehicle.id)).status).toBe("in_shop");
});

// ---------------------------------------------------------------------------
// Nuevos de la fase 4

describe("starting and finishing only move an active or in-shop vehicle (plan §8.22)", () => {
  test.for(["out_of_service", "retired"] as const)(
    "starting an order of a %s vehicle leaves it as it is",
    async (status, { db, client, login }) => {
      login(undefined, { role: "fleet_manager" });
      const vehicle = makeTruck(db);
      const order = await createOrder(client, vehicle.id);
      // Dado de baja o fuera de servicio después de crear la orden.
      db.update(vehicles).set({ status }).where(eq(vehicles.id, vehicle.id)).run();
      const url = `/api/work-orders/${order.id}/transition`;

      const started = await client.post(url, { to: "in_progress" });
      expect(started.body.status).toBe("in_progress");
      expect((await vehicleOf(client, vehicle.id)).status).toBe(status);

      await client.post(url, { to: "completed" });
      expect((await vehicleOf(client, vehicle.id)).status).toBe(status);
    },
  );
});

test("money that is not an amount with two decimals is rejected (plan §8.15)", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  for (const value of ["1.005", "1e3"]) {
    const res = await client.patch(`/api/work-orders/${order.id}`, { labor_usd: value });

    expect(res.status).toBe(422);
    expect(res.body.detail).toEqual([
      { loc: ["body", "labor_usd"], msg: "labor_usd debe ser un monto con hasta dos decimales", type: "value_error" },
    ]);
  }
  expect((await client.get(`/api/work-orders/${order.id}`)).body.labor_usd).toBe("0.00");
});

test("an empty cost is rejected", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const order = await createOrder(client, makeTruck(db).id);

  const res = await client.patch(`/api/work-orders/${order.id}`, { parts_usd: "" });

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toEqual({ loc: ["body", "parts_usd"], msg: "parts_usd no puede estar vacío", type: "value_error" });
});

test("a bad priority is a 422 in Spanish", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.post("/api/work-orders", { vehicle_id: makeTruck(db).id, description: "Frenos", priority: "urgent" });

  expect(res.status).toBe(422);
  expect(res.body.detail).toEqual([
    { loc: ["body", "priority"], msg: "priority debe ser uno de: low, medium, high", type: "value_error" },
  ]);
});

test("assignee null still unassigns (plan §8.9)", async ({ db, client, login, makeUser }) => {
  login(undefined, { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const order = await createOrder(client, makeTruck(db).id, { assignee_id: mechanic.id });

  const res = await client.patch(`/api/work-orders/${order.id}`, { assignee_id: null });

  expect(res.status).toBe(200);
  expect([res.body.assignee_id, res.body.assignee_name]).toEqual([null, null]);
});

test("a mechanic completes their order with a plan", async ({ db, config, client, login, makeUser }) => {
  login("jefe@rumbo.ec", { role: "fleet_manager" });
  const mechanic = makeMechanic(makeUser);
  const vehicle = makeTruck(db);
  const order = await createOrder(client, vehicle.id, { assignee_id: mechanic.id, plan_id: insertPlan(db, vehicle.id) });
  switchTo({ db, config, client }, mechanic);
  const url = `/api/work-orders/${order.id}/transition`;

  await client.post(url, { to: "in_progress" });
  const res = await client.post(url, { to: "completed", odometer_km: 80200 });

  expect(res.body.status).toBe("completed");
  const records = db.select().from(maintenance_records).all();
  expect(records.map((record) => [record.odometer_km, record.shop])).toEqual([[80200, "Taller interno"]]);
  expect((await vehicleOf(client, vehicle.id)).status).toBe("active");
});

test("a deleted plan leaves the order without a plan", async ({ db, client, login }) => {
  login(undefined, { role: "fleet_manager" });
  const vehicle = makeTruck(db);
  const planId = insertPlan(db, vehicle.id);
  const order = await createOrder(client, vehicle.id, { plan_id: planId });

  expect((await client.delete(`/api/maintenance/plans/${planId}`)).status).toBe(204);

  expect(db.select().from(work_orders).where(eq(work_orders.id, order.id)).get()?.plan_id).toBeNull();
});
