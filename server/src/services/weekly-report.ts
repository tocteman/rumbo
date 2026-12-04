import { and, count, eq, ne, sql } from "drizzle-orm";
import type { Config } from "../config.ts";
import { addDays, localToday } from "../clock.ts";
import type { Db } from "../db/index.ts";
import { BASES, VEHICLE_TYPES, drivers, trip_events, trips, vehicles, work_orders } from "../db/schema.ts";
import { instantIn } from "../db/period.ts";

export type WeeklyReportFilters = { week_ending?: string; current_week?: boolean; base?: (typeof BASES)[number]; vehicle_type?: (typeof VEHICLE_TYPES)[number] };
export type WeeklyMetrics = {
  trips: number;
  vehicles_used: number;
  total_vehicles: number;
  available_vehicles: number;
  out_of_service_vehicles: number;
  workshop_entries: number;
  workshop_exits: number;
  active_drivers: number;
  kilometers: number;
  incidents: number;
  utilization_percent: number;
};
export type WeeklyReport = {
  period: { from: string; to: string; previous_from: string; previous_to: string };
  filters: WeeklyReportFilters;
  metrics: WeeklyMetrics;
  previous: WeeklyMetrics;
  narrative: string;
  narrative_source: "ia" | "resumen automático";
  notes: string[];
};

export function reportPeriod(weekEnding: string | undefined = undefined, currentWeek = false) {
  const today = localToday();
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  const currentMonday = addDays(today, -(day === 0 ? 6 : day - 1));
  if (currentWeek && !weekEnding) {
    return { from: currentMonday, to: today, previous_from: addDays(currentMonday, -7), previous_to: addDays(today, -7) };
  }
  const to = weekEnding ?? addDays(currentMonday, -1);
  return { from: addDays(to, -6), to, previous_from: addDays(to, -13), previous_to: addDays(to, -7) };
}

function scope(filters: WeeklyReportFilters) {
  return [filters.base ? eq(vehicles.base, filters.base) : undefined, filters.vehicle_type ? eq(vehicles.type, filters.vehicle_type) : undefined];
}

function periodScope(column: Parameters<typeof instantIn>[0], from: string, to: string) {
  return instantIn(column, { from, to });
}

export function calculateMetrics(db: Db, from: string, to: string, filters: WeeklyReportFilters): WeeklyMetrics {
  const vehicleScope = scope(filters);
  const fleetWhere = and(ne(vehicles.status, "retired"), ...vehicleScope);
  const total = Number(db.select({ n: count() }).from(vehicles).where(fleetWhere).get()?.n ?? 0);
  const available = Number(db.select({ n: count() }).from(vehicles).where(and(eq(vehicles.status, "active"), ...vehicleScope)).get()?.n ?? 0);
  const outOfService = Number(db.select({ n: count() }).from(vehicles).where(and(eq(vehicles.status, "out_of_service"), ...vehicleScope)).get()?.n ?? 0);

  const tripWhere = and(periodScope(trips.departed_at, from, to), ...vehicleScope);
  const tripTotals = db
    .select({ trips: count(), kilometers: sql<number>`coalesce(sum(case when ${trips.end_km} is not null then ${trips.end_km} - ${trips.start_km} else 0 end), 0)` })
    .from(trips)
    .innerJoin(vehicles, eq(vehicles.id, trips.vehicle_id))
    .where(tripWhere)
    .get();
  const used = db
    .select({ n: sql<number>`count(distinct ${trips.vehicle_id})` })
    .from(trips)
    .innerJoin(vehicles, eq(vehicles.id, trips.vehicle_id))
    .where(tripWhere)
    .get();

  const entries = Number(db.select({ n: count() }).from(work_orders).innerJoin(vehicles, eq(vehicles.id, work_orders.vehicle_id)).where(and(periodScope(work_orders.started_at, from, to), ...vehicleScope)).get()?.n ?? 0);
  const exits = Number(db.select({ n: count() }).from(work_orders).innerJoin(vehicles, eq(vehicles.id, work_orders.vehicle_id)).where(and(periodScope(work_orders.completed_at, from, to), ...vehicleScope)).get()?.n ?? 0);
  const incidents = Number(db.select({ n: count() }).from(trip_events).innerJoin(vehicles, eq(vehicles.id, trip_events.vehicle_id)).where(and(eq(trip_events.kind, "incident"), periodScope(trip_events.occurred_at, from, to), ...vehicleScope)).get()?.n ?? 0);
  const activeDrivers = Number(db.select({ n: count() }).from(drivers).where(and(eq(drivers.active, true), filters.base ? eq(drivers.base, filters.base) : undefined)).get()?.n ?? 0);
  const utilization = total === 0 ? 0 : Math.round((Number(used?.n ?? 0) / total) * 1000) / 10;

  return {
    trips: Number(tripTotals?.trips ?? 0),
    vehicles_used: Number(used?.n ?? 0),
    total_vehicles: total,
    available_vehicles: available,
    out_of_service_vehicles: outOfService,
    workshop_entries: entries,
    workshop_exits: exits,
    active_drivers: activeDrivers,
    kilometers: Number(tripTotals?.kilometers ?? 0),
    incidents,
    utilization_percent: utilization,
  };
}

function fallbackNarrative(metrics: WeeklyMetrics, previous: WeeklyMetrics): string {
  const change = (value: number, old: number) => (old === 0 ? null : Math.round(((value - old) / old) * 100));
  const tripsChange = change(metrics.trips, previous.trips);
  const incidentChange = change(metrics.incidents, previous.incidents);
  const direction = tripsChange === null ? "" : `, ${tripsChange >= 0 ? "un" : "una disminución de "}${Math.abs(tripsChange)}% frente a la semana anterior`;
  const attention = metrics.incidents > 0 ? ` Se registraron ${metrics.incidents} incidentes${incidentChange === null ? "" : ` (${incidentChange >= 0 ? "+" : ""}${incidentChange}% frente a la semana anterior)`}.` : " No se registraron incidentes.";
  return `Durante la semana se realizaron ${metrics.trips} viajes${direction} y se recorrieron ${metrics.kilometers.toLocaleString("es-EC")} kilómetros. La utilización de la flota fue de ${metrics.utilization_percent}%. ${attention} Ingresaron ${metrics.workshop_entries} vehículos al taller y salieron ${metrics.workshop_exits}.`;
}

async function generateNarrative(config: Pick<Config, "llmBaseUrl" | "llmApiKey" | "llmModel">, metrics: WeeklyMetrics, previous: WeeklyMetrics): Promise<{ text: string; source: "ia" | "resumen automático" }> {
  const fallback = fallbackNarrative(metrics, previous);
  if (!config.llmBaseUrl || !config.llmApiKey) return { text: fallback, source: "resumen automático" };
  try {
    const response = await fetch(`${config.llmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.llmApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: config.llmModel, messages: [{ role: "user", content: `Redacta un resumen ejecutivo en español de Ecuador, claro y breve, para un COO de transporte. Explica cambios y señala atención gerencial. No inventes datos. Datos de esta semana: ${JSON.stringify(metrics)}. Semana anterior: ${JSON.stringify(previous)}.` }], temperature: 0.2 }),
    });
    if (!response.ok) return { text: fallback, source: "resumen automático" };
    const body = (await response.json()) as { choices?: [{ message?: { content?: string } }] };
    const text = body.choices?.[0]?.message?.content?.trim();
    return text ? { text, source: "ia" } : { text: fallback, source: "resumen automático" };
  } catch {
    return { text: fallback, source: "resumen automático" };
  }
}

export async function buildWeeklyReport(db: Db, config: Config, filters: WeeklyReportFilters): Promise<WeeklyReport> {
  const period = reportPeriod(filters.week_ending, filters.current_week);
  const metrics = calculateMetrics(db, period.from, period.to, filters);
  const previous = calculateMetrics(db, period.previous_from, period.previous_to, filters);
  const narrative = await generateNarrative(config, metrics, previous);
  return {
    period,
    filters,
    metrics,
    previous,
    narrative: narrative.text,
    narrative_source: narrative.source,
    notes: ["Vehículos disponibles y fuera de servicio corresponden al estado actual de la flota no retirada.", "Los kilómetros suman viajes iniciados en el periodo y solo incluyen viajes con kilometraje final registrado."],
  };
}

export { BASES, VEHICLE_TYPES };
