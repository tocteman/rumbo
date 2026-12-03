import { expect, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { SimulationControl } from "../src/services/simulation.ts";
import { atUtc, DEVICE_HEADERS, makeClient, test } from "./helpers.ts";

// test_the_simulator_asks_for_the_speed y test_the_simulator_keeps_its_speed_if_the_api_refuses
// prueban el simulador: están en simulator.test.ts.

const NOW = new Date("2026-12-04T15:00:00Z");
const MINUTE_MS = 60 * 1000;
const NOBODY = { speed: null, until: null, set_by: null };

function minutesAfter(minutes: number): Date {
  return new Date(NOW.getTime() + minutes * MINUTE_MS);
}

// El control vive en memoria de cada app: createApp crea uno nuevo, así que cada
// test arranca sin aceleración (en Python lo hacía un fixture autouse).

test("a boost lasts one hour", () => {
  const control = new SimulationControl();
  control.set(30, "Gabriela Peña", NOW);

  expect(control.current(minutesAfter(59))?.speed).toBe(30);
  expect(control.current(minutesAfter(60))).toBeNull();
});

test("asking again extends the hour", () => {
  const control = new SimulationControl();
  control.set(30, "Gabriela Peña", NOW);
  control.set(60, "Gabriela Peña", minutesAfter(50));

  const boost = control.current(minutesAfter(90));
  expect(boost?.speed).toBe(60);
  expect(boost?.until.getTime()).toBe(minutesAfter(110).getTime());
});

test("normal speed removes the boost", () => {
  const control = new SimulationControl();
  control.set(30, "Gabriela Peña", NOW);

  expect(control.set(1, "Gabriela Peña", NOW)).toBeNull();
  expect(control.current(NOW)).toBeNull();
});

test("only the offered speeds", () => {
  expect(() => new SimulationControl().set(1000, "Gabriela Peña", NOW)).toThrow(RangeError);
});

test("an admin speeds it up and the simulator is told", async ({ client, login }) => {
  login(undefined, { role: "admin", name: "Gabriela Peña" });

  const res = await client.put("/api/live/simulation", { speed: 30 });

  expect(res.status).toBe(200);
  expect(res.body.speed).toBe(30);
  expect(res.body.set_by).toBe("Gabriela Peña");
  expect((await client.get("/api/live/simulation")).body.speed).toBe(30);
  expect((await client.get("/api/telemetry/simulation", { headers: DEVICE_HEADERS })).body).toEqual({ speed: 30 });
});

test("without a boost the simulator keeps its own speed", async ({ client }) => {
  expect((await client.get("/api/telemetry/simulation", { headers: DEVICE_HEADERS })).body).toEqual({ speed: null });
});

test.for(["fleet_manager", "mechanic"] as const)("only admins see or change the speed: %s", async (role, { client, login }) => {
  login(undefined, { role });

  expect((await client.get("/api/live/simulation")).status).toBe(403);
  expect((await client.put("/api/live/simulation", { speed: 30 })).status).toBe(403);
});

test("a speed not offered is refused", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  expect((await client.put("/api/live/simulation", { speed: 1000 })).status).toBe(422);
});

// ---------------------------------------------------------------------------
// Los de la fase 0

test("a speed not offered says which", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.put("/api/live/simulation", { speed: 1000 });

  // Un texto, no una lista: el 422 sale del control, no de la validación.
  expect([res.status, res.body]).toEqual([422, { detail: "Velocidad no permitida: 1000" }]);
  expect(() => new SimulationControl().set(7, "Gabriela Peña", NOW)).toThrow("Velocidad no permitida: 7");
});

test.for([10.5, "rápido", null])("a speed that is not a whole number is refused: %s", async (speed, { client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.put("/api/live/simulation", { speed });

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(["body", "speed"]);
});

test("a missing speed is refused", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.put("/api/live/simulation", {});

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toMatchObject({ loc: ["body", "speed"], msg: "Falta el campo speed" });
});

test("a speed as text and extra fields are accepted", async ({ client, login }) => {
  login(undefined, { role: "admin", name: "Gabriela Peña" });

  const res = await client.put("/api/live/simulation", { speed: "30", note: "demo" });

  expect(res.status).toBe(200);
  expect(res.body.speed).toBe(30);
});

test("without a boost everything is empty", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  expect((await client.get("/api/live/simulation")).body).toEqual(NOBODY);
});

test("a boost lasts one hour through the api", async ({ client, login }) => {
  atUtc("2026-12-04T15:00:00Z");
  login(undefined, { role: "admin", name: "Gabriela Peña" });

  const body = (await client.put("/api/live/simulation", { speed: 60 })).body;

  expect(body).toEqual({ speed: 60, until: "2026-12-04T16:00:00.000Z", set_by: "Gabriela Peña" });
  atUtc("2026-12-04T16:00:00Z");
  expect((await client.get("/api/live/simulation")).body).toEqual(NOBODY);
  expect((await client.get("/api/telemetry/simulation", { headers: DEVICE_HEADERS })).body).toEqual({ speed: null });
});

test("normal speed through the api removes the boost", async ({ client, login }) => {
  login(undefined, { role: "admin" });
  await client.put("/api/live/simulation", { speed: 30 });

  const res = await client.put("/api/live/simulation", { speed: 1 });

  expect(res.body).toEqual(NOBODY);
  expect((await client.get("/api/telemetry/simulation", { headers: DEVICE_HEADERS })).body).toEqual({ speed: null });
});

test("changing the speed is published to the live view", async ({ client, login, broadcaster }) => {
  const publish = vi.spyOn(broadcaster, "publish");
  login(undefined, { role: "admin" });

  await client.put("/api/live/simulation", { speed: 30 });
  await client.put("/api/live/simulation", { speed: 1 });
  await client.put("/api/live/simulation", { speed: 1000 });

  expect(publish.mock.calls.map(([name]) => name)).toEqual(["simulation", "simulation"]);
});

test("the speed control needs a session", async ({ client }) => {
  for (const method of ["GET", "PUT"]) {
    const res = await client.request(method, "/api/live/simulation", method === "PUT" ? { json: { speed: 30 } } : {});
    expect([res.status, res.body]).toEqual([401, { detail: "Sesión no válida o expirada" }]);
  }
});

test("a non admin is refused before the body", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.put("/api/live/simulation", {});

  expect([res.status, res.body]).toEqual([403, { detail: "No tiene permiso para esta acción" }]);
});

// Nuevo en Node: cada app tiene su propio control; dos apps no comparten el boost.
test("two apps do not share the boost", async ({ client, login, db, config }) => {
  login(undefined, { role: "admin" });
  await client.put("/api/live/simulation", { speed: 30 });

  const other = makeClient(createApp(db, { config }));

  expect((await other.get("/api/telemetry/simulation", { headers: DEVICE_HEADERS })).body).toEqual({ speed: null });
});
