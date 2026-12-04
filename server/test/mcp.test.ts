// El servidor MCP: los tokens, los roles y las herramientas, con un cliente del SDK
// que habla con la app sin red.

import { execFileSync } from "node:child_process";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { describe, expect } from "vitest";
import { createApiToken, createSession, hashToken, SESSION_COOKIE } from "../src/auth.ts";
import { utcNow } from "../src/clock.ts";
import { api_tokens, users } from "../src/db/schema.ts";
import { forbidden } from "../src/mcp/server.ts";
import { DEV_TOKENS } from "../src/seed.ts";
import { dropDb, makeVehicle, seededDb, test, type User } from "./helpers.ts";

const MCP_URL = "http://testserver/mcp";

/** Un cliente MCP conectado a la app con ese token. */
async function connect(app: Hono<any>, token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    fetch: async (url, init) => app.request(String(url), init),
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "tests", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

function tokenFor(db: Parameters<typeof createApiToken>[0], user: User): string {
  return createApiToken(db, user.id, "Tests").token;
}

/** Un POST de JSON-RPC a /mcp, a mano, para ver el código HTTP. */
function rawPost(app: Hono<any>, headers: Record<string, string>) {
  return app.request(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

describe("authentication", () => {
  test("without a token answers 401 with WWW-Authenticate", async ({ app }) => {
    const res = await rawPost(app, {});
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(await res.json()).toEqual({ detail: "Token no válido o revocado" });
  });

  test("an unknown token answers 401", async ({ app }) => {
    const res = await rawPost(app, { Authorization: "Bearer rumbo_inventado" });
    expect(res.status).toBe(401);
  });

  test("a revoked token answers 401", async ({ app, db, makeUser }) => {
    const user = makeUser();
    const { token, row } = createApiToken(db, user.id, "Tests");
    db.update(api_tokens).set({ revoked_at: utcNow() }).where(eq(api_tokens.id, row.id)).run();
    expect((await rawPost(app, { Authorization: `Bearer ${token}` })).status).toBe(401);
  });

  test("the token of an inactive user answers 401", async ({ app, db, makeUser }) => {
    const token = tokenFor(db, makeUser("ana@rumbo.ec", { active: false }));
    expect((await rawPost(app, { Authorization: `Bearer ${token}` })).status).toBe(401);
  });

  test("the session cookie does not open /mcp", async ({ app, db, config, makeUser }) => {
    const session = createSession(db, makeUser().id, config);
    const res = await rawPost(app, { Cookie: `${SESSION_COOKIE}=${session.token}` });
    expect(res.status).toBe(401);
  });

  test("a token does not open the REST API", async ({ app, db, makeUser }) => {
    const token = tokenFor(db, makeUser());
    const res = await app.request("http://testserver/api/vehicles", { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(401);
  });

  test("using a token sets last_used_at", async ({ app, db, makeUser }) => {
    const { token, row } = createApiToken(db, makeUser().id, "Tests");
    expect(row.last_used_at).toBeNull();
    await rawPost(app, { Authorization: `Bearer ${token}` });
    const used = db.select().from(api_tokens).where(eq(api_tokens.id, row.id)).get();
    expect(used?.last_used_at).toBeInstanceOf(Date);
  });

  test("only the SHA-256 of the token is stored", ({ db, makeUser }) => {
    const { token, row } = createApiToken(db, makeUser().id, "Tests");
    expect(token).toMatch(/^rumbo_[\w-]{43}$/);
    expect(row.token_hash).toBe(hashToken(token));
    expect(row.prefix).toBe(token.slice(0, 12));
  });

  test("bare 127.0.0.1 is not redirected for /mcp", async ({ app }) => {
    const res = await app.request("http://127.0.0.1:8000/mcp", {
      method: "POST",
      headers: { Host: "127.0.0.1:8000" },
    });
    expect(res.status).toBe(401); // llegó a /mcp: no es un 307
  });

  // Sin sesiones no hay stream: con un 405 el cliente deja de pedirlo. Si se le
  // abriera y cerrara, volvería a pedirlo cada segundo y escribiría en la base.
  test.for(["GET", "DELETE"])("%s answers 405 and does not touch the token", async (method, { app, db, makeUser }) => {
    const { token, row } = createApiToken(db, makeUser().id, "Tests");
    const res = await app.request(MCP_URL, { method, headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
    const used = db.select().from(api_tokens).where(eq(api_tokens.id, row.id)).get();
    expect(used?.last_used_at).toBeNull();
  });
});

describe("tools", () => {
  test("lists search_vehicles", async ({ app, db, makeUser }) => {
    const client = await connect(app, tokenFor(db, makeUser()));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain("search_vehicles");
  });

  // La garantía de que el MCP solo lee: si alguien agrega una herramienta que no se
  // declara de solo lectura, este test falla.
  test("every tool is read-only", async ({ app, db, makeUser }) => {
    const client = await connect(app, tokenFor(db, makeUser()));
    const { tools } = await client.listTools();
    const notReadOnly = tools.filter((tool) => tool.annotations?.readOnlyHint !== true).map((tool) => tool.name);
    expect(notReadOnly).toEqual([]);
  });

  test("search_vehicles answers what GET /api/vehicles answers", async ({ app, db, client, login }) => {
    makeVehicle(db, { plate: "ABC-1234", base: "Cuenca" });
    makeVehicle(db, { plate: "GBC-2345", base: "Guayaquil" });
    makeVehicle(db, { plate: "ACD-3456", base: "Cuenca", status: "in_shop" });
    const user = login();
    const rest = await client.get("/api/vehicles", { query: { base: "Cuenca" } });

    const mcp = await connect(app, tokenFor(db, user));
    const result = await mcp.callTool({ name: "search_vehicles", arguments: { base: "Cuenca" } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual(rest.body);
    const [content] = result.content as { type: string; text: string }[];
    expect(JSON.parse(content?.text ?? "")).toEqual(rest.body);
  });

  test("lists weekly_report and returns the indicators", async ({ app, db, makeUser }) => {
    const manager = makeUser("jefe@rumbo.ec", { role: "fleet_manager" });
    makeVehicle(db);
    const mcp = await connect(app, tokenFor(db, manager));
    const { tools } = await mcp.listTools();
    expect(tools.map((tool) => tool.name)).toContain("weekly_report");

    const result = await mcp.callTool({ name: "weekly_report", arguments: { narrative: false } });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      period: { days: 7 },
      filters: { base: null, vehicle_type: null },
      narrative: null,
    });
  });

  test("weekly_report rejects a mechanic and a half period", async ({ app, db, makeUser }) => {
    const mechanic = makeUser("luis@rumbo.ec", { role: "mechanic" });
    const mcpMechanic = await connect(app, tokenFor(db, mechanic));
    const denied = await mcpMechanic.callTool({ name: "weekly_report", arguments: { narrative: false } });
    expect(denied.isError).toBe(true);

    const manager = makeUser("jefe2@rumbo.ec", { role: "fleet_manager" });
    const mcpManager = await connect(app, tokenFor(db, manager));
    const half = await mcpManager.callTool({ name: "weekly_report", arguments: { from: "2026-12-01", narrative: false } });
    expect(half.isError).toBe(true);
  });

  test("a mechanic's token works with the mechanic's role", async ({ app, db, makeUser }) => {
    makeVehicle(db);
    const mechanic = makeUser("luis@rumbo.ec", { role: "mechanic" });
    const mcp = await connect(app, tokenFor(db, mechanic));
    const result = await mcp.callTool({ name: "search_vehicles", arguments: {} });
    expect(result.structuredContent).toMatchObject({ total: 1 });
  });

  test("forbidden() follows the REST roles", ({ makeUser }) => {
    const mechanic = makeUser("luis@rumbo.ec", { role: "mechanic" });
    expect(forbidden(mechanic, ["admin", "fleet_manager"])).toEqual({
      content: [{ type: "text", text: "No tiene permiso para esta acción" }],
      isError: true,
    });
    expect(forbidden(mechanic, ["mechanic"])).toBeNull();
  });
});

describe("npm run token", () => {
  const script = path.join(import.meta.dirname, "..", "src", "token.ts");

  function run(databasePath: string, args: string[]): { status: number; stdout: string; stderr: string } {
    try {
      const stdout = execFileSync(process.execPath, [script, ...args], {
        env: { ...process.env, RUMBO_DATABASE_PATH: databasePath },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { status: 0, stdout, stderr: "" };
    } catch (error) {
      const failed = error as { status: number; stdout: string; stderr: string };
      return { status: failed.status, stdout: failed.stdout, stderr: failed.stderr };
    }
  }

  test("creates a token for an active user and prints it once", ({ db, makeUser }) => {
    const user = makeUser("jorge@rumbo.ec");
    const file = db.$client.location() as string;
    const result = run(file, ["jorge@rumbo.ec", "Claude Code de Jorge"]);
    expect(result.status).toBe(0);
    const token = /rumbo_[\w-]{43}/.exec(result.stdout)?.[0];
    expect(token).toBeDefined();
    const row = db.select().from(api_tokens).where(eq(api_tokens.token_hash, hashToken(token as string))).get();
    expect(row).toMatchObject({ user_id: user.id, name: "Claude Code de Jorge" });
  });

  test("fails without creating anything for an unknown or inactive user", ({ db, makeUser }) => {
    makeUser("inactivo@rumbo.ec", { active: false });
    const file = db.$client.location() as string;
    for (const email of ["nadie@rumbo.ec", "inactivo@rumbo.ec"]) {
      const result = run(file, [email, "Prueba"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`No hay un usuario activo con el correo ${email}`);
    }
    expect(db.select().from(api_tokens).all()).toEqual([]);
  });

  test("asks for both arguments", ({ db }) => {
    const result = run(db.$client.location() as string, ["solo@rumbo.ec"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Uso: npm run token");
  });
});

test("the seed gives each demo user its fixed token", async () => {
  const seeded = await seededDb();
  try {
    for (const [email, token] of Object.entries(DEV_TOKENS)) {
      const row = seeded
        .select({ email: users.email })
        .from(api_tokens)
        .innerJoin(users, eq(users.id, api_tokens.user_id))
        .where(eq(api_tokens.token_hash, hashToken(token)))
        .get();
      expect(row?.email).toBe(email);
    }
  } finally {
    dropDb(seeded);
  }
});
