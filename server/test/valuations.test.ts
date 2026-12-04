import { describe, expect } from "vitest";
import { atEcuador, makeVehicle, test } from "./helpers.ts";

const ADMIN = { role: "admin" } as const;

describe("who sees the market value", () => {
  test.for(["fleet_manager", "mechanic"] as const)("%s gets 403 everywhere", async (role, { client, db, login }) => {
    login("x@rumbo.ec", { role });
    const vehicle = makeVehicle(db);

    expect((await client.get("/api/valuations")).status).toBe(403);
    expect((await client.get(`/api/vehicles/${vehicle.id}/valuations`)).status).toBe(403);
    expect((await client.post(`/api/vehicles/${vehicle.id}/valuations`, { value_usd: "1000" })).status).toBe(403);
  });
});

test("records a valuation with today's date and the vehicle's odometer", async ({ client, db, login }) => {
  atEcuador("2026-12-04T10:00");
  login("gerencia@rumbo.ec", ADMIN);
  const vehicle = makeVehicle(db, { odometer_km: 110_410 });

  const res = await client.post(`/api/vehicles/${vehicle.id}/valuations`, {
    value_usd: "46500",
    notes: "Seis anuncios en Patiotuerca",
  });

  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({
    valued_on: "2026-12-04",
    value_usd: "46500.00",
    odometer_km: 110_410,
    notes: "Seis anuncios en Patiotuerca",
  });
});

test("ignores an odometer sent by the client", async ({ client, db, login }) => {
  login("gerencia@rumbo.ec", ADMIN);
  const vehicle = makeVehicle(db);

  const res = await client.post(`/api/vehicles/${vehicle.id}/valuations`, { value_usd: "1000", odometer_km: 5 });

  // El esquema es estricto: el kilometraje no se manda, lo pone el servidor.
  expect(res.status).toBe(422);
});

test.for(["12.345", "-5", "abc", ""])("rejects the amount %j", async (value_usd, { client, db, login }) => {
  login("gerencia@rumbo.ec", ADMIN);
  const vehicle = makeVehicle(db);

  const res = await client.post(`/api/vehicles/${vehicle.id}/valuations`, { value_usd });

  expect(res.status).toBe(422);
});

test("a future date is rejected, counted on Ecuador's calendar", async ({ client, db, login }) => {
  // Las 19:30 en Ecuador del 1 de marzo ya son el 2 de marzo en UTC.
  atEcuador("2026-03-01T19:30");
  login("gerencia@rumbo.ec", ADMIN);
  const vehicle = makeVehicle(db);
  const url = `/api/vehicles/${vehicle.id}/valuations`;

  const tomorrow = await client.post(url, { value_usd: "1000", valued_on: "2026-03-02" });
  expect(tomorrow.status).toBe(422);
  expect(tomorrow.body.detail).toBe("La fecha de la valoración no puede ser futura");

  expect((await client.post(url, { value_usd: "1000", valued_on: "2026-03-01" })).status).toBe(201);
  expect((await client.post(url, { value_usd: "1000" })).body.valued_on).toBe("2026-03-01");
});

test("404 for a vehicle that does not exist", async ({ client, login }) => {
  login("gerencia@rumbo.ec", ADMIN);

  const res = await client.post("/api/vehicles/999/valuations", { value_usd: "1000" });

  expect(res.status).toBe(404);
  expect(res.body.detail).toBe("Vehículo no encontrado");
});

test("the history comes newest first", async ({ client, db, login }) => {
  atEcuador("2026-12-04T10:00");
  login("gerencia@rumbo.ec", ADMIN);
  const vehicle = makeVehicle(db);
  const url = `/api/vehicles/${vehicle.id}/valuations`;
  await client.post(url, { value_usd: "49000", valued_on: "2026-06-15" });
  await client.post(url, { value_usd: "46500", valued_on: "2026-12-04" });
  await client.post(url, { value_usd: "51000", valued_on: "2026-01-10" });

  const res = await client.get(url);

  expect(res.body.map((v: { valued_on: string }) => v.valued_on)).toEqual(["2026-12-04", "2026-06-15", "2026-01-10"]);
});

test("the fleet total takes each vehicle's latest value, retired ones included", async ({ client, db, login }) => {
  atEcuador("2026-12-04T10:00");
  login("gerencia@rumbo.ec", ADMIN);
  const hilux = makeVehicle(db, { plate: "APN-4910", base: "Cuenca" });
  const npr = makeVehicle(db, { plate: "GAG-8453", base: "Guayaquil" });
  const retired = makeVehicle(db, { plate: "ACE-3979", base: "Cuenca", status: "retired" });
  makeVehicle(db, { plate: "SIN-0001" });
  const post = (id: number, value_usd: string, valued_on: string) =>
    client.post(`/api/vehicles/${id}/valuations`, { value_usd, valued_on });
  await post(hilux.id, "49000", "2026-06-15");
  await post(hilux.id, "46500.50", "2026-12-04");
  await post(npr.id, "33500", "2026-12-04");
  await post(retired.id, "28000", "2026-12-04");

  const res = await client.get("/api/valuations");

  expect(res.status).toBe(200);
  expect(res.body.items.map((v: { plate: string; value_usd: string }) => [v.plate, v.value_usd])).toEqual([
    ["APN-4910", "46500.50"],
    ["GAG-8453", "33500.00"],
    ["ACE-3979", "28000.00"],
  ]);
  expect(res.body.totals).toEqual({
    by_base: [
      { base: "Cuenca", value_usd: "74500.50" },
      { base: "Guayaquil", value_usd: "33500.00" },
    ],
    value_usd: "108000.50",
  });
});
