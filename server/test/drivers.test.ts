import { eq } from "drizzle-orm";
import { describe, expect } from "vitest";
import { localToday } from "../src/clock.ts";
import { assignments } from "../src/db/schema.ts";
import { atEcuador, makeDriver, test, type TestResponse } from "./helpers.ts";

const DRIVER = {
  first_name: "Marco",
  last_name: "Pesántez",
  cedula: "0103456786",
  phone: "0991234567",
  license_type: "E",
  license_expires_on: "2029-05-31",
  base: "Cuenca",
};

function firstError(res: TestResponse) {
  expect(res.status).toBe(422);
  return res.body.detail[0];
}

function cedulas(res: TestResponse): string[] {
  return res.body.items.map((d: { cedula: string }) => d.cedula);
}

// Python: el fixture manager.
const asManager = { role: "fleet_manager" } as const;

// ---------------------------------------------------------------------------
// Los de test_drivers.py

test("create driver", async ({ client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/drivers", DRIVER);

  expect(res.status).toBe(201);
  expect(res.body.full_name).toBe("Marco Pesántez");
  expect(res.body.active).toBe(true);
});

test("rejects invalid cedula", async ({ client, login }) => {
  login(undefined, asManager);

  const error = firstError(await client.post("/api/drivers", { ...DRIVER, cedula: "0103456787" }));

  expect(error.loc).toEqual(["body", "cedula"]);
  expect(error.msg).toBe("Cédula inválida");
});

test("cedula must be unique", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);

  const res = await client.post("/api/drivers", { ...DRIVER, first_name: "Otro" });

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "Ya existe un conductor con la cédula 0103456786" });
});

test.for(["A", "B", "D", "e"])("only professional licenses c and e: %s", async (licenseType, { client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/drivers", { ...DRIVER, license_type: licenseType });

  expect(res.status).toBe(422);
});

test("update driver", async ({ client, login }) => {
  login(undefined, asManager);
  const driverId = (await client.post("/api/drivers", DRIVER)).body.id;

  const res = await client.patch(`/api/drivers/${driverId}`, { phone: "0987654321", license_expires_on: "2031-01-15" });

  expect(res.body.phone).toBe("0987654321");
  expect(res.body.license_expires_on).toBe("2031-01-15");
});

test("cannot take another drivers cedula", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);
  const otherId = (await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431" })).body.id;

  const res = await client.patch(`/api/drivers/${otherId}`, { cedula: "0103456786" });

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "Ya existe un conductor con la cédula 0103456786" });
});

test("list hides inactive drivers unless asked", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);
  await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431", active: false });

  const activeOnly = await client.get("/api/drivers");
  // En Python se mandaba include_inactive=True. En Node solo vale true o false
  // (plan §8.12), y es lo que manda el frontend.
  const everyone = await client.get("/api/drivers", { query: { include_inactive: "true" } });

  expect(cedulas(activeOnly)).toEqual(["0103456786"]);
  expect(everyone.body.items).toHaveLength(2);
});

test("search by name or cedula", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);
  await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431", first_name: "Andrés" });

  const byName = await client.get("/api/drivers", { query: { q: "andr" } });
  const byCedula = await client.get("/api/drivers", { query: { q: "01034" } });

  expect(byName.body.items.map((d: { first_name: string }) => d.first_name)).toEqual(["Andrés"]);
  expect(byCedula.body.items.map((d: { first_name: string }) => d.first_name)).toEqual(["Marco"]);
});

test("list is paginated", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);
  await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431", last_name: "Zúñiga" });

  const first = await client.get("/api/drivers", { query: { page_size: 1 } });
  const second = await client.get("/api/drivers", { query: { page_size: 1, page: 2 } });

  expect(first.body.total).toBe(2);
  expect(cedulas(first)).toEqual(["0103456786"]);
  expect(cedulas(second)).toEqual(["0908765431"]);
});

test("mechanic can see but not create drivers", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  expect((await client.get("/api/drivers")).status).toBe(200);
  expect((await client.post("/api/drivers", DRIVER)).status).toBe(403);
});

test("create driver returns the driver", async ({ client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/drivers", DRIVER);

  const { created_at: createdAt, ...body } = res.body;
  expect(createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  expect(body).toEqual({
    id: body.id,
    first_name: "Marco",
    last_name: "Pesántez",
    full_name: "Marco Pesántez",
    cedula: "0103456786",
    phone: "0991234567",
    license_type: "E",
    license_expires_on: "2029-05-31",
    base: "Cuenca",
    active: true,
  });
});

test("the cedula is trimmed", async ({ client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/drivers", { ...DRIVER, cedula: " 0103456786 " });

  expect(res.status).toBe(201);
  expect(res.body.cedula).toBe("0103456786");
});

test("the phone is optional", async ({ client, login }) => {
  login(undefined, asManager);
  const { phone: _, ...body } = DRIVER;

  const res = await client.post("/api/drivers", body);

  expect(res.body.phone).toBe("");
});

test.for([
  [{ first_name: "" }, ["body", "first_name"]],
  [{ last_name: "x".repeat(81) }, ["body", "last_name"]],
  [{ phone: "0".repeat(21) }, ["body", "phone"]],
  [{ license_expires_on: "31/05/2029" }, ["body", "license_expires_on"]],
  [{ base: "Quito" }, ["body", "base"]],
  [{ apodo: "Flaco" }, ["body", "apodo"]],
] as const)("create validates each field: %o", async ([changes, loc], { client, login }) => {
  login(undefined, asManager);

  const error = firstError(await client.post("/api/drivers", { ...DRIVER, ...changes }));

  expect(error.loc).toEqual(loc);
});

test("get a driver", async ({ client, login }) => {
  login(undefined, asManager);
  const created = (await client.post("/api/drivers", DRIVER)).body;

  const res = await client.get(`/api/drivers/${created.id}`);

  expect(res.status).toBe(200);
  expect(res.body).toEqual(created);
});

test.for([
  ["GET", "/api/drivers/999", undefined],
  ["PATCH", "/api/drivers/999", {}],
  ["GET", "/api/drivers/999/assignments", undefined],
] as const)("unknown driver is 404: %s %s", async ([method, path, json], { client, login }) => {
  login(undefined, asManager);

  const res = await client.request(method, path, { json });

  expect(res.status).toBe(404);
  expect(res.body).toEqual({ detail: "Conductor no encontrado" });
});

test("the driver id must be a number", async ({ client, login }) => {
  login(undefined, asManager);

  const error = firstError(await client.get("/api/drivers/abc"));

  expect(error.loc).toEqual(["path", "driver_id"]);
});

test("a driver keeps their own cedula", async ({ client, login }) => {
  login(undefined, asManager);
  const driverId = (await client.post("/api/drivers", DRIVER)).body.id;

  const res = await client.patch(`/api/drivers/${driverId}`, { cedula: "0103456786" });

  expect(res.status).toBe(200);
});

test("patch rejects an invalid cedula", async ({ client, login }) => {
  login(undefined, asManager);
  const driverId = (await client.post("/api/drivers", DRIVER)).body.id;

  const error = firstError(await client.patch(`/api/drivers/${driverId}`, { cedula: "123" }));

  expect(error.loc).toEqual(["body", "cedula"]);
  expect(error.msg).toBe("Cédula inválida");
});

test("an empty patch changes nothing", async ({ client, login }) => {
  login(undefined, asManager);
  const created = (await client.post("/api/drivers", DRIVER)).body;

  const res = await client.patch(`/api/drivers/${created.id}`, {});

  expect(res.status).toBe(200);
  expect(res.body).toEqual(created);
});

test("filter by base", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);
  await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431", base: "Guayaquil" });

  const res = await client.get("/api/drivers", { query: { base: "Guayaquil" } });

  expect(cedulas(res)).toEqual(["0908765431"]);
});

test.for([
  [{ page: 0 }, ["query", "page"]],
  [{ page_size: 101 }, ["query", "page_size"]],
  [{ base: "Quito" }, ["query", "base"]],
  [{ include_inactive: "maybe" }, ["query", "include_inactive"]],
] as const)("list validates the query: %o", async ([query, loc], { client, login }) => {
  login(undefined, asManager);

  const error = firstError(await client.get("/api/drivers", { query }));

  expect(error.loc).toEqual(loc);
});

test("a page past the end is empty", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);

  const res = await client.get("/api/drivers", { query: { page: 3 } });

  expect(res.body).toEqual({ items: [], total: 1, page: 3, page_size: 10 });
});

test("a mechanic cannot edit drivers", async ({ db, client, login }) => {
  const driver = makeDriver(db, { license_type: "E", license_expires_on: localToday() });
  login(undefined, { role: "mechanic" });

  const res = await client.patch(`/api/drivers/${driver.id}`, { phone: "099" });

  expect(res.status).toBe(403);
  expect(res.body).toEqual({ detail: "No tiene permiso para esta acción" });
});

// Plan §8.9. En Python era un xfail.
test.for(["first_name", "last_name", "cedula", "phone", "license_type", "license_expires_on", "base", "active"])(
  "null in a driver patch is rejected: %s",
  async (field, { client, login }) => {
    login(undefined, asManager);
    const driverId = (await client.post("/api/drivers", DRIVER)).body.id;

    const error = firstError(await client.patch(`/api/drivers/${driverId}`, { [field]: null }));

    expect(error.loc).toEqual(["body", field]);
    expect(error.msg).toBe(`${field} no puede ser nulo`);
  },
);

// Plan §8.12. En Python era un xfail.
test.for(["yes", "0"])("active only accepts true or false: %s", async (value, { client, login }) => {
  login(undefined, asManager);

  const error = firstError(await client.post("/api/drivers", { ...DRIVER, active: value }));

  expect(error.loc).toEqual(["body", "active"]);
  expect(error.msg).toBe("active debe ser true o false");
});

// Plan §8.14. En Python era un xfail.
test.for([
  ["pesantez", true],
  ["PESÁ", true],
  ["%", false],
] as const)("search ignores accents and wildcards: %s", async ([q, found], { client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);
  await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431", last_name: "Zúñiga" });

  const res = await client.get("/api/drivers", { query: { q } });

  expect(cedulas(res)).toEqual(found ? ["0103456786"] : []);
});

// Plan §8.23. En Python era un xfail.
test("deactivating a driver ends their assignment today", async ({ db, client, login, onDuty }) => {
  login(undefined, asManager);
  const { driver } = onDuty();

  const res = await client.patch(`/api/drivers/${driver.id}`, { active: false });

  expect(res.status).toBe(200);
  const [assignment] = db.select().from(assignments).where(eq(assignments.driver_id, driver.id)).all();
  expect(assignment?.ends_on).toBe(localToday());
});

// ---------------------------------------------------------------------------
// Nuevos

// Plan §8.12.
test.for(["True", "1", "yes"])(
  "include_inactive only accepts true or false: %s",
  async (value, { client, login }) => {
    login(undefined, asManager);

    const error = firstError(await client.get("/api/drivers", { query: { include_inactive: value } }));

    expect(error).toEqual({
      loc: ["query", "include_inactive"],
      msg: "include_inactive debe ser true o false",
      type: "value_error",
    });
  },
);

test("include_inactive=false shows only the active ones", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);
  await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431", active: false });

  const res = await client.get("/api/drivers", { query: { include_inactive: "false" } });

  expect(cedulas(res)).toEqual(["0103456786"]);
});

// Plan §8.14.
test.for(["PESÁ", "pesantez", "Pesántez"])("search finds Marco Pesántez as %s", async (q, { client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", DRIVER);

  const res = await client.get("/api/drivers", { query: { q } });

  expect(res.body.items.map((d: { full_name: string }) => d.full_name)).toEqual(["Marco Pesántez"]);
});

test("a license type in lowercase is refused in Spanish", async ({ client, login }) => {
  login(undefined, asManager);

  const error = firstError(await client.post("/api/drivers", { ...DRIVER, license_type: "e" }));

  // El 422 en español, con loc y msg exactos.
  expect(error).toEqual({ loc: ["body", "license_type"], msg: "license_type debe ser uno de: C, E", type: "value_error" });
});

test("a date that does not exist is refused", async ({ client, login }) => {
  login(undefined, asManager);

  const error = firstError(await client.post("/api/drivers", { ...DRIVER, license_expires_on: "2029-02-30" }));

  expect(error).toEqual({
    loc: ["body", "license_expires_on"],
    msg: "license_expires_on debe ser una fecha AAAA-MM-DD",
    type: "value_error",
  });
});

test("the list is ordered by last name then first name", async ({ client, login }) => {
  login(undefined, asManager);
  await client.post("/api/drivers", { ...DRIVER, cedula: "0103456786", first_name: "Rosa", last_name: "Quito" });
  await client.post("/api/drivers", { ...DRIVER, cedula: "0908765431", first_name: "Ana", last_name: "Quito" });
  await client.post("/api/drivers", { ...DRIVER, cedula: "0301122339", first_name: "Zoila", last_name: "Arias" });

  const res = await client.get("/api/drivers");

  expect(res.body.items.map((d: { full_name: string }) => d.full_name)).toEqual([
    "Zoila Arias",
    "Ana Quito",
    "Rosa Quito",
  ]);
});

test("deactivating a driver without an assignment works", async ({ db, client, login }) => {
  login(undefined, asManager);
  const driver = makeDriver(db);

  const res = await client.patch(`/api/drivers/${driver.id}`, { active: false });

  expect(res.status).toBe(200);
  expect(res.body.active).toBe(false);
});

describe("deactivating a driver closes their assignment (plan §8.23)", () => {
  test("with the date of Ecuador at 22:30", async ({ db, client, login, onDuty }) => {
    // 22:30 del 2 de diciembre en Ecuador; en UTC ya es el 3.
    atEcuador("2026-12-02T22:30");
    login(undefined, asManager);
    const { driver } = onDuty();

    await client.patch(`/api/drivers/${driver.id}`, { active: false });

    const [assignment] = db.select().from(assignments).where(eq(assignments.driver_id, driver.id)).all();
    expect(assignment?.ends_on).toBe("2026-12-02");
  });

  test("an assignment that starts after today ends the day it starts", async ({ db, client, login, onDuty }) => {
    atEcuador("2026-12-02T10:00");
    login(undefined, asManager);
    const { driver } = onDuty();
    db.update(assignments).set({ starts_on: "2026-12-10" }).where(eq(assignments.driver_id, driver.id)).run();

    await client.patch(`/api/drivers/${driver.id}`, { active: false });

    const [assignment] = db.select().from(assignments).where(eq(assignments.driver_id, driver.id)).all();
    expect(assignment?.ends_on).toBe("2026-12-10");
  });

  test("a rejected change does not close it", async ({ db, client, login, onDuty }) => {
    login(undefined, asManager);
    const { driver } = onDuty();
    makeDriver(db, { cedula: "0908765431" });

    const res = await client.patch(`/api/drivers/${driver.id}`, { active: false, cedula: "0908765431" });

    expect(res.status).toBe(409);
    const [assignment] = db.select().from(assignments).where(eq(assignments.driver_id, driver.id)).all();
    expect(assignment?.ends_on).toBeNull();
  });
});
