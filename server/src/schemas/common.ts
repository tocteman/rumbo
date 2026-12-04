import { z } from "zod";
import { MoneyError, toCents } from "../money.ts";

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

/**
 * `from` y `to` de las listas que se filtran por fecha: días de Ecuador,
 * `YYYY-MM-DD`, los dos opcionales y los dos incluidos. Va con `checkPeriod`.
 */
export const periodQuery = {
  from: z.iso.date({ error: "La fecha desde no es válida" }).optional(),
  to: z.iso.date({ error: "La fecha hasta no es válida" }).optional(),
};

/** Para `.superRefine` de una query con `periodQuery`: `from` no puede pasar a `to`. */
export function checkPeriod(query: { from?: string | undefined; to?: string | undefined }, ctx: z.RefinementCtx): void {
  if (query.from && query.to && query.from > query.to) {
    ctx.addIssue({ code: "custom", path: ["from"], message: "La fecha desde no puede ser posterior a la fecha hasta" });
  }
}

export type Page<T> = { items: T[]; total: number; page: number; page_size: number };

/**
 * Un monto en céntimos. El formulario de costos manda texto (`"45.50"`); un número
 * JSON (`45.5`) se lee por su texto. Más de dos decimales, negativo, `NaN` o `1e3`
 * dan 422 (plan §8.15); vacío también, porque el campo es obligatorio.
 */
export function amount(field: string) {
  return z.custom<unknown>().transform((value, ctx): number => {
    if (value === null) {
      ctx.addIssue({ code: "custom", message: `${field} no puede ser nulo`, input: value });
      return z.NEVER;
    }
    let cents: number | null;
    try {
      cents = toCents(value);
    } catch (error) {
      if (!(error instanceof MoneyError)) throw error;
      ctx.addIssue({ code: "custom", message: `${field} debe ser un monto con hasta dos decimales`, input: value });
      return z.NEVER;
    }
    if (cents === null) {
      ctx.addIssue({ code: "custom", message: `${field} no puede estar vacío`, input: value });
      return z.NEVER;
    }
    return cents;
  });
}
