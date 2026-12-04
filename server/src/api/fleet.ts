import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { validate } from "../errors.ts";
import { vehicleParam } from "../schemas/vehicles.ts";
import { fleetVehicles, vehicleOverview } from "../services/fleet.ts";
import { latestValuations, valuationOut } from "../services/valuations.ts";

/** /api/fleet: la flota con su estado deducido y su peor servicio, ya ordenada. */
export function fleetRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/", requireSession, (c) => {
    const { db, user } = c.var;
    const fleet = fleetVehicles(db, localToday());
    // El valor de mercado solo para el administrador y el jefe de flota: el mecánico
    // recibe la flota sin la clave `valuation`.
    if (!FLEET_MANAGERS.includes(user.role)) return c.json({ vehicles: fleet });
    const latest = latestValuations(
      db,
      fleet.map((v) => v.id),
    );
    const vehicles = fleet.map((v) => {
      const valuation = latest.get(v.id);
      return { ...v, valuation: valuation ? valuationOut(valuation) : null };
    });
    return c.json({ vehicles });
  });

  routes.get("/:vehicle_id", requireSession, validate({ param: vehicleParam }), (c) => {
    const { vehicle_id: vehicleId } = c.req.valid("param");
    return c.json(vehicleOverview(c.var.db, vehicleId, localToday()));
  });

  return routes;
}
