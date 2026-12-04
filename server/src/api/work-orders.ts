import { and, asc, count, desc, eq, sql, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { users, vehicles, work_orders } from "../db/schema.ts";
import { fail, validate } from "../errors.ts";
import {
  ORDER_SORTS,
  orderListQuery,
  orderParam,
  workOrderCreate,
  workOrderTransition,
  workOrderUpdate,
} from "../schemas/work-orders.ts";
import { attachmentsOfOrder, linkToOrder, storeAttachment } from "../services/attachments.ts";
import { uploadedFile, uploadLimit } from "./attachments.ts";
import {
  checkAssignee,
  checkPlan,
  createOrder,
  getOrderOr404,
  loadOrderOut,
  MANAGERS,
  orderOut,
  selectOrders,
  transition,
} from "../services/work-orders.ts";

// Lo que un mecánico puede cambiar en sus propias órdenes.
const MECHANIC_FIELDS = new Set(["labor_usd", "parts_usd"]);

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
      .orderBy(...orderOrder(query.sort, query.dir), desc(work_orders.number))
      .limit(query.page_size)
      .offset((query.page - 1) * query.page_size)
      .all();
    return c.json({ items: rows.map((row) => orderOut(row)), total, page: query.page, page_size: query.page_size });
  });

  routes.post("/", requireSession, requireRole(...FLEET_MANAGERS), validate({ json: workOrderCreate }), (c) => {
    const { labor_usd: laborCents, parts_usd: partsCents, attachment_ids: attachmentIds, ...data } =
      c.req.valid("json");
    const { user } = c.var;
    const order = c.var.db.transaction((tx) => {
      const created = createOrder(tx, {
        ...data,
        ...(laborCents === undefined ? {} : { labor_cents: laborCents }),
        ...(partsCents === undefined ? {} : { parts_cents: partsCents }),
      });
      // Si un archivo no está disponible, el 422 deshace también la orden.
      linkToOrder(tx, attachmentIds, created.id, user);
      return loadOrderOut(tx, created.id);
    });
    return c.json(order, 201);
  });

  routes.get("/:order_id", requireSession, validate({ param: orderParam }), (c) => {
    const { db, user } = c.var;
    const order = getOrderOr404(db, c.req.valid("param").order_id, user);
    return c.json(loadOrderOut(db, order.id));
  });

  routes.get("/:order_id/attachments", requireSession, validate({ param: orderParam }), (c) => {
    const { db, user } = c.var;
    const order = getOrderOr404(db, c.req.valid("param").order_id, user);
    return c.json(attachmentsOfOrder(db, order.id));
  });

  // Quien puede ver la orden puede subirle archivos, el mecánico también.
  routes.post("/:order_id/attachments", requireSession, validate({ param: orderParam }), uploadLimit, async (c) => {
    const { db, user } = c.var;
    const order = getOrderOr404(db, c.req.valid("param").order_id, user);
    return c.json(await storeAttachment(db, await uploadedFile(c), user, order.id), 201);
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

/** El orden que pide la lista; la más nueva desempata. Prioridad y estado, en su orden natural. */
function orderOrder(sort: (typeof ORDER_SORTS)[number] | undefined, dir: "asc" | "desc"): SQL[] {
  const direction = dir === "asc" ? asc : desc;
  switch (sort) {
    case undefined:
      return [];
    case "number":
      return [direction(work_orders.number)];
    case "plate":
      return [direction(vehicles.plate)];
    case "description":
      return [direction(work_orders.description)];
    case "priority":
      return [direction(sql`case ${work_orders.priority} when 'high' then 0 when 'medium' then 1 else 2 end`)];
    case "assignee":
      return [direction(users.name)];
    case "opened_at":
      return [direction(work_orders.opened_at)];
    case "total":
      return [direction(sql`${work_orders.labor_cents} + ${work_orders.parts_cents}`)];
    case "status":
      return [
        direction(
          sql`case ${work_orders.status} when 'open' then 0 when 'in_progress' then 1 when 'completed' then 2 else 3 end`,
        ),
      ];
  }
}
