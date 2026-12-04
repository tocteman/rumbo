// Valor de mercado de la flota. Cada avalúo es una fila: el vigente es el último por
// fecha y, si hay dos el mismo día, el último insertado. No se sobrescribe el anterior.
//
// El valor se guarda en céntimos y sale como el texto de dinero de la API. Lo usan
// /api/vehicles/:id, /api/fleet, /api/dashboard y el importador.

import { desc, eq, inArray, ne } from "drizzle-orm";
import { BASES, vehicle_valuations, vehicles, type ValuationConfidence, type ValuationMethod } from "../db/schema.ts";
import type { Db, Tx } from "../db/index.ts";
import { fromCents } from "../money.ts";

export type Valuation = typeof vehicle_valuations.$inferSelect;

export type ValuationOut = {
  id: number;
  vehicle_id: number;
  value_usd: string;
  valued_on: string;
  confidence: ValuationConfidence;
  method: ValuationMethod;
  source: string;
  source_url: string | null;
  notes: string;
  created_at: string;
};

export function valuationOut(valuation: Valuation): ValuationOut {
  return {
    id: valuation.id,
    vehicle_id: valuation.vehicle_id,
    value_usd: fromCents(valuation.value_cents),
    valued_on: valuation.valued_on,
    confidence: valuation.confidence,
    method: valuation.method,
    source: valuation.source,
    source_url: valuation.source_url,
    notes: valuation.notes,
    created_at: valuation.created_at.toISOString(),
  };
}

/**
 * El último avalúo de cada vehículo. Trae todos los de los ids y se queda con el
 * primero: con 30-40 vehículos es más simple que una ventana de SQL y no repite una
 * consulta por fila.
 */
export function latestValuations(db: Db | Tx, vehicleIds: number[]): Map<number, Valuation> {
  if (vehicleIds.length === 0) return new Map();
  const rows = db
    .select()
    .from(vehicle_valuations)
    .where(inArray(vehicle_valuations.vehicle_id, vehicleIds))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
  const latest = new Map<number, Valuation>();
  for (const row of rows) if (!latest.has(row.vehicle_id)) latest.set(row.vehicle_id, row);
  return latest;
}

/** El historial de un vehículo, del avalúo más reciente al más viejo. */
export function valuationsForVehicle(db: Db | Tx, vehicleId: number): Valuation[] {
  return db
    .select()
    .from(vehicle_valuations)
    .where(eq(vehicle_valuations.vehicle_id, vehicleId))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all();
}

export type NewValuation = {
  valueCents: number;
  valuedOn: string;
  confidence: ValuationConfidence;
  method: ValuationMethod;
  source: string;
  sourceUrl: string | null;
  notes: string;
  createdById: number | null;
};

/** Inserta un avalúo. La fecha futura y el vehículo se comprueban en la ruta. */
export function insertValuation(tx: Tx, vehicleId: number, data: NewValuation): Valuation {
  return tx
    .insert(vehicle_valuations)
    .values({
      vehicle_id: vehicleId,
      value_cents: data.valueCents,
      valued_on: data.valuedOn,
      confidence: data.confidence,
      method: data.method,
      source: data.source,
      source_url: data.sourceUrl,
      notes: data.notes,
      created_by_id: data.createdById,
    })
    .returning()
    .get();
}

export type FleetValue = {
  total_usd: string;
  by_base: { base: string; value_usd: string; vehicles: number }[];
  valued_vehicles: number;
  unvalued_vehicles: number;
  as_of: string | null;
};

/**
 * El valor de la flota que trabaja: vehículos no dados de baja y con avalúo. Las
 * unidades sin avalúo no suman y se cuentan aparte, para que el tablero no esconda
 * que falta valorar alguna.
 */
export function fleetValue(db: Db | Tx): FleetValue {
  const fleet = db
    .select({ id: vehicles.id, base: vehicles.base })
    .from(vehicles)
    .where(ne(vehicles.status, "retired"))
    .all();
  const byId = new Map(fleet.map((vehicle) => [vehicle.id, vehicle]));
  const latest = latestValuations(
    db,
    fleet.map((vehicle) => vehicle.id),
  );

  let total = 0;
  const perBase = new Map<string, { cents: number; vehicles: number }>();
  let asOf: string | null = null;
  for (const [vehicleId, valuation] of latest) {
    const vehicle = byId.get(vehicleId);
    if (!vehicle) continue;
    total += valuation.value_cents;
    const current = perBase.get(vehicle.base) ?? { cents: 0, vehicles: 0 };
    current.cents += valuation.value_cents;
    current.vehicles += 1;
    perBase.set(vehicle.base, current);
    if (asOf === null || valuation.valued_on > asOf) asOf = valuation.valued_on;
  }

  return {
    total_usd: fromCents(total),
    by_base: BASES.flatMap((base) => {
      const current = perBase.get(base);
      return current ? [{ base, value_usd: fromCents(current.cents), vehicles: current.vehicles }] : [];
    }),
    valued_vehicles: latest.size,
    unvalued_vehicles: fleet.length - latest.size,
    as_of: asOf,
  };
}
