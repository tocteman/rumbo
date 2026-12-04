import { eq } from "drizzle-orm";
import { describe, expect } from "vitest";
import { localToday } from "../src/clock.ts";
import { assignments } from "../src/db/schema.ts";
import { atEcuador, atUtc, makeVehicle, test, type TestResponse } from "./helpers.ts";

const VEHICLE = {
  plate: "abc-1234",
  make: "Chevrolet",
  model: "NPR",
  year: 2019,
  type: "light_truck",
  base: "Cuenca",
  odometer_km: 182000,
};

function firstError(res: TestResponse) {
  expect(res.status).toBe(422);
  return res.body.detail[0];
}

function assertUtc(value: string): void {
  expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
}

function plates(res: TestResponse): string[] {
  return res.body.items.map((v: { plate: string }) => v.plate);
}

function thisYear(): number {
  return Number(localToday().slice(0, 4));
}

// ---------------------------------------------------------------------------
// Los de test_vehicles.py

test("create vehicle normalizes the plate", async ({ client, login }) => {
  login();
  const res = await client.post("/api/vehicles", VEHICLE);

  expect(res.status).toBe(201);
  expect(res.body.plate).toBe("ABC-1234");
  expect(res.body.status).toBe("active");
});

test.for(["AB-1234", "ABC1234", "ABC-12345", "123-ABCD"])(
  "rejects badly formatted plates: %s",
  async (plate, { client, login }) => {
    login();
    const res = await client.post("/api/vehicles", { ...VEHICLE, plate });

    expect(res.status).toBe(422);
  },
);

test("plate must be unique", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);

  const res = await client.post("/api/vehicles", { ...VEHICLE, plate: "ABC-1234" });

  expect(res.status).toBe(409);
});

test("VIN is optional, normalized, editable and can be cleared", async ({ client, login }) => {
  login();
  const first = await client.post("/api/vehicles", VEHICLE);
  const second = await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001", vin: null });
  expect(first.body.vin).toBeNull();
  expect(second.status).toBe(201);
  expect(second.body.vin).toBeNull();

  const id = first.body.id;
  const updated = await client.patch(`/api/vehicles/${id}`, { vin: "  chasis-123  " });
  expect(updated.status).toBe(200);
  expect(updated.body.vin).toBe("CHASIS-123");
  expect((await client.get(`/api/vehicles/${id}`)).body.vin).toBe("CHASIS-123");
  expect((await client.patch(`/api/vehicles/${id}`, { vin: "chasis-123" })).status).toBe(200);
  expect((await client.patch(`/api/vehicles/${id}`, { vin: null })).body.vin).toBeNull();
});

test("VIN must be unique when supplied on create or update", async ({ client, login }) => {
  login();
  const first = await client.post("/api/vehicles", { ...VEHICLE, vin: " chasis-123 " });
  const second = await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001" });
  expect(first.body.vin).toBe("CHASIS-123");

  const duplicate = await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1002", vin: "chasis-123" });
  expect(duplicate.status).toBe(409);
  expect(duplicate.body.detail).toContain("VIN o número de chasis");
  expect((await client.patch(`/api/vehicles/${second.body.id}`, { vin: "chasis-123" })).status).toBe(409);
  expect((await client.get(`/api/vehicles/${second.body.id}`)).body.vin).toBeNull();
});

test.for(["  ", "x".repeat(61)])("rejects an invalid VIN", async (vin, { client, login }) => {
  login();
  expect((await client.post("/api/vehicles", { ...VEHICLE, vin })).status).toBe(422);
});

test("plate cannot be changed", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const res = await client.patch(`/api/vehicles/${vehicleId}`, { plate: "XYZ-9999" });

  expect(res.status).toBe(422);
});

test("update vehicle", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const res = await client.patch(`/api/vehicles/${vehicleId}`, { status: "in_shop" });

  expect(res.status).toBe(200);
  expect(res.body.status).toBe("in_shop");
});

test("retired vehicles only show when filtering by that status", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001", status: "retired" });

  const byDefault = await client.get("/api/vehicles");
  const retired = await client.get("/api/vehicles", { query: { status: "retired" } });

  expect(plates(byDefault)).toEqual(["ABC-1234"]);
  expect(plates(retired)).toEqual(["GBA-1001"]);
});

test("filters combine", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001", base: "Guayaquil" });
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1002", base: "Guayaquil", type: "heavy_truck" });

  const res = await client.get("/api/vehicles", { query: { base: "Guayaquil", type: "light_truck" } });

  expect(plates(res)).toEqual(["GBA-1001"]);
});

test("search by plate make or model", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001", make: "Hino" });

  const byMake = await client.get("/api/vehicles", { query: { q: "hino" } });
  const byPlate = await client.get("/api/vehicles", { query: { q: "abc" } });

  expect(plates(byMake)).toEqual(["GBA-1001"]);
  expect(plates(byPlate)).toEqual(["ABC-1234"]);
});

test("pagination", async ({ client, login }) => {
  login();
  for (let n = 0; n < 25; n++) {
    await client.post("/api/vehicles", { ...VEHICLE, plate: `ABC-${1000 + n}` });
  }

  const first = await client.get("/api/vehicles");
  const last = await client.get("/api/vehicles", { query: { page: 3 } });

  expect(first.body.total).toBe(25);
  expect(first.body.items).toHaveLength(10);
  expect(last.body.items).toHaveLength(5);
  expect(last.body.items[0].plate).toBe("ABC-1020");
});

test("vehicles require a session", async ({ client }) => {
  expect((await client.get("/api/vehicles")).status).toBe(401);
});

test("create vehicle returns the vehicle", async ({ client, login }) => {
  login();
  const res = await client.post("/api/vehicles", VEHICLE);

  const { created_at: createdAt, ...body } = res.body;
  assertUtc(createdAt);
  expect(body).toEqual({
    id: body.id,
    plate: "ABC-1234",
    vin: null,
    make: "Chevrolet",
    model: "NPR",
    year: 2019,
    type: "light_truck",
    base: "Cuenca",
    odometer_km: 182000,
    status: "active",
  });
});

test("badly formatted plate message", async ({ client, login }) => {
  login();
  const error = firstError(await client.post("/api/vehicles", { ...VEHICLE, plate: "AB-1" }));

  // El 422 en español, con loc y msg exactos.
  expect(error).toEqual({ loc: ["body", "plate"], msg: "La placa debe tener el formato ABC-1234", type: "value_error" });
});

test("the plate is trimmed before checking", async ({ client, login }) => {
  login();
  const res = await client.post("/api/vehicles", { ...VEHICLE, plate: "  gba-1001 " });

  expect(res.status).toBe(201);
  expect(res.body.plate).toBe("GBA-1001");
});

test("duplicate plate message", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);

  const res = await client.post("/api/vehicles", { ...VEHICLE, plate: " abc-1234" });

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "Ya existe un vehículo con la placa ABC-1234" });
});

test.for([null, 2])("year out of range on create (offset %s)", async (offset, { client, login }) => {
  login();
  const year = offset === null ? 1989 : thisYear() + offset;

  const error = firstError(await client.post("/api/vehicles", { ...VEHICLE, year }));

  expect(error.loc).toEqual(["body", "year"]);
  expect(error.msg).toBe("Año fuera de rango");
});

test.for([null, 1])("year limits are inclusive (offset %s)", async (offset, { client, login }) => {
  login();
  const year = offset === null ? 1990 : thisYear() + offset;

  const res = await client.post("/api/vehicles", { ...VEHICLE, year });

  expect(res.status).toBe(201);
  expect(res.body.year).toBe(year);
});

test("year out of range on update", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const error = firstError(await client.patch(`/api/vehicles/${vehicleId}`, { year: 1989 }));

  expect(error.loc).toEqual(["body", "year"]);
  expect(error.msg).toBe("Año fuera de rango");
});

test.for([
  [{ make: "" }, ["body", "make"]],
  [{ model: "x".repeat(61) }, ["body", "model"]],
  [{ type: "car" }, ["body", "type"]],
  [{ base: "Quito" }, ["body", "base"]],
  [{ odometer_km: -1 }, ["body", "odometer_km"]],
  [{ status: "lost" }, ["body", "status"]],
  [{ color: "rojo" }, ["body", "color"]],
] as const)("create validates each field: %o", async ([changes, loc], { client, login }) => {
  login();
  const error = firstError(await client.post("/api/vehicles", { ...VEHICLE, ...changes }));

  expect(error.loc).toEqual(loc);
});

test("a missing field is reported", async ({ client, login }) => {
  login();
  const { make: _, ...body } = VEHICLE;

  const error = firstError(await client.post("/api/vehicles", body));

  expect(error).toEqual({ loc: ["body", "make"], msg: "Falta el campo make", type: "missing" });
});

test("get a vehicle", async ({ client, login }) => {
  login();
  const created = (await client.post("/api/vehicles", VEHICLE)).body;

  const res = await client.get(`/api/vehicles/${created.id}`);

  expect(res.status).toBe(200);
  expect(res.body).toEqual(created);
});

test.for([
  ["GET", "/api/vehicles/999", undefined],
  ["PATCH", "/api/vehicles/999", {}],
  ["GET", "/api/vehicles/999/odometer", undefined],
  ["POST", "/api/vehicles/999/odometer", { reading_km: 1 }],
  ["GET", "/api/vehicles/999/assignments", undefined],
] as const)("unknown vehicle is 404: %s %s", async ([method, path, json], { client, login }) => {
  login();
  const res = await client.request(method, path, { json });

  expect(res.status).toBe(404);
  expect(res.body).toEqual({ detail: "Vehículo no encontrado" });
});

test("the vehicle id must be a number", async ({ client, login }) => {
  login();
  const error = firstError(await client.get("/api/vehicles/abc"));

  expect(error.loc).toEqual(["path", "vehicle_id"]);
});

test("an empty patch changes nothing", async ({ client, login }) => {
  login();
  const created = (await client.post("/api/vehicles", VEHICLE)).body;

  const res = await client.patch(`/api/vehicles/${created.id}`, {});

  expect(res.status).toBe(200);
  expect(res.body).toEqual(created);
});

test("patch changes every editable field", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;
  const changes = {
    make: "Hino",
    model: "Dutro",
    year: 2022,
    type: "heavy_truck",
    base: "Guayaquil",
    status: "out_of_service",
  };

  const res = await client.patch(`/api/vehicles/${vehicleId}`, changes);

  expect(res.body).toMatchObject(changes);
});

test("odometer cannot be changed with patch", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const error = firstError(await client.patch(`/api/vehicles/${vehicleId}`, { odometer_km: 5 }));

  expect(error.loc).toEqual(["body", "odometer_km"]);
});

test("filter by another status", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001", status: "in_shop" });

  const res = await client.get("/api/vehicles", { query: { status: "in_shop" } });

  expect(plates(res)).toEqual(["GBA-1001"]);
});

test("list page shape", async ({ client, login }) => {
  login();
  const created = (await client.post("/api/vehicles", VEHICLE)).body;

  const res = await client.get("/api/vehicles", { query: { page_size: 5 } });

  expect(res.body).toEqual({ items: [created], total: 1, page: 1, page_size: 5 });
});

test("a page past the end is empty", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);

  const res = await client.get("/api/vehicles", { query: { page: 4 } });

  expect(res.body).toEqual({ items: [], total: 1, page: 4, page_size: 10 });
});

test.for([
  [{ page: 0 }, ["query", "page"]],
  [{ page_size: 0 }, ["query", "page_size"]],
  [{ page_size: 101 }, ["query", "page_size"]],
  [{ status: "x" }, ["query", "status"]],
  [{ base: "Quito" }, ["query", "base"]],
  [{ type: "car" }, ["query", "type"]],
] as const)("list validates the query: %o", async ([query, loc], { client, login }) => {
  login();
  const error = firstError(await client.get("/api/vehicles", { query }));

  expect(error.loc).toEqual(loc);
});

test("creating a vehicle records the initial reading", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const res = await client.get(`/api/vehicles/${vehicleId}/odometer`);

  expect(res.status).toBe(200);
  const [reading] = res.body;
  const { recorded_at: recordedAt, ...rest } = reading;
  assertUtc(recordedAt);
  expect(rest).toEqual({ id: reading.id, reading_km: 182000, source: "initial" });
});

test("a manual reading updates the odometer", async ({ client, login }) => {
  login();
  atUtc("2026-03-01T15:00:00Z");
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;
  atUtc("2026-03-01T16:00:00Z");

  const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 183500 });

  expect(res.status).toBe(201);
  expect(res.body).toEqual({ id: res.body.id, reading_km: 183500, recorded_at: "2026-03-01T16:00:00.000Z", source: "manual" });
  expect((await client.get(`/api/vehicles/${vehicleId}`)).body.odometer_km).toBe(183500);
  const history = (await client.get(`/api/vehicles/${vehicleId}/odometer`)).body;
  expect(history.map((r: { reading_km: number; source: string }) => [r.reading_km, r.source])).toEqual([
    [183500, "manual"],
    [182000, "initial"],
  ]);
});

test("a reading with its own time", async ({ client, login }) => {
  login();
  atUtc("2026-03-01T15:00:00Z");
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, {
    reading_km: 183000,
    recorded_at: "2026-03-01T12:00:00-05:00",
  });

  expect(res.status).toBe(201);
  // En Python la respuesta repetía la zona que llegó; en Node sale en Z, como el GET.
  expect(res.body.recorded_at).toBe("2026-03-01T17:00:00.000Z");
  const [latest] = (await client.get(`/api/vehicles/${vehicleId}/odometer`)).body;
  expect(latest.reading_km).toBe(183000);
  expect(latest.recorded_at).toBe("2026-03-01T17:00:00.000Z");
});

// Plan §8.7. En Python era un xfail.
test("a reading without a time zone is refused", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const error = firstError(
    await client.post(`/api/vehicles/${vehicleId}/odometer`, {
      reading_km: 183000,
      recorded_at: "2026-03-01T12:00:00",
    }),
  );

  expect(error.loc).toEqual(["body", "recorded_at"]);
  expect(error.msg).toBe("La fecha y hora debe incluir la zona horaria, por ejemplo -05:00");
});

test("the same reading again is accepted", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 182000 });

  expect(res.status).toBe(201);
});

test("a reading below the previous one is rejected", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 181999 });

  expect(res.status).toBe(422);
  expect(res.body).toEqual({ detail: "La lectura no puede ser menor que la anterior (182000 km)" });
  expect((await client.get(`/api/vehicles/${vehicleId}`)).body.odometer_km).toBe(182000);
});

test("a reading more than 20000 km above the odometer is rejected", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const typo = await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 1_820_000 });
  const edge = await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 202_000 });

  expect(typo.status).toBe(422);
  expect(typo.body).toEqual({ detail: "El kilometraje no puede superar en más de 20000 km al actual (182000 km)" });
  expect(edge.status).toBe(201);
});

test("extra fields in a reading are ignored", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 183000, notes: "x" });

  expect(res.status).toBe(201);
});

test("a negative reading is rejected", async ({ client, login }) => {
  login();
  const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

  const error = firstError(await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: -1 }));

  expect(error.loc).toEqual(["body", "reading_km"]);
});

test("a mechanic sees but cannot record readings", async ({ db, client, login }) => {
  const vehicle = makeVehicle(db, { odometer_km: 182000 });
  login(undefined, { role: "mechanic" });

  const listed = await client.get(`/api/vehicles/${vehicle.id}/odometer`);
  const recorded = await client.post(`/api/vehicles/${vehicle.id}/odometer`, { reading_km: 190000 });

  expect(listed.status).toBe(200);
  expect(recorded.status).toBe(403);
  expect(recorded.body).toEqual({ detail: "No tiene permiso para esta acción" });
});

// Plan §8.2. En Python era un xfail.
test("a mechanic cannot edit vehicles", async ({ db, client, login }) => {
  const vehicle = makeVehicle(db);
  login(undefined, { role: "mechanic" });

  const res = await client.patch(`/api/vehicles/${vehicle.id}`, { status: "in_shop" });

  expect(res.status).toBe(403);
  expect(res.body).toEqual({ detail: "No tiene permiso para esta acción" });
});

// Plan §8.9. En Python era un xfail.
test.for(["make", "model", "year", "type", "base", "status"])(
  "null in a vehicle patch is rejected: %s",
  async (field, { client, login }) => {
    login();
    const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

    const error = firstError(await client.patch(`/api/vehicles/${vehicleId}`, { [field]: null }));

    expect(error.loc).toEqual(["body", field]);
    expect(error.msg).toBe(`${field} no puede ser nulo`);
  },
);

// Plan §8.14. En Python era un xfail.
test.for([
  ["furgon", true],
  ["FURGÓ", true],
  ["%", false],
] as const)("search ignores accents and wildcards: %s", async ([q, found], { client, login }) => {
  login();
  await client.post("/api/vehicles", { ...VEHICLE, model: "Furgón" });
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001" });

  const res = await client.get("/api/vehicles", { query: { q } });

  expect(plates(res)).toEqual(found ? ["ABC-1234"] : []);
});

// Plan §8.16. En Python era un xfail.
test("a reading cannot be below the latest one", async ({ client, login }) => {
  login();
  atUtc("2026-03-01T15:00:00Z");
  const vehicleId = (await client.post("/api/vehicles", { ...VEHICLE, odometer_km: 1000 })).body.id;
  atUtc("2026-03-01T16:00:00Z");
  await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 5000 });
  atUtc("2026-03-01T17:00:00Z");

  const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 2500 });

  expect(res.status).toBe(422);
  expect(res.body).toEqual({ detail: "La lectura no puede ser menor que la anterior (5000 km)" });
  expect((await client.get(`/api/vehicles/${vehicleId}`)).body.odometer_km).toBe(5000);
});

// Plan §8.16. En Python era un xfail.
test("a backdated reading is kept but does not change the odometer", async ({ client, login }) => {
  login();
  atUtc("2026-03-01T15:00:00Z");
  const vehicleId = (await client.post("/api/vehicles", { ...VEHICLE, odometer_km: 1000 })).body.id;
  atUtc("2026-03-01T17:00:00Z");
  await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 5000 });

  const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, {
    reading_km: 3000,
    recorded_at: "2026-03-01T16:00:00Z",
  });

  expect(res.status).toBe(201);
  const history = (await client.get(`/api/vehicles/${vehicleId}/odometer`)).body;
  expect(history.map((r: { reading_km: number }) => r.reading_km)).toEqual([5000, 3000, 1000]);
  expect((await client.get(`/api/vehicles/${vehicleId}`)).body.odometer_km).toBe(5000);
});

// Plan §8.23. En Python era un xfail.
test("retiring a vehicle ends its assignment today", async ({ db, client, login, onDuty }) => {
  login();
  const { vehicle } = onDuty();

  const res = await client.patch(`/api/vehicles/${vehicle.id}`, { status: "retired" });

  expect(res.status).toBe(200);
  const [assignment] = db.select().from(assignments).where(eq(assignments.vehicle_id, vehicle.id)).all();
  expect(assignment?.ends_on).toBe(localToday());
});

// ---------------------------------------------------------------------------
// Nuevos

describe("the odometer compares with the latest reading up to its time (plan §8.16)", () => {
  test("a backdated reading below the reading before it is rejected", async ({ client, login }) => {
    login();
    atUtc("2026-03-01T15:00:00Z");
    const vehicleId = (await client.post("/api/vehicles", { ...VEHICLE, odometer_km: 1000 })).body.id;
    atUtc("2026-03-01T17:00:00Z");
    await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 5000 });

    const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, {
      reading_km: 900,
      recorded_at: "2026-03-01T16:00:00Z",
    });

    expect(res.status).toBe(422);
    expect(res.body).toEqual({ detail: "La lectura no puede ser menor que la anterior (1000 km)" });
  });

  test("a reading later than every other one changes the odometer", async ({ client, login }) => {
    login();
    atUtc("2026-03-01T15:00:00Z");
    const vehicleId = (await client.post("/api/vehicles", { ...VEHICLE, odometer_km: 1000 })).body.id;

    const res = await client.post(`/api/vehicles/${vehicleId}/odometer`, {
      reading_km: 1500,
      recorded_at: "2026-03-02T10:00:00-05:00",
    });

    expect(res.status).toBe(201);
    expect((await client.get(`/api/vehicles/${vehicleId}`)).body.odometer_km).toBe(1500);
  });

  test("a rejected reading is not stored", async ({ client, login }) => {
    login();
    const vehicleId = (await client.post("/api/vehicles", VEHICLE)).body.id;

    await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 1 });

    expect((await client.get(`/api/vehicles/${vehicleId}/odometer`)).body).toHaveLength(1);
  });
});

test.for(["camión", "CAMIÓN", "camion"])("search finds Camión 4x2 as %s", async (q, { client, login }) => {
  login();
  await client.post("/api/vehicles", { ...VEHICLE, model: "Camión 4x2" });
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001" });

  const res = await client.get("/api/vehicles", { query: { q } });

  expect(plates(res)).toEqual(["ABC-1234"]);
});

test.for(["%", "_", "  "])("the search %o does not match everything by itself", async (q, { client, login }) => {
  login();
  await client.post("/api/vehicles", VEHICLE);
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001" });

  const res = await client.get("/api/vehicles", { query: { q } });

  // Solo espacios no filtra; % y _ se buscan como texto.
  expect(plates(res)).toEqual(q.trim() === "" ? ["ABC-1234", "GBA-1001"] : []);
});

test("a % in the search matches a % in the text", async ({ client, login }) => {
  login();
  await client.post("/api/vehicles", { ...VEHICLE, model: "Serie 50% GH" });
  await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001", model: "Serie 500 GH" });

  const res = await client.get("/api/vehicles", { query: { q: "50%" } });

  expect(plates(res)).toEqual(["ABC-1234"]);
});

describe("at 20:00 of new year's eve in Ecuador, already 2027 in UTC", () => {
  // El tope es el año de Ecuador más uno: 2027, no 2028.
  test("2027 is accepted and 2028 is out of range", async ({ client, login }) => {
    // La hora va antes de la sesión: si no, la sesión ya habría vencido.
    atEcuador("2026-12-31T20:00");
    login();

    const accepted = await client.post("/api/vehicles", { ...VEHICLE, year: 2027 });
    const refused = await client.post("/api/vehicles", { ...VEHICLE, plate: "GBA-1001", year: 2028 });

    expect(accepted.status).toBe(201);
    expect(refused.body.detail).toEqual([{ loc: ["body", "year"], msg: "Año fuera de rango", type: "value_error" }]);
  });
});

test("year and readings accept integers written as text", async ({ client, login }) => {
  login();
  const res = await client.post("/api/vehicles", { ...VEHICLE, year: "2020", odometer_km: "1000" });

  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ year: 2020, odometer_km: 1000 });
  const reading = await client.post(`/api/vehicles/${res.body.id}/odometer`, { reading_km: "7000" });
  expect(reading.status).toBe(201);
  expect(reading.body.reading_km).toBe(7000);
});

test.for([2020.5, true, "2020.5", "dos mil"])("the year %o is not an integer", async (year, { client, login }) => {
  login();
  const error = firstError(await client.post("/api/vehicles", { ...VEHICLE, year }));

  expect(error).toEqual({ loc: ["body", "year"], msg: "year debe ser un número entero", type: "value_error" });
});

test("readings come newest first", async ({ client, login }) => {
  login();
  atUtc("2026-03-01T15:00:00Z");
  const vehicleId = (await client.post("/api/vehicles", { ...VEHICLE, odometer_km: 1000 })).body.id;
  await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 1200, recorded_at: "2026-03-01T20:00:00Z" });
  await client.post(`/api/vehicles/${vehicleId}/odometer`, { reading_km: 1100, recorded_at: "2026-03-01T18:00:00Z" });

  const history = (await client.get(`/api/vehicles/${vehicleId}/odometer`)).body;

  expect(history.map((r: { reading_km: number }) => r.reading_km)).toEqual([1200, 1100, 1000]);
});

test("a vehicle can be created retired", async ({ client, login }) => {
  login();
  const res = await client.post("/api/vehicles", { ...VEHICLE, status: "retired" });

  expect(res.status).toBe(201);
  expect(res.body.status).toBe("retired");
});

describe("retiring a vehicle closes its assignment (plan §8.23)", () => {
  test("with the date of Ecuador at 22:30", async ({ db, client, login, onDuty }) => {
    // 22:30 del 2 de diciembre en Ecuador; en UTC ya es el 3.
    atEcuador("2026-12-02T22:30");
    login();
    const { vehicle } = onDuty();

    await client.patch(`/api/vehicles/${vehicle.id}`, { status: "retired" });

    const [assignment] = db.select().from(assignments).where(eq(assignments.vehicle_id, vehicle.id)).all();
    expect(assignment?.ends_on).toBe("2026-12-02");
  });

  test("an assignment that starts after today ends the day it starts", async ({ db, client, login, onDuty }) => {
    atEcuador("2026-12-02T10:00");
    login();
    const { vehicle } = onDuty();
    db.update(assignments).set({ starts_on: "2026-12-10" }).where(eq(assignments.vehicle_id, vehicle.id)).run();

    await client.patch(`/api/vehicles/${vehicle.id}`, { status: "retired" });

    const [assignment] = db.select().from(assignments).where(eq(assignments.vehicle_id, vehicle.id)).all();
    expect(assignment?.ends_on).toBe("2026-12-10");
  });

  test("another status keeps the driver", async ({ db, client, login, onDuty }) => {
    login();
    const { vehicle } = onDuty();

    await client.patch(`/api/vehicles/${vehicle.id}`, { status: "in_shop" });

    const [assignment] = db.select().from(assignments).where(eq(assignments.vehicle_id, vehicle.id)).all();
    expect(assignment?.ends_on).toBeNull();
  });
});
