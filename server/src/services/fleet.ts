// La flota vista desde el taller: el estado de cada vehículo, deducido y nunca guardado,
// su peor servicio, su orden de trabajo, su viaje, su conductor y su incidente
// pendiente. Lo usan /api/fleet (las pantallas «Vehículos» y «Vehículo»), el tablero
// «Hoy», los incidentes y el panel de «En vivo».

import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { addDays, daysBetween } from "../clock.ts";
import type { Db } from "../db/index.ts";
import {
  assignments,
  drivers,
  maintenance_plans,
  maintenance_records,
  odometer_readings,
  trip_events,
  trips,
  users,
  vehicle_valuations,
  vehicles,
  work_orders,
  type IncidentKind,
  type IncidentSeverity,
  type IncidentStatus,
  type MaintenanceKind,
  type Priority,
  type ValuationConfidence,
  type ValuationMethod,
  type VehicleStatus,
  type VehicleType,
  type WorkOrderStatus,
} from "../db/schema.ts";
import { fail } from "../errors.ts";
import { fromCents } from "../money.ts";
import { fullName } from "./drivers.ts";
import { byUrgency, computeStatus, KINDS, type MaintenancePlan, type MaintenanceStatus } from "./maintenance.ts";
import { orderCode } from "./work-orders.ts";

/** Lo que el taller ve de un vehículo. El orden de la lista es el de la pantalla. */
export const FLEET_STATES = ["stopped", "in_shop", "on_route", "operational", "retired"] as const;
export type FleetState = (typeof FLEET_STATES)[number];

export const SEVERITY_ORDER: Readonly<Record<IncidentSeverity, number>> = { out_of_service: 0, must_stop: 1, can_continue: 2 };

/**
 * Primera coincidencia gana: dado de baja; fuera de servicio o con un incidente
 * pendiente que lo detiene → detenido; en taller o con una orden en curso → en taller;
 * con un viaje sin llegada → en ruta; si no, operativo.
 */
export function fleetState(
  status: VehicleStatus,
  { stoppingIncident, orderInProgress, openTrip }: { stoppingIncident: boolean; orderInProgress: boolean; openTrip: boolean },
): FleetState {
  if (status === "retired") return "retired";
  if (status === "out_of_service" || stoppingIncident) return "stopped";
  if (status === "in_shop" || orderInProgress) return "in_shop";
  if (openTrip) return "on_route";
  return "operational";
}

export type ServiceView = {
  plan_id: number;
  kind: MaintenanceKind;
  kind_label: string;
  status: MaintenanceStatus;
  interval_km: number | null;
  interval_months: number | null;
  last_done_on: string;
  last_done_km: number;
  next_due_on: string | null;
  next_due_km: number | null;
  days_left: number | null;
  km_left: number | null;
  // Lo gastado del intervalo, para la barra de desgaste.
  km_used: number;
  days_used: number;
};

export type FleetOrder = {
  id: number;
  code: string;
  description: string;
  status: WorkOrderStatus;
  priority: Priority;
  plan_id: number | null;
  opened_at: string;
  started_at: string | null;
  assignee_name: string | null;
};

export type FleetIncident = {
  id: number;
  incident_kind: IncidentKind | null;
  severity: IncidentSeverity | null;
  status: IncidentStatus | null;
  place: string;
  detail: string;
  occurred_at: string;
};

/** La última valoración de mercado, con la foto de kilometraje y estado que la explica. */
export type FleetValuation = {
  id: number;
  valued_on: string;
  market_value_usd: string;
  odometer_km: number;
  status: VehicleStatus;
  method: ValuationMethod;
  confidence: ValuationConfidence;
  comparables_count: number;
  source: string;
  notes: string;
};

export type FleetVehicle = {
  id: number;
  plate: string;
  make: string;
  model: string;
  year: number;
  type: VehicleType;
  base: string;
  odometer_km: number;
  status: VehicleStatus;
  state: FleetState;
  // Todos sus planes, del más urgente al menos; el primero es el peor.
  services: ServiceView[];
  worst_service: ServiceView | null;
  overdue_services: string[];
  // La orden en curso; si no hay, la abierta más antigua.
  work_order: FleetOrder | null;
  open_orders: FleetOrder[];
  trip: { id: number; origin: string; destination: string; departed_at: string; driver_name: string } | null;
  driver: { id: number; name: string; phone: string } | null;
  // El pendiente más grave.
  incident: FleetIncident | null;
  // La valoración más reciente; null si nunca se valoró.
  valuation: FleetValuation | null;
};

export function serviceView(plan: MaintenancePlan, odometerKm: number, today: string): ServiceView {
  const status = computeStatus(plan, odometerKm, today);
  return {
    plan_id: plan.id,
    kind: plan.kind,
    kind_label: KINDS[plan.kind],
    status: status.status,
    interval_km: plan.interval_km,
    interval_months: plan.interval_months,
    last_done_on: plan.last_done_on,
    last_done_km: plan.last_done_km,
    next_due_on: status.next_due_on,
    next_due_km: status.next_due_km,
    days_left: status.days_left,
    km_left: status.km_left,
    km_used: Math.max(odometerKm - plan.last_done_km, 0),
    days_used: Math.max(daysBetween(plan.last_done_on, today), 0),
  };
}

function orderView(order: typeof work_orders.$inferSelect, assigneeName: string | null): FleetOrder {
  return {
    id: order.id,
    code: orderCode(order.number),
    description: order.description,
    status: order.status,
    priority: order.priority,
    plan_id: order.plan_id,
    opened_at: order.opened_at.toISOString(),
    started_at: order.started_at?.toISOString() ?? null,
    assignee_name: assigneeName,
  };
}

export function incidentOf(event: typeof trip_events.$inferSelect): FleetIncident {
  return {
    id: event.id,
    incident_kind: event.incident_kind,
    severity: event.severity,
    status: event.status,
    place: event.place,
    detail: event.detail,
    occurred_at: event.occurred_at.toISOString(),
  };
}

export function valuationView(valuation: typeof vehicle_valuations.$inferSelect): FleetValuation {
  return {
    id: valuation.id,
    valued_on: valuation.valued_on,
    market_value_usd: fromCents(valuation.market_value_cents),
    odometer_km: valuation.odometer_km,
    status: valuation.status,
    method: valuation.method,
    confidence: valuation.confidence,
    comparables_count: valuation.comparables_count,
    source: valuation.source,
    notes: valuation.notes,
  };
}

/** Los vehículos (o solo los de `ids`) con su estado, del más grave al más tranquilo. */
export function fleetVehicles(db: Db, today: string, ids?: number[]): FleetVehicle[] {
  const fleet = db
    .select()
    .from(vehicles)
    .where(ids ? inArray(vehicles.id, ids) : undefined)
    .orderBy(asc(vehicles.plate))
    .all();
  const vehicleIds = fleet.map((v) => v.id);
  const byVehicle = <T extends { vehicle_id: number }>(rows: T[]) => {
    const map = new Map<number, T[]>();
    for (const row of rows) map.set(row.vehicle_id, [...(map.get(row.vehicle_id) ?? []), row]);
    return map;
  };

  const plans = byVehicle(
    db.select().from(maintenance_plans).where(inArray(maintenance_plans.vehicle_id, vehicleIds)).orderBy(asc(maintenance_plans.id)).all(),
  );
  const orders = byVehicle(
    db
      .select({ vehicle_id: work_orders.vehicle_id, order: work_orders, assignee_name: users.name })
      .from(work_orders)
      .leftJoin(users, eq(users.id, work_orders.assignee_id))
      .where(and(inArray(work_orders.vehicle_id, vehicleIds), inArray(work_orders.status, ["open", "in_progress"])))
      .orderBy(asc(work_orders.opened_at), asc(work_orders.id))
      .all(),
  );
  const openTrips = byVehicle(
    db
      .select({ vehicle_id: trips.vehicle_id, trip: trips, first_name: drivers.first_name, last_name: drivers.last_name })
      .from(trips)
      .innerJoin(drivers, eq(drivers.id, trips.driver_id))
      .where(and(inArray(trips.vehicle_id, vehicleIds), isNull(trips.arrived_at)))
      .all(),
  );
  const assigned = byVehicle(
    db
      .select({ vehicle_id: assignments.vehicle_id, driver: drivers })
      .from(assignments)
      .innerJoin(drivers, eq(drivers.id, assignments.driver_id))
      .where(and(inArray(assignments.vehicle_id, vehicleIds), isNull(assignments.ends_on)))
      .all(),
  );
  const pending = byVehicle(
    db
      .select()
      .from(trip_events)
      .where(
        and(
          inArray(trip_events.vehicle_id, vehicleIds),
          eq(trip_events.kind, "incident"),
          eq(trip_events.status, "pending"),
        ),
      )
      .orderBy(desc(trip_events.occurred_at), desc(trip_events.id))
      .all(),
  );
  const valuations = byVehicle(
    db
      .select()
      .from(vehicle_valuations)
      .where(inArray(vehicle_valuations.vehicle_id, vehicleIds))
      .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
      .all(),
  );

  const items = fleet.map((vehicle): FleetVehicle => {
    const services = (plans.get(vehicle.id) ?? [])
      .map((plan) => serviceView(plan, vehicle.odometer_km, today))
      .sort(byUrgency);
    const vehicleOrders = (orders.get(vehicle.id) ?? []).map((row) => orderView(row.order, row.assignee_name));
    const inProgress = vehicleOrders.find((order) => order.status === "in_progress");
    const trip = openTrips.get(vehicle.id)?.[0];
    const driver = assigned.get(vehicle.id)?.[0]?.driver;
    const incidents = [...(pending.get(vehicle.id) ?? [])].sort(
      (a, b) => SEVERITY_ORDER[a.severity ?? "can_continue"] - SEVERITY_ORDER[b.severity ?? "can_continue"],
    );
    const incident = incidents[0];
    const valuation = valuations.get(vehicle.id)?.[0];
    return {
      id: vehicle.id,
      plate: vehicle.plate,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      type: vehicle.type,
      base: vehicle.base,
      odometer_km: vehicle.odometer_km,
      status: vehicle.status,
      state: fleetState(vehicle.status, {
        stoppingIncident: incidents.some((i) => i.severity !== null && i.severity !== "can_continue"),
        orderInProgress: inProgress !== undefined,
        openTrip: trip !== undefined,
      }),
      services,
      worst_service: services[0] ?? null,
      overdue_services: services.filter((s) => s.status === "overdue").map((s) => s.kind_label),
      work_order: inProgress ?? vehicleOrders[0] ?? null,
      open_orders: vehicleOrders,
      trip: trip
        ? {
            id: trip.trip.id,
            origin: trip.trip.origin,
            destination: trip.trip.destination,
            departed_at: trip.trip.departed_at.toISOString(),
            driver_name: fullName(trip),
          }
        : null,
      driver: driver ? { id: driver.id, name: fullName(driver), phone: driver.phone } : null,
      incident: incident ? incidentOf(incident) : null,
      valuation: valuation ? valuationView(valuation) : null,
    };
  });

  return items.sort(compareFleet);
}

/** Por estado; dentro de un estado, el peor servicio primero; luego la placa. */
export function compareFleet(a: FleetVehicle, b: FleetVehicle): number {
  const byState = FLEET_STATES.indexOf(a.state) - FLEET_STATES.indexOf(b.state);
  if (byState !== 0) return byState;
  if (a.worst_service && b.worst_service) {
    const byService = byUrgency(a.worst_service, b.worst_service);
    if (byService !== 0) return byService;
  } else if (a.worst_service || b.worst_service) {
    return a.worst_service ? -1 : 1;
  }
  return a.plate.localeCompare(b.plate);
}

/** Un vehículo de la flota, o 404. */
export function fleetVehicleOr404(db: Db, vehicleId: number, today: string): FleetVehicle {
  const [vehicle] = fleetVehicles(db, today, [vehicleId]);
  if (!vehicle) fail(404, "Vehículo no encontrado");
  return vehicle;
}

const TIMELINE_RECORDS = 4;
const TIMELINE_INCIDENTS = 3;

/**
 * La ficha del vehículo: su estado, todos sus planes del más urgente al menos, lo que
 * recorrió y gastó en 12 meses, y lo último que le pasó.
 */
export function vehicleOverview(db: Db, vehicleId: number, today: string) {
  const vehicle = fleetVehicleOr404(db, vehicleId, today);
  const valuations = db
    .select()
    .from(vehicle_valuations)
    .where(eq(vehicle_valuations.vehicle_id, vehicleId))
    .orderBy(desc(vehicle_valuations.valued_on), desc(vehicle_valuations.id))
    .all()
    .map(valuationView);
  const services = db
    .select()
    .from(maintenance_plans)
    .where(eq(maintenance_plans.vehicle_id, vehicleId))
    .orderBy(asc(maintenance_plans.id))
    .all()
    .map((plan) => serviceView(plan, vehicle.odometer_km, today))
    .sort(byUrgency);

  // Lo recorrido en 12 meses: desde la última lectura de hace un año o más (o la primera).
  const since = addDays(today, -365);
  const sinceStart = new Date(`${since}T05:00:00.000Z`);
  const before =
    db
      .select()
      .from(odometer_readings)
      .where(and(eq(odometer_readings.vehicle_id, vehicleId), lte(odometer_readings.recorded_at, sinceStart)))
      .orderBy(desc(odometer_readings.recorded_at), desc(odometer_readings.id))
      .get() ??
    db
      .select()
      .from(odometer_readings)
      .where(eq(odometer_readings.vehicle_id, vehicleId))
      .orderBy(asc(odometer_readings.recorded_at), asc(odometer_readings.id))
      .get();
  const kmYear = before ? Math.max(vehicle.odometer_km - before.reading_km, 0) : 0;

  const records = db
    .select()
    .from(maintenance_records)
    .where(eq(maintenance_records.vehicle_id, vehicleId))
    .orderBy(desc(maintenance_records.performed_on), desc(maintenance_records.id))
    .all();
  const yearCents = records.filter((r) => r.performed_on > since).reduce((sum, r) => sum + r.cost_cents, 0);

  const incidents = db
    .select()
    .from(trip_events)
    .where(and(eq(trip_events.vehicle_id, vehicleId), eq(trip_events.kind, "incident")))
    .orderBy(desc(trip_events.occurred_at), desc(trip_events.id))
    .limit(TIMELINE_INCIDENTS)
    .all();
  const lastTrip = db
    .select({ trip: trips, first_name: drivers.first_name, last_name: drivers.last_name })
    .from(trips)
    .innerJoin(drivers, eq(drivers.id, trips.driver_id))
    .where(eq(trips.vehicle_id, vehicleId))
    .orderBy(desc(trips.departed_at), desc(trips.id))
    .get();
  const order = vehicle.work_order;

  type TimelineItem =
    | { type: "order"; date: string; order: FleetOrder }
    | { type: "incident"; date: string; incident: FleetIncident }
    | {
        type: "trip";
        date: string;
        trip: { id: number; origin: string; destination: string; km: number | null; driver_name: string; open: boolean };
      }
    | { type: "record"; date: string; record: { id: number; kind_label: string; shop: string; odometer_km: number; cost_usd: string } };

  const timeline: TimelineItem[] = [
    ...(order ? [{ type: "order" as const, date: order.opened_at, order }] : []),
    ...incidents.map((event) => ({ type: "incident" as const, date: event.occurred_at.toISOString(), incident: incidentOf(event) })),
    ...(lastTrip
      ? [
          {
            type: "trip" as const,
            date: lastTrip.trip.departed_at.toISOString(),
            trip: {
              id: lastTrip.trip.id,
              origin: lastTrip.trip.origin,
              destination: lastTrip.trip.destination,
              km: lastTrip.trip.end_km === null ? null : lastTrip.trip.end_km - lastTrip.trip.start_km,
              driver_name: fullName(lastTrip),
              open: lastTrip.trip.arrived_at === null,
            },
          },
        ]
      : []),
    ...records.slice(0, TIMELINE_RECORDS).map((record) => ({
      type: "record" as const,
      date: record.performed_on,
      record: {
        id: record.id,
        kind_label: KINDS[record.kind],
        shop: record.shop,
        odometer_km: record.odometer_km,
        cost_usd: fromCents(record.cost_cents),
      },
    })),
  ];
  // Las fechas sin hora (servicios) se comparan por su día: van antes que lo ocurrido ese día.
  timeline.sort((a, b) => b.date.localeCompare(a.date));

  return {
    vehicle,
    valuations,
    services,
    year: {
      km: kmYear,
      since_km: before?.reading_km ?? null,
      since_at: before?.recorded_at.toISOString() ?? null,
      cost_usd: fromCents(yearCents),
      // Céntimos por km, con dos decimales de dólar: $0,023 → "0.023".
      cost_per_km_usd: kmYear > 0 ? (yearCents / 100 / kmYear).toFixed(3) : null,
    },
    timeline,
  };
}
