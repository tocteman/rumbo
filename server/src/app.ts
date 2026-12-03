import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { loadConfig, type Config } from "./config.ts";
import type { Db } from "./db/index.ts";
import { NOT_FOUND, onError, onNotFound } from "./errors.ts";

export interface AppOptions {
  config?: Config; // por omisión, loadConfig(process.env)
}

/**
 * La app de Hono, sin escuchar puertos: los tests la usan con `app.request()`.
 * Lo que vive en memoria se crea aquí dentro, nunca al importar un módulo, para
 * que dos apps no compartan nada.
 */
export function createApp(_db: Db, options: AppOptions = {}): Hono {
  const config = options.config ?? loadConfig(process.env);
  const app = new Hono();

  app.onError(onError);
  app.notFound(onNotFound);
  app.use(redirectBareLocalhost(config.devHost));

  app.get("/api/health", (c) => c.json({ status: "ok" }));

  // La SPA va al final: atrapa todo lo que no es de la API.
  if (isDirectory(config.frontendDist)) serveSpa(app, config.frontendDist);

  return app;
}

/**
 * localhost a secas comparte cookies con otras apps locales: redirige a
 * <carpeta>.localhost. El GPS (y el simulador) no usa cookies y llama a 127.0.0.1
 * tal cual: no se redirige. Corre también en producción, donde detrás de Caddy el
 * Host es el dominio público.
 */
export function redirectBareLocalhost(devHost: string): MiddlewareHandler {
  return async (c, next) => {
    const host = c.req.header("Host");
    if (!host) return next();
    const url = new URL(c.req.url);
    const [hostname, port] = splitHost(host);
    const bare = hostname === "localhost" || hostname === "127.0.0.1";
    if (!bare || url.pathname.startsWith("/api/telemetry/")) return next();
    const target = `${url.protocol}//${devHost}${port ? `:${port}` : ""}${url.pathname}${url.search}`;
    return c.redirect(target, 307);
  };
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
function serveSpa(app: Hono, dist: string): void {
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
