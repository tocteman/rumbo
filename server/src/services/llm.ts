// El gateway de IA: un API compatible con OpenAI (`/chat/completions`) que entiende
// texto, imágenes y JSON Schema. La llave nunca se imprime ni se devuelve al cliente.
//
// Sin configuración, las funciones de IA fallan con `LlmUnavailable` y las rutas
// responden 503; el resto de Rumbo sigue funcionando.

import type { Config } from "../config.ts";

export class LlmUnavailable extends Error {
  constructor(message = "La lectura con IA no está configurada") {
    super(message);
  }
}

export class LlmError extends Error {
  status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

type LlmConfig = Pick<Config, "llmBaseUrl" | "llmApiKey" | "llmModel" | "llmTimeoutMs">;

export type LlmUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
};

export type LlmResult = {
  content: string;
  usage: LlmUsage;
  model: string;
  durationMs: number;
  costMicros: number;
};

type MessageContent =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    >;

function endpoint(config: LlmConfig): string {
  if (!config.llmBaseUrl || !config.llmApiKey) throw new LlmUnavailable();
  return `${config.llmBaseUrl.replace(/\/$/, "")}/chat/completions`;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) return String(part.text);
        return "";
      })
      .join("");
  }
  return "";
}

/**
 * Una llamada al gateway. `schema` activa la salida JSON estricta; sin él devuelve
 * texto libre (la narrativa del reporte).
 */
export async function complete(
  config: LlmConfig,
  options: {
    system?: string;
    user: MessageContent;
    schema?: { name: string; schema: Record<string, unknown> };
    maxTokens?: number;
  },
): Promise<LlmResult> {
  const url = endpoint(config);
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.llmApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.llmModel,
        messages: [
          ...(options.system ? [{ role: "system", content: options.system }] : []),
          { role: "user", content: options.user },
        ],
        ...(options.schema
          ? {
              response_format: {
                type: "json_schema",
                json_schema: { name: options.schema.name, strict: true, schema: options.schema.schema },
              },
            }
          : {}),
        max_tokens: options.maxTokens ?? 2000,
      }),
      signal: AbortSignal.timeout(config.llmTimeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "error de red";
    throw new LlmError(`No se pudo llamar al modelo: ${reason}`);
  }

  const text = await response.text();
  if (!response.ok) {
    // El cuerpo del gateway puede traer detalles útiles, pero nunca la llave.
    throw new LlmError(`El modelo respondió ${response.status}: ${text.slice(0, 400)}`, response.status);
  }

  let body: {
    model?: string;
    choices?: { message?: { content?: unknown } }[];
    usage?: LlmUsage;
  };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    throw new LlmError("El modelo devolvió una respuesta que no es JSON");
  }
  const content = textOf(body.choices?.[0]?.message?.content);
  if (!content) throw new LlmError("El modelo no devolvió contenido");
  const usage = body.usage ?? {};
  return {
    content,
    usage,
    model: body.model ?? config.llmModel,
    durationMs: Date.now() - started,
    // OpenRouter y algunos gateways devuelven el costo en dólares; se guarda en
    // millonésimas para no perder precisión con valores pequeños.
    costMicros: typeof usage.cost === "number" ? Math.round(usage.cost * 1_000_000) : 0,
  };
}

/** Saca el JSON aunque el modelo lo haya envuelto en ```json o en texto. */
function parseJson(content: string): unknown {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced?.[1] ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        // Sigue al error de abajo.
      }
    }
    throw new LlmError(`El modelo no devolvió un JSON válido: ${trimmed.slice(-300)}`);
  }
}

/** Igual que `complete`, pero exige que el contenido sea un objeto JSON. */
export async function completeJson<T>(
  config: LlmConfig,
  options: Parameters<typeof complete>[1],
): Promise<LlmResult & { data: T }> {
  const result = await complete(config, options);
  return { ...result, data: parseJson(result.content) as T };
}

/** Un data URL para mandar una imagen al modelo. */
export function imageDataUrl(bytes: Uint8Array, contentType: string): string {
  return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}
