// Carga avalúos desde un JSON, por placa. No crea vehículos: si una placa no existe
// en la base, la lista y termina con error. Volver a correrlo no duplica: se salta
// los avalúos que ya tienen el mismo valor y la misma fecha.
//
//     npm --prefix server run import-valuations -- data/valuations-2026-12.json
//
// El JSON es una lista de objetos con plate, value_usd, valued_on, confidence,
// method, source, source_url (opcional) y notes (opcional).

import fs from "node:fs";
import { and, eq } from "drizzle-orm";
import { localToday } from "./clock.ts";
import { loadConfig, readEnv } from "./config.ts";
import { openDb } from "./db/index.ts";
import { migrateDb } from "./db/migrate.ts";
import { vehicle_valuations, vehicles } from "./db/schema.ts";
import { valuationCreate } from "./schemas/valuations.ts";
import { insertValuation } from "./services/valuations.ts";

type Row = Record<string, unknown>;

function readRows(file: string): Row[] {
  // Sin BOM: los archivos guardados desde Windows suelen traerlo y JSON.parse falla.
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  if (file.toLowerCase().endsWith(".csv")) return readCsv(text);
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error("El JSON debe ser una lista de avalúos");
  return data as Row[];
}

// CSV simple: coma, sin comillas internas. Para la carga inicial alcanza; el JSON
// es el formato completo.
function readCsv(text: string): Row[] {
  const [header = "", ...lines] = text.trim().split(/\r?\n/);
  const columns = header.split(",").map((column) => column.trim());
  return lines
    .filter((line) => line.trim() !== "")
    .map((line) => Object.fromEntries(line.split(",").map((value, i) => [columns[i], value.trim()])));
}

const file = process.argv[2] ?? "data/valuations-2026-12.json";
const rows = readRows(file);
const db = openDb(loadConfig(readEnv()).databasePath);
migrateDb(db);

let inserted = 0;
let skipped = 0;
const missing: string[] = [];
const invalid: string[] = [];

for (const [index, row] of rows.entries()) {
  const { plate, ...body } = row;
  if (typeof plate !== "string" || plate.trim() === "") {
    invalid.push(`fila ${index + 1}: falta plate`);
    continue;
  }
  const parsed = valuationCreate.safeParse(body);
  if (!parsed.success) {
    invalid.push(`fila ${index + 1} (${plate}): ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
    continue;
  }
  const data = parsed.data;
  if (data.valued_on > localToday()) {
    invalid.push(`fila ${index + 1} (${plate}): la fecha no puede ser futura`);
    continue;
  }

  const vehicle = db.select().from(vehicles).where(eq(vehicles.plate, plate.trim().toUpperCase())).get();
  if (!vehicle) {
    missing.push(plate);
    continue;
  }

  const exists = db
    .select({ id: vehicle_valuations.id })
    .from(vehicle_valuations)
    .where(
      and(
        eq(vehicle_valuations.vehicle_id, vehicle.id),
        eq(vehicle_valuations.valued_on, data.valued_on),
        eq(vehicle_valuations.value_cents, data.value_usd),
      ),
    )
    .get();
  if (exists) {
    skipped += 1;
    continue;
  }

  db.transaction((tx) =>
    insertValuation(tx, vehicle.id, {
      valueCents: data.value_usd,
      valuedOn: data.valued_on,
      confidence: data.confidence,
      method: data.method,
      source: data.source,
      sourceUrl: data.source_url,
      notes: data.notes,
      createdById: null,
    }),
  );
  inserted += 1;
}

console.log(`Avalúos: ${inserted} insertados, ${skipped} ya existían.`);
if (missing.length > 0) console.error(`No existen estas placas: ${missing.join(", ")}`);
if (invalid.length > 0) console.error(`Filas inválidas:\n${invalid.join("\n")}`);
db.$client.close();
if (missing.length > 0 || invalid.length > 0) process.exitCode = 1;
