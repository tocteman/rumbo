// Compara el esquema de dos bases SQLite, tabla por tabla: la que deja Alembic
// (Python) y la que deja Drizzle (Node). Mira PRAGMA table_info, index_list,
// index_info y foreign_key_list.
//
//   node server/scripts/compare-schema.ts <python.db> <node.db>
//
// Marca como esperadas las diferencias que el plan acepta (fase 1, §9) y termina
// con error si encuentra otra.

import { DatabaseSync } from "node:sqlite";

type Column = { cid: number; name: string; type: string; notnull: number; dflt_value: string | null; pk: number };
type IndexEntry = { name: string; unique: number; origin: string; partial: number };
type ForeignKey = { table: string; from: string; to: string; on_update: string; on_delete: string; match: string };

// Tablas que cada herramienta usa para anotar sus migraciones.
const BOOKKEEPING = new Set(["alembic_version", "__drizzle_migrations"]);

// Dinero: en Python, NUMERIC(10, 2) en dólares; en Node, céntimos enteros.
const MONEY: Record<string, string> = {
  cost_usd: "cost_cents",
  labor_usd: "labor_cents",
  parts_usd: "parts_cents",
};

function tables(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => String(row.name))
    .filter((name) => !name.startsWith("sqlite_") && !BOOKKEEPING.has(name));
}

function columns(db: DatabaseSync, table: string): Column[] {
  return db.prepare("SELECT * FROM pragma_table_info(?) ORDER BY cid").all(table) as Column[];
}

function indexes(db: DatabaseSync, table: string): (IndexEntry & { columns: string[] })[] {
  const list = db.prepare("SELECT * FROM pragma_index_list(?)").all(table) as IndexEntry[];
  return list.map((index) => ({
    ...index,
    columns: db
      .prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno")
      .all(index.name)
      .map((row) => String(row.name)),
  }));
}

function foreignKeys(db: DatabaseSync, table: string): ForeignKey[] {
  return db.prepare("SELECT * FROM pragma_foreign_key_list(?)").all(table) as ForeignKey[];
}

/**
 * Por qué un tipo de Python y uno de Node son el mismo, o null si no lo son.
 */
function sameType(py: Column, node: Column): string | null {
  const a = py.type.toUpperCase();
  const b = node.type.toUpperCase();
  if (a === b) return "";
  if (MONEY[py.name] === node.name && a.startsWith("NUMERIC") && b === "INTEGER") {
    return "dinero en céntimos";
  }
  if ((a === "DATETIME" || a === "DATE") && b === "TEXT") return `${a} como texto`;
  if (a === "BOOLEAN" && b === "INTEGER") return "BOOLEAN como integer";
  if (/^VARCHAR\(\d+\)$/.test(a) && b === "TEXT") return `${a} como text (el largo lo valida zod)`;
  // Las dos tienen afinidad REAL: SQLite las guarda igual. Drizzle no tiene DOUBLE.
  if (a === "DOUBLE" && b === "REAL") return "DOUBLE como real (misma afinidad)";
  return null;
}

/** El mismo valor por omisión, o el porqué de que no lo sea. */
function sameDefault(py: Column, node: Column): string | null {
  if (py.dflt_value === node.dflt_value) return "";
  // Alembic escribió DEFAULT '0' en una columna entera: SQLite lo guarda como 0.
  if (node.type.toUpperCase() === "INTEGER" && py.dflt_value === `'${node.dflt_value}'`) {
    return `DEFAULT ${py.dflt_value} y ${node.dflt_value} en una columna entera`;
  }
  return null;
}

/** NOT NULL igual, o el porqué de que dé lo mismo. */
function sameNotNull(py: Column, node: Column, nodeColumns: Column[]): string | null {
  if (py.notnull === node.notnull) return "";
  // Una clave INTEGER PRIMARY KEY es el rowid: nunca es NULL. drizzle-kit no le
  // escribe NOT NULL, Alembic sí.
  const rowid = node.pk === 1 && node.type.toUpperCase() === "INTEGER" && nodeColumns.filter((c) => c.pk > 0).length === 1;
  if (rowid && py.pk === 1) return "NOT NULL en una clave INTEGER PRIMARY KEY (el rowid)";
  return null;
}

type Report = { errors: string[]; expected: string[] };

function compareTable(py: DatabaseSync, node: DatabaseSync, table: string, report: Report): void {
  const pyColumns = columns(py, table);
  const nodeColumns = columns(node, table);
  const byName = new Map(nodeColumns.map((column) => [column.name, column]));
  const seen = new Set<string>();

  for (const pyColumn of pyColumns) {
    const nodeName = MONEY[pyColumn.name] ?? pyColumn.name;
    const nodeColumn = byName.get(nodeName);
    const where = `${table}.${pyColumn.name}`;
    if (!nodeColumn) {
      report.errors.push(`${where}: falta en Node`);
      continue;
    }
    seen.add(nodeName);
    if (nodeName !== pyColumn.name) report.expected.push(`${where}: se llama ${nodeName} (dinero en céntimos)`);
    if (nodeColumn.cid !== pyColumn.cid) {
      report.errors.push(`${where}: posición ${pyColumn.cid} en Python, ${nodeColumn.cid} en Node`);
    }
    const type = sameType(pyColumn, nodeColumn);
    if (type === null) report.errors.push(`${where}: tipo ${pyColumn.type} en Python, ${nodeColumn.type} en Node`);
    else if (type) report.expected.push(`${where}: ${type}`);
    const notNull = sameNotNull(pyColumn, nodeColumn, nodeColumns);
    if (notNull === null) {
      report.errors.push(`${where}: NOT NULL ${pyColumn.notnull} en Python, ${nodeColumn.notnull} en Node`);
    } else if (notNull) report.expected.push(`${where}: ${notNull}`);
    const dflt = sameDefault(pyColumn, nodeColumn);
    if (dflt === null) {
      report.errors.push(`${where}: DEFAULT ${pyColumn.dflt_value} en Python, ${nodeColumn.dflt_value} en Node`);
    } else if (dflt) report.expected.push(`${where}: ${dflt}`);
    if (pyColumn.pk !== nodeColumn.pk) {
      report.errors.push(`${where}: pk ${pyColumn.pk} en Python, ${nodeColumn.pk} en Node`);
    }
  }
  for (const nodeColumn of nodeColumns) {
    if (!seen.has(nodeColumn.name)) report.errors.push(`${table}.${nodeColumn.name}: sobra en Node`);
  }

  compareIndexes(py, node, table, report);
  compareForeignKeys(py, node, table, report);
}

// Los índices automáticos de SQLite (sqlite_autoindex_*) se comparan por columnas,
// si son únicos y su origen, no por nombre: cada lado los numera a su manera.
function indexKey(index: IndexEntry & { columns: string[] }): string {
  const automatic = index.name.startsWith("sqlite_autoindex_");
  const name = automatic ? `(automático ${index.origin})` : index.name;
  return `${name} [${index.columns.join(", ")}] único=${index.unique} origen=${index.origin} parcial=${index.partial}`;
}

function compareIndexes(py: DatabaseSync, node: DatabaseSync, table: string, report: Report): void {
  const pyKeys = indexes(py, table).map(indexKey).sort();
  const nodeKeys = indexes(node, table).map(indexKey).sort();
  for (const key of pyKeys) if (!nodeKeys.includes(key)) report.errors.push(`${table}: falta el índice ${key}`);
  for (const key of nodeKeys) if (!pyKeys.includes(key)) report.errors.push(`${table}: sobra el índice ${key}`);
}

function compareForeignKeys(py: DatabaseSync, node: DatabaseSync, table: string, report: Report): void {
  const key = (fk: ForeignKey) =>
    `${fk.from} → ${fk.table}.${fk.to} ON DELETE ${fk.on_delete} ON UPDATE ${fk.on_update} MATCH ${fk.match}`;
  const pyKeys = foreignKeys(py, table).map(key).sort();
  const nodeKeys = foreignKeys(node, table).map(key).sort();
  for (const k of pyKeys) if (!nodeKeys.includes(k)) report.errors.push(`${table}: falta la clave foránea ${k}`);
  for (const k of nodeKeys) if (!pyKeys.includes(k)) report.errors.push(`${table}: sobra la clave foránea ${k}`);
}

export function compareSchemas(pyPath: string, nodePath: string): Report {
  const py = new DatabaseSync(pyPath, { readOnly: true });
  const node = new DatabaseSync(nodePath, { readOnly: true });
  try {
    const report: Report = { errors: [], expected: [] };
    const pyTables = tables(py);
    const nodeTables = tables(node);
    for (const table of pyTables) {
      if (nodeTables.includes(table)) compareTable(py, node, table, report);
      else report.errors.push(`${table}: falta la tabla en Node`);
    }
    for (const table of nodeTables) {
      if (!pyTables.includes(table)) report.errors.push(`${table}: sobra la tabla en Node`);
    }
    return report;
  } finally {
    py.close();
    node.close();
  }
}

if (import.meta.main) {
  const [pyPath, nodePath] = process.argv.slice(2);
  if (!pyPath || !nodePath) {
    console.error("Uso: node server/scripts/compare-schema.ts <python.db> <node.db>");
    process.exit(2);
  }
  const report = compareSchemas(pyPath, nodePath);
  console.log(`Diferencias esperadas (${report.expected.length}):`);
  for (const line of report.expected) console.log(`  ${line}`);
  if (report.errors.length === 0) {
    console.log("==> Sin diferencias, salvo las esperadas");
  } else {
    console.log(`Diferencias que no se esperaban (${report.errors.length}):`);
    for (const line of report.errors) console.log(`  ${line}`);
    process.exit(1);
  }
}
