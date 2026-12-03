import { expect } from "vitest";
import { assignments } from "../src/db/schema.ts";
import { createPlan, makeDriver, makeVehicle, test } from "./helpers.ts";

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

test("mechanic cannot create maintenance plans", async ({ db, client, login }) => {
  const vehicle = makeVehicle(db, VEHICLE);
  login(undefined, { role: "mechanic" });

  const res = await client.post(`/api/maintenance/vehicles/${vehicle.id}/plans`, { kind: "oil", interval_km: 5000 });

  expect(res.status).toBe(403);
});

test("mechanic can register maintenance", async ({ db, client, login }) => {
  const vehicle = makeVehicle(db, VEHICLE);
  login(undefined, { role: "mechanic" });
  const plan = createPlan(db, vehicle.id, { last_done_on: "2026-01-01", last_done_km: 85000 });

  const res = await client.post("/api/maintenance/records", {
    plan_id: plan.id,
    performed_on: "2026-04-20",
    odometer_km: 91000,
    shop: "Taller interno",
    cost_usd: 85,
  });

  expect(res.status).toBe(201);
});

// Escrituras de la flota que solo hacen el administrador y el jefe de flota. Los ids
// no existen y los cuerpos son inválidos: el rol se comprueba antes que la ruta y el
// cuerpo.
const FLEET_WRITES = [
  ["POST", "/api/vehicles", { plate: "x" }],
  ["POST", "/api/vehicles/999/odometer", { reading_km: -1 }],
  ["POST", "/api/drivers", { cedula: "x" }],
  ["PATCH", "/api/drivers/999", { cedula: "x" }],
  ["POST", "/api/assignments", { driver_id: "x" }],
  ["POST", "/api/assignments/999/end", { ends_on: "x" }],
] as const;

test.for(FLEET_WRITES)("a mechanic cannot write to the fleet: %s %s", async ([method, path, json], { client, login }) => {
  login(undefined, { role: "mechanic" });

  const res = await client.request(method, path, { json });

  expect(res.status).toBe(403);
  expect(res.body).toEqual({ detail: "No tiene permiso para esta acción" });
});

test.for([
  ...FLEET_WRITES,
  ["GET", "/api/vehicles/abc", undefined],
  ["PATCH", "/api/vehicles/abc", { plate: "x" }],
  ["GET", "/api/drivers", undefined],
  ["GET", "/api/drivers/abc/assignments", undefined],
  ["GET", "/api/vehicles/1/odometer", undefined],
] as const)("the session is checked before anything else: %s %s", async ([method, path, json], { client }) => {
  const res = await client.request(method, path, { json });

  expect(res.status).toBe(401);
  expect(res.body).toEqual({ detail: "Sesión no válida o expirada" });
});

test("a mechanic can read the fleet", async ({ db, client, login }) => {
  const vehicle = makeVehicle(db, VEHICLE);
  const driver = makeDriver(db, { license_type: "E", license_expires_on: "2030-01-01", base: "Guayaquil" });
  db.insert(assignments).values({ driver_id: driver.id, vehicle_id: vehicle.id, starts_on: "2026-08-01" }).run();
  login(undefined, { role: "mechanic" });

  for (const path of [
    `/api/vehicles/${vehicle.id}`,
    `/api/vehicles/${vehicle.id}/odometer`,
    `/api/vehicles/${vehicle.id}/assignments`,
    "/api/drivers",
    `/api/drivers/${driver.id}`,
    `/api/drivers/${driver.id}/assignments`,
  ]) {
    expect({ path, status: (await client.get(path)).status }).toEqual({ path, status: 200 });
  }
});

// Plan §8.2: editar un vehículo también es una escritura de la flota.
test("a mechanic cannot edit an unknown vehicle either", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  const res = await client.patch("/api/vehicles/999", { plate: "x" });

  expect(res.status).toBe(403);
});
