import { eq } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { drivers } from "../db/schema.ts";
import { fail } from "../errors.ts";

export type Driver = typeof drivers.$inferSelect;

/** El conductor, o 404. Lo usan también los viajes. */
export function getDriverOr404(db: Db | Tx, driverId: number): Driver {
  const driver = db.select().from(drivers).where(eq(drivers.id, driverId)).get();
  if (!driver) fail(404, "Conductor no encontrado");
  return driver;
}

/** 409 si otro conductor ya tiene esa cédula; la propia se acepta. */
export function ensureUniqueCedula(db: Db | Tx, cedula: string, driverId?: number): void {
  const existing = db.select({ id: drivers.id }).from(drivers).where(eq(drivers.cedula, cedula)).get();
  if (existing && existing.id !== driverId) fail(409, `Ya existe un conductor con la cédula ${cedula}`);
}

export function fullName(driver: Pick<Driver, "first_name" | "last_name">): string {
  return `${driver.first_name} ${driver.last_name}`;
}

/** El conductor como lo devuelve la API. */
export function driverOut(driver: Driver) {
  return {
    id: driver.id,
    first_name: driver.first_name,
    last_name: driver.last_name,
    full_name: fullName(driver),
    cedula: driver.cedula,
    phone: driver.phone,
    license_type: driver.license_type,
    license_expires_on: driver.license_expires_on,
    base: driver.base,
    active: driver.active,
    created_at: driver.created_at.toISOString(),
  };
}
