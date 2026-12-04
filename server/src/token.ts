// Crea un token personal para el MCP y lo imprime una sola vez.
//
//     npm run token -- <correo> "<para qué es>"
//
// Sirve en local y en el servidor, con la base de la config (RUMBO_DATABASE_PATH).

import { eq } from "drizzle-orm";
import { createApiToken } from "./auth.ts";
import { ConfigError, loadConfig, readEnv } from "./config.ts";
import { openDb } from "./db/index.ts";
import { migrateDb } from "./db/migrate.ts";
import { users } from "./db/schema.ts";

const USAGE = 'Uso: npm run token -- <correo> "<para qué es>"';

function main(): void {
  const [email, name] = process.argv.slice(2).map((arg) => arg.trim());
  if (!email || !name) {
    console.error(USAGE);
    process.exit(1);
  }

  let databasePath: string;
  try {
    databasePath = loadConfig(readEnv()).databasePath;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }

  const db = openDb(databasePath);
  try {
    migrateDb(db);
    const user = db.select().from(users).where(eq(users.email, email.toLowerCase())).get();
    if (!user || !user.active) {
      console.error(`No hay un usuario activo con el correo ${email}`);
      process.exit(1);
    }
    const { token } = createApiToken(db, user.id, name);
    console.log(`==> Token para ${user.name} (${user.email}). Guárdalo: no se vuelve a mostrar.`);
    console.log(`    ${token}`);
  } finally {
    db.$client.close();
  }
}

if (import.meta.main) {
  main();
}
