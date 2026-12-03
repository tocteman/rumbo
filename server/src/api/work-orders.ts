import { and, asc, count, desc, eq, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import type { Tx } from "../db/index.ts";
import { maintenance_plans, users, work_orders } from "../db/schema.ts";
import { fail, validate } from "../errors.ts";
import {
  orderListQuery,
  orderParam,
  workOrderCreate,
  workOrderTransition,
  workOrderUpdate,
} from "../schemas/work-orders.ts";
import { getVehicleOr404 } from "../services/vehicles.ts";
import {
  getOrderOr404,
  loadOrderOut,
  MANAGERS,
  nextNumber,
  orderOut,
  selectOrders,
  transition,
} from "../services/work-orders.ts";

// Lo que un mecánico puede cambiar en sus propias órdenes.
const MECHANIC_FIELDS = new Set(["labor_usd", "parts_usd"]);

function checkAssignee(tx: Tx, assigneeId: number | null | undefined): void {
  if (assigneeId === null || assigneeId === undefined) return;
  const assignee = tx.select().from(users).where(eq(users.id, assigneeId)).get();
  if (!assignee || assignee.role !== "mechanic" || !assignee.active) {
    fail(422, "La orden se asigna a un mecánico activo");
  }
}

function checkPlan(tx: Tx, planId: number | null | undefined, vehicleId: number): void {
  if (planId === null || planId === undefined) return;
  const plan = tx.select().from(maintenance_plans).where(eq(maintenance_plans.id, planId)).get();
  if (!plan || plan.vehicle_id !== vehicleId) fail(422, "El plan no corresponde a este vehículo");
}

/** /api/work-orders: las órdenes del taller. */
export function workOrderRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Antes que /:order_id.
  routes.get("/mechanics", requireSession, requireRole(...FLEET_MANAGERS), (c) => {
    const mechanics = c.var.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.role, "mechanic"), eq(users.active, true)))
      .orderBy(asc(users.name), asc(users.id))
      .all();
    return c.json(mechanics);
  });

  // Un mecánico solo ve las que tiene asignadas.
  routes.get("/", requireSession, validate({ query: orderListQuery }), (c) => {
    const { db, user } = c.var;
    const query = c.req.valid("query");
    const conditions: (SQL | undefined)[] = [
      user.role === "mechanic" ? eq(work_orders.assignee_id, user.id) : undefined,
      query.status ? eq(work_orders.status, query.status) : undefined,
      query.vehicle_id ? eq(work_orders.vehicle_id, query.vehicle_id) : undefined,
    ];
    const where = and(...conditions);
    const total = db.select({ n: count() }).from(work_orders).where(where).get()?.n ?? 0;
    const rows = selectOrders(db)
      .where(where)
      .orderBy(desc(work_orders.number))
      .limit(query.page_size)
      .offset((query.page - 1) * query.page_size)
      .all();
    return c.json({ items: rows.map(orderOut), total, page: query.page, page_size: query.page_size });
  });

  routes.post("/", requireSession, requireRole(...FLEET_MANAGERS), validate({ json: workOrderCreate }), (c) => {
    const data = c.req.valid("json");
    const order = c.var.db.transaction((tx) => {
      const vehicle = getVehicleOr404(tx, data.vehicle_id);
      if (vehicle.status === "retired") fail(409, "El vehículo está dado de baja");
      checkAssignee(tx, data.assignee_id);
      checkPlan(tx, data.plan_id, vehicle.id);
      // El número sale dentro de la misma transacción que el INSERT.
      const created = tx
        .insert(work_orders)
        .values({ number: nextNumber(tx), ...data })
        .returning()
        .get();
      return loadOrderOut(tx, created.id);
    });
    return c.json(order, 201);
  });

  routes.get("/:order_id", requireSession, validate({ param: orderParam }), (c) => {
    const { db, user } = c.var;
    const order = getOrderOr404(db, c.req.valid("param").order_id, user);
    return c.json(loadOrderOut(db, order.id));
  });

  routes.patch("/:order_id", requireSession, validate({ param: orderParam, json: workOrderUpdate }), (c) => {
    const { db, user } = c.var;
    const { order_id: orderId } = c.req.valid("param");
    const changes = c.req.valid("json");
    const order = db.transaction((tx) => {
      const found = getOrderOr404(tx, orderId, user);
      // 403 antes que 409: un mecánico que reasigna una orden cerrada recibe 403.
      if (!MANAGERS.includes(user.role) && !Object.keys(changes).every((key) => MECHANIC_FIELDS.has(key))) {
        fail(403, "Solo puede registrar los costos");
      }
      if (found.status === "completed" || found.status === "cancelled") fail(409, "La orden ya está cerrada");
      checkAssignee(tx, changes.assignee_id);
      checkPlan(tx, changes.plan_id, found.vehicle_id);
      const { labor_usd: laborCents, parts_usd: partsCents, ...rest } = changes;
      const values = {
        ...rest,
        ...(laborCents === undefined ? {} : { labor_cents: laborCents }),
        ...(partsCents === undefined ? {} : { parts_cents: partsCents }),
      };
      if (Object.keys(values).length > 0) {
        tx.update(work_orders).set(values).where(eq(work_orders.id, found.id)).run();
      }
      return loadOrderOut(tx, found.id);
    });
    return c.json(order);
  });

  routes.post(
    "/:order_id/transition",
    requireSession,
    validate({ param: orderParam, json: workOrderTransition }),
    (c) => {
      const { db, user } = c.var;
      const { order_id: orderId } = c.req.valid("param");
      const { to, odometer_km: odometerKm } = c.req.valid("json");
      // Todo o nada: el estado, el vehículo y el servicio registrado (plan §8.21).
      const order = db.transaction((tx) => {
        const found = getOrderOr404(tx, orderId, user);
        transition(tx, found, to, user, odometerKm ?? null);
        return loadOrderOut(tx, found.id);
      });
      return c.json(order);
    },
  );

  return routes;
}
