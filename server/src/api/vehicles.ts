import { and, asc, count, desc, eq, ne, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { odometer_readings, vehicles } from "../db/schema.ts";
import { matchesAny } from "../db/search.ts";
import { fail, validate } from "../errors.ts";
import { odometerReadingIn, vehicleCreate, vehicleListQuery, vehicleParam, vehicleUpdate } from "../schemas/vehicles.ts";
import { valuationCreate } from "../schemas/valuations.ts";
import { closeCurrentAssignment } from "../services/assignments.ts";
import { readingOut, recordReading } from "../services/odometer.ts";
import { getVehicleOr404, vehicleOut } from "../services/vehicles.ts";
import { insertValuation, latestValuations, valuationOut, valuationsForVehicle } from "../services/valuations.ts";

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
    const latest = c.var.user.role === "mechanic" ? new Map() : latestValuations(db, items.map((vehicle) => vehicle.id));
    return c.json({
      items: items.map((vehicle) => {
        const valuation = latest.get(vehicle.id);
        return { ...vehicleOut(vehicle), valuation: valuation ? valuationOut(valuation) : null };
      }),
      total,
      page: query.page,
      page_size: query.page_size,
    });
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
    const vehicle = getVehicleOr404(c.var.db, vehicleId);
    if (c.var.user.role === "mechanic") return c.json({ ...vehicleOut(vehicle), valuation: null });
    const valuation = latestValuations(c.var.db, [vehicle.id]).get(vehicle.id);
    return c.json({ ...vehicleOut(vehicle), valuation: valuation ? valuationOut(valuation) : null });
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

  // El valor de mercado es información de gestión: solo administradores y jefes de
  // flota. El mecánico ve el vehículo, pero no su avalúo.
  routes.get("/:vehicle_id/valuations", ...fleetManager, validate({ param: vehicleParam }), (c) => {
    const { db } = c.var;
    const { vehicle_id: vehicleId } = c.req.valid("param");
    getVehicleOr404(db, vehicleId);
    return c.json(valuationsForVehicle(db, vehicleId).map(valuationOut));
  });

  routes.post("/:vehicle_id/valuations", ...fleetManager, validate({ param: vehicleParam, json: valuationCreate }), (c) => {
    const { db, user } = c.var;
    const { vehicle_id: vehicleId } = c.req.valid("param");
    const data = c.req.valid("json");
    if (data.valued_on > localToday()) fail(422, "La fecha no puede ser futura");
    const valuation = db.transaction((tx) =>
      insertValuation(tx, getVehicleOr404(tx, vehicleId).id, {
        valueCents: data.value_usd,
        valuedOn: data.valued_on,
        confidence: data.confidence,
        method: data.method,
        source: data.source,
        sourceUrl: data.source_url,
        notes: data.notes,
        createdById: user.id,
      }),
    );
    return c.json(valuationOut(valuation), 201);
  });

  return routes;
}
