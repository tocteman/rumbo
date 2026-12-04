import path from "node:path";
import { backup } from "node:sqlite";
import { openDb } from "./db/index.ts";
import { migrateDb } from "./db/migrate.ts";
import { importFleetReport } from "./services/import-fleet.ts";

// Requiere ruta explícita para no escribir por accidente en otra instalación.
const target = process.argv[2];
if (!target) throw new Error("Uso: node src/import-fleet-report.ts /ruta/rumbo.db");
const db = openDb(path.resolve(target));
try {
  const backupPath = `${path.resolve(target)}.before-fleet-${Date.now()}.db`;
  await backup(db.$client, backupPath);
  migrateDb(db);
  console.log(JSON.stringify({ backup: backupPath, ...importFleetReport(db) }));
} finally {
  db.$client.close();
}
