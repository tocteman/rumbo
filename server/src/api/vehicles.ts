import { and, asc, count, desc, eq, ne, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { odometer_readings, vehicle_valuations, vehicles } from "../db/schema.ts";
import { matchesAny } from "../db/search.ts";
import { fail, validate } from "../errors.ts";
import { odometerReadingIn, vehicleCreate, vehicleListQuery, vehicleParam, vehicleUpdate } from "../schemas/vehicles.ts";
import { valuationIn } from "../schemas/valuations.ts";
import { closeCurrentAssignment } from "../services/assignments.ts";
import { readingOut, recordReading } from "../services/odometer.ts";
import { valuationOut, valuationsOf } from "../services/valuations.ts";
import { getVehicleOr404, vehicleOut } from "../services/vehicles.ts";

/** /api/vehicles: la flota, las lecturas del odómetro y las valoraciones. */
export function vehicleRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const fleetManager = [requireSession, requireRole(...FLEET_MANAGERS)] as const;

  routes.get("/", requireSession, validate({ query: vehicleListQuery }), (c) => {
    const { db } = c.var;
    const query = c.req.valid("query");
    const conditions: (SQL | undefined)[] = [
      // Los dados de baja solo aparecen si se filtra por ese estado.
      query.status ? eq(vehicles.status, query.status) : ne(vehicles.status, "retired"),
      query.base ? eq(vehicles.base, query.base) : undefined,
      query.type ? eq(vehicles.type, query.type) : undefined,
      matchesAny(query.q, [vehicles.plate, vehicles.make, vehicles.model]),
    ];
    const where = and(...conditions);
    const total = db.select({ n: count() }).from(vehicles).where(where).get()?.n ?? 0;
    const items = db
      .select()
      .from(vehicles)
      .where(where)
      .orderBy(asc(vehicles.plate))
      .limit(query.page_size)
      .offset((query.page - 1) * query.page_size)
      .all();
    return c.json({ items: items.map(vehicleOut), total, page: query.page, page_size: query.page_size });
  });

  routes.post("/", ...fleetManager, validate({ json: vehicleCreate }), (c) => {
    const { db } = c.var;
    const data = c.req.valid("json");
    const vehicle = db.transaction((tx) => {
      if (tx.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.plate, data.plate)).get()) {
        fail(409, `Ya existe un vehículo con la placa ${data.plate}`);
      }
      const created = tx.insert(vehicles).values(data).returning().get();
      recordReading(tx, created, data.odometer_km, undefined, "initial");
      return created;
    });
    return c.json(vehicleOut(vehicle), 201);
  });

  routes.get("/:vehicle_id", requireSession, validate({ param: vehicleParam }), (c) => {
    const { vehicle_id: vehicleId } = c.req.valid("param");
    return c.json(vehicleOut(getVehicleOr404(c.var.db, vehicleId)));
  });

  // Solo la flota edita vehículos (plan §8.2): en Python bastaba con la sesión.
  routes.patch("/:vehicle_id", ...fleetManager, validate({ param: vehicleParam, json: vehicleUpdate }), (c) => {
    const { db } = c.var;
    const { vehicle_id: vehicleId } = c.req.valid("param");
    const changes = c.req.valid("json");
    const vehicle = db.transaction((tx) => {
      const found = getVehicleOr404(tx, vehicleId);
      if (Object.keys(changes).length === 0) return found;
      const updated = tx.update(vehicles).set(changes).where(eq(vehicles.id, vehicleId)).returning().get() ?? found;
      // Un vehículo dado de baja se queda sin conductor (plan §8.23).
      if (changes.status === "retired") closeCurrentAssignment(tx, { vehicleId }, localToday());
      return updated;
    });
    return c.json(vehicleOut(vehicle));
  });

  routes.get("/:vehicle_id/odometer", requireSession, validate({ param: vehicleParam }), (c) => {
    const { db } = c.var;
    const { vehicle_id: vehicleId } = c.req.valid("param");
    getVehicleOr404(db, vehicleId);
    const readings = db
      .select()
      .from(odometer_readings)
      .where(eq(odometer_readings.vehicle_id, vehicleId))
      .orderBy(desc(odometer_readings.recorded_at), desc(odometer_readings.id))
      .all();
    return c.json(readings.map(readingOut));
  });

  routes.post(
    "/:vehicle_id/odometer",
    ...fleetManager,
    validate({ param: vehicleParam, json: odometerReadingIn }),
    (c) => {
      const { db } = c.var;
      const { vehicle_id: vehicleId } = c.req.valid("param");
      const data = c.req.valid("json");
      const reading = db.transaction((tx) =>
        recordReading(tx, getVehicleOr404(tx, vehicleId), data.reading_km, data.recorded_at ?? undefined),
      );
      return c.json(readingOut(reading), 201);
    },
  );

  // El valor de mercado lo ven y lo registran el administrador y el jefe de flota.
  routes.get("/:vehicle_id/valuations", ...fleetManager, validate({ param: vehicleParam }), (c) => {
    const { db } = c.var;
    const vehicle = getVehicleOr404(db, c.req.valid("param").vehicle_id);
    return c.json(valuationsOf(db, vehicle.id).map(valuationOut));
  });

  routes.post(
    "/:vehicle_id/valuations",
    ...fleetManager,
    validate({ param: vehicleParam, json: valuationIn }),
    (c) => {
      const { db } = c.var;
      const { value_usd: valueCents, valued_on: valuedOn, ...rest } = c.req.valid("json");
      const vehicle = getVehicleOr404(db, c.req.valid("param").vehicle_id);
      const valuation = db
        .insert(vehicle_valuations)
        .values({ vehicle_id: vehicle.id, value_cents: valueCents, valued_on: valuedOn ?? localToday(), ...rest })
        .returning()
        .get();
      return c.json(valuationOut(valuation), 201);
    },
  );

  return routes;
}
