import type { Config } from "../config.ts";

export type OcrLine = {
  detail: string;
  quantity: number | null;
  unit_price_usd: string | null;
  amount_usd: string | null;
};

export type OcrOrderProposal = {
  order_number: string | null;
  issued_on: string | null;
  supplier: string | null;
  supplier_ruc: string | null;
  plates: string[];
  odometer_km: number | null;
  description: string | null;
  lines: OcrLine[];
  labor_usd: string | null;
  parts_usd: string | null;
  subtotal_usd: string | null;
  vat_usd: string | null;
  total_usd: string | null;
  confidence: "high" | "medium" | "low";
  warnings: string[];
};

const RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "order_number",
    "issued_on",
    "supplier",
    "supplier_ruc",
    "plates",
    "odometer_km",
    "description",
    "lines",
    "labor_usd",
    "parts_usd",
    "subtotal_usd",
    "vat_usd",
    "total_usd",
    "confidence",
    "warnings",
  ],
  properties: {
    order_number: { type: ["string", "null"] },
    issued_on: { type: ["string", "null"], description: "Fecha AAAA-MM-DD; null si no se lee" },
    supplier: { type: ["string", "null"] },
    supplier_ruc: { type: ["string", "null"] },
    plates: { type: "array", items: { type: "string" } },
    odometer_km: { type: ["integer", "null"] },
    description: { type: ["string", "null"] },
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["detail", "quantity", "unit_price_usd", "amount_usd"],
        properties: {
          detail: { type: "string" },
          quantity: { type: ["number", "null"] },
          unit_price_usd: { type: ["string", "null"] },
          amount_usd: { type: ["string", "null"] },
        },
      },
    },
    labor_usd: { type: ["string", "null"] },
    parts_usd: { type: ["string", "null"] },
    subtotal_usd: { type: ["string", "null"] },
    vat_usd: { type: ["string", "null"] },
    total_usd: { type: ["string", "null"] },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    warnings: { type: "array", items: { type: "string" } },
  },
} as const;

export async function extractOrderFromImage(
  config: Pick<Config, "llmBaseUrl" | "llmApiKey" | "llmModel">,
  bytes: Buffer,
  mimeType: string,
): Promise<OcrOrderProposal> {
  if (!config.llmBaseUrl || !config.llmApiKey) throw new Error("La configuración de la LLM está incompleta");
  const response = await fetch(`${config.llmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.llmApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.llmModel,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                "Interpreta esta orden antigua de taller en Ecuador. Extrae solo lo que aparece en el documento; no inventes ni calcules campos. Si un dato no se puede leer usa null. Si aparecen varias placas, conserva todas y agrega una advertencia.",
            },
            { type: "image_url", image_url: { url: `data:${mimeType};base64,${bytes.toString("base64")}` } },
          ],
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "work_order_ocr", strict: true, schema: RESPONSE_SCHEMA },
      },
    }),
  });
  if (!response.ok) throw new Error(`La LLM respondió ${response.status}`);
  const body = (await response.json()) as { choices?: [{ message?: { content?: string } }] };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("La LLM no devolvió una propuesta");
  return JSON.parse(content) as OcrOrderProposal;
}
