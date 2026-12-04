import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";

// La raíz del repo: las rutas relativas de la config se resuelven desde aquí, no
// desde la carpeta donde se corre el comando.
export const REPO_DIR = path.resolve(import.meta.dirname, "../..");

export type PasswordCost = { N: number; r: number; p: number };

/**
 * El costo de scrypt en producción. Con estos valores un hash tarda unos 60 ms en
 * una laptop de desarrollo; los tests usan uno más bajo.
 */
export const PRODUCTION_PASSWORD_COST: PasswordCost = { N: 2 ** 15, r: 8, p: 1 };

export type Config = {
  databasePath: string;
  sessionHours: number;
  cookieSecure: boolean;
  devHost: string;
  frontendDist: string;
  deviceKey: string;
  apiPort: number;
  passwordCost: PasswordCost;
  // El gateway compatible con OpenAI que lee documentos y redacta el reporte.
  // Sin URL o sin llave, las funciones de IA quedan apagadas.
  llmBaseUrl: string | null;
  llmApiKey: string | null;
  llmModel: string;
  llmTimeoutMs: number;
};

// Los mismos textos que aceptaba pydantic para un booleano de entorno.
const TRUE_WORDS = ["true", "1", "yes", "on"];
const FALSE_WORDS = ["false", "0", "no", "off"];

const envBoolean = z.string().transform((value, ctx) => {
  const word = value.trim().toLowerCase();
  if (TRUE_WORDS.includes(word)) return true;
  if (FALSE_WORDS.includes(word)) return false;
  ctx.addIssue({ code: "custom", message: "debe ser true o false" });
  return z.NEVER;
});

const envInteger = (min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, "debe ser un número entero")
    .transform(Number)
    .pipe(z.number().int().min(min, `debe ser al menos ${min}`).max(max, `debe ser como mucho ${max}`));

const envText = z.string().trim().min(1, "no puede estar vacía");

const envSchema = z.object({
  RUMBO_DATABASE_PATH: envText.default("server/rumbo.db"),
  RUMBO_SESSION_HOURS: envInteger(1, 24 * 365).default(8),
  RUMBO_COOKIE_SECURE: envBoolean.default(false),
  RUMBO_DEV_HOST: envText.default(`${path.basename(REPO_DIR)}.localhost`),
  RUMBO_FRONTEND_DIST: envText.default("frontend/dist"),
  RUMBO_DEVICE_KEY: envText.default("rumbo-dev-gps"),
  RUMBO_API_PORT: envInteger(1, 65535).default(8000),
  RUMBO_LLM_BASE_URL: z.url("debe ser una URL").optional(),
  RUMBO_LLM_API_KEY: envText.optional(),
  RUMBO_LLM_MODEL: envText.default("claude-haiku-5-5"),
  RUMBO_LLM_TIMEOUT_MS: envInteger(1000, 120000).default(60000),
});

export class ConfigError extends Error {}

/** Arma la config con las variables que recibe; no lee `process.env` por su cuenta. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => `${String(issue.path[0])}: ${issue.message}`);
    throw new ConfigError(`Configuración inválida:\n${lines.join("\n")}`);
  }
  const vars = parsed.data;
  return {
    databasePath: fromRepo(vars.RUMBO_DATABASE_PATH),
    sessionHours: vars.RUMBO_SESSION_HOURS,
    cookieSecure: vars.RUMBO_COOKIE_SECURE,
    devHost: vars.RUMBO_DEV_HOST,
    frontendDist: fromRepo(vars.RUMBO_FRONTEND_DIST),
    deviceKey: vars.RUMBO_DEVICE_KEY,
    apiPort: vars.RUMBO_API_PORT,
    passwordCost: PRODUCTION_PASSWORD_COST,
    llmBaseUrl: vars.RUMBO_LLM_BASE_URL ?? null,
    llmApiKey: vars.RUMBO_LLM_API_KEY ?? null,
    llmModel: vars.RUMBO_LLM_MODEL,
    llmTimeoutMs: vars.RUMBO_LLM_TIMEOUT_MS,
  };
}

function fromRepo(value: string): string {
  return path.resolve(REPO_DIR, value);
}

/**
 * Las variables de `server/.env`, si existe, debajo de las del entorno: las del
 * entorno ganan, como en Python.
 */
export function readEnv(
  env: Record<string, string | undefined> = process.env,
  envFile = path.join(REPO_DIR, "server", ".env"),
): Record<string, string | undefined> {
  const fromFile = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, "utf8")) : {};
  return { ...fromFile, ...env };
}
