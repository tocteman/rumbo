import { z } from "zod";
import { localToday } from "../clock.ts";
import { VALUATION_BASES, VALUATION_CONFIDENCES } from "../db/schema.ts";
import { amount, isoDate } from "./common.ts";

// Sin valued_on, la valoración es de hoy. «Hoy» se calcula en cada petición.
export const valuationIn = z.strictObject({
  value_usd: amount("value_usd").refine((cents) => cents > 0, { error: "El valor tiene que ser mayor que cero" }),
  valued_on: isoDate
    .refine((day) => day <= localToday(), { error: "La fecha de la valoración no puede ser futura" })
    .optional(),
  basis: z.enum(VALUATION_BASES),
  confidence: z.enum(VALUATION_CONFIDENCES),
  notes: z.string().trim().max(1000).default(""),
});
