import { z } from "zod";
import { PRIORITIES, WORK_ORDER_STATUSES } from "../db/schema.ts";
import { amount, idParam, int, intField, pageQuery } from "./common.ts";

const description = z.string().min(1).max(500);
const priority = z.enum(PRIORITIES);
const id = intField(int());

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
