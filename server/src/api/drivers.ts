import { and, asc, count, eq, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { drivers } from "../db/schema.ts";
import { matchesAny } from "../db/search.ts";
import { validate } from "../errors.ts";
import { driverCreate, driverListQuery, driverParam, driverUpdate } from "../schemas/drivers.ts";
import { closeCurrentAssignment } from "../services/assignments.ts";
import { driverOut, ensureUniqueCedula, getDriverOr404 } from "../services/drivers.ts";

/** /api/drivers. Los historiales de asignaciones están en api/assignments.ts. */
export function driverRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const fleetManager = [requireSession, requireRole(...FLEET_MANAGERS)] as const;

  routes.get("/", requireSession, validate({ query: driverListQuery }), (c) => {
    const { db } = c.var;
    const query = c.req.valid("query");
    const conditions: (SQL | undefined)[] = [
      query.include_inactive ? undefined : eq(drivers.active, true),
      query.base ? eq(drivers.base, query.base) : undefined,
      matchesAny(query.q, [drivers.first_name, drivers.last_name, drivers.cedula]),
    ];
    const where = and(...conditions);
    const total = db.select({ n: count() }).from(drivers).where(where).get()?.n ?? 0;
    const items = db
      .select()
      .from(drivers)
      .where(where)
      .orderBy(asc(drivers.last_name), asc(drivers.first_name), asc(drivers.id))
      .limit(query.page_size)
      .offset((query.page - 1) * query.page_size)
      .all();
    return c.json({ items: items.map(driverOut), total, page: query.page, page_size: query.page_size });
  });

  routes.post("/", ...fleetManager, validate({ json: driverCreate }), (c) => {
    const { db } = c.var;
    const data = c.req.valid("json");
    const driver = db.transaction((tx) => {
      ensureUniqueCedula(tx, data.cedula);
      return tx.insert(drivers).values(data).returning().get();
    });
    return c.json(driverOut(driver), 201);
  });

  routes.get("/:driver_id", requireSession, validate({ param: driverParam }), (c) => {
    const { driver_id: driverId } = c.req.valid("param");
    return c.json(driverOut(getDriverOr404(c.var.db, driverId)));
  });

  routes.patch("/:driver_id", ...fleetManager, validate({ param: driverParam, json: driverUpdate }), (c) => {
    const { db } = c.var;
    const { driver_id: driverId } = c.req.valid("param");
    const changes = c.req.valid("json");
    const driver = db.transaction((tx) => {
      const found = getDriverOr404(tx, driverId);
      if (changes.cedula !== undefined) ensureUniqueCedula(tx, changes.cedula, found.id);
      const updated =
        Object.keys(changes).length === 0
          ? found
          : (tx.update(drivers).set(changes).where(eq(drivers.id, driverId)).returning().get() ?? found);
      // Un conductor inactivo no sigue asignado (plan §8.23).
      if (changes.active === false) closeCurrentAssignment(tx, { driverId }, localToday());
      return updated;
    });
    return c.json(driverOut(driver));
  });

  return routes;
}
