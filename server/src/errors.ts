import type { Context, ErrorHandler, MiddlewareHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";

// Los errores de la API tienen la forma {"detail": …} (plan §5): un texto, o la
// lista de errores de validación de un 422.

export const NOT_FOUND = "No encontrado";
export const INTERNAL_ERROR = "Error interno";

/** Corta la petición con `{"detail": message}` y el código que se le pasa. */
export function fail(status: ContentfulStatusCode, message: string): never {
  throw new HTTPException(status, { message });
}

export const onError: ErrorHandler = (error, c) => {
  if (error instanceof HTTPException) {
    if (error.res) return error.res;
    return c.json({ detail: error.message }, error.status);
  }
  console.error(error);
  return c.json({ detail: INTERNAL_ERROR }, 500);
};

export const onNotFound: NotFoundHandler = (c) => c.json({ detail: NOT_FOUND }, 404);

// ---------------------------------------------------------------------------
// Validación y el 422 (fase 1, §10.3)

export type ValidationError = {
  loc: (string | number)[];
  msg: string;
  type: "missing" | "extra_forbidden" | "json_invalid" | "value_error";
};

const ZONE_REQUIRED = "La fecha y hora debe incluir la zona horaria, por ejemplo -05:00";

type Issue = { code: string; path?: PropertyKey[]; input?: unknown } & Record<string, unknown>;

// El nombre de la clave tal cual llega (`plate`), para los mensajes.
function fieldName(path: readonly PropertyKey[] | undefined): string {
  const last = path?.at(-1);
  return last === undefined ? "El valor" : String(last);
}

// zod da el mismo código a un campo que no vino y a uno que vino null: lo que los
// distingue es `input`. Un campo que no vino tampoco trae `input` cuando falla una
// lista cerrada (invalid_value).
function isMissing(issue: Issue): boolean {
  return (issue.code === "invalid_type" || issue.code === "invalid_value") && issue.input === undefined;
}

function list(values: unknown): string {
  return Array.isArray(values) ? values.map(String).join(", ") : "";
}

// Una fecha-hora que se lee bien pero no trae zona (§8.7).
function lacksZone(input: unknown): boolean {
  return typeof input === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(input.trim());
}

/** El texto en español de cada error de zod que no trae uno propio del esquema. */
export function spanishMessage(issue: Issue): string {
  const field = fieldName(issue.path);
  if (isMissing(issue)) return `Falta el campo ${field}`;
  if (issue.input === null && (issue.code === "invalid_type" || issue.code === "invalid_value")) {
    return `${field} no puede ser nulo`;
  }
  switch (issue.code) {
    case "invalid_type":
      switch (issue.expected) {
        case "string":
          return `${field} debe ser texto`;
        case "int":
          return `${field} debe ser un número entero`;
        case "number":
          return `${field} debe ser un número`;
        case "boolean":
          return `${field} debe ser true o false`;
        default:
          return `${field} no es válido`;
      }
    case "too_small":
      if (issue.origin === "string") {
        return issue.minimum === 1
          ? `${field} no puede estar vacío`
          : `${field} debe tener al menos ${issue.minimum} caracteres`;
      }
      if (issue.origin === "number" || issue.origin === "int" || issue.origin === "bigint") {
        return issue.inclusive
          ? `${field} debe ser mayor o igual que ${issue.minimum}`
          : `${field} debe ser mayor que ${issue.minimum}`;
      }
      return `${field} no es válido`;
    case "too_big":
      if (issue.origin === "string") return `${field} admite como mucho ${issue.maximum} caracteres`;
      if (issue.origin === "number" || issue.origin === "int" || issue.origin === "bigint") {
        return issue.inclusive
          ? `${field} debe ser menor o igual que ${issue.maximum}`
          : `${field} debe ser menor que ${issue.maximum}`;
      }
      return `${field} no es válido`;
    case "invalid_value":
      return `${field} debe ser uno de: ${list(issue.values)}`;
    case "unrecognized_keys":
      return `Campo no permitido: ${list(issue.keys)}`;
    case "invalid_format":
      switch (issue.format) {
        case "date":
          return `${field} debe ser una fecha AAAA-MM-DD`;
        case "datetime":
          return lacksZone(issue.input) ? ZONE_REQUIRED : `${field} debe ser una fecha y hora`;
        case "email":
          return "Correo electrónico inválido";
        default:
          return `${field} no es válido`;
      }
    default:
      return `${field} no es válido`;
  }
}

// Los textos por omisión de zod están en inglés; estos los reemplazan. Los que un
// esquema da con su parámetro `error` ganan sobre estos.
z.config({ customError: (issue) => spanishMessage(issue as Issue) });

type Target = "path" | "query" | "body";

function toErrors(target: Target, issues: readonly z.core.$ZodIssue[]): ValidationError[] {
  const errors: ValidationError[] = [];
  for (const issue of issues) {
    const loc = [target, ...issue.path.map((part) => (typeof part === "number" ? part : String(part)))];
    if (issue.code === "unrecognized_keys") {
      // Un error por cada campo de más, con el campo en loc.
      for (const key of issue.keys) {
        errors.push({ loc: [...loc, key], msg: `Campo no permitido: ${key}`, type: "extra_forbidden" });
      }
      continue;
    }
    const missing = isMissing(issue as unknown as Issue);
    errors.push({
      loc,
      msg: missing ? `Falta el campo ${fieldName(issue.path)}` : issue.message,
      type: missing ? "missing" : "value_error",
    });
  }
  return errors;
}

type Body = { ok: true; value: unknown } | { ok: false; error: ValidationError };

async function readBody(c: Context): Promise<Body> {
  const text = await c.req.text();
  if (text.trim() === "") {
    return { ok: false, error: { loc: ["body"], msg: "Falta el cuerpo de la petición", type: "missing" } };
  }
  const invalid: Body = {
    ok: false,
    error: { loc: ["body"], msg: "El cuerpo no es JSON válido", type: "json_invalid" },
  };
  // Exigir JSON deja fuera a un <form> HTML, que no puede mandarlo: es una defensa
  // contra CSRF.
  const mediaType = (c.req.header("Content-Type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") return invalid;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalid;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      error: { loc: ["body"], msg: "El cuerpo debe ser un objeto JSON", type: "value_error" },
    };
  }
  return { ok: true, value };
}

type Schemas = { param?: z.ZodType; query?: z.ZodType; json?: z.ZodType };
type Validated<S extends Schemas> = {
  [K in keyof S & ("param" | "query" | "json")]: S[K] extends z.ZodType ? z.output<S[K]> : never;
};

/**
 * Valida la ruta, la query y el cuerpo con zod. Si algo falla, responde 422 con
 * todos los errores juntos, en ese orden. Lo validado se lee con `c.req.valid()`.
 * Va después de los middlewares de sesión y de rol: primero 401 y 403, luego 422.
 */
export function validate<S extends Schemas>(
  schemas: S,
): MiddlewareHandler<any, string, { out: Validated<S> }> {
  return async (c, next) => {
    const errors: ValidationError[] = [];
    const valid: Partial<Record<"param" | "query" | "json", unknown>> = {};

    if (schemas.param) {
      const result = schemas.param.safeParse(c.req.param(), { reportInput: true });
      if (result.success) valid.param = result.data;
      else errors.push(...toErrors("path", result.error.issues));
    }
    if (schemas.query) {
      // Un parámetro repetido llega como lista; uno solo, como texto.
      const query = Object.fromEntries(
        Object.entries(c.req.queries()).map(([key, values]) => [key, values.length === 1 ? values[0] : values]),
      );
      const result = schemas.query.safeParse(query, { reportInput: true });
      if (result.success) valid.query = result.data;
      else errors.push(...toErrors("query", result.error.issues));
    }
    if (schemas.json) {
      const body = await readBody(c);
      if (!body.ok) errors.push(body.error);
      else {
        const result = schemas.json.safeParse(body.value, { reportInput: true });
        if (result.success) valid.json = result.data;
        else errors.push(...toErrors("body", result.error.issues));
      }
    }

    if (errors.length > 0) return c.json({ detail: errors }, 422);
    for (const [target, data] of Object.entries(valid)) {
      c.req.addValidatedData(target as "param" | "query" | "json", data as object);
    }
    await next();
  };
}
