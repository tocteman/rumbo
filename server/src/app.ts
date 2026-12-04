import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { assignmentRoutes } from "./api/assignments.ts";
import { authRoutes } from "./api/auth.ts";
import { dashboardRoutes } from "./api/dashboard.ts";
import { fleetRoutes } from "./api/fleet.ts";
import { incidentRoutes } from "./api/incidents.ts";
import { driverRoutes } from "./api/drivers.ts";
import { HEARTBEAT_MS, liveRoutes } from "./api/live.ts";
import { maintenanceRoutes } from "./api/maintenance.ts";
import { mcpRoutes } from "./api/mcp.ts";
import { ocrRoutes } from "./api/ocr.ts";
import { telemetryRoutes } from "./api/telemetry.ts";
import { tripRoutes } from "./api/trips.ts";
import { userRoutes } from "./api/users.ts";
import { vehicleRoutes } from "./api/vehicles.ts";
import { workOrderRoutes } from "./api/work-orders.ts";
import { weeklyReportRoutes } from "./api/weekly-report.ts";
import { hashPassword, verifyPassword, type Passwords } from "./auth.ts";
import { loadConfig, type Config } from "./config.ts";
import type { Db } from "./db/index.ts";
import type { users } from "./db/schema.ts";
import { NOT_FOUND, onError, onNotFound } from "./errors.ts";
import { Broadcaster } from "./services/broadcast.ts";
import { SimulationControl } from "./services/simulation.ts";

export interface AppOptions {
  config?: Config; // por omisión, loadConfig(process.env)
  broadcaster?: Broadcaster; // el difusor del stream «En vivo»
  simulation?: SimulationControl; // la velocidad que pide el admin
  heartbeatMs?: number; // el latido del stream; por omisión 15 000
  passwords?: Passwords; // { hash, verify }; por omisión, scrypt de auth.ts
}

/**
 * Lo que cada petición encuentra en el contexto de Hono: la base, la config, las
 * contraseñas, el difusor y la velocidad del simulador de esta app, y el usuario
 * que deja requireSession.
 */
export type AppEnv = {
  Variables: {
    db: Db;
    config: Config;
    passwords: Passwords;
    broadcaster: Broadcaster;
    simulation: SimulationControl;
    user: typeof users.$inferSelect;
  };
};

/**
 * La app de Hono, sin escuchar puertos: los tests la usan con `app.request()`.
 * Lo que vive en memoria se crea aquí dentro, nunca al importar un módulo, para
 * que dos apps no compartan nada.
 */
export function createApp(db: Db, options: AppOptions = {}): Hono<AppEnv> {
  const config = options.config ?? loadConfig(process.env);
  const passwords = options.passwords ?? { hash: hashPassword, verify: verifyPassword };
  const broadcaster = options.broadcaster ?? new Broadcaster();
  const simulation = options.simulation ?? new SimulationControl();
  const app = new Hono<AppEnv>();

  app.onError(onError);
  app.notFound(onNotFound);
  app.use(redirectBareLocalhost(config.devHost));
  // Los middlewares y las rutas leen de aquí lo que es de esta app: auth.ts no
  // guarda nada global.
  app.use(async (c, next) => {
    c.set("db", db);
    c.set("config", config);
    c.set("passwords", passwords);
    c.set("broadcaster", broadcaster);
    c.set("simulation", simulation);
    await next();
  });

  app.get("/api/health", (c) => c.json({ status: "ok" }));
  app.route("/api/auth", authRoutes());
  app.route("/api/users", userRoutes());
  app.route("/api/vehicles", vehicleRoutes());
  app.route("/api/drivers", driverRoutes());
  // Los historiales de /api/vehicles/{id} y /api/drivers/{id}, y /api/assignments.
  app.route("/api", assignmentRoutes());
  app.route("/api/maintenance", maintenanceRoutes());
  app.route("/api/ocr", ocrRoutes());
  app.route("/api/work-orders", workOrderRoutes());
  app.route("/api/weekly-report", weeklyReportRoutes());
  app.route("/api/trips", tripRoutes());
  app.route("/api/dashboard", dashboardRoutes());
  app.route("/api/fleet", fleetRoutes());
  app.route("/api/incidents", incidentRoutes());
  app.route("/api/telemetry", telemetryRoutes());
  app.route("/api/live", liveRoutes({ heartbeatMs: options.heartbeatMs ?? HEARTBEAT_MS }));
  // El MCP: los agentes entran con un token personal, no con la cookie.
  app.route("/mcp", mcpRoutes());

  // La SPA va al final: atrapa todo lo que no es de la API.
  if (isDirectory(config.frontendDist)) serveSpa(app, config.frontendDist);

  return app;
}

/**
 * localhost a secas comparte cookies con otras apps locales: redirige a
 * <carpeta>.localhost. El GPS (y el simulador) y el MCP no usan cookies y llaman a
 * 127.0.0.1 tal cual: no se redirigen. Un cliente MCP podría no seguir un 307. Corre
 * también en producción, donde detrás de Caddy el Host es el dominio público.
 */
export function redirectBareLocalhost(devHost: string): MiddlewareHandler {
  return async (c, next) => {
    const host = c.req.header("Host");
    if (!host) return next();
    const url = new URL(c.req.url);
    const [hostname, port] = splitHost(host);
    const bare = hostname === "localhost" || hostname === "127.0.0.1";
    if (!bare || url.pathname.startsWith("/api/telemetry/") || isMcp(url.pathname)) return next();
    const target = `${url.protocol}//${devHost}${port ? `:${port}` : ""}${url.pathname}${url.search}`;
    return c.redirect(target, 307);
  };
}

function isMcp(pathname: string): boolean {
  return pathname === "/mcp" || pathname.startsWith("/mcp/");
}

// "localhost:8000" → ["localhost", "8000"]; "localhost" → ["localhost", ""].
function splitHost(host: string): [string, string] {
  const match = /^(.*?)(?::(\d*))?$/.exec(host.trim().toLowerCase());
  return [match?.[1] ?? "", match?.[2] ?? ""];
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * En producción el mismo proceso sirve el frontend compilado. HEAD también:
 * algunos generadores de vistas previas de enlaces preguntan así primero.
 */
function serveSpa(app: Hono<AppEnv>, dist: string): void {
  // Un archivo de /assets que no existe es un 404, no index.html.
  app.get("/assets/*", serveStatic({ root: dist }), (c) => c.json({ detail: NOT_FOUND }, 404));
  app.get(
    "*",
    async (c, next) => {
      if (c.req.path.startsWith("/api/")) return c.json({ detail: NOT_FOUND }, 404);
      await next();
    },
    // serveStatic no sale de la carpeta: rechaza `..` y los `%` codificados.
    serveStatic({ root: dist }),
    serveStatic({ path: path.join(dist, "index.html") }),
  );
}
