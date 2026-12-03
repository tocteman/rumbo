import { z } from "zod";
import { BASES, LICENSE_TYPES } from "../db/schema.ts";
import { isValidCedula } from "../services/cedula.ts";
import { idParam, isoDate, pageQuery, queryBool } from "./common.ts";

const firstName = z.string().min(1).max(80);
const lastName = z.string().min(1).max(80);
// Solo los dígitos 0-9 (plan §8.13), sin los espacios de los extremos.
const cedula = z.string().trim().refine(isValidCedula, { error: "Cédula inválida" });
const phone = z.string().max(20);
const licenseType = z.enum(LICENSE_TYPES);
const base = z.enum(BASES);

export const driverParam = z.object({ driver_id: idParam() });

export const driverListQuery = z.object({
  q: z.string().optional(),
  base: base.optional(),
  include_inactive: queryBool(),
  ...pageQuery,
});

export const driverCreate = z.strictObject({
  first_name: firstName,
  last_name: lastName,
  cedula,
  phone: phone.default(""),
  license_type: licenseType,
  license_expires_on: isoDate,
  base,
  active: z.boolean().default(true),
});

// Todos opcionales, ninguno null (plan §8.9).
export const driverUpdate = z.strictObject({
  first_name: firstName.optional(),
  last_name: lastName.optional(),
  cedula: cedula.optional(),
  phone: phone.optional(),
  license_type: licenseType.optional(),
  license_expires_on: isoDate.optional(),
  base: base.optional(),
  active: z.boolean().optional(),
});
