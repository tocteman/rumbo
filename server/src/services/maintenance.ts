// Mantenimiento preventivo: los tipos de servicio, los planes por omisión, el estado
// de cada plan y el registro de un servicio hecho. Lo usan las rutas de
// /api/maintenance, el tablero, las órdenes de trabajo y el seed.

import { and, asc, count, desc, eq, lte, lt, ne, type SQL } from "drizzle-orm";
import { daysBetween, utcNow } from "../clock.ts";
import type { Db, Tx } from "../db/index.ts";
import {
  type Base,
  maintenance_plans,
  maintenance_records,
  odometer_readings,
  vehicles,
  type MaintenanceKind,
  type VehicleType,
} from "../db/schema.ts";
import { dayIn, type Period } from "../db/period.ts";
import { matchesAny } from "../db/search.ts";
import { fail } from "../errors.ts";
import { fromCents } from "../money.ts";
import type { Vehicle } from "./vehicles.ts";

// Este orden es el de GET /api/maintenance/kinds.
export const KINDS: Readonly<Record<MaintenanceKind, string>> = {
  oil: "Cambio de aceite y filtros",
  brakes: "Frenos",
  clutch: "Embrague",
  tires: "Llantas",
  alignment: "Alineación y balanceo",
  general: "Revisión general",
};

export type DefaultPlan = readonly [kind: MaintenanceKind, intervalKm: number, intervalMonths: number | null];

// Planes por omisión según el tipo de vehículo: (tipo, cada km, cada meses). Frenos y
// embrague con intervalos más cortos que los del fabricante porque las unidades hacen
// rutas de sierra (Cuenca - Guayaquil, Cuenca - Loja).
export const DEFAULT_PLANS: Readonly<Record<VehicleType, readonly DefaultPlan[]>> = {
  heavy_truck: [
    ["oil", 10000, 4],
    ["brakes", 20000, 6],
    ["clutch", 60000, null],
    ["tires", 60000, null],
    ["alignment", 15000, 6],
    ["general", 30000, 12],
  ],
  light_truck: [
    ["oil", 7000, 4],
    ["brakes", 20000, 6],
    ["clutch", 50000, null],
    ["tires", 50000, null],
    ["alignment", 10000, 6],
    ["general", 20000, 12],
  ],
  van: [
    ["oil", 8000, 6],
    ["brakes", 25000, 12],
    ["tires", 45000, null],
    ["alignment", 10000, 6],
    ["general", 20000, 12],
  ],
  pickup: [
    ["oil", 5000, 6],
    ["brakes", 25000, 12],
    ["tires", 45000, null],
    ["alignment", 10000, 6],
    ["general", 20000, 12],
  ],
};

/**
 * Suma meses a una fecha YYYY-MM-DD (`months` puede ser negativo). Si el día no
 * existe en el mes de llegada, queda en el último: 31 de enero + 1 = 28 de febrero.
 * Trabaja con los números del texto, sin pasar por un Date ni por la zona horaria.
 */
export function addMonths(day: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match || !Number.isInteger(months)) throw new RangeError(`Fecha inválida: ${day}`);
  const [year, month, date] = match.slice(1).map(Number) as [number, number, number];
  const index = month - 1 + months;
  // División y resto hacia abajo, como en Python: -1 meses desde enero es diciembre.
  const newYear = year + Math.floor(index / 12);
  const newMonth = (((index % 12) + 12) % 12) + 1;
  const newDate = Math.min(date, daysInMonth(newYear, newMonth));
  return `${String(newYear).padStart(4, "0")}-${pad(newMonth)}-${pad(newDate)}`;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

// ---------------------------------------------------------------------------
// El estado de un plan

// Un plan está «por vencer» si le faltan estos días o estos km.
export const DUE_SOON_DAYS = 15;
export const DUE_SOON_KM = 1000;

export type MaintenanceStatus = "ok" | "due_soon" | "overdue";

const STATUS_ORDER: Readonly<Record<MaintenanceStatus, number>> = { overdue: 0, due_soon: 1, ok: 2 };

export type MaintenancePlan = typeof maintenance_plans.$inferSelect;
export type MaintenanceRecord = typeof maintenance_records.$inferSelect;

type PlanIntervals = Pick<MaintenancePlan, "interval_km" | "interval_months" | "last_done_on" | "last_done_km">;

export type PlanStatus = {
  next_due_on: string | null;
  next_due_km: number | null;
  days_left: number | null;
  km_left: number | null;
  status: MaintenanceStatus;
};

/**
 * El próximo vencimiento de un plan: por fecha, por km o por lo que ocurra primero.
 * `today` es la fecha de Ecuador (YYYY-MM-DD); la ruta pasa `localToday()`.
 */
export function computeStatus(plan: PlanIntervals, currentKm: number, today: string): PlanStatus {
  const result: PlanStatus = { next_due_on: null, next_due_km: null, days_left: null, km_left: null, status: "ok" };
  let overdue = false;
  let dueSoon = false;

  // Un intervalo de 0 cuenta como sin intervalo, igual que en Python.
  if (plan.interval_months) {
    const nextDueOn = addMonths(plan.last_done_on, plan.interval_months);
    const daysLeft = daysBetween(today, nextDueOn);
    result.next_due_on = nextDueOn;
    result.days_left = daysLeft;
    if (daysLeft < 0) overdue = true;
    else if (daysLeft <= DUE_SOON_DAYS) dueSoon = true;
  }

  if (plan.interval_km) {
    const nextDueKm = plan.last_done_km + plan.interval_km;
    const kmLeft = nextDueKm - currentKm;
    result.next_due_km = nextDueKm;
    result.km_left = kmLeft;
    if (kmLeft < 0) overdue = true;
    else if (kmLeft <= DUE_SOON_KM) dueSoon = true;
  }

  if (overdue) result.status = "overdue";
  else if (dueSoon) result.status = "due_soon";
  return result;
}

/**
 * La clave de orden de la flota y del tablero: estado, días y km que faltan. Solo
 * lo que no tiene fecha (o km) va al final; un `days_left` de 0 se queda en 0.
 */
export function urgency(plan: Pick<PlanStatus, "status" | "days_left" | "km_left">): [number, number, number] {
  return [STATUS_ORDER[plan.status], plan.days_left ?? 99999, plan.km_left ?? 9999999];
}

/** Para `sort`: del plan más urgente al menos urgente. */
export function byUrgency(a: Parameters<typeof urgency>[0], b: Parameters<typeof urgency>[0]): number {
  const [ka, kb] = [urgency(a), urgency(b)];
  for (let i = 0; i < ka.length; i++) {
    const diff = (ka[i] as number) - (kb[i] as number);
    if (diff !== 0) return diff;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Cómo salen en la API

function kindLabel(kind: string): string {
  return Object.hasOwn(KINDS, kind) ? KINDS[kind as MaintenanceKind] : kind;
}

/** El plan como lo devuelve la API, sin estado. */
export function planOut(plan: MaintenancePlan) {
  return {
    id: plan.id,
    vehicle_id: plan.vehicle_id,
    kind: plan.kind,
    interval_km: plan.interval_km,
    interval_months: plan.interval_months,
    last_done_on: plan.last_done_on,
    last_done_km: plan.last_done_km,
    created_at: plan.created_at.toISOString(),
    kind_label: kindLabel(plan.kind),
  };
}

/** El plan con su estado, calculado con el kilometraje del vehículo. */
export function planWithStatus(plan: MaintenancePlan, currentKm: number, today: string) {
  return { ...planOut(plan), ...computeStatus(plan, currentKm, today) };
}

/** El registro como lo devuelve la API. */
export function recordOut(record: MaintenanceRecord) {
  return {
    id: record.id,
    plan_id: record.plan_id,
    vehicle_id: record.vehicle_id,
    kind: record.kind,
    performed_on: record.performed_on,
    odometer_km: record.odometer_km,
    shop: record.shop,
    cost_usd: fromCents(record.cost_cents),
    notes: record.notes,
    created_at: record.created_at.toISOString(),
    kind_label: kindLabel(record.kind),
  };
}

// ---------------------------------------------------------------------------
// Consultas

/** El plan, o 404. */
export function getPlanOr404(db: Db | Tx, planId: number): MaintenancePlan {
  const plan = db.select().from(maintenance_plans).where(eq(maintenance_plans.id, planId)).get();
  if (!plan) fail(404, "Plan no encontrado");
  return plan;
}

/** Los planes del vehículo, en orden de creación. */
export function plansForVehicle(db: Db | Tx, vehicleId: number): MaintenancePlan[] {
  return db
    .select()
    .from(maintenance_plans)
    .where(eq(maintenance_plans.vehicle_id, vehicleId))
    .orderBy(asc(maintenance_plans.id))
    .all();
}

export type FleetPlan = ReturnType<typeof fleetPlanOut>;

function fleetPlanOut(
  plan: MaintenancePlan,
  vehicle: Pick<Vehicle, "plate" | "make" | "model" | "odometer_km">,
  today: string,
) {
  const { kind_label: label, ...columns } = planOut(plan);
  return {
    ...columns,
    plate: vehicle.plate,
    make: vehicle.make,
    model: vehicle.model,
    odometer_km: vehicle.odometer_km,
    kind_label: label,
    ...computeStatus(plan, vehicle.odometer_km, today),
  };
}

/**
 * Los planes de toda la flota con su estado, del más urgente al menos urgente. Sin
 * los vehículos dados de baja. `q` busca en la placa, sin mayúsculas ni tildes.
 */
export function fleetPlans(db: Db | Tx, { q, today }: { q?: string; today: string }): FleetPlan[] {
  const conditions: (SQL | undefined)[] = [ne(vehicles.status, "retired"), matchesAny(q, [vehicles.plate])];
  const rows = db
    .select({
      plan: maintenance_plans,
      vehicle: { plate: vehicles.plate, make: vehicles.make, model: vehicles.model, odometer_km: vehicles.odometer_km },
    })
    .from(maintenance_plans)
    .innerJoin(vehicles, eq(vehicles.id, maintenance_plans.vehicle_id))
    .where(and(...conditions))
    // Con el id, los empates de urgencia salen siempre en el mismo orden.
    .orderBy(asc(maintenance_plans.id))
    .all();
  // sort es estable: los empates quedan por id.
  return rows.map((row) => fleetPlanOut(row.plan, row.vehicle, today)).sort(byUrgency);
}

/** Los registros del vehículo, del más reciente al más antiguo. */
export function recordsForVehicle(db: Db | Tx, vehicleId: number): MaintenanceRecord[] {
  return db
    .select()
    .from(maintenance_records)
    .where(eq(maintenance_records.vehicle_id, vehicleId))
    .orderBy(desc(maintenance_records.performed_on), desc(maintenance_records.id))
    .all();
}

export type RecordFilters = Period & {
  vehicle_id?: number | undefined;
  kind?: MaintenanceKind | undefined;
  base?: Base | undefined;
  page: number;
  page_size: number;
};

/**
 * Los registros de toda la flota, del más reciente al más antiguo, cada uno con la
 * placa de su vehículo. `from` y `to` filtran por `performed_on`.
 */
export function fleetRecords(db: Db | Tx, filters: RecordFilters) {
  const where = and(
    filters.vehicle_id ? eq(maintenance_records.vehicle_id, filters.vehicle_id) : undefined,
    filters.kind ? eq(maintenance_records.kind, filters.kind) : undefined,
    filters.base ? eq(vehicles.base, filters.base) : undefined,
    dayIn(maintenance_records.performed_on, filters),
  );
  const total =
    db
      .select({ n: count() })
      .from(maintenance_records)
      .innerJoin(vehicles, eq(vehicles.id, maintenance_records.vehicle_id))
      .where(where)
      .get()?.n ?? 0;
  const rows = db
    .select({ record: maintenance_records, plate: vehicles.plate })
    .from(maintenance_records)
    .innerJoin(vehicles, eq(vehicles.id, maintenance_records.vehicle_id))
    .where(where)
    .orderBy(desc(maintenance_records.performed_on), desc(maintenance_records.id))
    .limit(filters.page_size)
    .offset((filters.page - 1) * filters.page_size)
    .all();
  return {
    items: rows.map(({ record, plate }) => ({ ...recordOut(record), plate })),
    total,
    page: filters.page,
    page_size: filters.page_size,
  };
}

// ---------------------------------------------------------------------------
// Escrituras

export type PlanFields = Pick<
  typeof maintenance_plans.$inferInsert,
  "kind" | "interval_km" | "interval_months" | "last_done_on" | "last_done_km"
>;

/** Inserta un plan del vehículo. */
export function insertPlan(db: Db | Tx, vehicleId: number, fields: PlanFields): MaintenancePlan {
  return db
    .insert(maintenance_plans)
    .values({ vehicle_id: vehicleId, ...fields })
    .returning()
    .get();
}

/**
 * Crea los planes por omisión del tipo de vehículo, hechos hoy con el kilometraje
 * actual. No repite los tipos que el vehículo ya tiene. Devuelve todos sus planes.
 */
export function createDefaultPlans(tx: Tx, vehicle: Vehicle, today: string): MaintenancePlan[] {
  const existing = new Set(plansForVehicle(tx, vehicle.id).map((plan) => plan.kind));
  // Un tipo de vehículo sin planes por omisión no crea nada.
  const defaults: readonly DefaultPlan[] = DEFAULT_PLANS[vehicle.type] ?? [];
  for (const [kind, intervalKm, intervalMonths] of defaults) {
    if (existing.has(kind)) continue;
    insertPlan(tx, vehicle.id, {
      kind,
      interval_km: intervalKm,
      interval_months: intervalMonths,
      last_done_on: today,
      last_done_km: vehicle.odometer_km,
    });
  }
  return plansForVehicle(tx, vehicle.id);
}

/** Un servicio hecho, ya validado. */
export type RecordInput = {
  plan: MaintenancePlan;
  performedOn: string; // YYYY-MM-DD, no futura
  odometerKm: number;
  shop: string;
  costCents: number;
  notes: string;
};

/**
 * Registra un servicio hecho. Reinicia el plan, salvo que el registro sea anterior
 * a su último servicio, y sube el kilometraje del vehículo si el del registro es
 * mayor, con su lectura en el historial. Recibe la transacción de afuera: completar
 * una orden de trabajo la llama dentro de la suya (plan §8.21).
 */
export function registerRecord(tx: Tx, input: RecordInput): MaintenanceRecord {
  const { plan, performedOn, odometerKm } = input;
  const record = tx
    .insert(maintenance_records)
    .values({
      plan_id: plan.id,
      vehicle_id: plan.vehicle_id,
      kind: plan.kind,
      performed_on: performedOn,
      odometer_km: odometerKm,
      shop: input.shop,
      cost_cents: input.costCents,
      notes: input.notes,
    })
    .returning()
    .get();
  // Un registro atrasado (de antes del último servicio) no reinicia el plan.
  tx.update(maintenance_plans)
    .set({ last_done_on: performedOn, last_done_km: odometerKm })
    .where(and(eq(maintenance_plans.id, plan.id), lte(maintenance_plans.last_done_on, performedOn)))
    .run();
  const raised = tx
    .update(vehicles)
    .set({ odometer_km: odometerKm })
    .where(and(eq(vehicles.id, plan.vehicle_id), lt(vehicles.odometer_km, odometerKm)))
    .run();
  if (raised.changes > 0) {
    tx.insert(odometer_readings)
      .values({ vehicle_id: plan.vehicle_id, reading_km: odometerKm, recorded_at: utcNow(), source: "maintenance" })
      .run();
  }
  return record;
}
