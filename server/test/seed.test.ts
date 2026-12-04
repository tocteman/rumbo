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
  "vehicle_valuations",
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
  // Siembra con el costo de scrypt de producción: con toda la suite en paralelo pasa de 5 s.
}, 20_000);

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
  // Siembra dos bases: con toda la suite en paralelo pasa de 5 s.
}, 20_000);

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

  test("every vehicle has a market valuation with its km and state", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    expect(
      rows(
        db,
        `SELECT v.plate FROM vehicles v
         WHERE NOT EXISTS (SELECT 1 FROM vehicle_valuations vv WHERE vv.vehicle_id = v.id)`,
      ),
    ).toEqual([]);
    expect(
      rows(
        db,
        `SELECT v.plate FROM vehicle_valuations vv JOIN vehicles v ON v.id = vv.vehicle_id
         WHERE vv.status <> v.status OR vv.odometer_km <> v.odometer_km`,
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

// El reporte semanal pregunta por los últimos 7 días: tienen que tener movimiento, a
// cualquier hora que se siembre. Los días son de Ecuador (UTC−5, sin horario de verano).
describe("a believable last week", () => {
  const MOMENTS = [
    ["in the morning", new Date("2026-12-02T08:00:00-05:00")],
    ["at night", new Date("2026-12-02T22:00:00-05:00")],
  ] as const;

  // El día de Ecuador de una fecha-hora guardada en UTC.
  const LOCAL_DAY = "date(datetime(?, '-5 hours'))";
  const localDay = (column: string) => LOCAL_DAY.replace("?", column);
  const WEEK = ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"];
  const [WEEK_START, WEEK_END] = [WEEK[0] as string, WEEK[6] as string];

  for (const [when, now] of MOMENTS) {
    describe(when, () => {
      test("every active vehicle with a driver travels until two days before today", async ({ db }) => {
        await seedDemo(db, { today: TODAY, now });

        const late = rows(
          db,
          `SELECT v.plate FROM vehicles v
           WHERE v.status = 'active'
             AND EXISTS (SELECT 1 FROM assignments a WHERE a.vehicle_id = v.id
                         AND a.starts_on <= '2026-11-29' AND (a.ends_on IS NULL OR a.ends_on >= '2026-12-01'))
             AND NOT EXISTS (SELECT 1 FROM trips t WHERE t.vehicle_id = v.id AND t.arrived_at IS NOT NULL
                             AND ${localDay("t.departed_at")} >= '2026-11-29')`,
        );
        expect(late).toEqual([]);
      });

      test("each of the last seven days has trips", async ({ db }) => {
        await seedDemo(db, { today: TODAY, now });

        const days = rows(
          db,
          `SELECT DISTINCT ${localDay("departed_at")} AS day FROM trips
           WHERE ${localDay("departed_at")} BETWEEN ? AND ? ORDER BY day`,
          WEEK_START,
          WEEK_END,
        ).map((r) => r.day);
        expect(days).toEqual(WEEK);
      });

      test("the last week has orders opened, completed with costs and cancelled", async ({ db }) => {
        await seedDemo(db, { today: TODAY, now });

        const inWeek = (column: string, extra = "") =>
          rows(db, `SELECT id FROM work_orders WHERE ${localDay(column)} BETWEEN ? AND ? ${extra}`, WEEK_START, WEEK_END);
        expect(inWeek("opened_at", "AND plan_id IS NULL").length, "una reparación abierta").toBeGreaterThan(0);
        expect(inWeek("completed_at", "AND labor_cents > 0 AND parts_cents > 0").length, "completadas").toBeGreaterThan(0);
        expect(inWeek("cancelled_at").length, "canceladas").toBeGreaterThan(0);
      });

      test("the last week has maintenance records", async ({ db }) => {
        await seedDemo(db, { today: TODAY, now });

        const records = rows(db, "SELECT id FROM maintenance_records WHERE performed_on BETWEEN ? AND ?", WEEK_START, WEEK_END);
        expect(records.length).toBeGreaterThan(0);
      });

      test("one vehicle went into the shop and another came out in the last week", async ({ db }) => {
        await seedDemo(db, { today: TODAY, now });

        const wentIn = rows(
          db,
          `SELECT o.id FROM work_orders o JOIN vehicles v ON v.id = o.vehicle_id
           WHERE v.status = 'in_shop' AND o.status IN ('open', 'in_progress')
             AND ${localDay("o.opened_at")} BETWEEN ? AND ?`,
          WEEK_START,
          TODAY,
        );
        const cameOut = rows(
          db,
          `SELECT o.id FROM work_orders o JOIN vehicles v ON v.id = o.vehicle_id
           WHERE v.status = 'active' AND o.status = 'completed'
             AND ${localDay("o.completed_at")} BETWEEN ? AND ?`,
          WEEK_START,
          WEEK_END,
        );
        expect(wentIn.length, "entró").toBeGreaterThan(0);
        expect(cameOut.length, "salió").toBeGreaterThan(0);
      });
    });
  }
});

describe("the demo incidents", () => {
  test("a truck on the road is stopped by one, and one waits at a base", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    expect(
      rows(
        db,
        `SELECT e.id FROM trip_events e JOIN trips t ON t.id = e.trip_id
         WHERE e.kind = 'incident' AND e.status = 'pending' AND e.severity = 'must_stop' AND t.arrived_at IS NULL`,
      ),
    ).toHaveLength(1);
    expect(
      rows(db, `SELECT id FROM trip_events WHERE kind = 'incident' AND status = 'pending' AND trip_id IS NULL`),
    ).toHaveLength(1);
  });

  test("an ordered incident points at an order of the same vehicle", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    const ordered = rows(
      db,
      `SELECT e.id, e.vehicle_id = o.vehicle_id AS same FROM trip_events e JOIN work_orders o ON o.id = e.work_order_id
       WHERE e.status = 'ordered'`,
    );
    expect(ordered.length).toBeGreaterThan(0);
    expect(ordered.every((row) => row.same === 1)).toBe(true);
  });

  test("an incident on a trip happens during the trip and belongs to its vehicle", async ({ db }) => {
    await seedDemo(db, { today: TODAY, now: NOON });

    expect(
      rows(
        db,
        `SELECT e.id FROM trip_events e JOIN trips t ON t.id = e.trip_id
         WHERE e.vehicle_id <> t.vehicle_id OR e.occurred_at < t.departed_at
            OR (t.arrived_at IS NOT NULL AND COALESCE(e.cleared_at, e.occurred_at) > t.arrived_at)`,
      ),
    ).toEqual([]);
  });
});
