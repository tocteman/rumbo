// El valor de mercado de los vehículos. Cada valoración queda en el historial; el
// valor actual de un vehículo es el de su valoración más reciente.

import { desc, eq, inArray } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { vehicle_valuations } from "../db/schema.ts";
import { fromCents } from "../money.ts";

export type Valuation = typeof vehicle_valuations.$inferSelect;

/** La valoración como la devuelve la API. */
export function valuationOut(valuation: Valuation) {
  return {
    id: valuation.id,
    valued_on: valuation.valued_on,
    value_usd: fromCents(valuation.value_cents),
    basis: valuation.basis,
    confidence: valuation.confidence,
    notes: valuation.notes,
    created_at: valuation.created_at.toISOString(),
  };
}

export type ValuationOut = ReturnType<typeof valuationOut>;

/** Las valoraciones de un vehículo, de la más reciente a la más vieja. */
export function valuationsOf(db: Db | Tx, vehicleId: number): Valuation[] {
  return db
    .select()
    .from(vehicle_valuations)
    .where(eq(vehicle_valuations.vehicle_id, vehicleId))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
}

/** La valoración más reciente de cada vehículo que tiene alguna. */
export function latestValuations(db: Db | Tx, vehicleIds: number[]): Map<number, Valuation> {
  const latest = new Map<number, Valuation>();
  if (vehicleIds.length === 0) return latest;
  const rows = db
    .select()
    .from(vehicle_valuations)
    .where(inArray(vehicle_valuations.vehicle_id, vehicleIds))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
  for (const row of rows) if (!latest.has(row.vehicle_id)) latest.set(row.vehicle_id, row);
  return latest;
}
