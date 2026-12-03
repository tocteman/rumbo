// Cada usuario demo abre cada lista de la app sin un error del servidor. Las rutas
// salen de la app de Hono: una ruta nueva entra sola en la prueba.

import { expect } from "vitest";
import { createApp } from "../src/app.ts";
import { DEMO_PASSWORD } from "../src/seed.ts";
import { DEVICE_HEADERS, dropDb, makeClient, seededDb, TEST_CONFIG, test } from "./helpers.ts";

const DEMO_USERS = ["admin@rumbo.ec", "flota@rumbo.ec", "taller@rumbo.ec"];
// Rutas GET que no se pueden llamar así nomás. Cada una, con su razón.
const NO_SMOKE: Record<string, string> = {
  "/api/live/stream": "es un stream: no termina",
};

// Si la lista sale corta, la prueba pasaría sin probar nada: estas tienen que estar.
const KNOWN = ["/api/vehicles", "/api/dashboard", "/api/maintenance/plans", "/api/trips"];

// oxlint-disable-next-line no-empty-pattern
test.override("db", async ({}, { onCleanup }) => {
  const db = await seededDb();
  onCleanup(() => dropDb(db));
  return db;
});

/** Las rutas GET sin parámetros ni comodines, con su ruta completa. */
function listRoutes(app: ReturnType<typeof createApp>): string[] {
  const paths = app.routes
    .filter((route) => route.method === "GET")
    .map((route) => route.path)
    .filter((path) => !path.includes(":") && !path.includes("*") && !(path in NO_SMOKE));
  return [...new Set(paths)];
}

test("the smoke test sees the routes of the mounted apps", ({ db }) => {
  const routes = listRoutes(createApp(db, { config: TEST_CONFIG }));
  expect(routes).toEqual(expect.arrayContaining(KNOWN));
  expect(routes.length).toBeGreaterThan(10);
});

test.for(DEMO_USERS)("%s opens every list without a server error", async (email, { db }) => {
  const app = createApp(db, { config: TEST_CONFIG });
  const client = makeClient(app);
  const login = await client.post("/api/auth/login", { email, password: DEMO_PASSWORD });
  expect(login.status).toBe(200);

  // Con la clave del equipo, las rutas del GPS se prueban de verdad y no se quedan en
  // un 401. Un 401, un 403 o un 422 están bien: aquí solo se buscan errores del
  // servidor, y redirecciones, que harían pasar la prueba sin llegar a la ruta.
  const failed: Record<string, number> = {};
  for (const path of listRoutes(app)) {
    const res = await client.get(path, { headers: DEVICE_HEADERS });
    if (res.status >= 500 || (res.status >= 300 && res.status < 400)) failed[path] = res.status;
  }
  expect(failed).toEqual({});
});
