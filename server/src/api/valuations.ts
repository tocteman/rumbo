import { and, desc, eq, lte, ne } from "drizzle-orm";
import { z } from "zod";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import type { Db } from "../db/index.ts";
import { valuation_comparables, vehicle_valuations } from "../db/schema.ts";
import { validate } from "../errors.ts";
import { vehicleParam } from "../schemas/vehicles.ts";
import { getVehicleOr404 } from "../services/vehicles.ts";

export function currentValuation(db: Db, vehicleId: number) {
  const value = db.select().from(vehicle_valuations).where(and(
    eq(vehicle_valuations.vehicle_id, vehicleId), ne(vehicle_valuations.status, "void"),
    lte(vehicle_valuations.valued_on, localToday()),
  )).orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.created_at), desc(vehicle_valuations.id)).get();
  if (!value) return null;
  const comparables = db.select().from(valuation_comparables).where(eq(valuation_comparables.valuation_id, value.id)).all();
  return { ...value, comparables, sample_count: comparables.length,
    mean_cents: comparables.length ? Math.round(comparables.reduce((sum, r) => sum + r.price_cents, 0) / comparables.length) : null };
}

export function valuationRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get("/vehicles/:vehicle_id/valuation", requireSession, validate({ param: vehicleParam }), (c) => {
    const vehicle = getVehicleOr404(c.var.db, c.req.valid("param").vehicle_id);
    return c.json(currentValuation(c.var.db, vehicle.id));
  });
  routes.post("/vehicles/:vehicle_id/valuation", requireSession, requireRole(...FLEET_MANAGERS),
    validate({ param: vehicleParam, json: valuationInput }), (c) => {
      const vehicle = getVehicleOr404(c.var.db, c.req.valid("param").vehicle_id);
      const data = c.req.valid("json");
      c.var.db.insert(vehicle_valuations).values({
        ...data, vehicle_id: vehicle.id, method: "manual_estimate", status: "provisional",
        odometer_km: vehicle.odometer_km, vehicle_status: vehicle.status, base: vehicle.base,
        created_by: c.var.user.id,
      }).run();
      return c.json(currentValuation(c.var.db, vehicle.id), 201);
    });
  return routes;
}

const valuationInput = z.strictObject({
  amount_cents: z.number().int().positive().max(100_000_000_000),
  valued_on: z.iso.date().refine((day) => day <= localToday(), { error: "La fecha no puede ser futura" }),
  notes: z.string().trim().min(1).max(2000),
});
