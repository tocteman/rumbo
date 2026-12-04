import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { maintenance_plans } from "../db/schema.ts";
import { fail, validate } from "../errors.ts";
import {
  cleanPlan,
  cleanPlanReplacement,
  cleanRecord,
  fleetQuery,
  jsonObject,
  parsePlanId,
  planParam,
  recordListQuery,
  vehicleParam,
} from "../schemas/maintenance.ts";
import {
  createDefaultPlans,
  fleetPlans,
  fleetRecords,
  getPlanOr404,
  insertPlan,
  KINDS,
  planOut,
  plansForVehicle,
  planWithStatus,
  recordOut,
  recordsForVehicle,
  registerRecord,
} from "../services/maintenance.ts";
import { getVehicleOr404 } from "../services/vehicles.ts";

/** /api/maintenance: los planes de mantenimiento y los servicios hechos. */
export function maintenanceRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const fleetManager = [requireSession, requireRole(...FLEET_MANAGERS)] as const;

  routes.get("/kinds", requireSession, (c) =>
    c.json(Object.entries(KINDS).map(([value, label]) => ({ value, label }))),
  );

  // Incluye los vehículos dados de baja.
  routes.get("/vehicles/:vehicle_id/plans", requireSession, validate({ param: vehicleParam }), (c) => {
    const { db } = c.var;
    const vehicle = getVehicleOr404(db, c.req.valid("param").vehicle_id);
    const today = localToday();
    return c.json(plansForVehicle(db, vehicle.id).map((plan) => planWithStatus(plan, vehicle.odometer_km, today)));
  });

  // El estado se calcula en código, no en SQL: se filtra y se pagina después de
  // ordenar.
  routes.get("/plans", requireSession, validate({ query: fleetQuery }), (c) => {
    const { q, status, page, page_size: pageSize } = c.req.valid("query");
    const plans = fleetPlans(c.var.db, { q, today: localToday() }).filter((plan) => !status || plan.status === status);
    const start = (page - 1) * pageSize;
    return c.json({ items: plans.slice(start, start + pageSize), total: plans.length, page, page_size: pageSize });
  });

  routes.post(
    "/vehicles/:vehicle_id/plans",
    ...fleetManager,
    validate({ param: vehicleParam, json: jsonObject }),
    (c) => {
      const { db } = c.var;
      const vehicle = getVehicleOr404(db, c.req.valid("param").vehicle_id);
      const fields = cleanPlan(c.req.valid("json"), vehicle, localToday());
      return c.json(planOut(insertPlan(db, vehicle.id, fields)), 201);
    },
  );

  // Siempre 201, aunque no cree nada.
  routes.post("/vehicles/:vehicle_id/plans/defaults", ...fleetManager, validate({ param: vehicleParam }), (c) => {
    const { vehicle_id: vehicleId } = c.req.valid("param");
    const plans = c.var.db.transaction((tx) => createDefaultPlans(tx, getVehicleOr404(tx, vehicleId), localToday()));
    return c.json(plans.map(planOut), 201);
  });

  routes.put("/plans/:plan_id", ...fleetManager, validate({ param: planParam, json: jsonObject }), (c) => {
    const { db } = c.var;
    const plan = getPlanOr404(db, c.req.valid("param").plan_id);
    const fields = cleanPlanReplacement(c.req.valid("json"));
    const updated = db.update(maintenance_plans).set(fields).where(eq(maintenance_plans.id, plan.id)).returning().get();
    return c.json(planOut(updated ?? plan));
  });

  // Los registros y las órdenes del plan quedan sin plan (ON DELETE SET NULL).
  routes.delete("/plans/:plan_id", ...fleetManager, validate({ param: planParam }), (c) => {
    const { db } = c.var;
    const plan = getPlanOr404(db, c.req.valid("param").plan_id);
    db.delete(maintenance_plans).where(eq(maintenance_plans.id, plan.id)).run();
    return c.body(null, 204);
  });

  routes.get("/vehicles/:vehicle_id/records", requireSession, validate({ param: vehicleParam }), (c) => {
    const { db } = c.var;
    const vehicle = getVehicleOr404(db, c.req.valid("param").vehicle_id);
    return c.json(recordsForVehicle(db, vehicle.id).map(recordOut));
  });

  // Los registros de toda la flota, por fecha, vehículo, tipo o sede.
  routes.get("/records", requireSession, validate({ query: recordListQuery }), (c) =>
    c.json(fleetRecords(c.var.db, c.req.valid("query"))),
  );

  // Cualquier rol registra un servicio hecho, el mecánico también.
  routes.post("/records", requireSession, validate({ json: jsonObject }), (c) => {
    const { db } = c.var;
    const data = c.req.valid("json");
    const record = db.transaction((tx) => {
      // El plan se busca antes que todo lo demás.
      const planId = parsePlanId(data.plan_id);
      if (planId === null) fail(404, "Plan no encontrado");
      const plan = getPlanOr404(tx, planId);
      return registerRecord(tx, { plan, ...cleanRecord(data, localToday()) });
    });
    return c.json(recordOut(record), 201);
  });

  return routes;
}
