import { expect } from "vitest";
import { test } from "./helpers.ts";

const VEHICLE = {
  plate: "ABC-1234",
  make: "Chevrolet",
  model: "NPR",
  year: 2019,
  type: "light_truck",
  base: "Cuenca",
  odometer_km: 182000,
};

test("fleet managers can register and read vehicle valuations", async ({ client, login }) => {
  login("flota@rumbo.ec", { role: "fleet_manager" });
  const vehicle = (await client.post("/api/vehicles", VEHICLE)).body;

  const created = await client.post(`/api/vehicles/${vehicle.id}/valuations`, {
    estimated_value_usd: "27000",
    valued_on: "2026-12-04",
    odometer_km: 182000,
    confidence: "medium",
    method: "adjusted_estimate",
    notes: "Kilometraje comercial alto",
  });

  expect(created.status).toBe(201);
  expect(created.body.estimated_value_usd).toBe("27000.00");
  expect((await client.get(`/api/vehicles/${vehicle.id}/valuations`)).body).toEqual([created.body]);

  const edited = await client.patch(`/api/vehicles/${vehicle.id}/valuations/${created.body.id}`, {
    estimated_value_usd: "28000",
    valued_on: "2026-12-04",
    odometer_km: 182000,
    confidence: "high",
    method: "comparable_ads",
    notes: "Avalúo actualizado",
  });
  expect(edited.status).toBe(200);
  expect(edited.body.estimated_value_usd).toBe("28000.00");
});

test("mechanics can read but cannot register vehicle valuations", async ({ client, login }) => {
  login("flota@rumbo.ec", { role: "fleet_manager" });
  const vehicle = (await client.post("/api/vehicles", VEHICLE)).body;
  login("taller@rumbo.ec", { role: "mechanic" });

  expect((await client.get(`/api/vehicles/${vehicle.id}/valuations`)).status).toBe(200);
  expect(
    (
      await client.post(`/api/vehicles/${vehicle.id}/valuations`, {
        estimated_value_usd: "27000",
        valued_on: "2026-12-04",
        odometer_km: 182000,
        confidence: "medium",
        method: "adjusted_estimate",
      })
    ).status,
  ).toBe(403);
});
