import { desc, eq } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { BASES, vehicle_valuations, vehicles, type Base } from "../db/schema.ts";
import { fail } from "../errors.ts";
import { fromCents } from "../money.ts";
import type { Vehicle } from "./vehicles.ts";

export type Valuation = typeof vehicle_valuations.$inferSelect;

/** Una valoración como la devuelve la API. */
export function valuationOut(valuation: Valuation) {
  return {
    id: valuation.id,
    valued_on: valuation.valued_on,
    value_usd: fromCents(valuation.value_cents),
    odometer_km: valuation.odometer_km,
    notes: valuation.notes,
    created_at: valuation.created_at.toISOString(),
  };
}

/** El historial de un vehículo, la más reciente primero. */
export function vehicleValuations(db: Db | Tx, vehicleId: number): Valuation[] {
  return db
    .select()
    .from(vehicle_valuations)
    .where(eq(vehicle_valuations.vehicle_id, vehicleId))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
}

/**
 * Registra una valoración con el kilometraje que el vehículo tiene ahora: el valor
 * depende de él, y así no hay que pedirlo.
 */
export function recordValuation(
  tx: Tx,
  vehicle: Vehicle,
  data: { value_usd: number; valued_on: string; notes: string },
  today: string,
): Valuation {
  if (data.valued_on > today) fail(422, "La fecha de la valoración no puede ser futura");
  return tx
    .insert(vehicle_valuations)
    .values({
      vehicle_id: vehicle.id,
      valued_on: data.valued_on,
      value_cents: data.value_usd,
      odometer_km: vehicle.odometer_km,
      notes: data.notes,
    })
    .returning()
    .get();
}

/**
 * El valor vigente de cada vehículo valorado, del más caro al más barato, con los
 * totales por sede y de la flota. Los dados de baja cuentan: se pueden vender.
 */
export function fleetValuation(db: Db) {
  const rows = db
    .select({ vehicle: vehicles, valuation: vehicle_valuations })
    .from(vehicle_valuations)
    .innerJoin(vehicles, eq(vehicles.id, vehicle_valuations.vehicle_id))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();

  // Las filas vienen de la más reciente a la más vieja: la primera de cada vehículo
  // es la vigente.
  const latest = new Map<number, (typeof rows)[number]>();
  for (const row of rows) if (!latest.has(row.vehicle.id)) latest.set(row.vehicle.id, row);
  const current = [...latest.values()].sort(
    (a, b) => b.valuation.value_cents - a.valuation.value_cents || a.vehicle.plate.localeCompare(b.vehicle.plate),
  );

  const byBase = Object.fromEntries(BASES.map((base) => [base, 0])) as Record<Base, number>;
  for (const { vehicle, valuation } of current) byBase[vehicle.base] += valuation.value_cents;
  const total = Object.values(byBase).reduce((sum, cents) => sum + cents, 0);

  return {
    items: current.map(({ vehicle, valuation }) => ({
      vehicle_id: vehicle.id,
      plate: vehicle.plate,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      type: vehicle.type,
      base: vehicle.base,
      ...valuationOut(valuation),
    })),
    totals: {
      by_base: BASES.map((base) => ({ base, value_usd: fromCents(byBase[base]) })),
      value_usd: fromCents(total),
    },
  };
}
