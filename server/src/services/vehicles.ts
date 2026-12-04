import { and, asc, count, eq, ne, type SQL } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { vehicles, type Base, type VehicleStatus, type VehicleType } from "../db/schema.ts";
import { matchesAny } from "../db/search.ts";
import { fail } from "../errors.ts";
import type { Page } from "../schemas/common.ts";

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

export type VehicleListQuery = {
  status?: VehicleStatus | undefined;
  base?: Base | undefined;
  type?: VehicleType | undefined;
  q?: string | undefined;
  page: number;
  page_size: number;
};

/**
 * Una página de la flota, como GET /api/vehicles. La usan la ruta y la herramienta
 * search_vehicles del MCP: la consulta vive en un solo lugar.
 */
export function listVehicles(db: Db | Tx, query: VehicleListQuery): Page<ReturnType<typeof vehicleOut>> {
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
  return { items: items.map(vehicleOut), total, page: query.page, page_size: query.page_size };
}
