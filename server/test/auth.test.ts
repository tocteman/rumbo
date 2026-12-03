import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { describe, expect } from "vitest";
import { createApp, type AppEnv } from "../src/app.ts";
import {
  createSession,
  FILLER_HASH,
  hashPassword,
  requireRole,
  requireSession,
  SESSION_COOKIE,
  verifyPassword,
} from "../src/auth.ts";
import type { Db } from "../src/db/index.ts";
import { sessions } from "../src/db/schema.ts";
import { onError } from "../src/errors.ts";
import { atUtc, makeClient, PASSWORD, TEST_CONFIG, test, type TestResponse } from "./helpers.ts";

/** Los atributos de un Set-Cookie, con el nombre en minúsculas (el primero es la cookie). */
function cookieAttributes(header: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const part of header.split(";").slice(1)) {
    const [name = "", ...value] = part.trim().split("=");
    attributes[name.toLowerCase()] = value.join("=");
  }
  return attributes;
}

function setCookie(res: TestResponse): string {
  const [header] = res.headers.getSetCookie();
  if (header === undefined) throw new Error("La respuesta no trae Set-Cookie");
  return header;
}

function sessionOf(db: Db, token: string | undefined) {
  return db
    .select()
    .from(sessions)
    .where(eq(sessions.token, token ?? ""))
    .get();
}

const credentials = { email: "ana@rumbo.ec", password: PASSWORD };

// ---------------------------------------------------------------------------
// Los de test_auth.py

test("login sets httponly session cookie", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec");

  const res = await client.post("/api/auth/login", credentials);

  expect(res.status).toBe(200);
  expect(res.body.email).toBe("ana@rumbo.ec");
  const cookie = setCookie(res);
  expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
  expect(cookie).toContain("HttpOnly");
});

test("login is case insensitive on email", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec");

  const res = await client.post("/api/auth/login", { email: " Ana@Rumbo.ec ", password: PASSWORD });

  expect(res.status).toBe(200);
});

test("wrong password and unknown email get the same message", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec");

  const wrongPassword = await client.post("/api/auth/login", { email: "ana@rumbo.ec", password: "x" });
  const unknownEmail = await client.post("/api/auth/login", { email: "nadie@rumbo.ec", password: "x" });

  expect(wrongPassword.status).toBe(401);
  expect(unknownEmail.status).toBe(401);
  expect(wrongPassword.body).toEqual(unknownEmail.body);
  expect(wrongPassword.body.detail).toBe("Correo o contraseña incorrectos");
});

test("inactive user cannot log in", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec", { active: false });

  const res = await client.post("/api/auth/login", credentials);

  expect(res.status).toBe(401);
});

test("me requires a session", async ({ client }) => {
  expect((await client.get("/api/auth/me")).status).toBe(401);
});

test("me returns the logged in user", async ({ client, login }) => {
  login("ana@rumbo.ec");

  const res = await client.get("/api/auth/me");

  expect(res.status).toBe(200);
  expect(res.body.name).toBe("Ana Torres");
});

test("logout invalidates the session on the server", async ({ db, client, login }) => {
  login("ana@rumbo.ec");
  const token = client.cookies.get(SESSION_COOKIE);

  expect((await client.post("/api/auth/logout")).status).toBe(204);

  expect(sessionOf(db, token)).toBeUndefined();
  client.cookies.set(SESSION_COOKIE, token ?? "");
  expect((await client.get("/api/auth/me")).status).toBe(401);
});

test("password is not stored in plain text", ({ makeUser }) => {
  const user = makeUser("ana@rumbo.ec");

  expect(user.password_hash).not.toContain(PASSWORD);
  expect(user.password_hash.startsWith("scrypt$")).toBe(true);
});

// Python edita la fila; aquí se mueve el reloj (fase 2, §8).
test("expired session is rejected", async ({ client, login }) => {
  atUtc("2026-03-01T15:00:00Z");
  login("ana@rumbo.ec");

  atUtc("2026-03-01T23:01:00Z");

  expect((await client.get("/api/auth/me")).status).toBe(401);
});

test("activity extends the session", async ({ db, client, login }) => {
  atUtc("2026-03-01T15:00:00Z");
  login("ana@rumbo.ec");
  const token = client.cookies.get(SESSION_COOKIE);

  // A cinco minutos de vencer.
  atUtc("2026-03-01T22:55:00Z");
  expect((await client.get("/api/auth/me")).status).toBe(200);

  expect(sessionOf(db, token)?.expires_at.toISOString()).toBe("2026-03-02T06:55:00.000Z");
});

// ---------------------------------------------------------------------------
// Los de la fase 0

test("login returns the user", async ({ client, makeUser }) => {
  const user = makeUser("ana@rumbo.ec", { role: "mechanic" });

  const res = await client.post("/api/auth/login", credentials);

  expect(res.body).toEqual({ id: user.id, name: "Ana Torres", email: "ana@rumbo.ec", role: "mechanic", active: true });
});

test("login cookie attributes", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec");

  const res = await client.post("/api/auth/login", credentials);

  const attributes = cookieAttributes(setCookie(res));
  expect(attributes).toHaveProperty("httponly");
  expect(attributes.path).toBe("/");
  // Python escribe «lax» y Hono «Lax»: el navegador los trata igual.
  expect(attributes.samesite?.toLowerCase()).toBe("lax");
  // Es una cookie de sesión del navegador: el vencimiento lo lleva el servidor.
  expect(attributes).not.toHaveProperty("secure");
  expect(attributes).not.toHaveProperty("max-age");
  expect(attributes).not.toHaveProperty("expires");
  expect(attributes).not.toHaveProperty("domain");
});

test("login rejects unknown emails with the same message", async ({ client }) => {
  const res = await client.post("/api/auth/login", { email: "nadie@rumbo.ec", password: "x" });

  expect(res.status).toBe(401);
  expect(res.body).toEqual({ detail: "Correo o contraseña incorrectos" });
});

test("inactive user gets the same message", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec", { active: false });

  const res = await client.post("/api/auth/login", credentials);

  expect(res.body).toEqual({ detail: "Correo o contraseña incorrectos" });
});

test.for([
  ["{}", { json: {} }, ["body", "email"]],
  ["only the email", { json: { email: "ana@rumbo.ec" } }, ["body", "password"]],
  ["no body", {}, ["body"]],
  // Un formulario no se lee como JSON: un <form> de otro sitio no puede iniciar sesión.
  [
    "a form",
    {
      body: `email=ana%40rumbo.ec&password=${PASSWORD}`,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    },
    ["body"],
  ],
] as const)("login validates the body: %s", async ([, opts, loc], { client, makeUser }) => {
  makeUser("ana@rumbo.ec");

  const res = await client.request("POST", "/api/auth/login", opts);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

test("without a session the message says so", async ({ client }) => {
  const res = await client.get("/api/auth/me");

  expect(res.status).toBe(401);
  expect(res.body).toEqual({ detail: "Sesión no válida o expirada" });
});

test.for(["", "token-que-no-existe"])(
  "an empty or unknown token is not a session: %j",
  async (token, { client }) => {
    client.cookies.set(SESSION_COOKIE, token);

    const res = await client.get("/api/auth/me");

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ detail: "Sesión no válida o expirada" });
  },
);

test("a session expiring right now is already expired", async ({ client, login }) => {
  atUtc("2026-03-01T15:00:00Z");
  login("ana@rumbo.ec");

  atUtc("2026-03-01T23:00:00Z");
  const res = await client.get("/api/auth/me");

  expect(res.status).toBe(401);
  expect(res.body).toEqual({ detail: "Sesión no válida o expirada" });
});

test("a session expiring a moment later is still valid", async ({ client, login }) => {
  atUtc("2026-03-01T15:00:00Z");
  login("ana@rumbo.ec");

  atUtc("2026-03-01T22:59:59.999Z");

  expect((await client.get("/api/auth/me")).status).toBe(200);
});

describe("with sessions of 2 hours", () => {
  test.override({ config: { ...TEST_CONFIG, sessionHours: 2 } });

  test("the session lasts the configured hours", async ({ db, client, login }) => {
    atUtc("2026-03-01T15:00:00Z");
    login("ana@rumbo.ec");
    const token = client.cookies.get(SESSION_COOKIE);

    expect(sessionOf(db, token)?.expires_at.toISOString()).toBe("2026-03-01T17:00:00.000Z");

    atUtc("2026-03-01T16:00:00Z");
    expect((await client.get("/api/auth/me")).status).toBe(200);
    const session = sessionOf(db, token);
    expect(session?.expires_at.toISOString()).toBe("2026-03-01T18:00:00.000Z");
    expect(session?.last_seen_at.toISOString()).toBe("2026-03-01T16:00:00.000Z");
  });

  test("a session past the configured hours is rejected", async ({ client, login }) => {
    atUtc("2026-03-01T15:00:00Z");
    login("ana@rumbo.ec");

    atUtc("2026-03-01T17:00:00Z");

    expect((await client.get("/api/auth/me")).status).toBe(401);
  });

  test("login also creates a session of the configured hours", async ({ db, client, makeUser }) => {
    atUtc("2026-03-01T15:00:00Z");
    makeUser("ana@rumbo.ec");

    await client.post("/api/auth/login", credentials);

    const session = sessionOf(db, client.cookies.get(SESSION_COOKIE));
    expect(session?.expires_at.toISOString()).toBe("2026-03-01T17:00:00.000Z");
  });
});

test("each login creates a session and keeps the previous ones", async ({ db, client, login }) => {
  login("ana@rumbo.ec");
  const first = client.cookies.get(SESSION_COOKIE);
  client.cookies.clear();

  await client.post("/api/auth/login", credentials);
  const second = client.cookies.get(SESSION_COOKIE);

  expect(first).not.toBe(second);
  expect(db.select().from(sessions).all()).toHaveLength(2);
  for (const token of [first, second]) {
    client.cookies.clear();
    client.cookies.set(SESSION_COOKIE, token ?? "");
    expect((await client.get("/api/auth/me")).status).toBe(200);
  }
});

test("a user deactivated outside the api loses their session", async ({ db, client, login }) => {
  const user = login("ana@rumbo.ec");
  db.$client.prepare("UPDATE users SET active = 0 WHERE id = ?").run(user.id);

  const res = await client.get("/api/auth/me");

  expect(res.status).toBe(401);
  expect(res.body).toEqual({ detail: "Sesión no válida o expirada" });
});

test("logout without a cookie answers 204", async ({ client }) => {
  expect((await client.post("/api/auth/logout")).status).toBe(204);
});

test("logout with an unknown token answers 204", async ({ db, client, login }) => {
  login("ana@rumbo.ec");
  client.cookies.clear();
  client.cookies.set(SESSION_COOKIE, "token-que-no-existe");

  expect((await client.post("/api/auth/logout")).status).toBe(204);
  // La sesión de verdad sigue viva.
  expect(db.select().from(sessions).all()).toHaveLength(1);
});

test("logout clears the cookie", async ({ client, login }) => {
  login("ana@rumbo.ec");

  const res = await client.post("/api/auth/logout");

  const header = setCookie(res);
  expect(header.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
  const attributes = cookieAttributes(header);
  expect(attributes["max-age"]).toBe("0");
  expect(attributes.path).toBe("/");
  expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
});

// ---------------------------------------------------------------------------
// Las correcciones de la sesión (plan §8.3, §8.5 y §8.26)

describe("the login checks a password hash whoever asks (plan §8.3)", () => {
  // Unas contraseñas que anotan contra qué hash se verifica.
  function countingApp(db: Db) {
    const hashes: string[] = [];
    const app = createApp(db, {
      config: TEST_CONFIG,
      passwords: {
        hash: hashPassword,
        verify: (hash, password) => {
          hashes.push(hash);
          return verifyPassword(hash, password);
        },
      },
    });
    return { client: makeClient(app), hashes };
  }

  test("login with an unknown email still checks a password hash", async ({ db }) => {
    const { client, hashes } = countingApp(db);

    const res = await client.post("/api/auth/login", { email: "nadie@rumbo.ec", password: "x" });

    expect(res.status).toBe(401);
    expect(hashes).toEqual([FILLER_HASH]);
  });

  test("login of an inactive user checks the filler hash", async ({ db, makeUser }) => {
    makeUser("ana@rumbo.ec", { active: false });
    const { client, hashes } = countingApp(db);

    const res = await client.post("/api/auth/login", credentials);

    expect(res.status).toBe(401);
    expect(hashes).toEqual([FILLER_HASH]);
  });

  test("login with a wrong password checks the hash of the user", async ({ db, makeUser }) => {
    const user = makeUser("ana@rumbo.ec");
    const { client, hashes } = countingApp(db);

    await client.post("/api/auth/login", { email: "ana@rumbo.ec", password: "x" });

    expect(hashes).toEqual([user.password_hash]);
  });
});

test("login deletes expired sessions", async ({ db, client, config, makeUser }) => {
  atUtc("2026-03-01T15:00:00Z");
  const ana = makeUser("ana@rumbo.ec");
  const luis = makeUser("luis@rumbo.ec", { name: "Luis Quezada" });
  createSession(db, ana.id, config);
  createSession(db, luis.id, config);
  atUtc("2026-03-01T20:00:00Z");
  const alive = createSession(db, luis.id, config);

  // Las dos primeras vencen a las 23:00; la de las 20:00 sigue viva.
  atUtc("2026-03-01T23:00:00Z");
  await client.post("/api/auth/login", credentials);

  const left = db
    .select({ token: sessions.token })
    .from(sessions)
    .all()
    .map((session) => session.token);
  expect(left.sort()).toEqual([alive.token, client.cookies.get(SESSION_COOKIE)].sort());
});

test("the logout cookie is httponly", async ({ client, login }) => {
  login("ana@rumbo.ec");

  const res = await client.post("/api/auth/logout");

  const attributes = cookieAttributes(setCookie(res));
  expect(attributes).toHaveProperty("httponly");
  expect(attributes.path).toBe("/");
  expect(attributes.samesite?.toLowerCase()).toBe("lax");
  expect(attributes).not.toHaveProperty("secure");
});

describe("with secure cookies", () => {
  test.override({ config: { ...TEST_CONFIG, cookieSecure: true } });

  test("login cookie is secure when configured", async ({ client, makeUser }) => {
    makeUser("ana@rumbo.ec");

    const res = await client.post("/api/auth/login", credentials);

    expect(cookieAttributes(setCookie(res))).toHaveProperty("secure");
  });

  test("the logout cookie has the attributes of the login cookie", async ({ client, makeUser }) => {
    makeUser("ana@rumbo.ec");
    const login = cookieAttributes(setCookie(await client.post("/api/auth/login", credentials)));

    const logout = cookieAttributes(setCookie(await client.post("/api/auth/logout")));

    expect(logout).toEqual({ ...login, "max-age": "0" });
    expect(logout).toHaveProperty("secure");
    expect(logout).toHaveProperty("httponly");
  });
});

// ---------------------------------------------------------------------------
// Más de la sesión

test("the session token has 43 base64url characters", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec");

  await client.post("/api/auth/login", credentials);

  expect(client.cookies.get(SESSION_COOKIE)).toMatch(/^[\w-]{43}$/);
});

test("login says in Spanish which field is missing", async ({ client }) => {
  const res = await client.post("/api/auth/login", {});

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toEqual({ loc: ["body", "email"], msg: "Falta el campo email", type: "missing" });
});

test("login ignores extra fields", async ({ client, makeUser }) => {
  makeUser("ana@rumbo.ec");

  const res = await client.post("/api/auth/login", { ...credentials, remember: true });

  expect(res.status).toBe(200);
});

test("another client does not share the session", async ({ client, newClient, login }) => {
  login("ana@rumbo.ec");

  expect((await client.get("/api/auth/me")).status).toBe(200);
  expect((await newClient().get("/api/auth/me")).status).toBe(401);
});

test("verifyPassword reads the cost from the hash and rejects what it cannot read", async () => {
  const hash = await hashPassword(PASSWORD, { N: 2 ** 10, r: 8, p: 1 });

  expect(hash).toMatch(/^scrypt\$1024\$8\$1\$[\w-]+\$[\w-]+$/);
  expect(await verifyPassword(hash, PASSWORD)).toBe(true);
  expect(await verifyPassword(hash, "otra")).toBe(false);
  expect(await verifyPassword("$argon2id$v=19$m=1024,t=1,p=1$abc$def", PASSWORD)).toBe(false);
  expect(await verifyPassword("scrypt$1000$8$1$abc$def", PASSWORD)).toBe(false);
  expect(await verifyPassword("", PASSWORD)).toBe(false);
});

test("the filler hash has the production cost", () => {
  expect(FILLER_HASH).toMatch(/^scrypt\$32768\$8\$1\$/);
});

describe("requireRole", () => {
  // Una ruta de juguete solo para administradores, con la base del test.
  test.override("app", ({ db, config }) => {
    const toy = new Hono<AppEnv>();
    toy.onError(onError);
    toy.use(async (c, next) => {
      c.set("db", db);
      c.set("config", config);
      await next();
    });
    toy.get("/admin", requireSession, requireRole("admin"), (c) => c.json({ role: c.var.user.role }));
    return toy;
  });

  test("lets in a role on the list", async ({ client, login }) => {
    login("ana@rumbo.ec", { role: "admin" });

    expect((await client.get("/admin")).body).toEqual({ role: "admin" });
  });

  test("answers 403 to a role off the list", async ({ client, login }) => {
    login("ana@rumbo.ec", { role: "mechanic" });

    const res = await client.get("/admin");

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ detail: "No tiene permiso para esta acción" });
  });

  test("checks the session first", async ({ client }) => {
    expect((await client.get("/admin")).status).toBe(401);
  });
});
