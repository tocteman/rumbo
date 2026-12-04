import { describe, expect } from "vitest";
import { localToday } from "../src/clock.ts";
import { atEcuador, makeVehicle, test } from "./helpers.ts";

const VALUATION = { value_usd: "41300", basis: "comparables", confidence: "medium", notes: "Tres anuncios en PatioTuerca" };

describe("valuations of a vehicle", () => {
  test("are created and listed newest first", async ({ db, client, login }) => {
    login();
    const vehicle = makeVehicle(db);

    const old = await client.post(`/api/vehicles/${vehicle.id}/valuations`, { ...VALUATION, valued_on: "2026-06-01" });
    const recent = await client.post(`/api/vehicles/${vehicle.id}/valuations`, { ...VALUATION, value_usd: "39800.5" });

    expect(old.status).toBe(201);
    expect(old.body).toMatchObject({ valued_on: "2026-06-01", value_usd: "41300.00", basis: "comparables" });
    expect(recent.body.valued_on).toBe(localToday());
    expect(recent.body.value_usd).toBe("39800.50");
    const list = await client.get(`/api/vehicles/${vehicle.id}/valuations`);
    expect(list.status).toBe(200);
    expect(list.body.map((v: { id: number }) => v.id)).toEqual([recent.body.id, old.body.id]);
  });

  test("the date defaults to today in Ecuador, even after 19:00", async ({ db, client, login }) => {
    atEcuador("2026-12-02T22:30");
    login();
    const vehicle = makeVehicle(db);

    const res = await client.post(`/api/vehicles/${vehicle.id}/valuations`, VALUATION);

    expect(res.body.valued_on).toBe("2026-12-02");
  });

  test("a mechanic can neither see nor record them", async ({ db, client, login }) => {
    login("taller@rumbo.ec", { role: "mechanic" });
    const vehicle = makeVehicle(db);

    expect((await client.get(`/api/vehicles/${vehicle.id}/valuations`)).status).toBe(403);
    expect((await client.post(`/api/vehicles/${vehicle.id}/valuations`, VALUATION)).status).toBe(403);
  });

  test("the vehicle has to exist", async ({ client, login }) => {
    login();

    expect((await client.get("/api/vehicles/999/valuations")).status).toBe(404);
    expect((await client.post("/api/vehicles/999/valuations", VALUATION)).status).toBe(404);
  });

  test.for([
    ["a future date", { valued_on: "2026-12-03" }],
    ["a zero value", { value_usd: "0" }],
    ["a negative value", { value_usd: "-100" }],
    ["more than two decimals", { value_usd: "100.123" }],
    ["an unknown basis", { basis: "guess" }],
    ["an unknown confidence", { confidence: "total" }],
  ] as const)("rejects %s", async ([, fields], { db, client, login }) => {
    // 22:30 del 2 en Ecuador: en UTC ya es el 3, que sigue siendo futuro.
    atEcuador("2026-12-02T22:30");
    login();
    const vehicle = makeVehicle(db);

    const res = await client.post(`/api/vehicles/${vehicle.id}/valuations`, { ...VALUATION, ...fields });

    expect(res.status).toBe(422);
  });
});

describe("the fleet carries the latest valuation", () => {
  test("for the managers", async ({ db, client, login }) => {
    login();
    const vehicle = makeVehicle(db);
    await client.post(`/api/vehicles/${vehicle.id}/valuations`, { ...VALUATION, valued_on: "2026-06-01" });
    await client.post(`/api/vehicles/${vehicle.id}/valuations`, { ...VALUATION, value_usd: "38000" });
    const bare = makeVehicle(db, { plate: "XYZ-9876" });

    const res = await client.get("/api/fleet");

    const byId = new Map(res.body.vehicles.map((v: { id: number }) => [v.id, v]));
    expect(byId.get(vehicle.id)).toMatchObject({ valuation: { value_usd: "38000.00" } });
    expect(byId.get(bare.id)).toMatchObject({ valuation: null });
  });

  test("but not for a mechanic", async ({ db, client, login }) => {
    const vehicle = makeVehicle(db);
    login("jefe@rumbo.ec");
    await client.post(`/api/vehicles/${vehicle.id}/valuations`, VALUATION);
    login("taller@rumbo.ec", { role: "mechanic" });

    const res = await client.get("/api/fleet");

    expect(res.status).toBe(200);
    expect(res.body.vehicles.every((v: object) => !("valuation" in v))).toBe(true);
  });
});
