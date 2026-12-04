import { z } from "zod";
import { BASES, MAINTENANCE_KINDS, type MaintenanceKind } from "../db/schema.ts";
import { fail } from "../errors.ts";
import { MoneyError, toCents } from "../money.ts";
import { KINDS, type PlanFields } from "../services/maintenance.ts";
import type { Vehicle } from "../services/vehicles.ts";
import { checkPeriod, idParam, int, intField, pageQuery, periodQuery } from "./common.ts";

// El formulario del mantenimiento manda los números como texto y "" cuando un campo
// está vacío. Por eso el cuerpo no pasa por un esquema de tipos estricto: zod solo
// comprueba que sea un objeto JSON, y estas funciones leen cada campo, en el orden
// de Python, con sus mismos textos de error (422 con {"detail": "texto"}).

export const vehicleParam = z.object({ vehicle_id: idParam() });
export const planParam = z.object({ plan_id: idParam() });

// `status` no se valida, como en Python: un valor desconocido da una página vacía.
export const fleetQuery = z.object({
  q: z.string().optional(),
  status: z.string().optional(),
  ...pageQuery,
});

/** GET /api/maintenance/records: los registros de toda la flota. */
export const recordListQuery = z
  .object({
    // 0 se ignora, como en las otras listas.
    vehicle_id: intField(int()).optional(),
    kind: z.enum(MAINTENANCE_KINDS).optional(),
    base: z.enum(BASES).optional(),
    ...periodQuery,
    ...pageQuery,
  })
  .superRefine(checkPeriod);

/** Cualquier objeto JSON; los campos los leen las funciones de abajo. */
export const jsonObject = z.looseObject({});

export type Body = Record<string, unknown>;

const INTEGER = /^\s*[+-]?\d+\s*$/;

/**
 * Un entero, en número o en texto de dígitos con espacios alrededor (`" 5 "`).
 * Rechaza `5.7`, `"5.5"`, `true` y `"abc"` (plan §8.10): devuelve `null`.
 */
export function parseIntLike(value: unknown): number | null {
  let number: number;
  if (typeof value === "number") number = value;
  else if (typeof value === "string" && INTEGER.test(value)) number = Number(value);
  else return null;
  return Number.isSafeInteger(number) ? number : null;
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === "";
}

/** Un intervalo: vacío da `null`; si no, un entero mayor que cero. */
export function parsePositiveInt(value: unknown, name: string): number | null {
  if (isEmpty(value)) return null;
  const number = parseIntLike(value);
  if (number === null) fail(422, `${name} debe ser un número`);
  if (number <= 0) fail(422, `${name} debe ser mayor que cero`);
  return number;
}

// Lo que acepta strptime("%Y-%m-%d") de Python: mes y día con uno o dos dígitos.
const DATE = /^(\d{4})-(1[0-2]|0?[1-9])-(3[01]|[12]\d|0?[1-9])$/;

/**
 * Una fecha `YYYY-MM-DD` (también `2026-2-3`), que se devuelve con ceros. Vacía da
 * `null`. Una fecha que no existe (`2026-02-30`) o que no es texto da 422.
 */
export function parseDate(value: unknown): string | null {
  if (isEmpty(value)) return null;
  const match = typeof value === "string" ? DATE.exec(value) : null;
  if (match) {
    const [year, month, day] = match.slice(1).map(Number) as [number, number, number];
    const date = new Date(Date.UTC(year, month - 1, day));
    // Date.UTC corre los días que sobran al mes siguiente: así se ve que no existen.
    if (year >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  fail(422, `Fecha inválida: ${String(value)}`);
}

function parseKind(value: unknown): MaintenanceKind {
  if (typeof value !== "string" || !Object.hasOwn(KINDS, value)) fail(422, "Tipo de mantenimiento inválido");
  return value as MaintenanceKind;
}

/**
 * Los datos de un plan nuevo. Sin fecha del último servicio, es hoy (de Ecuador);
 * sin su kilometraje, el del vehículo.
 */
export function cleanPlan(data: Body, vehicle: Vehicle, today: string): PlanFields {
  const kind = parseKind(data.kind);
  const intervalKm = parsePositiveInt(data.interval_km, "El intervalo en km");
  const intervalMonths = parsePositiveInt(data.interval_months, "El intervalo en meses");
  if (intervalKm === null && intervalMonths === null) {
    fail(422, "El plan necesita un intervalo en km, en meses o ambos");
  }
  const lastDoneOn = parseDate(data.last_done_on) ?? today;
  let lastDoneKm: number | null = vehicle.odometer_km;
  if (!isEmpty(data.last_done_km)) lastDoneKm = parseIntLike(data.last_done_km);
  if (lastDoneKm === null) fail(422, "El kilometraje debe ser un número");
  return {
    kind,
    interval_km: intervalKm,
    interval_months: intervalMonths,
    last_done_on: lastDoneOn,
    last_done_km: lastDoneKm,
  };
}

const PLAN_FIELDS = ["kind", "interval_km", "interval_months", "last_done_on", "last_done_km"] as const;

/**
 * Los datos que reemplazan un plan (PUT). Tienen que venir las cinco claves (plan
 * §8.20): nada toma un valor por omisión. Los intervalos pueden ir vacíos, con la
 * regla de «al menos uno»; la fecha y el kilometraje, no.
 */
export function cleanPlanReplacement(data: Body): PlanFields {
  for (const field of PLAN_FIELDS) {
    if (!Object.hasOwn(data, field)) fail(422, `Falta el campo ${field}`);
  }
  const kind = parseKind(data.kind);
  const intervalKm = parsePositiveInt(data.interval_km, "El intervalo en km");
  const intervalMonths = parsePositiveInt(data.interval_months, "El intervalo en meses");
  if (intervalKm === null && intervalMonths === null) {
    fail(422, "El plan necesita un intervalo en km, en meses o ambos");
  }
  const lastDoneOn = parseDate(data.last_done_on);
  if (lastDoneOn === null) fail(422, "Falta el campo last_done_on");
  if (isEmpty(data.last_done_km)) fail(422, "Falta el campo last_done_km");
  const lastDoneKm = parseIntLike(data.last_done_km);
  if (lastDoneKm === null) fail(422, "El kilometraje debe ser un número");
  return {
    kind,
    interval_km: intervalKm,
    interval_months: intervalMonths,
    last_done_on: lastDoneOn,
    last_done_km: lastDoneKm,
  };
}

/** El `plan_id` de un registro: un entero, también en texto (`"1"`). Si no, ningún plan. */
export function parsePlanId(value: unknown): number | null {
  return parseIntLike(value);
}

export type RecordFields = {
  performedOn: string;
  odometerKm: number;
  shop: string;
  costCents: number;
  notes: string;
};

function parseCost(value: unknown): number | null {
  try {
    return toCents(value);
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

/**
 * Los datos de un servicio hecho, después de encontrar su plan. `today` es la fecha
 * de Ecuador: un servicio no puede ser de mañana (plan §8.6).
 */
export function cleanRecord(data: Body, today: string): RecordFields {
  const performedOn = parseDate(data.performed_on);
  if (performedOn === null) fail(422, "Falta la fecha del mantenimiento");
  if (performedOn > today) fail(422, "La fecha no puede ser futura");
  const odometerKm = parseIntLike(data.odometer_km);
  // El costo se lee en céntimos: más de dos decimales, "nan" o un negativo no pasan
  // (plan §8.15).
  const costCents = parseCost(data.cost_usd);
  if (odometerKm === null || costCents === null || odometerKm < 0) fail(422, "Kilometraje o costo inválido");
  const shop = typeof data.shop === "string" ? data.shop.trim() : "";
  if (shop === "") fail(422, "Indique el taller");
  let notes = "";
  if (typeof data.notes === "string") notes = data.notes.trim();
  else if (data.notes !== null && data.notes !== undefined) fail(422, "Las notas deben ser texto");
  return { performedOn, odometerKm, shop, costCents, notes };
}
