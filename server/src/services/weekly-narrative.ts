// La narrativa del reporte semanal. Los indicadores ya están calculados; el modelo
// solo los explica. Si el gateway falla o no está configurado, se devuelve un
// resumen armado con las mismas cifras: el reporte nunca se queda sin texto.

import type { Config } from "../config.ts";
import { complete } from "./llm.ts";
import type { WeeklyReport } from "./reports.ts";

type Narrative = { text: string; source: "ai" | "fallback" };

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { until: number; value: Narrative }>();

export function clearNarrativeCache(): void {
  cache.clear();
}

function fallback(report: WeeklyReport): string {
  const trips = report.trips;
  const fleet = report.fleet;
  const incidents = report.incidents;
  const lines = [
    `En los ${report.period.days} días del periodo se registraron ${trips.total} viajes (${trips.completed} completados) y ${trips.km.toLocaleString("es-EC")} km recorridos.`,
    `La flota usó ${fleet.used} de ${fleet.total} vehículos (${fleet.utilization_pct ?? 0}% de utilización); ${fleet.available} están disponibles, ${fleet.in_shop} en taller y ${fleet.out_of_service} fuera de servicio.`,
    `Se abrieron ${report.workshop.orders_opened} órdenes, se completaron ${report.workshop.orders_completed} y el gasto de taller fue de $${report.workshop.spend_usd}.`,
    `Se registraron ${incidents.total} incidentes, ${incidents.pending} siguen pendientes.`,
    ...report.highlights,
    ...report.warnings,
  ];
  return lines.slice(0, 6).join("\n");
}

/** El resumen ejecutivo. `source` dice si lo escribió el modelo o el respaldo. */
export async function weeklyNarrative(config: Config, report: WeeklyReport): Promise<Narrative> {
  const { generated_at: _, ...stable } = report;
  const key = JSON.stringify(stable);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;

  if (!config.llmBaseUrl || !config.llmApiKey) {
    return { text: fallback(report), source: "fallback" };
  }

  try {
    const result = await complete(config, {
      system:
        "Eres analista de operaciones de Transportes Rumbo Austral, una flota de transporte " +
        "en Ecuador. Redacta un resumen ejecutivo en español, claro y breve, en 4 a 6 viñetas. " +
        "Usa solo las cifras del JSON; no inventes datos. Explica qué pasó, qué cambió frente " +
        "a la semana anterior y qué requiere atención de la gerencia.",
      user: JSON.stringify(stable),
      maxTokens: 1200,
    });
    const value: Narrative = { text: result.content.trim(), source: "ai" };
    cache.set(key, { until: Date.now() + CACHE_MS, value });
    return value;
  } catch {
    // Un gateway caído no debe romper el reporte; queda el resumen determinista.
    return { text: fallback(report), source: "fallback" };
  }
}
