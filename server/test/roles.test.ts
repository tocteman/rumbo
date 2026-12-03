import { expect } from "vitest";
import { makeVehicle, test } from "./helpers.ts";

test("me includes the role", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  expect((await client.get("/api/auth/me")).body.role).toBe("mechanic");
});

const VEHICLE = {
  plate: "ABC-1234",
  make: "Hino",
  model: "Dutro 300",
  year: 2021,
  type: "light_truck",
  base: "Guayaquil",
  odometer_km: 90000,
} as const;

test.for(["admin", "fleet_manager"] as const)(
  "admins and fleet managers can create vehicles: %s",
  async (role, { client, login }) => {
    login(undefined, { role });

    expect((await client.post("/api/vehicles", VEHICLE)).status).toBe(201);
  },
);

test("mechanic cannot create vehicles", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  const res = await client.post("/api/vehicles", VEHICLE);

  expect(res.status).toBe(403);
  expect(res.body.detail).toBe("No tiene permiso para esta acción");
});

test("mechanic can list vehicles", async ({ db, client, login }) => {
  makeVehicle(db, VEHICLE);
  login(undefined, { role: "mechanic" });

  expect((await client.get("/api/vehicles")).status).toBe(200);
});
