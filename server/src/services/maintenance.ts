// Mantenimiento preventivo: los tipos de servicio, los planes por omisión y las
// cuentas de fechas. Por ahora solo lo que usa el seed; la fase 4 agrega el resto.

import type { MaintenanceKind, VehicleType } from "../db/schema.ts";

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
