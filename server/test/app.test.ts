import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { createApp } from "../src/app.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { openDb, type Db } from "../src/db/index.ts";
import { fail, onError, onNotFound, validate } from "../src/errors.ts";

let db: Db;

beforeEach(() => {
  db = openDb(":memory:");
});

afterEach(() => {
  db.$client.close();
  vi.restoreAllMocks();
});

function testConfig(changes: Partial<Config> = {}): Config {
  return { ...loadConfig({}), devHost: "rumbo.localhost", frontendDist: "/no/existe", ...changes };
}

describe("GET /api/health", () => {
  test("answers ok without a session", async () => {
    const res = await createApp(db, { config: testConfig() }).request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});

describe("errors", () => {
  function toyApp() {
    const app = new Hono();
    app.onError(onError);
    app.notFound(onNotFound);
    app.get("/api/fail", () => fail(409, "La placa ya existe"));
    app.get("/api/boom", () => {
      throw new Error("secreto");
    });
    return app;
  }

  test("fail() answers its status with detail", async () => {
    const res = await toyApp().request("/api/fail");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ detail: "La placa ya existe" });
  });

  test("an unexpected error answers 500 Error interno, without the details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await toyApp().request("/api/boom");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ detail: "Error interno" });
    expect(log).toHaveBeenCalled();
  });

  test.each([
    ["GET", "/api/nada"],
    ["DELETE", "/api/health"],
    ["GET", "/api/health/"],
  ])("%s %s answers 404 No encontrado", async (method, url) => {
    const res = await createApp(db, { config: testConfig() }).request(url, { method });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ detail: "No encontrado" });
  });

  test("HEAD on a GET route answers like the GET, without a body", async () => {
    const res = await createApp(db, { config: testConfig() }).request("/api/health", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });
});

describe("validate", () => {
  const body = z.strictObject({
    plate: z.string().regex(/^[A-Z]{3}-\d{3,4}$/, "La placa debe tener el formato ABC-1234"),
    name: z.string().trim().min(1).max(5),
    year: z.int().min(1990).max(2030),
    type: z.enum(["van", "pickup"]),
    active: z.boolean(),
    on: z.iso.date(),
    at: z.iso.datetime({ offset: true }),
    email: z.email(),
  });

  function toyApp() {
    const app = new Hono();
    app.onError(onError);
    app.post(
      "/api/things/:id",
      validate({
        param: z.object({ id: z.coerce.number().int() }),
        query: z.object({ q: z.string().optional() }),
        json: body,
      }),
      (c) => c.json({ param: c.req.valid("param"), query: c.req.valid("query"), json: c.req.valid("json") }),
    );
    return app;
  }

  const good = {
    plate: "ABC-1234",
    name: " Ana ",
    year: 2020,
    type: "van",
    active: true,
    on: "2026-12-02",
    at: "2026-12-02T10:00:00-05:00",
    email: "ana@rumbo.ec",
  };

  function post(json: unknown, init: RequestInit = {}, url = "/api/things/7?q=x") {
    return toyApp().request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(json),
      ...init,
    });
  }

  test("passes the validated data to the handler", async () => {
    const res = await post(good);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ param: { id: 7 }, query: { q: "x" }, json: { ...good, name: "Ana" } });
  });

  test("answers 422 with every error together, in Spanish", async () => {
    const res = await post({
      plate: "x",
      name: "   ",
      year: 5.7,
      type: "truck",
      active: "yes",
      on: "2026-1-5",
      at: "2026-12-02T10:00:00",
      email: "no",
      extra: 1,
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      detail: [
        { loc: ["body", "plate"], msg: "La placa debe tener el formato ABC-1234", type: "value_error" },
        { loc: ["body", "name"], msg: "name no puede estar vacío", type: "value_error" },
        { loc: ["body", "year"], msg: "year debe ser un número entero", type: "value_error" },
        { loc: ["body", "type"], msg: "type debe ser uno de: van, pickup", type: "value_error" },
        { loc: ["body", "active"], msg: "active debe ser true o false", type: "value_error" },
        { loc: ["body", "on"], msg: "on debe ser una fecha AAAA-MM-DD", type: "value_error" },
        {
          loc: ["body", "at"],
          msg: "La fecha y hora debe incluir la zona horaria, por ejemplo -05:00",
          type: "value_error",
        },
        { loc: ["body", "email"], msg: "Correo electrónico inválido", type: "value_error" },
        { loc: ["body", "extra"], msg: "Campo no permitido: extra", type: "extra_forbidden" },
      ],
    });
  });

  test("tells a missing field from a null one", async () => {
    const { plate: _plate, type: _type, ...rest } = good;
    const res = await post({ ...rest, name: null });
    expect((await res.json()).detail).toEqual([
      { loc: ["body", "plate"], msg: "Falta el campo plate", type: "missing" },
      { loc: ["body", "name"], msg: "name no puede ser nulo", type: "value_error" },
      { loc: ["body", "type"], msg: "Falta el campo type", type: "missing" },
    ]);
  });

  test.each([
    [{ name: "abcdef" }, "name admite como mucho 5 caracteres"],
    [{ name: 5 }, "name debe ser texto"],
    [{ year: 1980 }, "year debe ser mayor o igual que 1990"],
    [{ year: 2031 }, "year debe ser menor o igual que 2030"],
  ])("explains %j", async (change, msg) => {
    const res = await post({ ...good, ...change });
    expect((await res.json()).detail).toEqual([expect.objectContaining({ msg })]);
  });

  test("puts the path, the query and the body errors together, in that order", async () => {
    const res = await post({ ...good, name: "" }, {}, "/api/things/x?q=1&q=2");
    const detail = (await res.json()).detail as { loc: unknown[] }[];
    expect(detail.map((error) => error.loc)).toEqual([
      ["path", "id"],
      ["query", "q"],
      ["body", "name"],
    ]);
  });

  test.each([
    ["no body", { body: undefined }, "Falta el cuerpo de la petición", "missing"],
    ["an empty body", { body: "" }, "Falta el cuerpo de la petición", "missing"],
    ["broken JSON", { body: "{" }, "El cuerpo no es JSON válido", "json_invalid"],
    [
      "a form",
      { body: "plate=ABC-1234", headers: { "Content-Type": "application/x-www-form-urlencoded" } },
      "El cuerpo no es JSON válido",
      "json_invalid",
    ],
    ["a list", { body: "[]" }, "El cuerpo debe ser un objeto JSON", "value_error"],
    ["null", { body: "null" }, "El cuerpo debe ser un objeto JSON", "value_error"],
    ["a number", { body: "5" }, "El cuerpo debe ser un objeto JSON", "value_error"],
  ])("answers 422 for %s", async (_name, init, msg, type) => {
    const res = await post(undefined, init as RequestInit);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ detail: [{ loc: ["body"], msg, type }] });
  });
});

describe("redirect of bare localhost", () => {
  function get(url: string, host?: string) {
    const app = createApp(db, { config: testConfig() });
    return app.request(url, host ? { headers: { Host: host } } : {});
  }

  test("redirects localhost with its port, keeping path and query", async () => {
    const res = await get("http://localhost:8000/api/health?x=1", "localhost:8000");
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("http://rumbo.localhost:8000/api/health?x=1");
  });

  test("redirects 127.0.0.1 without a port when Host has none", async () => {
    const res = await get("http://127.0.0.1/vehiculos?x=1", "127.0.0.1");
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("http://rumbo.localhost/vehiculos?x=1");
  });

  test("does not redirect the GPS", async () => {
    const res = await get("http://127.0.0.1:8000/api/telemetry/state", "127.0.0.1:8000");
    expect(res.status).toBe(404);
  });

  test("does not redirect <carpeta>.localhost", async () => {
    const res = await get("http://rumbo.localhost:8000/api/health", "rumbo.localhost:8000");
    expect(res.status).toBe(200);
  });

  test("does nothing without a Host header", async () => {
    const res = await get("/api/health");
    expect(res.status).toBe(200);
  });
});

describe("SPA", () => {
  let dist: string;

  beforeEach(() => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-dist-"));
    fs.mkdirSync(path.join(dist, "assets"));
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Rumbo</title>");
    fs.writeFileSync(path.join(dist, "favicon.svg"), "<svg/>");
    fs.writeFileSync(path.join(dist, "assets", "app.js"), "console.log(1)");
    fs.writeFileSync(path.join(path.dirname(dist), `${path.basename(dist)}-secret.txt`), "secreto");
  });

  afterEach(() => {
    fs.rmSync(dist, { recursive: true });
    fs.rmSync(path.join(path.dirname(dist), `${path.basename(dist)}-secret.txt`));
  });

  function app() {
    return createApp(db, { config: testConfig({ frontendDist: dist }) });
  }

  test("serves a file of the build with its content type", async () => {
    const res = await app().request("/favicon.svg");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^image\/svg\+xml/);
    expect(await res.text()).toBe("<svg/>");
  });

  test("serves assets", async () => {
    const res = await app().request("/assets/app.js");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("console.log(1)");
  });

  test("a missing asset is a 404, not index.html", async () => {
    const res = await app().request("/assets/nada.js");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ detail: "No encontrado" });
  });

  test.each([["/"], ["/vehiculos/3"], ["/api"], ["/..%2Fsecret.txt"]])(
    "answers index.html to %s",
    async (url) => {
      const res = await app().request(url);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toMatch(/^text\/html/);
      expect(await res.text()).toContain("<title>Rumbo</title>");
    },
  );

  test("does not leave the build folder", async () => {
    const res = await app().request(`/..%2F${path.basename(dist)}-secret.txt`);
    expect(await res.text()).not.toContain("secreto");
    const res2 = await app().request(`/../${path.basename(dist)}-secret.txt`);
    expect(await res2.text()).not.toContain("secreto");
  });

  test("answers HEAD too", async () => {
    const res = await app().request("/vehiculos", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^text\/html/);
  });

  test("an unknown API route is still a 404", async () => {
    const res = await app().request("/api/nada");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ detail: "No encontrado" });
  });

  test("the API keeps working", async () => {
    const res = await app().request("/api/health");
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
