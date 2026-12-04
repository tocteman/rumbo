import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { validate } from "../errors.ts";
import { vehicleParam } from "../schemas/vehicles.ts";
import { fleetVehicles, vehicleOverview } from "../services/fleet.ts";

/** /api/fleet: la flota con su estado deducido y su peor servicio, ya ordenada. */
export function fleetRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/", requireSession, (c) =>
    c.json({ vehicles: fleetVehicles(c.var.db, localToday(), undefined, c.var.user.role !== "mechanic") }),
  );

  routes.get("/:vehicle_id", requireSession, validate({ param: vehicleParam }), (c) => {
    const { vehicle_id: vehicleId } = c.req.valid("param");
    return c.json(vehicleOverview(c.var.db, vehicleId, localToday(), c.var.user.role !== "mechanic"));
  });

  return routes;
}
