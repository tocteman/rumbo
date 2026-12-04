import { z } from "zod";
import { VALUATION_CONFIDENCES, VALUATION_METHODS } from "../db/schema.ts";
import { MoneyError, toCents } from "../money.ts";

/**
 * Un monto en céntimos. El formulario manda texto (`"15,500.00"`); un número JSON se
 * lee por su texto. Más de dos decimales, negativo, `NaN` o `1e3` dan 422. El avalúo
 * tiene que ser mayor que cero.
 */
const amount = z.custom<unknown>().transform((value, ctx): number => {
  if (value === null) {
    ctx.addIssue({ code: "custom", message: "value_usd no puede ser nulo", input: value });
    return z.NEVER;
  }
  let cents: number | null;
  try {
    cents = toCents(value);
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error;
    ctx.addIssue({ code: "custom", message: "value_usd debe ser un monto con hasta dos decimales", input: value });
    return z.NEVER;
  }
  if (cents === null) {
    ctx.addIssue({ code: "custom", message: "value_usd no puede estar vacío", input: value });
    return z.NEVER;
  }
  if (cents <= 0) {
    ctx.addIssue({ code: "custom", message: "value_usd debe ser mayor que cero", input: value });
    return z.NEVER;
  }
  return cents;
});

const text = (field: string, max: number) =>
  z
    .string({ error: `${field} debe ser texto` })
    .trim()
    .max(max, { error: `${field} admite como mucho ${max} caracteres` })
    .default("");

export const valuationCreate = z.strictObject({
  value_usd: amount,
  valued_on: z.iso.date({ error: "valued_on debe ser una fecha AAAA-MM-DD" }),
  confidence: z.enum(VALUATION_CONFIDENCES, { error: "confidence debe ser high, medium o low" }),
  method: z.enum(VALUATION_METHODS, { error: "method debe ser comparables, adjusted o extrapolated" }),
  source: text("source", 300),
  // El enlace es opcional; "" se guarda como NULL.
  source_url: z
    .string({ error: "source_url debe ser texto" })
    .trim()
    .max(500, { error: "source_url admite como mucho 500 caracteres" })
    .nullable()
    .optional()
    .transform((value) => (value === null || value === undefined || value === "" ? null : value)),
  notes: text("notes", 1000),
});

export type ValuationCreate = z.output<typeof valuationCreate>;
