// Los datos demo siguen al día con el esquema. Si agregas una tabla o una columna y
// el seed no la llena, estos tests fallan: dale datos demo en `src/seed.ts`, o
// anótala abajo en `NO_DEMO_DATA` con el porqué.

import { expect } from "vitest";
import type { Db } from "../src/db/index.ts";
import { dropDb, seededDb, test } from "./helpers.ts";

// Tablas ("tabla") o columnas ("tabla.columna") que los datos demo dejan vacías a
// propósito. Cada una, con su razón.
const NO_DEMO_DATA: Record<string, string> = {
  sessions: "se crean al iniciar sesión",
  trip_positions: "las manda el GPS (o el simulador) con la app andando",
  attachments: "los suben las personas desde la app",
  ocr_extractions: "se crean al leer un documento con IA",
  work_order_lines: "las trae el documento; las órdenes demo son manuales",
  "work_orders.supplier_id": "lo llena el OCR",
  "work_orders.document_type": "lo llena el OCR",
  "work_orders.document_number": "lo llena el OCR",
  "work_orders.document_date": "lo llena el OCR",
  "work_orders.document_subtotal_cents": "lo llena el OCR",
  "work_orders.document_tax_cents": "lo llena el OCR",
  "work_orders.document_total_cents": "lo llena el OCR",
};

// La tabla donde Drizzle anota las migraciones aplicadas: no es de la app.
const MIGRATIONS_TABLE = "__drizzle_migrations";

// oxlint-disable-next-line no-empty-pattern
test.override("db", async ({}, { onCleanup }) => {
  const db = await seededDb();
  onCleanup(() => dropDb(db));
  return db;
});

// Las tablas y columnas salen de la base, que salió de las migraciones, y no de
// schema.ts: una columna del esquema sin migración es cosa de schema-drift.test.ts.
function tables(db: Db): string[] {
  return db.$client
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> ? ORDER BY name")
    .all(MIGRATIONS_TABLE)
    .map((row) => String(row.name));
}

function columns(db: Db, table: string): string[] {
  return db.$client
    .prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid")
    .all(table)
    .map((row) => String(row.name));
}

// count(columna) solo cuenta los valores no nulos. Los nombres salen de la base, pero
// van entre comillas por si alguno es una palabra reservada.
function nonNull(db: Db, table: string, column = "*"): number {
  const counted = column === "*" ? "*" : `"${column}"`;
  const row = db.$client.prepare(`SELECT count(${counted}) AS n FROM "${table}"`).get();
  return Number(row?.n);
}

test("every table has demo data", ({ db }) => {
  const empty = tables(db).filter((table) => !(table in NO_DEMO_DATA) && nonNull(db, table) === 0);
  expect(empty).toEqual([]);
});

test("every column has demo data", ({ db }) => {
  const empty: string[] = [];
  for (const table of tables(db)) {
    if (table in NO_DEMO_DATA) continue;
    for (const column of columns(db, table)) {
      const name = `${table}.${column}`;
      if (!(name in NO_DEMO_DATA) && nonNull(db, table, column) === 0) empty.push(name);
    }
  }
  expect(empty).toEqual([]);
});

test("every exception names a real table or column", ({ db }) => {
  const known = new Set<string>();
  for (const table of tables(db)) {
    known.add(table);
    for (const column of columns(db, table)) known.add(`${table}.${column}`);
  }
  const stale = Object.keys(NO_DEMO_DATA).filter((name) => !known.has(name));
  expect(stale).toEqual([]);
});
