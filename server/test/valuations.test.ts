import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { vehicle_valuations, vehicles, odometer_readings } from "../src/db/schema.ts";
import { importFleetReport } from "../src/services/import-fleet.ts";
import { atEcuador, makeVehicle, test } from "./helpers.ts";

test("import preserves existing vehicles and is idempotent with five provisional values", ({ db }) => {
  const previous = makeVehicle(db);
  expect(importFleetReport(db)).toEqual({ vehicles_added: 30, valuations_added: 5 });
  expect(importFleetReport(db)).toEqual({ vehicles_added: 0, valuations_added: 0 });
  expect(db.select().from(vehicles).all()).toHaveLength(31);
  expect(db.select().from(vehicles).where(eq(vehicles.id, previous.id)).get()).toEqual(previous);
  const values = db.select().from(vehicle_valuations).all();
  expect(values).toHaveLength(5);
  expect(values.every((v) => v.status === "provisional")).toBe(true);
  expect(values.reduce((sum, v) => sum + v.amount_cents, 0)).toBe(13860000);
  expect(db.select().from(odometer_readings).all()).toHaveLength(30);
});

test("a conflicting plate rolls back the entire batch", ({ db }) => {
  makeVehicle(db, { plate: "ADT-5595", make: "Toyota" });
  expect(() => importFleetReport(db)).toThrow("otra identidad");
  expect(db.select().from(vehicles).all()).toHaveLength(1);
  expect(db.select().from(vehicle_valuations).all()).toHaveLength(0);
});

test("value requires a session, exposes evidence, and a missing value is null", async ({ db, client, login }) => {
  atEcuador("2026-12-04T12:00:00");
  importFleetReport(db);
  const vehicle = db.select().from(vehicles).where(eq(vehicles.plate, "ADT-5595")).get()!;
  const url = `/api/vehicles/${vehicle.id}/valuation`;
  expect((await client.get(url)).status).toBe(401);
  login();
  const result = await client.get(url);
  expect(result.status).toBe(200);
  expect(result.body.amount_cents).toBe(2690000);
  expect(result.body.mean_cents).toBe(2689667);
  expect(result.body.comparables).toHaveLength(3);
  const unvalued = makeVehicle(db);
  expect((await client.get(`/api/vehicles/${unvalued.id}/valuation`)).body).toBeNull();
});

test("manual values are validated and append history; mechanics cannot edit", async ({ db, client, login }) => {
  atEcuador("2026-12-04T12:00:00");
  const vehicle = makeVehicle(db);
  const url = `/api/vehicles/${vehicle.id}/valuation`;
  login("fleet@example.com", { role: "fleet_manager" });
  const data = { amount_cents: 2000000, valued_on: "2026-12-04", notes: "Inspección local" };
  expect((await client.post(url, { ...data, amount_cents: -1 })).status).toBe(422);
  expect((await client.post(url, { ...data, valued_on: "2027-01-01" })).status).toBe(422);
  expect((await client.post(url, data)).status).toBe(201);
  expect((await client.post(url, { ...data, amount_cents: 2100000 })).status).toBe(201);
  expect(db.select().from(vehicle_valuations).all()).toHaveLength(2);
  expect((await client.get(url)).body.amount_cents).toBe(2100000);
  login("mechanic@example.com", { role: "mechanic" });
  expect((await client.post(url, data)).status).toBe(403);
});
