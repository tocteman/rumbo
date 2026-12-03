import { expect } from "vitest";
import { users } from "../src/db/schema.ts";
import { test } from "./helpers.ts";

for (const turn of ["first", "second"]) {
  test(`each test has its own database (${turn})`, ({ db }) => {
    db.insert(users).values({ name: "Ana Torres", email: "ana@rumbo.ec", password_hash: "x" }).run();
    expect(db.select().from(users).all()).toHaveLength(1);
  });
}

test("the template has the 12 tables and the migrations table", ({ db }) => {
  const tables = db.$client
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);
  expect(tables).toEqual([
    "__drizzle_migrations",
    "assignments",
    "drivers",
    "maintenance_plans",
    "maintenance_records",
    "odometer_readings",
    "sessions",
    "trip_events",
    "trip_positions",
    "trips",
    "users",
    "vehicles",
    "work_orders",
  ]);
});

test("a test database has foreign keys on and the fold function", ({ db }) => {
  expect(db.$client.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  expect(db.$client.prepare("SELECT fold('PESÁNTEZ') AS folded").get()).toEqual({ folded: "pesantez" });
});

test("the app fixture answers with the test database", async ({ app }) => {
  const res = await app.request("/api/health");
  expect(res.status).toBe(200);
});
