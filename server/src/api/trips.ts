import { and, count, desc, eq, isNotNull, isNull, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { trips } from "../db/schema.ts";
import { validate } from "../errors.ts";
import { tripClose, tripCreate, tripListQuery, tripParam } from "../schemas/trips.ts";
import { getDriverOr404 } from "../services/drivers.ts";
import {
  CITIES,
  closeTrip,
  getTripOr404,
  loadTripOut,
  openTrip,
  selectTrips,
  tripOut,
} from "../services/trips.ts";
import { getVehicleOr404 } from "../services/vehicles.ts";

/** /api/trips: los viajes que se abren y cierran a mano. */
export function tripRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const fleetManager = [requireSession, requireRole(...FLEET_MANAGERS)] as const;

  routes.get("/cities", requireSession, (c) => c.json(CITIES));

  routes.get("/", requireSession, validate({ query: tripListQuery }), (c) => {
    const { db } = c.var;
    const query = c.req.valid("query");
    const conditions: (SQL | undefined)[] = [
      query.vehicle_id ? eq(trips.vehicle_id, query.vehicle_id) : undefined,
      query.driver_id ? eq(trips.driver_id, query.driver_id) : undefined,
      query.status === "open" ? isNull(trips.arrived_at) : undefined,
      query.status === "closed" ? isNotNull(trips.arrived_at) : undefined,
    ];
    const where = and(...conditions);
    const total = db.select({ n: count() }).from(trips).where(where).get()?.n ?? 0;
    const rows = selectTrips(db)
      .where(where)
      .orderBy(desc(trips.departed_at), desc(trips.id))
      .limit(query.page_size)
      .offset((query.page - 1) * query.page_size)
      .all();
    return c.json({ items: rows.map(tripOut), total, page: query.page, page_size: query.page_size });
  });

  routes.post("/", ...fleetManager, validate({ json: tripCreate }), (c) => {
    const data = c.req.valid("json");
    const out = c.var.db.transaction((tx) => {
      // Primero el vehículo, después el conductor.
      const vehicle = getVehicleOr404(tx, data.vehicle_id);
      const driver = getDriverOr404(tx, data.driver_id);
      const trip = openTrip(tx, vehicle, driver, {
        origin: data.origin,
        destination: data.destination,
        departedAt: data.departed_at,
        startKm: data.start_km,
        client: data.client,
        cargo: data.cargo,
        weightKg: data.weight_kg,
      });
      return loadTripOut(tx, trip.id);
    });
    return c.json(out, 201);
  });

  routes.post("/:trip_id/close", ...fleetManager, validate({ param: tripParam, json: tripClose }), (c) => {
    const { db, broadcaster } = c.var;
    const { trip_id: tripId } = c.req.valid("param");
    const data = c.req.valid("json");
    const out = db.transaction((tx) => {
      const trip = getTripOr404(tx, tripId);
      closeTrip(tx, trip, data.arrived_at, data.end_km);
      return loadTripOut(tx, tripId);
    });
    // Como la llegada del GPS: «En vivo» lo quita sin recargar (plan §8.18).
    broadcaster.publish("closed", { id: tripId });
    return c.json(out);
  });

  return routes;
}
