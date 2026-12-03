import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { localToday } from "../clock.ts";
import { assignments } from "../db/schema.ts";
import { fail, validate } from "../errors.ts";
import { assignmentCreate, assignmentEnd, assignmentParam } from "../schemas/assignments.ts";
import { driverParam } from "../schemas/drivers.ts";
import { vehicleParam } from "../schemas/vehicles.ts";
import { assign, assignmentOut, assignmentsOut, endAssignment } from "../services/assignments.ts";
import { getDriverOr404 } from "../services/drivers.ts";
import { getVehicleOr404 } from "../services/vehicles.ts";

/**
 * Se monta en /api: los historiales cuelgan de /api/vehicles y /api/drivers, y el
 * resto de /api/assignments.
 */
export function assignmentRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const fleetManager = [requireSession, requireRole(...FLEET_MANAGERS)] as const;

  routes.get("/vehicles/:vehicle_id/assignments", requireSession, validate({ param: vehicleParam }), (c) => {
    const { db } = c.var;
    const { vehicle_id: vehicleId } = c.req.valid("param");
    getVehicleOr404(db, vehicleId);
    return c.json(assignmentsOut(db, eq(assignments.vehicle_id, vehicleId)));
  });

  routes.get("/drivers/:driver_id/assignments", requireSession, validate({ param: driverParam }), (c) => {
    const { db } = c.var;
    const { driver_id: driverId } = c.req.valid("param");
    getDriverOr404(db, driverId);
    return c.json(assignmentsOut(db, eq(assignments.driver_id, driverId)));
  });

  routes.post("/assignments", ...fleetManager, validate({ json: assignmentCreate }), (c) => {
    const { db } = c.var;
    const data = c.req.valid("json");
    const out = db.transaction((tx) => {
      // Primero el conductor, después el vehículo.
      const driver = getDriverOr404(tx, data.driver_id);
      const vehicle = getVehicleOr404(tx, data.vehicle_id);
      const assignment = assign(tx, driver, vehicle, data.starts_on ?? localToday());
      return assignmentOut(tx, assignment.id);
    });
    return c.json(out, 201);
  });

  routes.post(
    "/assignments/:assignment_id/end",
    ...fleetManager,
    validate({ param: assignmentParam, json: assignmentEnd }),
    (c) => {
      const { db } = c.var;
      const { assignment_id: assignmentId } = c.req.valid("param");
      const data = c.req.valid("json");
      const out = db.transaction((tx) => {
        const assignment = tx.select().from(assignments).where(eq(assignments.id, assignmentId)).get();
        if (!assignment) fail(404, "Asignación no encontrada");
        endAssignment(tx, assignment, data.ends_on ?? localToday());
        return assignmentOut(tx, assignmentId);
      });
      return c.json(out);
    },
  );

  return routes;
}
