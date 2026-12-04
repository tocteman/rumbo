import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { requireRole, requireSession } from "../auth.ts";
import { validate } from "../errors.ts";
import { BASES, VEHICLE_TYPES } from "../db/schema.ts";
import { z } from "zod";
import { buildWeeklyReport } from "../services/weekly-report.ts";

const query = z.object({
  week_ending: z.iso.date().optional(),
  current_week: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  base: z.enum(BASES).optional(),
  vehicle_type: z.enum(VEHICLE_TYPES).optional(),
});

export function weeklyReportRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get("/", requireSession, requireRole("admin"), validate({ query }), async (c) => {
    return c.json(await buildWeeklyReport(c.var.db, c.var.config, c.req.valid("query")));
  });
  return routes;
}
