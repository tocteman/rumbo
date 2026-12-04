import { z } from "zod";
import { int, intField, isoDate } from "./common.ts";

export const valuationIn = z.strictObject({
  valued_on: isoDate,
  odometer_km: intField(int().min(0)),
  value_usd: z.union([z.string(), z.number()]).transform((value, ctx) => {
    const text = String(value).trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
      ctx.addIssue({ code: "custom", message: "El valor debe ser un monto válido" });
      return z.NEVER;
    }
    return text;
  }),
  source: z.string().trim().min(1).max(100).default("Patiotuerca"),
});

export type ValuationIn = z.infer<typeof valuationIn>;
