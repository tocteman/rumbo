import { desc, eq } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { vehicle_valuations } from "../db/schema.ts";
import { fromCents, toCents } from "../money.ts";
import type { ValuationIn } from "../schemas/valuations.ts";

export type VehicleValuation = typeof vehicle_valuations.$inferSelect;

export function valuationOut(valuation: VehicleValuation) {
  return {
    id: valuation.id,
    vehicle_id: valuation.vehicle_id,
    valued_on: valuation.valued_on,
    odometer_km: valuation.odometer_km,
    value_usd: fromCents(valuation.value_cents),
    source: valuation.source,
    created_at: valuation.created_at.toISOString(),
  };
}

export function valuationsForVehicle(db: Db | Tx, vehicleId: number): VehicleValuation[] {
  return db
    .select()
    .from(vehicle_valuations)
    .where(eq(vehicle_valuations.vehicle_id, vehicleId))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
}

export function allValuations(db: Db): VehicleValuation[] {
  return db
    .select()
    .from(vehicle_valuations)
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
}

export function createValuation(db: Db | Tx, vehicleId: number, data: ValuationIn): VehicleValuation {
  return db
    .insert(vehicle_valuations)
    .values({
      vehicle_id: vehicleId,
      valued_on: data.valued_on,
      odometer_km: data.odometer_km,
      value_cents: toCents(data.value_usd) as number,
      source: data.source,
    })
    .returning()
    .get();
}
