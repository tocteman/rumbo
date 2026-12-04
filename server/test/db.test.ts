import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { openDb, type Db } from "../src/db/index.ts";
import { migrateDb } from "../src/db/migrate.ts";
import { trips, users, vehicles } from "../src/db/schema.ts";

let db: Db;

// Una carpeta por migración en drizzle/: los tests no se rompen con cada migración nueva.
const MIGRATIONS = fs
  .readdirSync(path.join(import.meta.dirname, "..", "drizzle"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;

beforeEach(() => {
  db = openDb(":memory:");
});

afterEach(() => {
  db.$client.close();
});

describe("migrateDb", () => {
  test("applies each migration once", () => {
    expect(migrateDb(db)).toBe(MIGRATIONS);
    expect(migrateDb(db)).toBe(0);
  });

  test("creates the tables", () => {
    migrateDb(db);
    const tables = db.$client
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((row) => row.name);
    expect(tables).toEqual([
      "assignments",
      "attachments",
      "drivers",
      "maintenance_plans",
      "maintenance_records",
      "ocr_extractions",
      "odometer_readings",
      "sessions",
      "suppliers",
      "trip_events",
      "trip_positions",
      "trips",
      "users",
      "vehicles",
      "work_order_lines",
      "work_orders",
    ]);
  });

  test("works on a file, whatever the working directory", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-db-"));
    const fileDb = openDb(path.join(dir, "rumbo.db"));
    try {
      expect(migrateDb(fileDb)).toBe(MIGRATIONS);
    } finally {
      fileDb.$client.close();
      fs.rmSync(dir, { recursive: true });
    }
  });
});

describe("schema", () => {
  beforeEach(() => {
    migrateDb(db);
  });

  test("stores date-times as ISO text with Z and reads them back as Date", () => {
    const at = new Date("2026-12-02T15:04:05.123Z");
    db.insert(users)
      .values({ name: "Ana", email: "ana@rumbo.ec", password_hash: "x", created_at: at })
      .run();
    const raw = db.$client.prepare("SELECT created_at, role, active FROM users").get();
    expect(raw).toEqual({ created_at: "2026-12-02T15:04:05.123Z", role: "fleet_manager", active: 1 });
    const user = db.select().from(users).get();
    expect(user?.created_at).toEqual(at);
    expect(user?.active).toBe(true);
  });

  test("rejects an invalid Date", () => {
    expect(() =>
      db
        .insert(users)
        .values({ name: "Ana", email: "ana@rumbo.ec", password_hash: "x", created_at: new Date("x") })
        .run(),
    ).toThrow("Fecha-hora inválida");
  });

  test("fills the application defaults", () => {
    const id = db
      .insert(vehicles)
      .values({ plate: "ABC-1234", make: "Hino", model: "500", year: 2020, type: "heavy_truck", base: "Cuenca" })
      .returning({ id: vehicles.id })
      .get()?.id;
    const vehicle = db.select().from(vehicles).where(eq(vehicles.id, id ?? 0)).get();
    expect(vehicle).toMatchObject({ odometer_km: 0, status: "active" });
    expect(vehicle?.created_at).toBeInstanceOf(Date);
  });

  test("keeps the database defaults of trips", () => {
    const raw = db.$client.prepare("SELECT name, dflt_value FROM pragma_table_info('trips') WHERE dflt_value IS NOT NULL ORDER BY name").all();
    expect(raw).toEqual([
      { name: "cargo", dflt_value: "''" },
      { name: "client", dflt_value: "''" },
      { name: "weight_kg", dflt_value: "0" },
    ]);
    expect(trips.weight_kg.default).toBe(0);
  });

  test("enforces foreign keys", () => {
    expect(() =>
      db.$client
        .prepare("INSERT INTO sessions (token, user_id, created_at, last_seen_at, expires_at) VALUES ('t', 99, 'x', 'x', 'x')")
        .run(),
    ).toThrow(/FOREIGN KEY/);
  });

  test("does not accept a null session token", () => {
    db.insert(users).values({ name: "Ana", email: "ana@rumbo.ec", password_hash: "x" }).run();
    expect(() =>
      db.$client
        .prepare("INSERT INTO sessions (token, user_id, created_at, last_seen_at, expires_at) VALUES (NULL, 1, 'x', 'x', 'x')")
        .run(),
    ).toThrow(/NOT NULL/);
  });
});
