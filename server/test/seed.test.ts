import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, inject } from "vitest";
import { openDb, type Db } from "../src/db/index.ts";
import { seedDemo } from "../src/seed.ts";
import { test } from "./helpers.ts";

// Los tests del seed comprueban reglas, nunca cuántas filas hay ni qué valores salen
// (plan, decisión 12): cambiar una llamada al azar no rompe ninguno.

const TODAY = "2026-12-02";
const NOON = new Date("2026-12-02T12:00:00-05:00");

const TABLES = [
  "users",
  "sessions",
  "vehicles",
  "maintenance_plans",
  "maintenance_records",
  "odometer_readings",
  "drivers",
  "assignments",
  "work_orders",
  "trips",
  "trip_positions",
  "trip_events",
];

type Row = Record<string, unknown>;

function rows(db: Db, sql: string, ...params: (string | number)[]): Row[] {
  return db.$client.prepare(sql).all(...params) as Row[];
}

/** Otra base de test, copia de la plantilla, como la del fixture `db`. */
function withAnotherDb(run: (db: Db) => Promise<void>): Promise<void> {
  const file = path.join(inject("testDir"), `${randomUUID()}.db`);
  fs.copyFileSync(inject("templateDb"), file);
  const db = openDb(file);
  return run(db).finally(() => {
    db.$client.close();
    fs.rmSync(file, { force: true });
  });
}

/** Cada valor de fecha-hora (ISO con hora) y de fecha sin hora de la base, con su origen. */
function datesIn(db: Db) {
  const dateTimes: { where: string; value: string }[] = [];
  const dates: { where: string; value: string }[] = [];
  for (const table of TABLES) {
    for (const row of rows(db, `SELECT * FROM "${table}"`)) {
      for (const [column, value] of Object.entries(row)) {
        if (typeof value !== "string") continue;
        const where = `${table}.${column}`;
        if (/^\d{4}-\d{2}-\d{2}T/.test(value)) dateTimes.push({ where, value });
        else if (/^\d{4}-\d{2}-\d{2}$/.test(value)) dates.push({ where, value });
      }
    }
  }
  return { dateTimes, dates };
}

// El vencimiento de una licencia es una fecha futura a propósito: no es algo que pasó.
const FUTURE_ON_PURPOSE = new Set(["drivers.license_expires_on"]);

function expectNothingAfter(db: Db, today: string, now: Date) {
  const { dateTimes, dates } = datesIn(db);
  expect(dateTimes.length).toBeGreaterThan(0);
  expect(dateTimes.filter(({ value }) => new Date(value) > now)).toEqual([]);
  expect(dates.filter(({ where, value }) => !FUTURE_ON_PURPOSE.has(where) && value > today)).toEqual([]);
}

test("the demo users log in with rumbo2026", async ({ db, client }) => {
  await seedDemo(db, { today: TODAY, now: NOON });

  for (const email of ["admin@rumbo.ec", "flota@rumbo.ec", "taller@rumbo.ec"]) {
    const res = await client.post("/api/auth/login", { email, password: "rumbo2026" });
    expect(res.status, email).toBe(200);
    expect(res.body.email).toBe(email);
  }
});

test("the same today and now give the same data", async ({ db }) => {
  await seedDemo(db, { today: TODAY, now: NOON });

  await withAnotherDb(async (other) => {
    await seedDemo(other, { today: TODAY, now: NOON });
    for (const table of TABLES) {
      const order = table === "sessions" ? "token" : "id";
      const dump = (from: Db) =>
        rows(from, `SELECT * FROM "${table}" ORDER BY ${order}`).map(({ password_hash: _, ...row }) => row);
      expect(dump(other), table).toEqual(dump(db));
    }
  });
});

test("nothing is in the future early in the morning", async ({ db }) => {
  const now = new Date("2026-12-02T07:30:00-05:00");
  await seedDemo(db, { today: TODAY, now });

  expectNothingAfter(db, TODAY, now);
});

test("nothing is in the future at the frontier", async ({ db }) => {
  // 23:30 en Ecuador: en UTC ya es el día 3, pero hoy sigue siendo el 2.
  const now = new Date("2026-12-03T04:30:00Z");
  await seedDemo(db, { today: TODAY, now });

  expectNothingAfter(db, TODAY, now);
});

describe("the rules of the demo data", () => {
  test("no maintenance plan belongs to a retired vehicle", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    expect(
      rows(db, `SELECT p.id FROM maintenance_plans p JOIN vehicles v ON v.id = p.vehicle_id WHERE v.status = 'retired'`),
    ).toEqual([]);
  });

  test("every vehicle has exactly one initial reading", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    expect(
      rows(
        db,
        `SELECT v.id, (SELECT count(*) FROM odometer_readings r WHERE r.vehicle_id = v.id AND r.source = 'initial') AS n
         FROM vehicles v WHERE n <> 1`,
      ),
    ).toEqual([]);
  });

  test("no driver or vehicle has two open assignments", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    for (const column of ["driver_id", "vehicle_id"]) {
      expect(
        rows(db, `SELECT ${column} FROM assignments WHERE ends_on IS NULL GROUP BY ${column} HAVING count(*) > 1`),
        column,
      ).toEqual([]);
    }
  });

  test("a heavy truck only goes to drivers with an E license", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    expect(
      rows(
        db,
        `SELECT a.id FROM assignments a
         JOIN vehicles v ON v.id = a.vehicle_id JOIN drivers d ON d.id = a.driver_id
         WHERE v.type = 'heavy_truck' AND d.license_type <> 'E'`,
      ),
    ).toEqual([]);
  });

  test("trips never overlap and the odometer only goes up", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    const vehicles = rows(db, "SELECT id, odometer_km FROM vehicles");
    let checked = 0;
    for (const vehicle of vehicles) {
      const trips = rows(db, "SELECT * FROM trips WHERE vehicle_id = ? ORDER BY departed_at", vehicle.id as number);
      for (const [i, trip] of trips.entries()) {
        const where = `viaje ${String(trip.id)} del vehículo ${String(vehicle.id)}`;
        if (trip.end_km !== null) {
          expect(trip.end_km as number, where).toBeGreaterThanOrEqual(trip.start_km as number);
          expect(trip.end_km as number, where).toBeLessThanOrEqual(vehicle.odometer_km as number);
        }
        const next = trips[i + 1];
        if (!next) continue;
        // Solo el último puede seguir en ruta.
        expect(trip.arrived_at, where).not.toBeNull();
        expect((next.departed_at as string) >= (trip.arrived_at as string), where).toBe(true);
        expect(next.start_km as number, where).toBeGreaterThanOrEqual(trip.end_km as number);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  test("work orders are numbered by opened at with their code", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    const orders = rows(db, "SELECT id, number, description, plan_id FROM work_orders ORDER BY opened_at, id");
    expect(orders.map((o) => o.number)).toEqual(orders.map((_, i) => i + 1));

    // El código solo se guarda en las notas de los registros que salen de una orden.
    const noted = rows(db, "SELECT plan_id, notes FROM maintenance_records WHERE notes <> ''");
    expect(noted.length).toBeGreaterThan(0);
    for (const record of noted) {
      const match = /^OT-(\d{4}): (.+)$/.exec(record.notes as string);
      expect(match, record.notes as string).not.toBeNull();
      const order = orders.find((o) => o.number === Number(match?.[1]));
      expect(order?.description).toBe(match?.[2]);
      expect(order?.plan_id).toBe(record.plan_id);
      expect(match?.[1]).toBe(String(order?.number).padStart(4, "0"));
    }
  });
});
