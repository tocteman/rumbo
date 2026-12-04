import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrate } from "drizzle-orm/node-sqlite/migrator";
import { afterEach, expect, test } from "vitest";
import { openDb, type Db } from "../src/db/index.ts";
import { migrateDb } from "../src/db/migrate.ts";

// La migración «incidentes» reconstruye trip_events: los eventos que ya había conservan
// sus datos, toman el vehículo de su viaje, y los incidentes quedan como paradas del GPS.

const DRIZZLE = path.join(import.meta.dirname, "..", "drizzle");
const FIRST = fs.readdirSync(DRIZZLE).filter((name) => name.endsWith("_inicial"))[0] as string;

let db: Db;
let folder: string;

afterEach(() => {
  db.$client.close();
  fs.rmSync(folder, { recursive: true, force: true });
});

test("existing events keep their data and get the vehicle of their trip", () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-migration-"));
  fs.cpSync(path.join(DRIZZLE, FIRST), path.join(folder, FIRST), { recursive: true });
  db = openDb(":memory:");
  migrate(db, { migrationsFolder: folder, migrationsTable: "__drizzle_migrations" });

  const sqlite = db.$client;
  const at = "2026-12-01T12:00:00.000Z";
  sqlite.exec(`
    INSERT INTO vehicles (id, plate, make, model, year, type, base, odometer_km, status, created_at)
      VALUES (7, 'ABC-1234', 'Hino', 'Dutro', 2020, 'light_truck', 'Cuenca', 1000, 'active', '${at}');
    INSERT INTO drivers (id, first_name, last_name, cedula, phone, license_type, license_expires_on, base, active, created_at)
      VALUES (3, 'Ana', 'Pérez', '0102030405', '', 'C', '2030-01-01', 'Cuenca', 1, '${at}');
    INSERT INTO trips (id, vehicle_id, driver_id, origin, destination, departed_at, start_km, created_at)
      VALUES (5, 7, 3, 'Cuenca', 'Guayaquil', '${at}', 1000, '${at}');
    INSERT INTO trip_events (id, trip_id, kind, occurred_at, place, detail, delay_minutes, cleared_at) VALUES
      (1, 5, 'departed', '${at}', 'Cuenca', 'hacia Guayaquil', NULL, NULL),
      (2, 5, 'incident', '${at}', 'Molleturo', 'Derrumbe', 30, '${at}'),
      (3, 5, 'incident', '${at}', 'Tres Cruces', 'Neblina', 10, NULL);
  `);

  expect(migrateDb(db)).toBeGreaterThan(0);

  expect(sqlite.prepare("SELECT plate, make, model, vin FROM vehicles WHERE id = 7").get()).toEqual({
    plate: "ABC-1234", make: "Hino", model: "Dutro", vin: null,
  });

  const rows = sqlite
    .prepare(
      "SELECT id, trip_id, vehicle_id, kind, place, delay_minutes, incident_kind, severity, status, source, reported_by FROM trip_events ORDER BY id",
    )
    .all();
  expect(rows).toEqual([
    { id: 1, trip_id: 5, vehicle_id: 7, kind: "departed", place: "Cuenca", delay_minutes: null, incident_kind: null, severity: null, status: null, source: null, reported_by: "" },
    { id: 2, trip_id: 5, vehicle_id: 7, kind: "incident", place: "Molleturo", delay_minutes: 30, incident_kind: "long_stop", severity: "can_continue", status: "closed", source: "gps", reported_by: "" },
    { id: 3, trip_id: 5, vehicle_id: 7, kind: "incident", place: "Tres Cruces", delay_minutes: 10, incident_kind: "long_stop", severity: "can_continue", status: "pending", source: "gps", reported_by: "" },
  ]);
});
