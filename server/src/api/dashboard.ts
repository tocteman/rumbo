import { and, asc, count, eq, inArray, isNull, notExists } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import type { Db } from "../db/index.ts";
import { assignments, vehicles } from "../db/schema.ts";
import { DUE_SOON_DAYS, DUE_SOON_KM, fleetPlans } from "../services/maintenance.ts";
import { navCounts, today } from "../services/today.ts";
import { fleetValue } from "../services/valuations.ts";

const MAINTENANCE_LIMIT = 15;

/**
 * Planes vencidos y por vencer de toda la flota, del más urgente al menos urgente.
 * El estado sale del área «Mantenimiento»: el tablero no lo vuelve a calcular.
 */
function maintenanceAlerts(db: Db) {
  const alerts = fleetPlans(db, { today: localToday() }).filter((plan) => plan.status !== "ok");
  return {
    overdue: alerts.filter((plan) => plan.status === "overdue").length,
    due_soon: alerts.filter((plan) => plan.status === "due_soon").length,
    items: alerts.slice(0, MAINTENANCE_LIMIT),
    // El umbral de «por vencer», para que el tablero lo explique sin repetirlo.
    due_soon_days: DUE_SOON_DAYS,
    due_soon_km: DUE_SOON_KM,
  };
}

/** /api/dashboard: lo que ve cada rol al entrar. */
export function dashboardRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/", requireSession, (c) => {
    const { db, user } = c.var;
    const maintenance = maintenanceAlerts(db);
    // El mecánico ve solo lo que le toca: el mantenimiento y el taller.
    if (user.role === "mechanic") return c.json({ maintenance, ...today(db, localToday(), user.role) });

    // Ordenado por estado, para que las claves salgan siempre igual.
    const counts = db
      .select({ status: vehicles.status, n: count() })
      .from(vehicles)
      .groupBy(vehicles.status)
      .orderBy(asc(vehicles.status))
      .all();

    const openAssignment = db
      .select({ id: assignments.id })
      .from(assignments)
      .where(and(eq(assignments.vehicle_id, vehicles.id), isNull(assignments.ends_on)));
    const withoutDriver = db
      .select({ id: vehicles.id, plate: vehicles.plate, make: vehicles.make, model: vehicles.model, base: vehicles.base })
      .from(vehicles)
      .where(and(inArray(vehicles.status, ["active", "in_shop"]), notExists(openAssignment)))
      .orderBy(asc(vehicles.plate), asc(vehicles.id))
      .all();

    return c.json({
      maintenance,
      vehicles_by_status: Object.fromEntries(counts.map((row) => [row.status, row.n])),
      vehicles_without_driver: withoutDriver,
      fleet_value: fleetValue(db),
      ...today(db, localToday(), user.role),
    });
  });

  // Los números del menú lateral.
  routes.get("/counts", requireSession, (c) => c.json(navCounts(c.var.db, localToday(), c.var.user)));

  return routes;
}
