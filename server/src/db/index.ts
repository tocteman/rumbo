import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { drizzle } from "drizzle-orm/node-sqlite";
import { fold } from "./search.ts";

/** Abre la base. Es la única forma de abrirla: cada conexión necesita lo de aquí. */
export function openDb(path: string) {
  const sqlite = new DatabaseSync(path);
  // En Node 24 ya viene encendido por omisión; el PRAGMA deja la intención escrita.
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.function("fold", { deterministic: true }, sqlFold);
  return drizzle({ client: sqlite });
}

export type Db = ReturnType<typeof openDb>;

// fold() desde SQL: una columna que no es texto (un número) se compara como texto.
function sqlFold(value: SQLInputValue): string | null {
  if (value === null) return null;
  if (typeof value === "string") return fold(value);
  if (value instanceof Uint8Array) return null;
  return fold(String(value));
}

/** La conexión dentro de `db.transaction((tx) => …)`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
