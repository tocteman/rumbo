import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { ConfigError, loadConfig, readEnv, type Config } from "./config.ts";
import { openDb } from "./db/index.ts";
import { migrateDb } from "./db/migrate.ts";

function readConfig(): Config {
  try {
    return loadConfig(readEnv());
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const config = readConfig();
const db = openDb(config.databasePath);
// Aplica las migraciones pendientes al arrancar: npm run dev no las corre aparte.
console.log(`==> Migraciones aplicadas: ${migrateDb(db)}`);
const app = createApp(db, { config });

serve({ fetch: app.fetch, hostname: "127.0.0.1", port: config.apiPort }, (info) => {
  console.log(`==> API en http://${info.address}:${info.port}`);
});
