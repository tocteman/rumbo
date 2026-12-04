import { z } from "zod";
import { DOCUMENT_TYPES, OCR_STATUSES, PRIORITIES, WORK_ORDER_LINE_KINDS } from "../db/schema.ts";
import { MoneyError, toCents } from "../money.ts";
import { idParam, int, intField } from "./common.ts";

const id = intField(int());

/** Un monto en céntimos, con el mismo contrato que el resto de la API. */
function amount(field: string, optional = false) {
  return z.custom<unknown>().transform((value, ctx): number => {
    if (value === null || value === undefined || value === "") {
      if (optional) return 0;
      ctx.addIssue({ code: "custom", message: `${field} no puede estar vacío`, input: value });
      return z.NEVER;
    }
    let cents: number | null;
    try {
      cents = toCents(value);
    } catch (error) {
      if (!(error instanceof MoneyError)) throw error;
      ctx.addIssue({ code: "custom", message: `${field} debe ser un monto con hasta dos decimales`, input: value });
      return z.NEVER;
    }
    if (cents === null) {
      if (optional) return 0;
      ctx.addIssue({ code: "custom", message: `${field} no puede estar vacío`, input: value });
      return z.NEVER;
    }
    if (cents < 0) {
      ctx.addIssue({ code: "custom", message: `${field} no puede ser negativo`, input: value });
      return z.NEVER;
    }
    return cents;
  });
}

const nullableText = (max: number) =>
  z
    .string({ error: "debe ser texto" })
    .trim()
    .max(max, { error: `admite como mucho ${max} caracteres` })
    .nullable()
    .optional()
    .transform((value) => (value === null || value === undefined || value === "" ? null : value));

export const ocrExtractionParam = z.object({ extraction_id: idParam() });
export const ocrAttachmentParam = z.object({ attachment_id: idParam() });

export const ocrExtractionListQuery = z.object({
  status: z.enum(OCR_STATUSES).optional(),
});

export const ocrLineIn = z.strictObject({
  description: z.string().trim().min(1).max(300),
  quantity: z.number().positive().max(1_000_000).default(1),
  unit_price_usd: amount("unit_price_usd", true),
  total_usd: amount("total_usd", true),
  kind: z.enum(WORK_ORDER_LINE_KINDS).default("part"),
});

export const ocrConfirm = z.strictObject({
  vehicle_id: id,
  supplier_id: id,
  description: z.string().trim().min(1).max(500),
  priority: z.enum(PRIORITIES).default("medium"),
  assignee_id: id.nullable().default(null),
  document_type: z.enum(DOCUMENT_TYPES),
  document_number: nullableText(100),
  document_date: z.iso.date({ error: "document_date debe ser una fecha AAAA-MM-DD" }).nullable().optional(),
  document_subtotal_usd: amount("document_subtotal_usd", true),
  document_tax_usd: amount("document_tax_usd", true),
  document_total_usd: amount("document_total_usd", true),
  observations: z.string().trim().max(1000).default(""),
  labor_usd: amount("labor_usd", true),
  parts_usd: amount("parts_usd", true),
  lines: z.array(ocrLineIn).max(100).default([]),
  acknowledge_warnings: z.boolean().default(false),
});

export type OcrConfirm = z.output<typeof ocrConfirm>;

export const supplierCreate = z.strictObject({
  name: z.string().trim().min(1).max(200),
  ruc: z
    .string({ error: "ruc debe ser texto" })
    .trim()
    .regex(/^\d{13}$/, { error: "ruc debe tener 13 dígitos" })
    .nullable()
    .optional()
    .transform((value) => (value === null || value === undefined || value === "" ? null : value)),
  address: z.string().trim().max(300).default(""),
  phone: z.string().trim().max(50).default(""),
});

export type SupplierCreate = z.output<typeof supplierCreate>;
