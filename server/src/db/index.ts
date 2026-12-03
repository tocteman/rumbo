import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";

/** Abre la base. Es la única forma de abrirla: cada conexión necesita lo de aquí. */
export function openDb(path: string) {
  const sqlite = new DatabaseSync(path);
  sqlite.exec("PRAGMA foreign_keys = ON");
  return drizzle({ client: sqlite });
}

export type Db = ReturnType<typeof openDb>;
