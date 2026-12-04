import { z } from "zod";
import { isoDate, int, intField, idParam } from "./common.ts";
import { VALUATION_CONFIDENCES, VALUATION_METHODS } from "../db/schema.ts";
import { MoneyError, toCents } from "../money.ts";

function amount(value: unknown, ctx: z.RefinementCtx): number {
  try {
    const cents = toCents(value);
    if (cents === null) throw new MoneyError();
    return cents;
  } catch {
    ctx.addIssue({ code: "custom", message: "El valor debe ser un monto válido en dólares", input: value });
    return z.NEVER;
  }
}

export const valuationParam = z.object({ vehicle_id: idParam() });
export const valuationIdParam = z.object({ vehicle_id: idParam(), valuation_id: idParam() });

export const valuationCreate = z
  .strictObject({
    estimated_value_usd: z.custom<unknown>(),
    valued_on: isoDate,
    odometer_km: intField(int().min(0)),
    confidence: z.enum(VALUATION_CONFIDENCES),
    method: z.enum(VALUATION_METHODS),
    notes: z.string().max(1000).default(""),
  })
  .transform((data, ctx) => ({ ...data, estimated_value_cents: amount(data.estimated_value_usd, ctx) }));

export const valuationUpdate = valuationCreate;
