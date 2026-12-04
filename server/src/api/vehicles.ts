import { and, asc, count, desc, eq, ne, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { odometer_readings, vehicle_valuations, vehicles } from "../db/schema.ts";
import { matchesAny } from "../db/search.ts";
import { fail, validate } from "../errors.ts";
import { odometerReadingIn, vehicleCreate, vehicleListQuery, vehicleParam, vehicleUpdate } from "../schemas/vehicles.ts";
import { valuationCreate, valuationIdParam, valuationUpdate } from "../schemas/valuations.ts";
import { closeCurrentAssignment } from "../services/assignments.ts";
import { readingOut, recordReading } from "../services/odometer.ts";
import { getVehicleOr404, vehicleOut } from "../services/vehicles.ts";
import { valuationOut, valuationsForVehicle } from "../services/valuations.ts";

/** /api/vehicles: la flota y las lecturas del odómetro. */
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

  routes.get("/:vehicle_id/valuations", requireSession, validate({ param: vehicleParam }), (c) => {
    const { vehicle_id: vehicleId } = c.req.valid("param");
    getVehicleOr404(c.var.db, vehicleId);
    return c.json(valuationsForVehicle(c.var.db, vehicleId).map(valuationOut));
  });

  routes.post(
    "/:vehicle_id/valuations",
    ...fleetManager,
    validate({ param: vehicleParam, json: valuationCreate }),
    (c) => {
      const { db } = c.var;
      const { vehicle_id: vehicleId } = c.req.valid("param");
      const data = c.req.valid("json");
      const valuation = db
        .insert(vehicle_valuations)
        .values({
          vehicle_id: vehicleId,
          estimated_value_cents: data.estimated_value_cents,
          valued_on: data.valued_on,
          odometer_km: data.odometer_km,
          confidence: data.confidence,
          method: data.method,
          notes: data.notes,
        })
        .returning()
        .get();
      return c.json(valuationOut(valuation), 201);
    },
  );

  routes.patch(
    "/:vehicle_id/valuations/:valuation_id",
    ...fleetManager,
    validate({ param: valuationIdParam, json: valuationUpdate }),
    (c) => {
      const { db } = c.var;
      const { vehicle_id: vehicleId, valuation_id: valuationId } = c.req.valid("param");
      const data = c.req.valid("json");
      getVehicleOr404(db, vehicleId);
      const updated = db
        .update(vehicle_valuations)
        .set({
          estimated_value_cents: data.estimated_value_cents,
          valued_on: data.valued_on,
          odometer_km: data.odometer_km,
          confidence: data.confidence,
          method: data.method,
          notes: data.notes,
        })
        .where(and(eq(vehicle_valuations.id, valuationId), eq(vehicle_valuations.vehicle_id, vehicleId)))
        .returning()
        .get();
      if (!updated) return c.json({ detail: "Avalúo no encontrado" }, 404);
      return c.json(valuationOut(updated));
    },
  );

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

  return routes;
}
