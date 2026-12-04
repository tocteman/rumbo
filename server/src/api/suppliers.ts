import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { validate } from "../errors.ts";
import { supplierCreate } from "../schemas/ocr.ts";
import { createSupplier, listSuppliers } from "../services/suppliers.ts";

/** /api/suppliers: el catálogo de talleres y proveedores. */
export function supplierRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/", requireSession, (c) => c.json(listSuppliers(c.var.db)));

  routes.post("/", requireSession, requireRole(...FLEET_MANAGERS), validate({ json: supplierCreate }), (c) => {
    return c.json(createSupplier(c.var.db, c.req.valid("json")), 201);
  });

  return routes;
}
