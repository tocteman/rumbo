// El reporte semanal: indicadores de la operación para la gerencia. Los números
// salen siempre de la base; la narrativa es solo una interpretación de esos números.
//
// El periodo por omisión son los 7 días completos que terminan ayer, comparados con
// los 7 anteriores. Las fechas son días de Ecuador.

import { addDays, daysBetween, localToday, startOfLocalDay } from "../clock.ts";
import type { Db } from "../db/index.ts";
import {
  drivers,
  maintenance_records,
  trip_events,
  trips,
  vehicles,
  work_orders,
  type Base,
  type IncidentSeverity,
  type VehicleType,
} from "../db/schema.ts";
import { fail } from "../errors.ts";
import { fromCents } from "../money.ts";
import { fleetVehicles } from "./fleet.ts";

export type WeeklyQuery = {
  from?: string | undefined;
  to?: string | undefined;
  base?: Base | undefined;
  vehicle_type?: VehicleType | undefined;
};

export type Comparison = {
  current: number;
  previous: number;
  change: number;
  change_pct: number | null;
  unit: "count" | "usd" | "km" | "pct";
};

export type WeeklyComparisons = {
  trips: Comparison;
  completed_trips: Comparison;
  km: Comparison;
  vehicles_used: Comparison;
  utilization_pct: Comparison;
  drivers_with_trips: Comparison;
  orders_opened: Comparison;
  orders_completed: Comparison;
  maintenance_records: Comparison;
  spend_usd: Comparison;
  incidents: Comparison;
  pending_incidents: Comparison;
  overdue_services: Comparison;
};

export type WeeklyReport = {
  period: { from: string; to: string; days: number };
  previous_period: { from: string; to: string };
  filters: { base: Base | null; vehicle_type: VehicleType | null };
  generated_at: string;
  fleet: {
    total: number;
    used: number;
    available: number;
    in_shop: number;
    stopped: number;
    out_of_service: number;
    utilization_pct: number | null;
    as_of: string;
  };
  trips: { total: number; completed: number; open: number; km: number; avg_km: number };
  drivers: { active: number; with_trips: number };
  workshop: {
    orders_opened: number;
    orders_completed: number;
    maintenance_records: number;
    spend_usd: string;
    overdue_services: number;
  };
  incidents: {
    total: number;
    pending: number;
    delay_minutes: number;
    by_severity: Record<IncidentSeverity, number>;
  };
  comparisons: WeeklyComparisons;
  highlights: string[];
  warnings: string[];
};

type Period = { from: string; to: string; days: number };

/** El periodo del reporte. Sin fechas usa los 7 días completos hasta ayer. */
export function resolveWeeklyPeriod(query: Pick<WeeklyQuery, "from" | "to">): {
  period: Period;
  previous: Period;
} {
  let from = query.from;
  let to = query.to;
  if (!from && !to) {
    to = addDays(localToday(), -1);
    from = addDays(to, -6);
  } else if (!from || !to) {
    fail(422, "Indica desde y hasta, o ninguno de los dos");
  }
  if (from! > to!) fail(422, "La fecha desde no puede ser posterior a la fecha hasta");
  const days = daysBetween(from!, to!) + 1;
  if (days > 31) fail(422, "El reporte admite como máximo 31 días");
  const previousTo = addDays(from!, -1);
  const previousFrom = addDays(previousTo, -(days - 1));
  return {
    period: { from: from!, to: to!, days },
    previous: { from: previousFrom, to: previousTo, days },
  };
}

function start(day: string): Date {
  return startOfLocalDay(day);
}

function endExclusive(day: string): Date {
  return startOfLocalDay(addDays(day, 1));
}

function inInstant(value: Date | null, period: { from: string; to: string }): boolean {
  return value !== null && value >= start(period.from) && value < endExclusive(period.to);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function comparison(current: number, previous: number, unit: Comparison["unit"]): Comparison {
  return {
    current,
    previous,
    change: round1(current - previous),
    change_pct: previous > 0 ? round1((current / previous - 1) * 100) : null,
    unit,
  };
}

type Raw = {
  fleet: WeeklyReport["fleet"];
  trips: WeeklyReport["trips"];
  drivers: WeeklyReport["drivers"];
  workshop: WeeklyReport["workshop"];
  incidents: WeeklyReport["incidents"];
  usedVehicles: number;
  overdueServices: number;
};

function empty(): Raw {
  return {
    fleet: {
      total: 0,
      used: 0,
      available: 0,
      in_shop: 0,
      stopped: 0,
      out_of_service: 0,
      utilization_pct: null,
      as_of: localToday(),
    },
    trips: { total: 0, completed: 0, open: 0, km: 0, avg_km: 0 },
    drivers: { active: 0, with_trips: 0 },
    workshop: { orders_opened: 0, orders_completed: 0, maintenance_records: 0, spend_usd: "0.00", overdue_services: 0 },
    incidents: {
      total: 0,
      pending: 0,
      delay_minutes: 0,
      by_severity: { out_of_service: 0, must_stop: 0, can_continue: 0 },
    },
    usedVehicles: 0,
    overdueServices: 0,
  };
}

function compute(db: Db, period: { from: string; to: string }, query: WeeklyQuery): Raw {
  const fleetRows = db
    .select()
    .from(vehicles)
    .all()
    .filter(
      (vehicle) =>
        vehicle.status !== "retired" &&
        (!query.base || vehicle.base === query.base) &&
        (!query.vehicle_type || vehicle.type === query.vehicle_type),
    );
  if (fleetRows.length === 0) return empty();
  const ids = new Set(fleetRows.map((vehicle) => vehicle.id));

  const currentFleet = fleetVehicles(db, localToday()).filter((vehicle) => ids.has(vehicle.id));
  const byState = { operational: 0, on_route: 0, in_shop: 0, stopped: 0 };
  for (const vehicle of currentFleet) {
    if (vehicle.state !== "retired") byState[vehicle.state] += 1;
  }
  const outOfService = fleetRows.filter((vehicle) => vehicle.status === "out_of_service").length;

  const periodTrips = db
    .select()
    .from(trips)
    .all()
    .filter((trip) => ids.has(trip.vehicle_id) && inInstant(trip.departed_at, period));
  const completed = periodTrips.filter((trip) => trip.arrived_at !== null);
  const km = completed.reduce((total, trip) => total + Math.max((trip.end_km ?? trip.start_km) - trip.start_km, 0), 0);
  const usedVehicles = new Set(periodTrips.map((trip) => trip.vehicle_id)).size;
  const usedDrivers = new Set(periodTrips.map((trip) => trip.driver_id)).size;
  const activeDrivers = db
    .select()
    .from(drivers)
    .all()
    .filter((driver) => driver.active && (!query.base || driver.base === query.base)).length;

  const orders = db
    .select()
    .from(work_orders)
    .all()
    .filter((order) => ids.has(order.vehicle_id));
  const opened = orders.filter((order) => inInstant(order.opened_at, period)).length;
  const completedOrders = orders.filter((order) => inInstant(order.completed_at, period));

  const records = db
    .select()
    .from(maintenance_records)
    .all()
    .filter((record) => ids.has(record.vehicle_id) && record.performed_on >= period.from && record.performed_on <= period.to);
  const recordsCents = records.reduce((total, record) => total + record.cost_cents, 0);
  const extraOrdersCents = completedOrders
    .filter((order) => order.plan_id === null)
    .reduce((total, order) => total + order.labor_cents + order.parts_cents, 0);

  const events = db
    .select()
    .from(trip_events)
    .all()
    .filter((event) => event.kind === "incident" && ids.has(event.vehicle_id) && inInstant(event.occurred_at, period));
  const bySeverity: Record<IncidentSeverity, number> = { out_of_service: 0, must_stop: 0, can_continue: 0 };
  for (const event of events) if (event.severity) bySeverity[event.severity] += 1;

  const overdueServices = currentFleet.reduce(
    (total, vehicle) => total + vehicle.services.filter((service) => service.status === "overdue").length,
    0,
  );

  return {
    fleet: {
      total: fleetRows.length,
      used: usedVehicles,
      available: byState.operational + byState.on_route,
      in_shop: byState.in_shop,
      stopped: byState.stopped,
      out_of_service: outOfService,
      utilization_pct: fleetRows.length > 0 ? round1((usedVehicles / fleetRows.length) * 100) : null,
      as_of: localToday(),
    },
    trips: {
      total: periodTrips.length,
      completed: completed.length,
      open: periodTrips.length - completed.length,
      km: Math.round(km),
      avg_km: completed.length > 0 ? Math.round(km / completed.length) : 0,
    },
    drivers: { active: activeDrivers, with_trips: usedDrivers },
    workshop: {
      orders_opened: opened,
      orders_completed: completedOrders.length,
      maintenance_records: records.length,
      spend_usd: fromCents(recordsCents + extraOrdersCents),
      overdue_services: overdueServices,
    },
    incidents: {
      total: events.length,
      pending: events.filter((event) => event.status === "pending").length,
      delay_minutes: events.reduce((total, event) => total + (event.delay_minutes ?? 0), 0),
      by_severity: bySeverity,
    },
    usedVehicles,
    overdueServices,
  };
}

function changes(current: Raw, previous: Raw): WeeklyComparisons {
  return {
    trips: comparison(current.trips.total, previous.trips.total, "count"),
    completed_trips: comparison(current.trips.completed, previous.trips.completed, "count"),
    km: comparison(current.trips.km, previous.trips.km, "km"),
    vehicles_used: comparison(current.fleet.used, previous.fleet.used, "count"),
    utilization_pct: comparison(current.fleet.utilization_pct ?? 0, previous.fleet.utilization_pct ?? 0, "pct"),
    drivers_with_trips: comparison(current.drivers.with_trips, previous.drivers.with_trips, "count"),
    orders_opened: comparison(current.workshop.orders_opened, previous.workshop.orders_opened, "count"),
    orders_completed: comparison(current.workshop.orders_completed, previous.workshop.orders_completed, "count"),
    maintenance_records: comparison(current.workshop.maintenance_records, previous.workshop.maintenance_records, "count"),
    spend_usd: comparison(Number(current.workshop.spend_usd), Number(previous.workshop.spend_usd), "usd"),
    incidents: comparison(current.incidents.total, previous.incidents.total, "count"),
    pending_incidents: comparison(current.incidents.pending, previous.incidents.pending, "count"),
    overdue_services: comparison(current.workshop.overdue_services, previous.workshop.overdue_services, "count"),
  };
}

function insights(report: Omit<WeeklyReport, "highlights" | "warnings">): { highlights: string[]; warnings: string[] } {
  const highlights: string[] = [];
  const warnings: string[] = [];
  const { comparisons, fleet, incidents, workshop } = report;

  if (comparisons.trips.change_pct !== null && comparisons.trips.change_pct <= -20) {
    warnings.push(`Los viajes bajaron ${Math.abs(comparisons.trips.change_pct)}% frente a la semana anterior.`);
  } else if (comparisons.trips.change_pct !== null && comparisons.trips.change_pct >= 20) {
    highlights.push(`Los viajes subieron ${comparisons.trips.change_pct}% frente a la semana anterior.`);
  }
  if (comparisons.km.change_pct !== null && comparisons.km.change_pct <= -20) {
    warnings.push(`Los kilómetros recorridos bajaron ${Math.abs(comparisons.km.change_pct)}%.`);
  }
  if (fleet.utilization_pct !== null && fleet.utilization_pct < 50) {
    warnings.push(`La utilización de la flota es baja: ${fleet.utilization_pct}%.`);
  }
  if (fleet.out_of_service > 0) {
    warnings.push(`Hay ${fleet.out_of_service} vehículo${fleet.out_of_service === 1 ? "" : "s"} fuera de servicio.`);
  }
  if (workshop.overdue_services > 0) {
    warnings.push(`Hay ${workshop.overdue_services} servicio${workshop.overdue_services === 1 ? "" : "s"} vencido${workshop.overdue_services === 1 ? "" : "s"}.`);
  }
  if (comparisons.incidents.change_pct !== null && comparisons.incidents.change_pct >= 25) {
    const pending = incidents.pending > 0 ? ` y hay ${incidents.pending} pendiente${incidents.pending === 1 ? "" : "s"}` : "";
    warnings.push(`Los incidentes subieron ${comparisons.incidents.change_pct}%${pending}.`);
  } else if (incidents.pending > 0) {
    warnings.push(`Quedan ${incidents.pending} incidente${incidents.pending === 1 ? "" : "s"} pendiente${incidents.pending === 1 ? "" : "s"}.`);
  }
  if (comparisons.spend_usd.change_pct !== null && comparisons.spend_usd.change_pct >= 30) {
    warnings.push(`El gasto de taller subió ${comparisons.spend_usd.change_pct}% frente a la semana anterior.`);
  }
  if (highlights.length === 0 && warnings.length === 0) {
    highlights.push("La operación se mantuvo estable frente a la semana anterior.");
  }
  return { highlights: highlights.slice(0, 4), warnings: warnings.slice(0, 6) };
}

export function weeklyReport(db: Db, query: WeeklyQuery = {}): WeeklyReport {
  const { period, previous } = resolveWeeklyPeriod(query);
  const current = compute(db, period, query);
  const before = compute(db, previous, query);
  const base = {
    period,
    previous_period: { from: previous.from, to: previous.to },
    filters: { base: query.base ?? null, vehicle_type: query.vehicle_type ?? null },
    generated_at: new Date().toISOString(),
    fleet: current.fleet,
    trips: current.trips,
    drivers: current.drivers,
    workshop: current.workshop,
    incidents: current.incidents,
    comparisons: changes(current, before),
  };
  return { ...base, ...insights(base) };
}
