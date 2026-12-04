import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { FLEET_MANAGERS, requireRole, requireSession } from "../auth.ts";
import { ocr_documents } from "../db/schema.ts";
import { fail, validate } from "../errors.ts";
import { MoneyError, toCents } from "../money.ts";
import { extractOrderFromImage, type OcrOrderProposal } from "../services/llm-ocr.ts";
import { createOrder, loadOrderOut } from "../services/work-orders.ts";
import { z } from "zod";

const MAX_BYTES = 10 * 1024 * 1024;
const MIME_TYPES = new Set(["image/png", "image/jpeg", "application/pdf"]);
const money = z
  .union([z.string(), z.number()])
  .nullable()
  .default(null)
  .transform((value, ctx): number => {
    if (value === null || value === "") return 0;
    try {
      const cents = toCents(value);
      if (cents === null) throw new MoneyError();
      return cents;
    } catch (error) {
      if (error instanceof MoneyError) {
        ctx.addIssue({ code: "custom", message: "debe ser un monto válido con hasta dos decimales", input: value });
        return z.NEVER;
      }
      throw error;
    }
  });
const confirmSchema = z.strictObject({
  vehicle_id: z.number().int().positive(),
  description: z.string().trim().min(1).max(500),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
  plan_id: z.number().int().positive().nullable().default(null),
  assignee_id: z.number().int().positive().nullable().default(null),
  labor_usd: money,
  parts_usd: money,
});

export function ocrRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post("/documents", requireSession, requireRole(...FLEET_MANAGERS), async (c) => {
    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) fail(422, "Falta el archivo");
    if (!MIME_TYPES.has(file.type)) fail(422, "El archivo debe ser PNG, JPG o PDF");
    if (file.size === 0) fail(422, "El archivo está vacío");
    if (file.size > MAX_BYTES) fail(422, "El archivo admite como máximo 10 MB");

    const id = randomUUID();
    const bytes = Buffer.from(await file.arrayBuffer());
    const extension = extensionFor(file.type);
    const relativePath = path.join("ocr", `${id}${extension}`);
    const absolutePath = path.join(c.var.config.ocrUploadDir, `${id}${extension}`);
    await mkdir(c.var.config.ocrUploadDir, { recursive: true });
    await writeFile(absolutePath, bytes, { flag: "wx" });

    let proposal: OcrOrderProposal | null = null;
    let extractionError: string | null = null;
    try {
      proposal = await extractOrderFromImage(c.var.config, bytes, file.type);
    } catch (error) {
      extractionError = error instanceof Error ? error.message : "No se pudo interpretar el documento";
    }

    const extracted = proposal ?? emptyProposal(extractionError);
    const document = c.var.db
      .insert(ocr_documents)
      .values({
        original_name: file.name || "documento",
        stored_path: relativePath,
        mime_type: file.type,
        size_bytes: file.size,
        extracted_json: JSON.stringify(extracted),
        confidence: extracted.confidence,
        created_by: c.var.user.id,
      })
      .returning()
      .get();

    return c.json({
      id: document.id,
      status: document.status,
      original_name: document.original_name,
      extracted: extracted,
    }, 201);
  });

  routes.post(
    "/documents/:document_id/confirm",
    requireSession,
    requireRole(...FLEET_MANAGERS),
    validate({ json: confirmSchema }),
    (c) => {
      const documentId = Number(c.req.param("document_id"));
      if (!Number.isSafeInteger(documentId) || documentId <= 0) fail(422, "document_id no es válido");
      const data = c.req.valid("json");
      const order = c.var.db.transaction((tx) => {
        const document = tx.select().from(ocr_documents).where(eq(ocr_documents.id, documentId)).get();
        if (!document) fail(404, "Documento OCR no encontrado");
        if (document.status !== "pending") fail(409, "El documento OCR ya fue procesado");
        const { labor_usd: laborCents, parts_usd: partsCents, ...orderData } = data;
        const created = createOrder(tx, { ...orderData, labor_cents: laborCents, parts_cents: partsCents });
        tx.update(ocr_documents)
          .set({ status: "validated", vehicle_id: data.vehicle_id, work_order_id: created.id, updated_at: new Date() })
          .where(eq(ocr_documents.id, documentId))
          .run();
        return loadOrderOut(tx, created.id);
      });
      return c.json(order, 201);
    },
  );

  return routes;
}

function extensionFor(mimeType: string): string {
  if (mimeType === "image/png") return ".png";
  if (mimeType === "image/jpeg") return ".jpg";
  return ".pdf";
}

function emptyProposal(error: string | null): OcrOrderProposal {
  return {
    order_number: null,
    issued_on: null,
    supplier: null,
    supplier_ruc: null,
    plates: [],
    odometer_km: null,
    description: null,
    lines: [],
    labor_usd: null,
    parts_usd: null,
    subtotal_usd: null,
    vat_usd: null,
    total_usd: null,
    confidence: "low",
    warnings: error ? [error] : ["No se pudo interpretar el documento"],
  };
}
