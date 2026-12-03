import { Hono } from "hono";
import type { Config } from "./config.ts";
import type { Db } from "./db/index.ts";

export interface AppOptions {
  config?: Config; // por omisión, loadConfig(process.env)
}

/** La app de Hono, sin escuchar puertos: los tests la usan con `app.request()`. */
export function createApp(_db: Db, _options: AppOptions = {}): Hono {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ status: "ok" }));

  return app;
}
