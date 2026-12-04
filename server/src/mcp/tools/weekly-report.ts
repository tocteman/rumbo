import { z } from "zod";
import { BASES, VEHICLE_TYPES } from "../../db/schema.ts";
import { weeklyReport } from "../../services/reports.ts";
import { weeklyNarrative } from "../../services/weekly-narrative.ts";
import { forbidden, jsonResult, type RegisterTool } from "../server.ts";

/** El reporte ejecutivo semanal para el COO. */
export const weeklyReportTool: RegisterTool = (server, { db, user, config }) => {
  server.registerTool(
    "weekly_report",
    {
      title: "Reporte semanal",
      description:
        "Devuelve el reporte ejecutivo de los últimos siete días: viajes, kilómetros, flota, " +
        "utilización, conductores, taller, gasto e incidentes, con la comparación contra los " +
        "siete días anteriores y un resumen narrativo. Sin fechas usa los 7 días completos " +
        "hasta ayer; `from` y `to` son días de Ecuador y se incluyen. Se puede filtrar por " +
        "sede y tipo de vehículo.",
      inputSchema: {
        from: z.iso.date().optional().describe("Primer día del periodo, AAAA-MM-DD (Ecuador)"),
        to: z.iso.date().optional().describe("Último día del periodo, AAAA-MM-DD (Ecuador)"),
        base: z.enum(BASES).optional().describe("Sede: Cuenca o Guayaquil"),
        vehicle_type: z
          .enum(VEHICLE_TYPES)
          .optional()
          .describe("Tipo de vehículo: heavy_truck, light_truck, van o pickup"),
        narrative: z.boolean().default(true).describe("Incluir el resumen ejecutivo redactado"),
      },
      annotations: { readOnlyHint: true },
    },
    async (query) => {
      const denied = forbidden(user, ["admin", "fleet_manager"]);
      if (denied) return denied;
      if ((query.from && !query.to) || (!query.from && query.to)) {
        return {
          content: [{ type: "text", text: "Indica desde y hasta, o ninguno de los dos" }],
          isError: true,
        };
      }
      const report = weeklyReport(db, query);
      const narrative = query.narrative ? await weeklyNarrative(config, report) : null;
      return jsonResult({
        ...report,
        narrative: narrative?.text ?? null,
        narrative_source: narrative?.source ?? null,
      });
    },
  );
};
