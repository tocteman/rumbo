import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { describe, expect, inject, vi } from "vitest";
import { z } from "zod";
import { fail, onError, onNotFound, validate } from "../src/errors.ts";
import { DEVICE_HEADERS, makeClient, TEST_CONFIG, test } from "./helpers.ts";

describe("GET /api/health", () => {
  test("answers ok without a session", async ({ client }) => {
    const res = await client.get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});

describe("errors", () => {
  function toyClient() {
    const app = new Hono();
    app.onError(onError);
    app.notFound(onNotFound);
    app.get("/api/fail", () => fail(409, "La placa ya existe"));
    app.get("/api/boom", () => {
      throw new Error("secreto");
    });
    return makeClient(app);
  }

  test("fail() answers its status with detail", async () => {
    const res = await toyClient().get("/api/fail");
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ detail: "La placa ya existe" });
  });

  test("an unexpected error answers 500 Error interno, without the details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await toyClient().get("/api/boom");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ detail: "Error interno" });
    expect(res.text).not.toContain("secreto");
    expect(log).toHaveBeenCalled();
  });

  // test.for, y no test.each, porque pasa los fixtures después de los valores.
  test.for([
    ["GET", "/api/nada"],
    ["DELETE", "/api/health"],
    ["GET", "/api/health/"],
  ] as const)("%s %s answers 404 No encontrado", async ([method, url], { client }) => {
    const res = await client.request(method, url);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ detail: "No encontrado" });
  });

  test("HEAD on a GET route answers like the GET, without a body", async ({ client }) => {
    const res = await client.request("HEAD", "/api/health");
    expect(res.status).toBe(200);
    expect(res.text).toBe("");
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
    return toyApp().request(`http://testserver${url}`, {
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
  // app.request() no manda Host por su cuenta: cada test pone la suya.
  test("redirects localhost with its port, keeping path and query", async ({ client }) => {
    const res = await client.get("http://localhost:8000/api/health?x=1", { headers: { Host: "localhost:8000" } });
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("http://rumbo.localhost:8000/api/health?x=1");
  });

  test("redirects 127.0.0.1 without a port when Host has none", async ({ client }) => {
    const res = await client.get("http://127.0.0.1/vehiculos?x=1", { headers: { Host: "127.0.0.1" } });
    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("http://rumbo.localhost/vehiculos?x=1");
  });

  test("redirects POST and the stream too", async ({ client }) => {
    const post = await client.post("http://localhost/api/auth/login", {}, { headers: { Host: "localhost" } });
    expect(post.status).toBe(307);
    const stream = await client.get("http://localhost/api/live/stream", { headers: { Host: "localhost" } });
    expect(stream.headers.get("Location")).toBe("http://rumbo.localhost/api/live/stream");
  });

  test("does not redirect the GPS", async ({ client }) => {
    const res = await client.get("http://127.0.0.1:8000/api/telemetry/state", {
      headers: { Host: "127.0.0.1:8000", ...DEVICE_HEADERS },
    });
    expect(res.status).toBe(200);
  });

  test("does not redirect <carpeta>.localhost", async ({ client }) => {
    const res = await client.get("http://rumbo.localhost:8000/api/health", {
      headers: { Host: "rumbo.localhost:8000" },
    });
    expect(res.status).toBe(200);
  });

  test("does nothing without a Host header", async ({ app }) => {
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
  });
});

describe("SPA", () => {
  // Una dist de juguete dentro de testDir, y la config que la sirve.
  const dist = path.join(inject("testDir"), "dist");
  const secret = path.join(inject("testDir"), "dist-secret.txt");
  fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Rumbo</title>");
  fs.writeFileSync(path.join(dist, "favicon.svg"), "<svg/>");
  fs.writeFileSync(path.join(dist, "assets", "app.js"), "console.log(1)");
  fs.writeFileSync(secret, "secreto");

  test.override({ config: { ...TEST_CONFIG, frontendDist: dist } });

  test("serves a file of the build with its content type", async ({ client }) => {
    const res = await client.get("/favicon.svg");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^image\/svg\+xml/);
    expect(res.text).toBe("<svg/>");
  });

  test("serves assets", async ({ client }) => {
    const res = await client.get("/assets/app.js");
    expect(res.status).toBe(200);
    expect(res.text).toBe("console.log(1)");
  });

  test("a missing asset is a 404, not index.html", async ({ client }) => {
    const res = await client.get("/assets/nada.js");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ detail: "No encontrado" });
  });

  test.for(["/", "/vehiculos/3", "/api", "/..%2Fsecret.txt"])(
    "answers index.html to %s",
    async (url, { client }) => {
      const res = await client.get(url);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toMatch(/^text\/html/);
      expect(res.text).toContain("<title>Rumbo</title>");
    },
  );

  test("does not leave the build folder", async ({ client }) => {
    const encoded = await client.get(`/..%2F${path.basename(secret)}`);
    expect(encoded.text).not.toContain("secreto");
    const plain = await client.get(`/../${path.basename(secret)}`);
    expect(plain.text).not.toContain("secreto");
  });

  test("answers HEAD too", async ({ client }) => {
    const res = await client.request("HEAD", "/vehiculos");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^text\/html/);
  });

  test("an unknown API route is still a 404", async ({ client }) => {
    const res = await client.get("/api/nada");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ detail: "No encontrado" });
  });

  test("the API keeps working", async ({ client }) => {
    const res = await client.get("/api/health");
    expect(res.body).toEqual({ status: "ok" });
  });
});

test("without a build there is no SPA", async ({ client }) => {
  const res = await client.get("/vehiculos");
  expect(res.status).toBe(404);
  expect(res.body).toEqual({ detail: "No encontrado" });
});
