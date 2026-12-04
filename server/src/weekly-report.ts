// Reporte semanal para cron:
//
//     npm run report:weekly
//     npm run report:weekly -- --from 2026-12-01 --to 2026-12-07 --base Cuenca
//     npm run report:weekly -- --json
//
// Sin fechas usa los 7 días completos hasta ayer. Imprime Markdown o JSON; no envía
// correo. La salida se puede redirigir a un archivo desde el cron.

import { ConfigError, loadConfig, readEnv } from "./config.ts";
import { openDb } from "./db/index.ts";
import { migrateDb } from "./db/migrate.ts";
import { weeklyReport, type WeeklyQuery } from "./services/reports.ts";
import { weeklyNarrative } from "./services/weekly-narrative.ts";
import type { Base, VehicleType } from "./db/schema.ts";

function value(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function markdown(report: ReturnType<typeof weeklyReport>, narrative: string | null): string {
  const c = report.comparisons;
  const row = (label: string, current: string, previous: string, change: number, pct: number | null) =>
    `| ${label} | ${current} | ${previous} | ${change > 0 ? "+" : ""}${change}${pct === null ? "" : ` (${pct > 0 ? "+" : ""}${pct}%)`} |`;
  return [
    "# Reporte semanal de operaciones",
    "",
    `Periodo: ${report.period.from} a ${report.period.to} (${report.period.days} días).`,
    `Comparación: ${report.previous_period.from} a ${report.previous_period.to}.`,
    `Sede: ${report.filters.base ?? "todas"} · Tipo: ${report.filters.vehicle_type ?? "todos"}.`,
    "",
    "| Indicador | Periodo | Anterior | Cambio |",
    "|---|---:|---:|---:|",
    row("Viajes", String(report.trips.total), String(c.trips.previous), c.trips.change, c.trips.change_pct),
    row("Viajes completados", String(report.trips.completed), String(c.completed_trips.previous), c.completed_trips.change, c.completed_trips.change_pct),
    row("Kilómetros", report.trips.km.toLocaleString("es-EC"), c.km.previous.toLocaleString("es-EC"), c.km.change, c.km.change_pct),
    row("Vehículos usados", String(report.fleet.used), String(c.vehicles_used.previous), c.vehicles_used.change, c.vehicles_used.change_pct),
    row("Utilización", `${report.fleet.utilization_pct ?? 0}%`, `${c.utilization_pct.previous}%`, c.utilization_pct.change, c.utilization_pct.change_pct),
    row("Conductores con viajes", String(report.drivers.with_trips), String(c.drivers_with_trips.previous), c.drivers_with_trips.change, c.drivers_with_trips.change_pct),
    row("Órdenes abiertas", String(report.workshop.orders_opened), String(c.orders_opened.previous), c.orders_opened.change, c.orders_opened.change_pct),
    row("Órdenes completadas", String(report.workshop.orders_completed), String(c.orders_completed.previous), c.orders_completed.change, c.orders_completed.change_pct),
    row("Gasto de taller", `$${report.workshop.spend_usd}`, `$${c.spend_usd.previous}`, c.spend_usd.change, c.spend_usd.change_pct),
    row("Incidentes", String(report.incidents.total), String(c.incidents.previous), c.incidents.change, c.incidents.change_pct),
    "",
    "## Flota al cierre",
    "",
    `Total: ${report.fleet.total} · Disponibles: ${report.fleet.available} · En taller: ${report.fleet.in_shop} · Fuera de servicio: ${report.fleet.out_of_service}.`,
    "",
    "## Resumen",
    "",
    narrative ?? "Sin narrativa.",
    "",
    ...(report.warnings.length > 0 ? ["## Atención", "", ...report.warnings.map((warning) => `- ${warning}`), ""] : []),
  ].join("\n");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let config;
  try {
    config = loadConfig(readEnv());
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
  const query: WeeklyQuery = {
    from: value(args, "--from"),
    to: value(args, "--to"),
    base: value(args, "--base") as Base | undefined,
    vehicle_type: value(args, "--type") as VehicleType | undefined,
  };
  const db = openDb(config.databasePath);
  try {
    migrateDb(db);
    const report = weeklyReport(db, query);
    const narrative = args.includes("--no-narrative") ? null : (await weeklyNarrative(config, report)).text;
    if (args.includes("--json")) {
      console.log(JSON.stringify({ ...report, narrative }, null, 2));
    } else {
      console.log(markdown(report, narrative));
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  } finally {
    db.$client.close();
  }
}

if (import.meta.main) await main();
