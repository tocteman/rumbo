import { desc, eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { vehicle_valuations } from "../db/schema.ts";
import { fromCents } from "../money.ts";

export type VehicleValuation = typeof vehicle_valuations.$inferSelect;

export function valuationsForVehicle(db: Db, vehicleId: number): VehicleValuation[] {
  return db
    .select()
    .from(vehicle_valuations)
    .where(eq(vehicle_valuations.vehicle_id, vehicleId))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
}

export function valuationOut(valuation: VehicleValuation) {
  return {
    id: valuation.id,
    vehicle_id: valuation.vehicle_id,
    estimated_value_usd: fromCents(valuation.estimated_value_cents),
    valued_on: valuation.valued_on,
    odometer_km: valuation.odometer_km,
    confidence: valuation.confidence,
    method: valuation.method,
    notes: valuation.notes,
    created_at: valuation.created_at.toISOString(),
  };
}
