import { eq } from "drizzle-orm";
import { expect } from "vitest";
import type { Db } from "../src/db/index.ts";
import { vehicles, work_orders, type VehicleStatus, type WorkOrderStatus } from "../src/db/schema.ts";
import {
  canTransition,
  nextNumber,
  orderCode,
  transition,
  WorkOrderError,
  type WorkOrder,
} from "../src/services/work-orders.ts";
import { makeVehicle, test } from "./helpers.ts";

// Los de test_work_order_states.py. Los que en Python estaban marcados xfail
// (plan §8.22) aquí pasan. Python cambia el objeto en memoria; aquí se lee de nuevo
// la base después de cada transición.

const MANAGER = { role: "fleet_manager" } as const;

test.for([
  ["open", "in_progress", true],
  ["open", "cancelled", true],
  ["open", "completed", false],
  ["in_progress", "completed", true],
  ["in_progress", "cancelled", true],
  ["in_progress", "open", false],
  ["completed", "open", false],
  ["completed", "in_progress", false],
  ["completed", "cancelled", false],
  ["cancelled", "open", false],
  ["cancelled", "in_progress", false],
  // Fase 0: el resto de la tabla, y un estado que no existe.
  ["open", "open", false],
  ["in_progress", "in_progress", false],
  ["completed", "completed", false],
  ["cancelled", "completed", false],
  ["cancelled", "cancelled", false],
  ["unknown", "open", false],
] as const)("allowed transitions: %s → %s is %s", ([current, target, allowed]) => {
  expect(canTransition(current, target)).toBe(allowed);
});

function makeTruck(db: Db, status: VehicleStatus = "active") {
  return makeVehicle(db, {
    plate: "ABC-1234",
    make: "Hino",
    model: "Dutro 300",
    year: 2020,
    type: "light_truck",
    base: "Cuenca",
    odometer_km: 80000,
    status,
  });
}

function makeOrder(db: Db, vehicleId: number, status: WorkOrderStatus = "open", number = nextNumber(db)): WorkOrder {
  return db.insert(work_orders).values({ number, vehicle_id: vehicleId, description: "Frenos", status }).returning().get();
}

function reload(db: Db, order: WorkOrder): WorkOrder {
  return db.select().from(work_orders).where(eq(work_orders.id, order.id)).get() as WorkOrder;
}

function vehicleStatus(db: Db, vehicleId: number): VehicleStatus | undefined {
  return db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).get()?.status;
}

function setVehicleStatus(db: Db, vehicleId: number, status: VehicleStatus): void {
  db.update(vehicles).set({ status }).where(eq(vehicles.id, vehicleId)).run();
}

/** Cambia el estado como lo hace la ruta: en una transacción, con la orden fresca. */
function move(db: Db, order: WorkOrder, to: WorkOrderStatus): WorkOrder {
  return db.transaction((tx) => transition(tx, reload(db, order), to, MANAGER));
}

test("numbers are correlative", ({ db }) => {
  const vehicle = makeTruck(db);
  const first = makeOrder(db, vehicle.id);
  const second = makeOrder(db, vehicle.id);

  expect([first.number, second.number]).toEqual([1, 2]);
  expect(orderCode(second.number)).toBe("OT-0002");
});

test("starting puts the vehicle in the shop", ({ db }) => {
  const vehicle = makeTruck(db);
  const order = makeOrder(db, vehicle.id);

  const started = move(db, order, "in_progress");

  expect(started.status).toBe("in_progress");
  expect(started.started_at).not.toBeNull();
  expect(vehicleStatus(db, vehicle.id)).toBe("in_shop");
});

test.for(["completed", "cancelled"] as const)("finishing returns the vehicle to active: %s", (target, { db }) => {
  const vehicle = makeTruck(db);
  const order = makeOrder(db, vehicle.id);
  move(db, order, "in_progress");

  const finished = move(db, order, target);

  expect(finished.status).toBe(target);
  expect(vehicleStatus(db, vehicle.id)).toBe("active");
});

test("vehicle stays in shop while another order is in progress", ({ db }) => {
  const vehicle = makeTruck(db);
  const brakes = makeOrder(db, vehicle.id);
  const clutch = makeOrder(db, vehicle.id);
  move(db, brakes, "in_progress");
  move(db, clutch, "in_progress");

  move(db, brakes, "completed");

  expect(vehicleStatus(db, vehicle.id)).toBe("in_shop");
});

test("cancelling an open order does not touch the vehicle", ({ db }) => {
  const vehicle = makeTruck(db, "out_of_service");
  const order = makeOrder(db, vehicle.id);

  move(db, order, "cancelled");

  expect(vehicleStatus(db, vehicle.id)).toBe("out_of_service");
});

test("cannot skip states", ({ db }) => {
  const order = makeOrder(db, makeTruck(db).id);

  expect(() => move(db, order, "completed")).toThrow(/abierta no puede pasar a completada/);
});

test("cannot go back", ({ db }) => {
  const order = makeOrder(db, makeTruck(db).id, "completed");

  expect(() => move(db, order, "in_progress")).toThrow(WorkOrderError);
});

test("dates are recorded", ({ db }) => {
  const order = makeOrder(db, makeTruck(db).id);
  move(db, order, "in_progress");

  const completed = move(db, order, "completed");

  expect((completed.completed_at?.toISOString() ?? "") >= "2026-01-01").toBe(true);
  expect(completed.cancelled_at).toBeNull();
});

// ---------------------------------------------------------------------------
// Fase 0: lo que hace el backend de Python, fijado antes del port

test.for([
  ["open", "completed", "Una orden abierta no puede pasar a completada"],
  ["in_progress", "in_progress", "Una orden en curso no puede pasar a en curso"],
  ["completed", "cancelled", "Una orden completada no puede pasar a cancelada"],
  ["cancelled", "in_progress", "Una orden cancelada no puede pasar a en curso"],
] as const)("a forbidden transition names both states: %s → %s", ([status, target, message], { db }) => {
  const order = makeOrder(db, makeTruck(db).id, status);

  let error: unknown;
  try {
    move(db, order, target);
  } catch (caught) {
    error = caught;
  }

  expect(error).toBeInstanceOf(WorkOrderError);
  expect((error as WorkOrderError).message).toBe(message);
  expect((error as WorkOrderError).status).toBe(409);
  expect(reload(db, order).status).toBe(status);
});

test("the first number is one and then the highest plus one", ({ db }) => {
  const vehicle = makeTruck(db);
  expect(nextNumber(db)).toBe(1);
  makeOrder(db, vehicle.id, "open", 7);

  expect(nextNumber(db)).toBe(8);
});

test("the code does not truncate large numbers", ({ db }) => {
  const order = makeOrder(db, makeTruck(db).id, "open", 12345);

  expect(orderCode(order.number)).toBe("OT-12345");
});

test("cancelling an open order records only the cancellation", ({ db }) => {
  const vehicle = makeTruck(db);
  const order = makeOrder(db, vehicle.id);

  const cancelled = move(db, order, "cancelled");

  expect(cancelled.cancelled_at?.toISOString()).toMatch(/Z$/);
  expect(cancelled.started_at).toBeNull();
  expect(cancelled.completed_at).toBeNull();
  expect(vehicleStatus(db, vehicle.id)).toBe("active");
});

test("finishing leaves a vehicle that left the shop as it is", ({ db }) => {
  const vehicle = makeTruck(db);
  const order = makeOrder(db, vehicle.id);
  move(db, order, "in_progress");
  setVehicleStatus(db, vehicle.id, "out_of_service");

  move(db, order, "completed");

  expect(vehicleStatus(db, vehicle.id)).toBe("out_of_service");
});

test("cancelling an order in progress returns the vehicle", ({ db }) => {
  const vehicle = makeTruck(db);
  const brakes = makeOrder(db, vehicle.id);
  const clutch = makeOrder(db, vehicle.id);
  move(db, brakes, "in_progress");
  move(db, clutch, "in_progress");

  move(db, brakes, "cancelled");
  move(db, clutch, "cancelled");

  expect(vehicleStatus(db, vehicle.id)).toBe("active");
});

test.for(["out_of_service", "retired"] as const)(
  "starting an order does not move a vehicle that is not active (plan §8.22): %s",
  (status, { db }) => {
    const vehicle = makeTruck(db, status);
    const order = makeOrder(db, vehicle.id);

    const started = move(db, order, "in_progress");

    expect(started.status).toBe("in_progress");
    expect(vehicleStatus(db, vehicle.id)).toBe(status);
  },
);

test.for([
  ["out_of_service", "completed"],
  ["out_of_service", "cancelled"],
  ["retired", "completed"],
  ["retired", "cancelled"],
] as const)(
  "finishing an order does not activate a vehicle that was not active (plan §8.22): %s, %s",
  ([status, target], { db }) => {
    const vehicle = makeTruck(db, status);
    const order = makeOrder(db, vehicle.id);
    move(db, order, "in_progress");

    move(db, order, target);

    expect(vehicleStatus(db, vehicle.id)).toBe(status);
  },
);
