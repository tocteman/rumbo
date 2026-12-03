import { describe, expect } from "vitest";
import { assign as assignDriver, assignmentOn, endAssignment } from "../src/services/assignments.ts";
import { atEcuador, atUtc, makeDriver, makeVehicle, test, type Client, type Driver, type Vehicle } from "./helpers.ts";

// Python: el fixture manager.
const asManager = { role: "fleet_manager" } as const;

function assign(client: Client, driver: Driver, vehicle: Vehicle, startsOn = "2026-08-01") {
  return client.post("/api/assignments", { driver_id: driver.id, vehicle_id: vehicle.id, starts_on: startsOn });
}

type Row = { id: number; driver_id: number; plate: string; starts_on: string; ends_on: string | null };

// ---------------------------------------------------------------------------
// Los de test_assignments.py

test("assign a driver", async ({ db, client, login }) => {
  login(undefined, asManager);
  const [driver, vehicle] = [makeDriver(db), makeVehicle(db)];

  const res = await assign(client, driver, vehicle);

  expect(res.status).toBe(201);
  expect(res.body.driver_name).toBe("Marco Pesántez");
  expect(res.body.plate).toBe("ABC-1234");
  expect(res.body.ends_on).toBeNull();
});

test("new driver closes the previous assignment", async ({ db, client, login }) => {
  login(undefined, asManager);
  const vehicle = makeVehicle(db);
  const first = makeDriver(db, { cedula: "0103456786" });
  const second = makeDriver(db, { cedula: "0908765431" });
  await assign(client, first, vehicle, "2026-08-01");

  await assign(client, second, vehicle, "2026-08-15");

  const history: Row[] = (await client.get(`/api/vehicles/${vehicle.id}/assignments`)).body;
  expect(history.map((a) => [a.driver_id, a.ends_on])).toEqual([
    [second.id, null],
    [first.id, "2026-08-15"],
  ]);
});

test("driver cannot have two vehicles", async ({ db, client, login }) => {
  login(undefined, asManager);
  const driver = makeDriver(db);
  await assign(client, driver, makeVehicle(db, { plate: "ABC-1234" }));

  const res = await assign(client, driver, makeVehicle(db, { plate: "ABC-5678" }));

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "El conductor ya está asignado al vehículo ABC-1234" });
});

test("heavy truck requires license e", async ({ db, client, login }) => {
  login(undefined, asManager);
  const truck = makeVehicle(db, { type: "heavy_truck" });

  const withC = await assign(client, makeDriver(db, { cedula: "0103456786", license_type: "C" }), truck);
  const withE = await assign(client, makeDriver(db, { cedula: "0908765431", license_type: "E" }), truck);

  expect(withC.status).toBe(409);
  expect(withC.body.detail).toBe("Un camión pesado requiere licencia tipo E");
  expect(withE.status).toBe(201);
});

test("inactive driver cannot be assigned", async ({ db, client, login }) => {
  login(undefined, asManager);

  const res = await assign(client, makeDriver(db, { active: false }), makeVehicle(db));

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "El conductor está inactivo" });
});

test("retired vehicle cannot be assigned", async ({ db, client, login }) => {
  login(undefined, asManager);

  const res = await assign(client, makeDriver(db), makeVehicle(db, { status: "retired" }));

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "El vehículo está dado de baja" });
});

test("cannot start before the current assignment", async ({ db, client, login }) => {
  login(undefined, asManager);
  const vehicle = makeVehicle(db);
  await assign(client, makeDriver(db, { cedula: "0103456786" }), vehicle, "2026-08-10");

  const res = await assign(client, makeDriver(db, { cedula: "0908765431" }), vehicle, "2026-08-01");

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "La fecha es anterior a la asignación vigente del vehículo" });
});

test("end an assignment", async ({ db, client, login }) => {
  login(undefined, asManager);
  const [driver, vehicle] = [makeDriver(db), makeVehicle(db)];
  const assignmentId = (await assign(client, driver, vehicle, "2026-08-01")).body.id;

  const res = await client.post(`/api/assignments/${assignmentId}/end`, { ends_on: "2026-08-20" });

  expect(res.body.ends_on).toBe("2026-08-20");
  // Ya libre: se le puede asignar otro vehículo.
  expect((await assign(client, driver, makeVehicle(db, { plate: "ABC-5678" }), "2026-08-21")).status).toBe(201);
});

test("driver history", async ({ db, client, login }) => {
  login(undefined, asManager);
  const driver = makeDriver(db);
  const firstId = (await assign(client, driver, makeVehicle(db, { plate: "ABC-1234" }), "2026-08-01")).body.id;
  await client.post(`/api/assignments/${firstId}/end`, { ends_on: "2026-08-05" });
  await assign(client, driver, makeVehicle(db, { plate: "ABC-5678" }), "2026-08-06");

  const history: Row[] = (await client.get(`/api/drivers/${driver.id}/assignments`)).body;

  expect(history.map((a) => a.plate)).toEqual(["ABC-5678", "ABC-1234"]);
});

test("mechanic cannot assign", async ({ db, client, login }) => {
  login(undefined, { role: "mechanic" });

  expect((await assign(client, makeDriver(db), makeVehicle(db))).status).toBe(403);
});

test("on a handover day the new driver is the one assigned", ({ db }) => {
  const vehicle = makeVehicle(db);
  const first = makeDriver(db, { cedula: "0103456786" });
  const second = makeDriver(db, { cedula: "0908765431" });
  db.transaction((tx) => assignDriver(tx, first, vehicle, "2026-10-01"));
  db.transaction((tx) => assignDriver(tx, second, vehicle, "2026-10-09"));

  expect(assignmentOn(db, vehicle.id, "2026-10-09")?.driver_id).toBe(second.id);
  expect(assignmentOn(db, vehicle.id, "2026-10-08")?.driver_id).toBe(first.id);
});

test("the assignment shape", async ({ db, client, login }) => {
  login(undefined, asManager);
  const [driver, vehicle] = [makeDriver(db), makeVehicle(db)];

  const res = await assign(client, driver, vehicle);

  expect(res.body).toEqual({
    id: res.body.id,
    driver_id: driver.id,
    driver_name: "Marco Pesántez",
    vehicle_id: vehicle.id,
    plate: "ABC-1234",
    starts_on: "2026-08-01",
    ends_on: null,
  });
});

test("the driver is looked up before the vehicle", async ({ client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/assignments", { driver_id: 998, vehicle_id: 999 });

  expect(res.status).toBe(404);
  expect(res.body).toEqual({ detail: "Conductor no encontrado" });
});

test("unknown vehicle on assign", async ({ db, client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/assignments", { driver_id: makeDriver(db).id, vehicle_id: 999 });

  expect(res.status).toBe(404);
  expect(res.body).toEqual({ detail: "Vehículo no encontrado" });
});

test("the driver is already assigned to this vehicle", async ({ db, client, login }) => {
  login(undefined, asManager);
  const [driver, vehicle] = [makeDriver(db), makeVehicle(db)];
  await assign(client, driver, vehicle, "2026-08-01");

  const res = await assign(client, driver, vehicle, "2026-08-10");

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "El conductor ya está asignado a este vehículo" });
});

test("a handover on the same start day is allowed", async ({ db, client, login }) => {
  login(undefined, asManager);
  const vehicle = makeVehicle(db);
  const first = (await assign(client, makeDriver(db, { cedula: "0103456786" }), vehicle, "2026-08-01")).body;

  const res = await assign(client, makeDriver(db, { cedula: "0908765431" }), vehicle, "2026-08-01");

  expect(res.status).toBe(201);
  const history: Row[] = (await client.get(`/api/vehicles/${vehicle.id}/assignments`)).body;
  expect(history.map((a) => [a.id, a.starts_on, a.ends_on])).toEqual([
    [res.body.id, "2026-08-01", null],
    [first.id, "2026-08-01", "2026-08-01"],
  ]);
});

test("extra fields on assign are ignored", async ({ db, client, login }) => {
  login(undefined, asManager);
  const [driver, vehicle] = [makeDriver(db), makeVehicle(db)];

  const res = await client.post("/api/assignments", { driver_id: driver.id, vehicle_id: vehicle.id, notes: "relevo" });

  expect(res.status).toBe(201);
});

test.for([
  [{ vehicle_id: 1 }, ["body", "driver_id"]],
  [{ driver_id: "x", vehicle_id: 1 }, ["body", "driver_id"]],
  [{ driver_id: 1, vehicle_id: 1, starts_on: "2026-13-01" }, ["body", "starts_on"]],
] as const)("assign validates the body: %o", async ([body, loc], { client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/assignments", body);

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(loc);
});

test("starts today in ecuador by default", async ({ db, client, login }) => {
  // 21:30 en Ecuador del 28 de febrero; en UTC ya es 1 de marzo.
  atUtc("2026-03-01T02:30:00Z");
  login(undefined, asManager);
  const [driver, vehicle] = [makeDriver(db), makeVehicle(db)];

  const res = await client.post("/api/assignments", { driver_id: driver.id, vehicle_id: vehicle.id });

  expect(res.body.starts_on).toBe("2026-02-28");
});

test("ends today in ecuador by default", async ({ db, client, login }) => {
  atUtc("2026-03-01T02:30:00Z");
  login(undefined, asManager);
  const assignmentId = (await assign(client, makeDriver(db), makeVehicle(db), "2026-02-01")).body.id;

  const res = await client.post(`/api/assignments/${assignmentId}/end`, {});

  expect(res.status).toBe(200);
  expect(res.body.ends_on).toBe("2026-02-28");
});

test("ending needs a body", async ({ db, client, login }) => {
  login(undefined, asManager);
  const assignmentId = (await assign(client, makeDriver(db), makeVehicle(db))).body.id;

  const res = await client.post(`/api/assignments/${assignmentId}/end`);

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toEqual({ loc: ["body"], msg: "Falta el cuerpo de la petición", type: "missing" });
});

test("unknown assignment cannot be ended", async ({ client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/assignments/999/end", {});

  expect(res.status).toBe(404);
  expect(res.body).toEqual({ detail: "Asignación no encontrada" });
});

test("an assignment cannot end twice", async ({ db, client, login }) => {
  login(undefined, asManager);
  const assignmentId = (await assign(client, makeDriver(db), makeVehicle(db))).body.id;
  await client.post(`/api/assignments/${assignmentId}/end`, { ends_on: "2026-08-20" });

  const res = await client.post(`/api/assignments/${assignmentId}/end`, { ends_on: "2026-08-21" });

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "La asignación ya terminó" });
});

test("an assignment cannot end before it starts", async ({ db, client, login }) => {
  login(undefined, asManager);
  const assignmentId = (await assign(client, makeDriver(db), makeVehicle(db), "2026-08-10")).body.id;

  const res = await client.post(`/api/assignments/${assignmentId}/end`, { ends_on: "2026-08-09" });

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "La fecha de fin es anterior al inicio" });
});

test("an assignment can end the day it starts", async ({ db, client, login }) => {
  login(undefined, asManager);
  const assignmentId = (await assign(client, makeDriver(db), makeVehicle(db), "2026-08-10")).body.id;

  const res = await client.post(`/api/assignments/${assignmentId}/end`, { ends_on: "2026-08-10" });

  expect(res.body.ends_on).toBe("2026-08-10");
});

test("a mechanic sees histories but cannot end assignments", async ({ db, client, login }) => {
  const [driver, vehicle] = [makeDriver(db), makeVehicle(db)];
  const assignment = db.transaction((tx) => assignDriver(tx, driver, vehicle, "2026-08-01"));
  login(undefined, { role: "mechanic" });

  expect((await client.get(`/api/vehicles/${vehicle.id}/assignments`)).status).toBe(200);
  expect((await client.get(`/api/drivers/${driver.id}/assignments`)).status).toBe(200);
  const res = await client.post(`/api/assignments/${assignment.id}/end`, {});
  expect(res.status).toBe(403);
  expect(res.body).toEqual({ detail: "No tiene permiso para esta acción" });
});

test("histories are newest first with ties by id", async ({ db, client, login }) => {
  login(undefined, asManager);
  const vehicle = makeVehicle(db);
  const first = (await assign(client, makeDriver(db, { cedula: "0103456786" }), vehicle, "2026-08-01")).body;
  const second = (await assign(client, makeDriver(db, { cedula: "0908765431" }), vehicle, "2026-08-01")).body;

  const history: Row[] = (await client.get(`/api/vehicles/${vehicle.id}/assignments`)).body;

  expect(history.map((a) => a.id)).toEqual([second.id, first.id]);
});

// ---------------------------------------------------------------------------
// Nuevos

describe("at 22:30 in Ecuador, already the next day in UTC", () => {
  test("an assignment without a date starts on the date of Ecuador", async ({ db, client, login }) => {
    atEcuador("2026-12-02T22:30");
    login(undefined, asManager);

    const res = await client.post("/api/assignments", { driver_id: makeDriver(db).id, vehicle_id: makeVehicle(db).id });

    expect(res.body.starts_on).toBe("2026-12-02");
  });

  test("ending without a date ends on the date of Ecuador", async ({ db, client, login }) => {
    atEcuador("2026-12-02T22:30");
    login(undefined, asManager);
    const assignmentId = (await assign(client, makeDriver(db), makeVehicle(db), "2026-11-01")).body.id;

    const res = await client.post(`/api/assignments/${assignmentId}/end`, { ends_on: null });

    expect(res.body.ends_on).toBe("2026-12-02");
  });
});

test("a starts_on of null means today", async ({ db, client, login }) => {
  atEcuador("2026-12-02T10:00");
  login(undefined, asManager);

  const res = await client.post("/api/assignments", {
    driver_id: makeDriver(db).id,
    vehicle_id: makeVehicle(db).id,
    starts_on: null,
  });

  expect(res.body.starts_on).toBe("2026-12-02");
});

test("ids written as text are accepted", async ({ db, client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/assignments", {
    driver_id: String(makeDriver(db).id),
    vehicle_id: String(makeVehicle(db).id),
  });

  expect(res.status).toBe(201);
});

test("an id that is not a number is refused in Spanish", async ({ client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/assignments", { driver_id: "x", vehicle_id: 1 });

  expect(res.body.detail).toEqual([{ loc: ["body", "driver_id"], msg: "driver_id debe ser un número entero", type: "value_error" }]);
});

test("the assignment id must be a number", async ({ client, login }) => {
  login(undefined, asManager);

  const res = await client.post("/api/assignments/abc/end", {});

  expect(res.status).toBe(422);
  expect(res.body.detail[0].loc).toEqual(["path", "assignment_id"]);
});

test("a refused assignment changes nothing", async ({ db, client, login }) => {
  login(undefined, asManager);
  const vehicle = makeVehicle(db);
  await assign(client, makeDriver(db, { cedula: "0103456786" }), vehicle, "2026-08-10");

  await assign(client, makeDriver(db, { cedula: "0908765431" }), vehicle, "2026-08-01");

  const history: Row[] = (await client.get(`/api/vehicles/${vehicle.id}/assignments`)).body;
  expect(history.map((a) => a.ends_on)).toEqual([null]);
});

test("assignmentOn finds nothing before the first assignment or after the last one ends", ({ db }) => {
  const vehicle = makeVehicle(db);
  const driver = makeDriver(db);
  const assignment = db.transaction((tx) => assignDriver(tx, driver, vehicle, "2026-10-01"));
  db.transaction((tx) => endAssignment(tx, assignment, "2026-10-31"));

  expect(assignmentOn(db, vehicle.id, "2026-09-30")).toBeUndefined();
  expect(assignmentOn(db, vehicle.id, "2026-10-31")?.id).toBe(assignment.id);
  expect(assignmentOn(db, vehicle.id, "2026-11-01")).toBeUndefined();
});
