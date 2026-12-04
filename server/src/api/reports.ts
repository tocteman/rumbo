import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { validate } from "../errors.ts";
import { weeklyReportQuery } from "../schemas/reports.ts";
import { weeklyReport } from "../services/reports.ts";
import { weeklyNarrative } from "../services/weekly-narrative.ts";

/** /api/reports: el reporte ejecutivo semanal. */
export function reportRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get(
    "/weekly",
    requireSession,
    requireRole(...FLEET_MANAGERS),
    validate({ query: weeklyReportQuery }),
    async (c) => {
      const query = c.req.valid("query");
      const report = weeklyReport(c.var.db, query);
      const narrative = query.narrative ? await weeklyNarrative(c.var.config, report) : null;
      return c.json({
        ...report,
        narrative: narrative?.text ?? null,
        narrative_source: narrative?.source ?? null,
      });
    },
  );

  return routes;
}
