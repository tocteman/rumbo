import fs from "node:fs";
import path from "node:path";
import { describe, expect } from "vitest";
import { addDays, localToday } from "../src/clock.ts";
import { toCents } from "../src/money.ts";
import { makeVehicle, test } from "./helpers.ts";

const VALUATION = {
  value_usd: "15500.00",
  valued_on: addDays(localToday(), -1),
  confidence: "medium",
  method: "adjusted",
  source: "Patiotuerca · 7 anuncios",
  source_url: "https://www.patiotuerca.com/",
  notes: "Ajustado por kilometraje y estado.",
};

describe("las valoraciones", () => {
  test("guardan el valor en céntimos y dejan historial", async ({ client, login, db }) => {
    login();
    const vehicle = makeVehicle(db);

    const first = await client.post(`/api/vehicles/${vehicle.id}/valuations`, {
      ...VALUATION,
      value_usd: "15000.00",
      valued_on: addDays(localToday(), -10),
    });
    const second = await client.post(`/api/vehicles/${vehicle.id}/valuations`, {
      ...VALUATION,
      value_usd: "16000.50",
    });

    expect(first.status).toBe(201);
    expect(first.body.value_usd).toBe("15000.00");
    expect(second.status).toBe(201);
    expect(second.body.value_usd).toBe("16000.50");

    const history = await client.get(`/api/vehicles/${vehicle.id}/valuations`);
    expect(history.status).toBe(200);
    expect(history.body.map((valuation: { value_usd: string }) => valuation.value_usd)).toEqual([
      "16000.50",
      "15000.00",
    ]);

    const detail = await client.get(`/api/vehicles/${vehicle.id}`);
    expect(detail.body.valuation.value_usd).toBe("16000.50");
  });

  test("la lista y la flota traen la última valoración", async ({ client, login, db }) => {
    login();
    const vehicle = makeVehicle(db);
    await client.post(`/api/vehicles/${vehicle.id}/valuations`, VALUATION);

    const list = await client.get("/api/vehicles");
    const fleet = await client.get("/api/fleet");

    expect(list.body.items[0].valuation.value_usd).toBe("15500.00");
    expect(fleet.body.vehicles[0].valuation.value_usd).toBe("15500.00");
  });

  test("el tablero suma la flota por sede y deja fuera a los dados de baja", async ({ client, login, db }) => {
    login();
    const cuenca = makeVehicle(db, { plate: "AAA-1001", base: "Cuenca" });
    const guayaquil = makeVehicle(db, { plate: "AAA-1002", base: "Guayaquil" });
    const retired = makeVehicle(db, { plate: "AAA-1003", base: "Cuenca", status: "retired" });
    for (const [vehicle, value] of [
      [cuenca, "10000.00"],
      [guayaquil, "20000.00"],
      [retired, "30000.00"],
    ] as const) {
      await client.post(`/api/vehicles/${vehicle.id}/valuations`, { ...VALUATION, value_usd: value });
    }

    const dashboard = await client.get("/api/dashboard");

    expect(dashboard.status).toBe(200);
    expect(dashboard.body.fleet_value.total_usd).toBe("30000.00");
    expect(dashboard.body.fleet_value.by_base).toEqual([
      { base: "Cuenca", value_usd: "10000.00", vehicles: 1 },
      { base: "Guayaquil", value_usd: "20000.00", vehicles: 1 },
    ]);
    expect(dashboard.body.fleet_value.valued_vehicles).toBe(2);
  });

  test("el mecánico no ve los avalúos", async ({ client, login, db }) => {
    login();
    const vehicle = makeVehicle(db);
    await client.post(`/api/vehicles/${vehicle.id}/valuations`, VALUATION);
    client.cookies.clear();

    login("mecanico@rumbo.ec", { role: "mechanic" });
    const detail = await client.get(`/api/vehicles/${vehicle.id}`);
    const fleet = await client.get("/api/fleet");
    const history = await client.get(`/api/vehicles/${vehicle.id}/valuations`);
    const dashboard = await client.get("/api/dashboard");

    expect(detail.body.valuation).toBeNull();
    expect(fleet.body.vehicles[0].valuation).toBeNull();
    expect(history.status).toBe(403);
    expect(dashboard.body.fleet_value).toBeUndefined();
  });

  const invalid: [string, Record<string, string>, string][] = [
    ["una fecha futura", { valued_on: addDays(localToday(), 1) }, "La fecha no puede ser futura"],
    ["un valor cero", { value_usd: "0" }, "value_usd debe ser mayor que cero"],
    ["más de dos decimales", { value_usd: "10.999" }, "value_usd debe ser un monto con hasta dos decimales"],
    ["una confianza desconocida", { confidence: "seguro" }, "confidence debe ser high, medium o low"],
  ];
  for (const [name, changes, message] of invalid) {
    test(`rechaza ${name}`, async ({ client, login, db }) => {
      login();
      const vehicle = makeVehicle(db);

      const res = await client.post(`/api/vehicles/${vehicle.id}/valuations`, { ...VALUATION, ...changes });

      expect(res.status).toBe(422);
      expect(res.text).toContain(message);
    });
  }
});

test("la carga inicial tiene las 30 placas y suma $720.000", () => {
  const file = path.join(import.meta.dirname, "..", "data", "valuations-2026-12.json");
  const rows = JSON.parse(fs.readFileSync(file, "utf8")) as { plate: string; value_usd: string }[];

  expect(rows).toHaveLength(30);
  expect(new Set(rows.map((row) => row.plate)).size).toBe(30);
  expect(rows.reduce((total, row) => total + (toCents(row.value_usd) ?? 0), 0)).toBe(72_000_000);
});
