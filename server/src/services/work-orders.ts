// Ciclo de vida de una orden de trabajo.
//
//     Abierta ──► En curso ──► Completada
//        │            │
//        └────────────┴──► Cancelada
//
// No se pueden saltar estados ni volver atrás.

import { and, count, eq, max, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { localToday, utcNow } from "../clock.ts";
import type { Db, Tx } from "../db/index.ts";
import {
  maintenance_plans,
  suppliers,
  users,
  vehicles,
  work_order_lines,
  work_orders,
  type Priority,
  type Role,
  type WorkOrderStatus,
} from "../db/schema.ts";
import { fail } from "../errors.ts";
import { fromCents } from "../money.ts";
import { getPlanOr404, registerRecord } from "./maintenance.ts";
import { getVehicleOr404 } from "./vehicles.ts";

export type WorkOrder = typeof work_orders.$inferSelect;

// La tabla de la máquina de estados: desde cada estado, a cuáles se puede pasar.
export const TRANSITIONS: Readonly<Record<WorkOrderStatus, readonly WorkOrderStatus[]>> = {
  open: ["in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export const LABELS: Readonly<Record<WorkOrderStatus, string>> = {
  open: "abierta",
  in_progress: "en curso",
  completed: "completada",
  cancelled: "cancelada",
};

export const MANAGERS: readonly Role[] = ["admin", "fleet_manager"];

/** Una transición que la tabla no permite. Responde 409 con el porqué. */
export class WorkOrderError extends HTTPException {
  constructor(message: string) {
    super(409, { message });
  }
}

export function canTransition(current: string, target: string): boolean {
  return Object.hasOwn(TRANSITIONS, current) && TRANSITIONS[current as WorkOrderStatus].includes(target as WorkOrderStatus);
}

/** El número de la próxima orden. Llámalo dentro de la transacción del INSERT. */
export function nextNumber(tx: Db | Tx): number {
  return (tx.select({ n: max(work_orders.number) }).from(work_orders).get()?.n ?? 0) + 1;
}

/** `OT-0001`; con 10000 o más, sin recortar. */
export function orderCode(number: number): string {
  return `OT-${String(number).padStart(4, "0")}`;
}

export function checkAssignee(tx: Tx, assigneeId: number | null | undefined): void {
  if (assigneeId === null || assigneeId === undefined) return;
  const assignee = tx.select().from(users).where(eq(users.id, assigneeId)).get();
  if (!assignee || assignee.role !== "mechanic" || !assignee.active) {
    fail(422, "La orden se asigna a un mecánico activo");
  }
}

export function checkPlan(tx: Tx, planId: number | null | undefined, vehicleId: number): void {
  if (planId === null || planId === undefined) return;
  const plan = tx.select().from(maintenance_plans).where(eq(maintenance_plans.id, planId)).get();
  if (!plan || plan.vehicle_id !== vehicleId) fail(422, "El plan no corresponde a este vehículo");
}

export type OrderFields = {
  vehicle_id: number;
  plan_id: number | null;
  description: string;
  priority: Priority;
  assignee_id: number | null;
  // Los costos se pueden cargar al crear, por ejemplo desde la orden de un taller.
  labor_cents?: number;
  parts_cents?: number;
  // Los datos del documento, cuando la orden salió de una lectura OCR.
  supplier_id?: number | null;
  document_type?: (typeof work_orders.$inferInsert)["document_type"];
  document_number?: string | null;
  document_date?: string | null;
  document_subtotal_cents?: number | null;
  document_tax_cents?: number | null;
  document_total_cents?: number | null;
  observations?: string;
};

/** Abre una orden: el vehículo no puede estar dado de baja, el mecánico y el plan se comprueban. */
export function createOrder(tx: Tx, data: OrderFields): WorkOrder {
  const vehicle = getVehicleOr404(tx, data.vehicle_id);
  if (vehicle.status === "retired") fail(409, "El vehículo está dado de baja");
  checkAssignee(tx, data.assignee_id);
  checkPlan(tx, data.plan_id, vehicle.id);
  // El número sale dentro de la misma transacción que el INSERT.
  return tx
    .insert(work_orders)
    .values({ number: nextNumber(tx), ...data })
    .returning()
    .get();
}

type Actor = { role: Role };

/**
 * Cambia el estado de la orden y el del vehículo. Al empezar el trabajo, un
 * vehículo activo queda en taller; al terminar, uno en taller vuelve a estar activo,
 * salvo que tenga otra orden en curso. Cualquier otro estado del vehículo queda
 * como estaba (plan §8.22).
 *
 * Al completar una orden con plan, registra el servicio en la misma transacción
 * (plan §8.21): si el registro falla, la orden tampoco cambia.
 */
export function transition(
  tx: Tx,
  order: WorkOrder,
  to: WorkOrderStatus,
  user: Actor,
  odometerKm: number | null = null,
): WorkOrder {
  if (to === "cancelled" && !MANAGERS.includes(user.role)) fail(403, "Solo el jefe de flota cancela órdenes");
  if (!canTransition(order.status, to)) {
    throw new WorkOrderError(`Una orden ${LABELS[order.status]} no puede pasar a ${LABELS[to]}`);
  }

  const now = utcNow();
  const dates =
    to === "in_progress" ? { started_at: now } : to === "completed" ? { completed_at: now } : { cancelled_at: now };
  const updated = tx
    .update(work_orders)
    .set({ status: to, ...dates })
    .where(eq(work_orders.id, order.id))
    .returning()
    .get() as WorkOrder;

  if (to === "in_progress") {
    setVehicleStatus(tx, order.vehicle_id, "active", "in_shop");
  } else if (order.status === "in_progress" && !otherInProgress(tx, order)) {
    setVehicleStatus(tx, order.vehicle_id, "in_shop", "active");
  }

  if (to === "completed" && order.plan_id !== null) {
    // La orden cumple un plan de mantenimiento: queda registrado y el plan se reinicia.
    const plan = getPlanOr404(tx, order.plan_id);
    const vehicle = getVehicleOr404(tx, order.vehicle_id);
    registerRecord(tx, {
      plan,
      performedOn: localToday(),
      odometerKm: odometerKm ?? vehicle.odometer_km,
      shop: "Taller interno",
      costCents: order.labor_cents + order.parts_cents,
      notes: `${orderCode(order.number)}: ${order.description}`,
    });
  }
  return updated;
}

function setVehicleStatus(tx: Tx, vehicleId: number, from: "active" | "in_shop", to: "active" | "in_shop"): void {
  tx.update(vehicles)
    .set({ status: to })
    .where(and(eq(vehicles.id, vehicleId), eq(vehicles.status, from)))
    .run();
}

function otherInProgress(tx: Tx, order: WorkOrder): boolean {
  const row = tx
    .select({ n: count() })
    .from(work_orders)
    .where(
      and(
        eq(work_orders.vehicle_id, order.vehicle_id),
        eq(work_orders.status, "in_progress"),
        ne(work_orders.id, order.id),
      ),
    )
    .get();
  return (row?.n ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Consultas y cómo sale una orden en la API

/** La orden con la placa del vehículo y el nombre del mecánico, en una consulta. */
export function selectOrders(db: Db | Tx) {
  return db
    .select({
      order: work_orders,
      plate: vehicles.plate,
      assignee_name: users.name,
      supplier_name: suppliers.name,
    })
    .from(work_orders)
    .innerJoin(vehicles, eq(vehicles.id, work_orders.vehicle_id))
    .leftJoin(users, eq(users.id, work_orders.assignee_id))
    .leftJoin(suppliers, eq(suppliers.id, work_orders.supplier_id));
}

export type OrderRow = {
  order: WorkOrder;
  plate: string;
  assignee_name: string | null;
  supplier_name: string | null;
};

/**
 * La orden, o 404. Un mecánico solo ve las que tiene asignadas: las demás también
 * son 404.
 */
export function getOrderOr404(db: Db | Tx, orderId: number, user: { id: number; role: Role }): WorkOrder {
  const order = db.select().from(work_orders).where(eq(work_orders.id, orderId)).get();
  if (!order || (user.role === "mechanic" && order.assignee_id !== user.id)) {
    fail(404, "Orden de trabajo no encontrada");
  }
  return order;
}

export type OrderLineOut = {
  id: number;
  position: number;
  kind: string;
  description: string;
  quantity: number;
  unit_price_usd: string;
  total_usd: string;
};

export function orderLines(db: Db | Tx, orderId: number): OrderLineOut[] {
  return db
    .select()
    .from(work_order_lines)
    .where(eq(work_order_lines.work_order_id, orderId))
    .orderBy(work_order_lines.position, work_order_lines.id)
    .all()
    .map((line) => ({
      id: line.id,
      position: line.position,
      kind: line.kind,
      description: line.description,
      quantity: line.quantity,
      unit_price_usd: fromCents(line.unit_price_cents),
      total_usd: fromCents(line.total_cents),
    }));
}

/** La orden como la devuelve la API, leída de nuevo con su placa y su mecánico. */
export function loadOrderOut(db: Db | Tx, orderId: number) {
  const row = selectOrders(db).where(eq(work_orders.id, orderId)).get();
  if (!row) fail(404, "Orden de trabajo no encontrada");
  return orderOut(row, orderLines(db, orderId));
}

export function orderOut(
  { order, plate, assignee_name: assigneeName, supplier_name: supplierName }: OrderRow,
  lines: OrderLineOut[] = [],
) {
  return {
    id: order.id,
    number: order.number,
    code: orderCode(order.number),
    vehicle_id: order.vehicle_id,
    plate,
    plan_id: order.plan_id,
    description: order.description,
    priority: order.priority,
    status: order.status,
    assignee_id: order.assignee_id,
    assignee_name: assigneeName,
    supplier_id: order.supplier_id,
    supplier_name: supplierName,
    document_type: order.document_type,
    document_number: order.document_number,
    document_date: order.document_date,
    document_subtotal_usd:
      order.document_subtotal_cents === null ? null : fromCents(order.document_subtotal_cents),
    document_tax_usd: order.document_tax_cents === null ? null : fromCents(order.document_tax_cents),
    document_total_usd: order.document_total_cents === null ? null : fromCents(order.document_total_cents),
    observations: order.observations,
    lines,
    labor_usd: fromCents(order.labor_cents),
    parts_usd: fromCents(order.parts_cents),
    total_usd: fromCents(order.labor_cents + order.parts_cents),
    opened_at: order.opened_at.toISOString(),
    started_at: order.started_at?.toISOString() ?? null,
    completed_at: order.completed_at?.toISOString() ?? null,
    cancelled_at: order.cancelled_at?.toISOString() ?? null,
  };
}
