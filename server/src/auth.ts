// Autenticación con sesiones del lado del servidor. El navegador solo recibe un
// token opaco en una cookie httpOnly; la sesión vive en la tabla `sessions`.
//
// El MCP (/mcp) no usa cookies: un agente entra con un token personal
// (`Authorization: Bearer …`), que vive en la tabla `api_tokens`.

import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import type { CookieOptions } from "hono/utils/cookie";
import type { AppEnv } from "./app.ts";
import { utcNow } from "./clock.ts";
import { PRODUCTION_PASSWORD_COST, type Config, type PasswordCost } from "./config.ts";
import type { Db, Tx } from "./db/index.ts";
import { api_tokens, sessions, users, type Role } from "./db/schema.ts";
import { fail } from "./errors.ts";

export const SESSION_COOKIE = "rumbo_session";

// Lo que gestiona la flota: administradores y jefes de flota.
export const FLEET_MANAGERS = ["admin", "fleet_manager"] as const;

export type UserSession = typeof sessions.$inferSelect;

// ---------------------------------------------------------------------------
// Contraseñas

const KEY_BYTES = 32;
const SALT_BYTES = 16;
// N = 2^15 con r = 8 necesita 32 MiB, justo el límite por omisión de Node.
const MAX_MEM = 64 * 1024 * 1024;
const HOUR_MS = 60 * 60 * 1000;

function scryptAsync(password: string, salt: Buffer, cost: PasswordCost): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, { ...cost, maxmem: MAX_MEM }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

// El hash guarda sus parámetros: scrypt$<N>$<r>$<p>$<sal>$<hash>, en base64url. Así
// un hash hecho con otro costo (el de los tests) se verifica con el suyo.
function encode(cost: PasswordCost, salt: Buffer, key: Buffer): string {
  return ["scrypt", cost.N, cost.r, cost.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

type ParsedHash = { cost: PasswordCost; salt: Buffer; key: Buffer };

function decode(hash: string): ParsedHash | null {
  const parts = hash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [N, r, p] = parts.slice(1, 4).map((part) => (/^\d+$/.test(part) ? Number(part) : NaN));
  if (!N || !r || !p || N < 2 || (N & (N - 1)) !== 0) return null;
  const salt = Buffer.from(parts[4] ?? "", "base64url");
  const key = Buffer.from(parts[5] ?? "", "base64url");
  if (salt.length === 0 || key.length === 0) return null;
  return { cost: { N, r, p }, salt, key };
}

export async function hashPassword(password: string, cost: PasswordCost): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  return encode(cost, salt, await scryptAsync(password, salt, cost));
}

/** `false` si la contraseña no calza o si el hash no se puede leer. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  const parsed = decode(hash);
  if (!parsed) return false;
  const key = await scryptAsync(password, parsed.salt, parsed.cost);
  return key.length === parsed.key.length && timingSafeEqual(key, parsed.key);
}

export type Passwords = { hash: typeof hashPassword; verify: typeof verifyPassword };

/**
 * Un hash de relleno, con el costo de producción. El login verifica contra él
 * cuando el correo no existe o el usuario está inactivo: así tarda lo mismo y no
 * delata qué cuentas existen (plan §8.3). Se calcula una sola vez, al cargar el
 * módulo, porque createApp no puede esperar una promesa.
 */
export const FILLER_HASH: string = (() => {
  const salt = randomBytes(SALT_BYTES);
  const key = scryptSync(randomBytes(KEY_BYTES).toString("base64url"), salt, KEY_BYTES, {
    ...PRODUCTION_PASSWORD_COST,
    maxmem: MAX_MEM,
  });
  return encode(PRODUCTION_PASSWORD_COST, salt, key);
})();

// ---------------------------------------------------------------------------
// Sesiones

/** Crea una sesión nueva para el usuario; no cierra las que ya tenga. */
export function createSession(db: Db, userId: number, config: Config): UserSession {
  const now = utcNow();
  return db
    .insert(sessions)
    .values({
      token: randomBytes(32).toString("base64url"),
      user_id: userId,
      created_at: now,
      last_seen_at: now,
      expires_at: new Date(now.getTime() + config.sessionHours * HOUR_MS),
    })
    .returning()
    .get();
}

/**
 * Los atributos de la cookie de sesión, los mismos al crearla y al borrarla. Sin
 * Max-Age ni Expires: dura lo que el navegador, y el vencimiento lo lleva el
 * servidor.
 */
export function sessionCookie(config: Config): CookieOptions {
  return { httpOnly: true, path: "/", sameSite: "Lax", secure: config.cookieSecure };
}

type User = typeof users.$inferSelect;

/** El usuario como lo devuelve la API, sin el hash. */
export function publicUser(user: User) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, active: user.active };
}

const INVALID_SESSION = "Sesión no válida o expirada";

/**
 * Exige una sesión viva de un usuario activo y la extiende: vence
 * `config.sessionHours` después de la última consulta. Deja el usuario en
 * `c.var.user`.
 */
export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { db, config } = c.var;
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) fail(401, INVALID_SESSION);
  const now = utcNow();
  const found = db
    .select({ expires_at: sessions.expires_at, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.user_id))
    .where(eq(sessions.token, token))
    .get();
  if (!found || found.expires_at.getTime() <= now.getTime() || !found.user.active) {
    fail(401, INVALID_SESSION);
  }
  db.update(sessions)
    .set({ last_seen_at: now, expires_at: new Date(now.getTime() + config.sessionHours * HOUR_MS) })
    .where(eq(sessions.token, token))
    .run();
  c.set("user", found.user);
  await next();
};

/** Va después de requireSession: el usuario tiene que tener uno de estos roles. */
export function requireRole(...roles: Role[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!roles.includes(c.var.user.role)) fail(403, "No tiene permiso para esta acción");
    await next();
  };
}

// ---------------------------------------------------------------------------
// Tokens personales, para el MCP

const INVALID_TOKEN = "Token no válido o revocado";
// Los primeros caracteres del token se guardan para reconocerlo en una lista.
const PREFIX_LENGTH = 12;

export type ApiToken = typeof api_tokens.$inferSelect;

/**
 * El SHA-256 del token, en hex. Un token de 32 bytes al azar no se adivina como una
 * contraseña: no hace falta scrypt, y cada petición al MCP lo calcula.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Crea un token para el usuario. Devuelve el token en claro: es la única vez que se
 * ve. `token` fijo solo lo usa el seed, para los tokens de desarrollo.
 */
export function createApiToken(
  db: Db | Tx,
  userId: number,
  name: string,
  token = `rumbo_${randomBytes(32).toString("base64url")}`,
): { token: string; row: ApiToken } {
  const row = db
    .insert(api_tokens)
    .values({
      user_id: userId,
      name,
      token_hash: hashToken(token),
      prefix: token.slice(0, PREFIX_LENGTH),
      created_at: utcNow(),
    })
    .returning()
    .get();
  return { token, row };
}

// 401 con WWW-Authenticate, como pide HTTP para Bearer. onError devuelve `res` tal cual.
function invalidToken(): never {
  throw new HTTPException(401, {
    res: new Response(JSON.stringify({ detail: INVALID_TOKEN }), {
      status: 401,
      headers: { "Content-Type": "application/json", "WWW-Authenticate": "Bearer" },
    }),
  });
}

/**
 * Exige `Authorization: Bearer <token>` de un token vigente de un usuario activo.
 * Deja el usuario en `c.var.user`, igual que requireSession: requireRole y las
 * reglas por rol funcionan igual. Solo la usa /mcp; la API REST sigue con la cookie.
 */
export const requireToken: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { db } = c.var;
  const match = /^Bearer\s+(\S+)$/i.exec((c.req.header("Authorization") ?? "").trim());
  if (!match) invalidToken();
  const found = db
    .select({ id: api_tokens.id, user: users })
    .from(api_tokens)
    .innerJoin(users, eq(users.id, api_tokens.user_id))
    .where(and(eq(api_tokens.token_hash, hashToken(match[1] as string)), isNull(api_tokens.revoked_at)))
    .get();
  if (!found || !found.user.active) invalidToken();
  db.update(api_tokens).set({ last_used_at: utcNow() }).where(eq(api_tokens.id, found.id)).run();
  c.set("user", found.user);
  await next();
};
