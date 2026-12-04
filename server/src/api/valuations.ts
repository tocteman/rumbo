import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { requireRole, requireSession } from "../auth.ts";
import { fleetValuation } from "../services/valuations.ts";

/** /api/valuations: el valor vigente de la flota, solo para la gerencia. */
export function valuationRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get("/", requireSession, requireRole("admin"), (c) => c.json(fleetValuation(c.var.db)));
  return routes;
}
