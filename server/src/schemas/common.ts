import { z } from "zod";

// Piezas de los esquemas que comparten las áreas.

// El nombre de la clave tal cual llega, para los mensajes (como en errors.ts).
function fieldOf(issue: { path?: PropertyKey[] }): string {
  const last = issue.path?.at(-1);
  return last === undefined ? "El valor" : String(last);
}

/**
 * Un entero, en número o en texto de dígitos: los formularios y la query mandan
 * texto. Rechaza `2020.5`, `true` y `"abc"`. `inner` agrega los límites.
 */
export function intField(inner: z.ZodType<number> = z.int()) {
  return z.preprocess(
    (value) => (typeof value === "string" && /^\s*-?\d+\s*$/.test(value) ? Number(value) : value),
    inner,
  );
}

/** Un entero con el texto de error de un entero, sea cual sea el tipo que llegó. */
export function int() {
  return z.int({
    error: (issue) =>
      issue.code === "invalid_type" && issue.input !== null && issue.input !== undefined
        ? `${fieldOf(issue)} debe ser un número entero`
        : undefined,
  });
}

/** El id de una ruta (`/api/vehicles/{vehicle_id}`): un entero, o 422 con su nombre. */
export function idParam() {
  return intField(int());
}

/** `page` ≥ 1 (por omisión 1) y `page_size` de 1 a 100 (por omisión 10). */
export const pageQuery = {
  page: intField(int().min(1)).default(1),
  page_size: intField(int().min(1).max(100)).default(10),
};

/** Un booleano de la query: solo `true` o `false` (plan §8.12). */
export function queryBool() {
  return z
    .enum(["true", "false"], { error: (issue) => `${fieldOf(issue)} debe ser true o false` })
    .optional()
    .transform((value) => value === "true");
}

/** Una fecha-hora ISO con zona (plan §8.7); sin zona, el 422 lo pide. */
export const dateTimeWithZone = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

/** Una fecha sin hora, `YYYY-MM-DD`. */
export const isoDate = z.iso.date();

export type Page<T> = { items: T[]; total: number; page: number; page_size: number };
