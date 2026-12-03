import path from "node:path";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { ConfigError, loadConfig, readEnv } from "../config.ts";
import { openDb, type Db } from "./index.ts";

const MIGRATIONS_FOLDER = path.resolve(import.meta.dirname, "../../drizzle");
// Donde Drizzle anota las migraciones aplicadas.
const MIGRATIONS_TABLE = "__drizzle_migrations";

/** Aplica las migraciones pendientes de server/drizzle y devuelve cuántas aplicó. */
export function migrateDb(db: Db): number {
  const before = countApplied(db);
  const result = migrate(db, { migrationsFolder: MIGRATIONS_FOLDER, migrationsTable: MIGRATIONS_TABLE });
  if (result) throw new Error(`No se pudo migrar la base: ${result.exitCode}`);
  return countApplied(db) - before;
}

function countApplied(db: Db): number {
  const sqlite = db.$client;
  const table = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(MIGRATIONS_TABLE);
  if (!table) return 0;
  const row = sqlite.prepare(`SELECT count(*) AS n FROM "${MIGRATIONS_TABLE}"`).get();
  return Number(row?.n ?? 0);
}

// Corrido como programa: node src/db/migrate.ts [ruta]. Sin ruta, migra la base de
// RUMBO_DATABASE_PATH.
if (import.meta.main) {
  let target = process.argv[2];
  if (!target) {
    try {
      target = loadConfig(readEnv()).databasePath;
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      console.error(error.message);
      process.exit(1);
    }
  }
  const db = openDb(path.resolve(target));
  try {
    console.log(`==> Migraciones aplicadas: ${migrateDb(db)}`);
  } finally {
    db.$client.close();
  }
}
