import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { fail, validate } from "../errors.ts";
import {
  ocrAttachmentParam,
  ocrConfirm,
  ocrExtractionListQuery,
  ocrExtractionParam,
} from "../schemas/ocr.ts";
import { LlmError, LlmUnavailable } from "../services/llm.ts";
import {
  analyzeAttachment,
  confirmExtraction,
  extractionOut,
  listExtractions,
} from "../services/ocr.ts";

/** /api/ocr: leer una foto/PDF y confirmar la orden propuesta. */
export function ocrRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const fleetManager = [requireSession, requireRole(...FLEET_MANAGERS)] as const;

  routes.post("/attachments/:attachment_id/analyze", ...fleetManager, validate({ param: ocrAttachmentParam }), async (c) => {
    try {
      const extraction = await analyzeAttachment(
        c.var.db,
        c.var.config,
        c.req.valid("param").attachment_id,
        c.var.user,
      );
      return c.json(extraction, 201);
    } catch (error) {
      if (error instanceof LlmUnavailable) fail(503, error.message);
      if (error instanceof LlmError) fail(502, error.message);
      throw error;
    }
  });

  routes.get("/extractions", ...fleetManager, validate({ query: ocrExtractionListQuery }), (c) => {
    const status = c.req.valid("query").status;
    const items = listExtractions(c.var.db).filter((item) => !status || item.status === status);
    return c.json({ items });
  });

  routes.get("/extractions/:extraction_id", ...fleetManager, validate({ param: ocrExtractionParam }), (c) => {
    return c.json(extractionOut(c.var.db, c.req.valid("param").extraction_id));
  });

  routes.post(
    "/extractions/:extraction_id/confirm",
    ...fleetManager,
    validate({ param: ocrExtractionParam, json: ocrConfirm }),
    (c) => {
      const order = confirmExtraction(
        c.var.db,
        c.req.valid("param").extraction_id,
        c.var.user,
        c.req.valid("json"),
      );
      return c.json(order, 201);
    },
  );

  return routes;
}
