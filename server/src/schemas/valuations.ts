import { z } from "zod";
import { amount, isoDate } from "./common.ts";

// Sin fecha, la valoración es de hoy. Que no sea futura lo revisa la ruta, con
// `localToday()` de esa petición.
export const valuationIn = z.strictObject({
  value_usd: amount("value_usd"),
  valued_on: isoDate.optional(),
  notes: z.string().max(2000).default(""),
});
