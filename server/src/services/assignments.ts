// Reglas para asignar conductores a vehículos.
//
// - Un vehículo tiene a lo sumo un conductor vigente, y un conductor a lo sumo un
//   vehículo. La base no lo impide: lo garantiza este módulo, dentro de una
//   transacción.
// - Asignar un conductor nuevo cierra la asignación anterior del vehículo.
// - Un camión pesado solo se asigna a conductores con licencia tipo E.

import { and, desc, eq, gte, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { assignments, drivers, vehicles } from "../db/schema.ts";
import { fail } from "../errors.ts";
import type { Driver } from "./drivers.ts";
import type { Vehicle } from "./vehicles.ts";

export type Assignment = typeof assignments.$inferSelect;

type Owner = { vehicleId: number } | { driverId: number };

function ofOwner(owner: Owner): SQL {
  return "vehicleId" in owner ? eq(assignments.vehicle_id, owner.vehicleId) : eq(assignments.driver_id, owner.driverId);
}

/** La asignación vigente (sin fecha de fin) del vehículo o del conductor. */
export function currentAssignment(db: Db | Tx, owner: Owner): Assignment | undefined {
  return db
    .select()
    .from(assignments)
    .where(and(isNull(assignments.ends_on), ofOwner(owner)))
    .orderBy(desc(assignments.starts_on), desc(assignments.id))
    .get();
}

/**
 * La asignación del vehículo vigente en esa fecha (YYYY-MM-DD). El día del relevo
 * la anterior termina y la nueva empieza: manda la nueva.
 */
export function assignmentOn(db: Db | Tx, vehicleId: number, day: string): Assignment | undefined {
  return db
    .select()
    .from(assignments)
    .where(
      and(
        eq(assignments.vehicle_id, vehicleId),
        lte(assignments.starts_on, day),
        or(isNull(assignments.ends_on), gte(assignments.ends_on, day)),
      ),
    )
    .orderBy(desc(assignments.starts_on), desc(assignments.id))
    .get();
}

/**
 * Asigna el conductor al vehículo desde `startsOn`. Si el vehículo tenía conductor,
 * esa asignación termina el mismo día: el día del relevo es de los dos. Los
 * errores salen en este orden, con 409.
 */
export function assign(tx: Tx, driver: Driver, vehicle: Vehicle, startsOn: string): Assignment {
  if (!driver.active) fail(409, "El conductor está inactivo");
  if (vehicle.status === "retired") fail(409, "El vehículo está dado de baja");
  if (vehicle.type === "heavy_truck" && driver.license_type !== "E") {
    fail(409, "Un camión pesado requiere licencia tipo E");
  }

  const driverCurrent = currentAssignment(tx, { driverId: driver.id });
  if (driverCurrent) {
    if (driverCurrent.vehicle_id === vehicle.id) fail(409, "El conductor ya está asignado a este vehículo");
    const other = tx
      .select({ plate: vehicles.plate })
      .from(vehicles)
      .where(eq(vehicles.id, driverCurrent.vehicle_id))
      .get();
    fail(409, `El conductor ya está asignado al vehículo ${other?.plate ?? ""}`);
  }

  const vehicleCurrent = currentAssignment(tx, { vehicleId: vehicle.id });
  if (vehicleCurrent) {
    if (startsOn < vehicleCurrent.starts_on) fail(409, "La fecha es anterior a la asignación vigente del vehículo");
    tx.update(assignments).set({ ends_on: startsOn }).where(eq(assignments.id, vehicleCurrent.id)).run();
  }

  return tx
    .insert(assignments)
    .values({ driver_id: driver.id, vehicle_id: vehicle.id, starts_on: startsOn })
    .returning()
    .get();
}

/** Termina la asignación el día `endsOn` (YYYY-MM-DD), que puede ser el de inicio. */
export function endAssignment(tx: Tx, assignment: Assignment, endsOn: string): Assignment {
  if (assignment.ends_on !== null) fail(409, "La asignación ya terminó");
  if (endsOn < assignment.starts_on) fail(409, "La fecha de fin es anterior al inicio");
  return tx.update(assignments).set({ ends_on: endsOn }).where(eq(assignments.id, assignment.id)).returning().get() ?? assignment;
}

/**
 * Cierra la asignación vigente del vehículo o del conductor, si tiene, con la
 * fecha `today`: al dar de baja un vehículo o desactivar un conductor (plan §8.23).
 * Una asignación que empieza después de hoy se cierra el día que empieza, para que
 * no termine antes de empezar.
 */
export function closeCurrentAssignment(tx: Tx, owner: Owner, today: string): void {
  const current = currentAssignment(tx, owner);
  if (!current) return;
  const endsOn = current.starts_on > today ? current.starts_on : today;
  tx.update(assignments).set({ ends_on: endsOn }).where(eq(assignments.id, current.id)).run();
}

/** Las asignaciones como las devuelve la API, con el nombre del conductor y la placa. */
export function assignmentsOut(db: Db | Tx, where: SQL) {
  return db
    .select({
      id: assignments.id,
      driver_id: assignments.driver_id,
      driver_name: sql<string>`${drivers.first_name} || ' ' || ${drivers.last_name}`,
      vehicle_id: assignments.vehicle_id,
      plate: vehicles.plate,
      starts_on: assignments.starts_on,
      ends_on: assignments.ends_on,
    })
    .from(assignments)
    .innerJoin(drivers, eq(drivers.id, assignments.driver_id))
    .innerJoin(vehicles, eq(vehicles.id, assignments.vehicle_id))
    .where(where)
    .orderBy(desc(assignments.starts_on), desc(assignments.id))
    .all();
}

/** Una asignación como la devuelve la API. */
export function assignmentOut(db: Db | Tx, assignmentId: number) {
  const [row] = assignmentsOut(db, eq(assignments.id, assignmentId));
  if (!row) throw new Error(`La asignación ${assignmentId} no existe`);
  return row;
}
