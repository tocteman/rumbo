import { z } from "zod";
import { PRIORITIES, WORK_ORDER_STATUSES } from "../db/schema.ts";
import { MoneyError, toCents } from "../money.ts";
import { idParam, int, intField, pageQuery } from "./common.ts";

const description = z.string().min(1).max(500);
const priority = z.enum(PRIORITIES);
const id = intField(int());

/**
 * Un monto en céntimos. El formulario de costos manda texto (`"45.50"`); un número
 * JSON (`45.5`) se lee por su texto. Más de dos decimales, negativo, `NaN` o `1e3`
 * dan 422 (plan §8.15); vacío también, porque el campo es obligatorio.
 */
function amount(field: string) {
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

export const orderParam = z.object({ order_id: idParam() });

/** Las columnas por las que se ordena la lista; sin `sort`, la más nueva primero. */
export const ORDER_SORTS = ["number", "plate", "description", "priority", "assignee", "opened_at", "total", "status"] as const;

export const orderListQuery = z.object({
  status: z.enum(WORK_ORDER_STATUSES).optional(),
  // 0 se ignora, como hoy.
  vehicle_id: id.optional(),
  sort: z.enum(ORDER_SORTS).optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
  ...pageQuery,
});

export const workOrderCreate = z.strictObject({
  vehicle_id: id,
  plan_id: id.nullable().default(null),
  description,
  priority: priority.default("medium"),
  assignee_id: id.nullable().default(null),
  // Los costos se pueden cargar al crear, por ejemplo desde la orden de un taller.
  labor_usd: amount("labor_usd").optional(),
  parts_usd: amount("parts_usd").optional(),
  // Archivos sin orden, subidos por quien crea la orden: quedan ligados a ella.
  attachment_ids: z.array(id).max(20).default([]),
});

// Solo se aplican las claves que vinieron. Ninguna acepta null (plan §8.9), salvo
// el mecánico y el plan, que con null se quitan.
export const workOrderUpdate = z.strictObject({
  description: description.optional(),
  priority: priority.optional(),
  assignee_id: id.nullable().optional(),
  plan_id: id.nullable().optional(),
  labor_usd: amount("labor_usd").optional(),
  parts_usd: amount("parts_usd").optional(),
});

// Los campos de más se ignoran, como hoy. No se vuelve a «abierta».
export const workOrderTransition = z.object({
  to: z.enum(["in_progress", "completed", "cancelled"]),
  // Al completar una orden con plan: el kilometraje del vehículo en el taller.
  odometer_km: intField(int().min(0)).nullable().optional(),
});
