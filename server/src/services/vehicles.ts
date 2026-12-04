import { eq } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { vehicles } from "../db/schema.ts";
import { fail } from "../errors.ts";

export type Vehicle = typeof vehicles.$inferSelect;

/** El vehículo, o 404. Lo usan también órdenes, viajes y mantenimiento. */
export function getVehicleOr404(db: Db | Tx, vehicleId: number): Vehicle {
  const vehicle = db.select().from(vehicles).where(eq(vehicles.id, vehicleId)).get();
  if (!vehicle) fail(404, "Vehículo no encontrado");
  return vehicle;
}

/** El vehículo como lo devuelve la API. */
export function vehicleOut(vehicle: Vehicle) {
  return {
    id: vehicle.id,
    plate: vehicle.plate,
    vin: vehicle.vin,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    type: vehicle.type,
    base: vehicle.base,
    odometer_km: vehicle.odometer_km,
    status: vehicle.status,
    created_at: vehicle.created_at.toISOString(),
  };
}
