// Autenticación con sesiones del lado del servidor. El navegador solo recibe un
// token opaco en una cookie httpOnly; la sesión vive en la tabla `sessions`.

import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { utcNow } from "./clock.ts";
import { PRODUCTION_PASSWORD_COST, type Config, type PasswordCost } from "./config.ts";
import type { Db } from "./db/index.ts";
import { sessions } from "./db/schema.ts";

export const SESSION_COOKIE = "rumbo_session";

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
