import { z } from "zod";
import { localToday } from "../clock.ts";
import { BASES, VEHICLE_STATUSES, VEHICLE_TYPES } from "../db/schema.ts";
import { dateTimeWithZone, idParam, int, intField, pageQuery } from "./common.ts";

export const PLATE_RE = /^[A-Z]{3}-\d{4}$/;

const plate = z
  .string()
  .trim()
  .toUpperCase()
  .regex(PLATE_RE, { error: "La placa debe tener el formato ABC-1234" });

// El tope se calcula en cada petición, no al cargar el módulo: un servidor que
// arrancó en diciembre tiene que aceptar el año nuevo.
function inYearRange(year: number): boolean {
  return year >= 1990 && year <= Number(localToday().slice(0, 4)) + 1;
}

const year = intField(int().refine(inYearRange, { error: "Año fuera de rango" }));
const make = z.string().min(1).max(60);
const model = z.string().min(1).max(60);
const vin = z.string().trim().toUpperCase().min(1).max(60).nullable();
const type = z.enum(VEHICLE_TYPES);
const base = z.enum(BASES);
const status = z.enum(VEHICLE_STATUSES);

export const vehicleParam = z.object({ vehicle_id: idParam() });

export const vehicleListQuery = z.object({
  status: status.optional(),
  base: base.optional(),
  type: type.optional(),
  q: z.string().optional(),
  ...pageQuery,
});

export const vehicleCreate = z.strictObject({
  plate,
  vin: vin.optional(),
  make,
  model,
  year,
  type,
  base,
  odometer_km: intField(int().min(0)),
  status: status.default("active"),
});

// La placa no se puede cambiar, y el kilometraje se cambia con una lectura: los
// dos son campos de más. Solo vin acepta null para borrar el valor.
export const vehicleUpdate = z.strictObject({
  vin: vin.optional(),
  make: make.optional(),
  model: model.optional(),
  year: year.optional(),
  type: type.optional(),
  base: base.optional(),
  status: status.optional(),
});

// Los campos de más se ignoran, como hoy. Sin recorded_at (o con null), la
// lectura es de ahora.
export const odometerReadingIn = z.object({
  reading_km: intField(int().min(0)),
  recorded_at: dateTimeWithZone.nullish(),
});
