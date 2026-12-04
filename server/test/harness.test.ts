import { Hono } from "hono";
import { describe, expect } from "vitest";
import { SESSION_COOKIE, verifyPassword } from "../src/auth.ts";
import { localToday, utcNow } from "../src/clock.ts";
import { assignments, users } from "../src/db/schema.ts";
import {
  atEcuador,
  atUtc,
  DEVICE_HEADERS,
  makeClient,
  makeDriver,
  makeVehicle,
  PASSWORD,
  readEvents,
  TEST_CONFIG,
  test,
} from "./helpers.ts";

for (const turn of ["first", "second"]) {
  test(`each test has its own database (${turn})`, ({ db }) => {
    db.insert(users).values({ name: "Ana Torres", email: "ana@rumbo.ec", password_hash: "x" }).run();
    expect(db.select().from(users).all()).toHaveLength(1);
  });
}

test("the template has the tables and the migrations table", ({ db }) => {
  const tables = db.$client
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);
  expect(tables).toEqual([
    "__drizzle_migrations",
    "assignments",
    "attachments",
    "drivers",
    "maintenance_plans",
    "maintenance_records",
    "ocr_extractions",
    "odometer_readings",
    "sessions",
    "suppliers",
    "trip_events",
    "trip_positions",
    "trips",
    "users",
    "vehicles",
    "work_order_lines",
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

describe("the cookie jar", () => {
  // Una ruta de juguete que devuelve la cabecera Cookie y otra que borra una cookie.
  test.override("app", () => {
    const toy = new Hono();
    toy.get("/echo", (c) => c.json({ cookie: c.req.header("Cookie") ?? null }));
    toy.get("/forget", (c) => {
      c.header("Set-Cookie", "rumbo_session=; Max-Age=0; Path=/");
      return c.body(null, 204);
    });
    return toy;
  });

  test("login leaves a session cookie that the next request sends", async ({ client, login }) => {
    login();
    const token = client.cookies.get(SESSION_COOKIE);
    expect(token).toMatch(/^[\w-]{43}$/);
    const res = await client.get("/echo");
    expect(res.body).toEqual({ cookie: `${SESSION_COOKIE}=${token}` });
  });

  test("a response with Max-Age=0 removes the cookie", async ({ client, login }) => {
    login();
    await client.get("/forget");
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
    expect((await client.get("/echo")).body).toEqual({ cookie: null });
  });

  test("another client has its own jar", async ({ client, newClient, login }) => {
    login();
    expect(client.cookies.size).toBe(1);
    expect(newClient().cookies.size).toBe(0);
  });
});

test("the client reads the body and skips empty query values", async ({ app }) => {
  const client = makeClient(app);
  const res = await client.get("/api/health", { query: { a: undefined, b: null, c: "", d: false } });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: "ok" });
  expect(res.text).toBe('{"status":"ok"}');
});

test("atEcuador freezes the clock on Ecuador time", () => {
  atEcuador("2026-02-28T21:30");
  expect(localToday()).toBe("2026-02-28");
  expect(utcNow().toISOString()).toBe("2026-03-01T02:30:00.000Z");
});

test("the next test sees the real clock again", () => {
  // performance no pasa por Date: da la hora real aunque Date esté congelado.
  expect(Math.abs(utcNow().getTime() - (performance.timeOrigin + performance.now()))).toBeLessThan(5_000);
});

test("atUtc freezes the clock on a UTC instant and asks for the zone", () => {
  atUtc("2026-03-01T15:00:00Z");
  expect(utcNow().toISOString()).toBe("2026-03-01T15:00:00.000Z");
  expect(() => atUtc("2026-03-01T15:00:00")).toThrow(RangeError);
});

test("makeUser uses the precomputed hash of PASSWORD", async ({ makeUser }) => {
  const user = makeUser();
  expect(user).toMatchObject({ name: "Ana Torres", email: "ana@rumbo.ec", role: "fleet_manager", active: true });
  expect(await verifyPassword(user.password_hash, PASSWORD)).toBe(true);
});

test("makeUser does not lowercase the email, like conftest.py", ({ makeUser }) => {
  expect(makeUser("Ana@Rumbo.ec").email).toBe("Ana@Rumbo.ec");
});

test("onDuty assigns a truck and its driver since 30 days ago", ({ db, onDuty }) => {
  atEcuador("2026-02-28T21:30");
  const { vehicle, driver } = onDuty({ plate: "XYZ-987", base: "Guayaquil" });
  expect(vehicle).toMatchObject({ plate: "XYZ-987", make: "Hino", odometer_km: 120_000, base: "Guayaquil" });
  expect(driver).toMatchObject({ first_name: "Marco", license_type: "E", base: "Guayaquil" });
  expect(db.select().from(assignments).all()).toEqual([
    expect.objectContaining({ vehicle_id: vehicle.id, driver_id: driver.id, starts_on: "2026-01-29", ends_on: null }),
  ]);
});

test("makeVehicle and makeDriver take their defaults and changes", ({ db }) => {
  expect(makeVehicle(db, { plate: "AAA-111" })).toMatchObject({ plate: "AAA-111", make: "Chevrolet", year: 2020 });
  expect(makeDriver(db, { cedula: "0102030405" })).toMatchObject({ cedula: "0102030405", license_type: "C" });
});

test("readEvents reads blocks of an event stream and stops", async () => {
  const toy = new Hono();
  toy.get("/stream", () => new Response("retry: 3000\n\nevent: a\ndata: 1\n\nevent: b\ndata: 2\n\n"));
  const res = await makeClient(toy).raw("GET", "/stream");
  expect(await readEvents(res, 2)).toEqual(["retry: 3000", "event: a\ndata: 1"]);
});

test("DEVICE_HEADERS carries the device key of the test config", () => {
  expect(DEVICE_HEADERS).toEqual({ "X-Device-Key": TEST_CONFIG.deviceKey });
});
