import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Hono } from "hono";
import { inject, test as base, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { createSession, hashPassword, SESSION_COOKIE } from "../src/auth.ts";
import { addDays, localToday, utcNow } from "../src/clock.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { openDb, type Db } from "../src/db/index.ts";
import { assignments, drivers, users, vehicles } from "../src/db/schema.ts";
import { seedDemo } from "../src/seed.ts";
import { Broadcaster } from "../src/services/broadcast.ts";
import { ApiError, type Api } from "../src/simulator.ts";
import { insertPlan, type MaintenancePlan, type PlanFields } from "../src/services/maintenance.ts";

export const PASSWORD = "secreto123";

/**
 * La config de los tests: la de omisión, sin SPA (la carpeta no existe), con un
 * host fijo, para no depender del nombre de la carpeta del repo, y con un costo de
 * scrypt bajo. La base no sale de aquí: entra por el fixture `db`.
 */
export const TEST_CONFIG: Config = {
  ...loadConfig({}),
  databasePath: path.join(import.meta.dirname, "no-se-usa.db"),
  frontendDist: path.join(import.meta.dirname, "sin-frontend"),
  devHost: "rumbo.localhost",
  passwordCost: { N: 2 ** 10, r: 8, p: 1 },
};

export const DEVICE_HEADERS = { "X-Device-Key": TEST_CONFIG.deviceKey };

/** El GPS saca el camión de donde está hacia `destination`, con la clave del equipo. */
export function depart(client: Client, vehicleId: number, destination = "Guayaquil"): Promise<TestResponse> {
  return client.post(
    "/api/telemetry/departures",
    { vehicle_id: vehicleId, destination },
    { headers: DEVICE_HEADERS },
  );
}

/**
 * El simulador hablando con la app sin red, como el GPS: la clave del equipo, 4xx y
 * 5xx como `ApiError`, y `null` si no hay cuerpo.
 */
export function inProcessApi(app: Hono<any>): Api {
  return {
    async call(method, path, payload) {
      const res = await app.request(`http://testserver/api/telemetry${path}`, {
        method,
        headers: { ...DEVICE_HEADERS, "Content-Type": "application/json" },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      const text = await res.text();
      if (res.status >= 400) throw new ApiError(res.status, JSON.parse(text).detail ?? "");
      return text === "" ? null : JSON.parse(text);
    },
  };
}

export type NewUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;
export type NewVehicle = typeof vehicles.$inferInsert;
export type Vehicle = typeof vehicles.$inferSelect;
export type NewDriver = typeof drivers.$inferInsert;
export type Driver = typeof drivers.$inferSelect;

// ---------------------------------------------------------------------------
// El cliente: app.request() con un tarro de cookies, como el TestClient de Python

export interface TestResponse<T = any> {
  status: number;
  headers: Headers;
  body: T; // el JSON ya leído, o null si no es JSON o no hay cuerpo
  text: string;
}

export interface RequestOptions {
  json?: unknown; // pone Content-Type: application/json
  body?: string; // cuerpo crudo, para probar JSON roto
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | null | undefined>;
}

export interface Client {
  request(method: string, path: string, opts?: RequestOptions): Promise<TestResponse>;
  get(path: string, opts?: RequestOptions): Promise<TestResponse>;
  post(path: string, json?: unknown, opts?: RequestOptions): Promise<TestResponse>;
  put(path: string, json?: unknown, opts?: RequestOptions): Promise<TestResponse>;
  patch(path: string, json?: unknown, opts?: RequestOptions): Promise<TestResponse>;
  delete(path: string, opts?: RequestOptions): Promise<TestResponse>;
  raw(method: string, path: string, opts?: RequestOptions): Promise<Response>;
  cookies: Map<string, string>;
}

/**
 * Un cliente de la app sin red. La URL base es la del TestClient de Python; los
 * tests de la redirección pasan una URL absoluta y su propia cabecera Host.
 */
// Hono<any>: sirve para la app de createApp y para las apps de juguete.
export function makeClient(app: Hono<any>, baseUrl = "http://testserver"): Client {
  const cookies = new Map<string, string>();

  async function raw(method: string, target: string, opts: RequestOptions = {}): Promise<Response> {
    const url = new URL(target, baseUrl);
    // La misma regla que el frontend (api/client.ts): sin vacíos, booleanos como texto.
    for (const [key, value] of Object.entries(opts.query ?? {})) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.append(key, String(value));
    }
    const headers = new Headers(opts.headers);
    let body = opts.body;
    if (opts.json !== undefined) {
      body = JSON.stringify(opts.json);
      if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    }
    if (cookies.size > 0 && !headers.has("Cookie")) {
      headers.set("Cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const res = await app.request(url.toString(), { method, headers, body });
    storeCookies(cookies, res.headers);
    return res;
  }

  async function request(method: string, target: string, opts: RequestOptions = {}): Promise<TestResponse> {
    const res = await raw(method, target, opts);
    const text = await res.text();
    let body: unknown = null;
    if (text !== "" && (res.headers.get("Content-Type") ?? "").includes("json")) {
      body = JSON.parse(text);
    }
    return { status: res.status, headers: res.headers, body, text };
  }

  const withJson = (method: string) => (target: string, json?: unknown, opts: RequestOptions = {}) =>
    request(method, target, json === undefined ? opts : { ...opts, json });

  return {
    request,
    get: (target, opts) => request("GET", target, opts),
    post: withJson("POST"),
    put: withJson("PUT"),
    patch: withJson("PATCH"),
    delete: (target, opts) => request("DELETE", target, opts),
    raw,
    cookies,
  };
}

// Guarda o borra cada cookie de la respuesta. Todas las cookies de la app van en
// Path=/, así que no hace falta mirar Path ni Domain.
function storeCookies(cookies: Map<string, string>, headers: Headers): void {
  for (const header of headers.getSetCookie()) {
    const [pair = "", ...attributes] = header.split(";").map((part) => part.trim());
    const equals = pair.indexOf("=");
    if (equals < 1) continue;
    const name = pair.slice(0, equals);
    const value = pair.slice(equals + 1);
    let expired = value === "";
    for (const attribute of attributes) {
      const [key = "", ...rest] = attribute.split("=");
      const attributeValue = rest.join("=");
      if (key.toLowerCase() === "max-age" && Number(attributeValue) <= 0) expired = true;
      if (key.toLowerCase() === "expires" && Date.parse(attributeValue) <= Date.now()) expired = true;
    }
    if (expired) cookies.delete(name);
    else cookies.set(name, value);
  }
}

/**
 * Lee del stream SSE hasta juntar `count` bloques separados por una línea en
 * blanco, o hasta el tiempo límite, y después cancela el lector.
 */
export async function readEvents(res: Response, count: number, timeoutMs = 1000): Promise<string[]> {
  if (!res.body) return [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events: string[] = [];
  let buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    while (events.length < count) {
      const chunk = await Promise.race([reader.read(), timeout]);
      if (chunk === "timeout" || chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end !== -1 && events.length < count) {
        events.push(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        end = buffer.indexOf("\n\n");
      }
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel();
  }
  return events;
}

// ---------------------------------------------------------------------------
// La hora

/**
 * Congela la hora en un instante de Ecuador (UTC−5, sin horario de verano):
 * "2026-02-28T21:30" son las 02:30 UTC del 1 de marzo. Solo cambia `Date`: los
 * temporizadores siguen reales. each.ts devuelve el reloj real después del test.
 */
export function atEcuador(local: string): void {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(local)) {
    throw new RangeError(`Hora de Ecuador inválida: ${local}`);
  }
  freeze(`${local}-05:00`);
}

/** Congela la hora en un instante con zona: "2026-03-01T15:00:00Z". */
export function atUtc(iso: string): void {
  // Sin zona, Date leería la hora de la máquina y el test dependería de TZ.
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(iso)) throw new RangeError(`Falta la zona: ${iso}`);
  freeze(iso);
}

function freeze(iso: string): void {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) throw new RangeError(`Fecha-hora inválida: ${iso}`);
  vi.setSystemTime(at);
}

// ---------------------------------------------------------------------------
// Fábricas

/** Un vehículo; por omisión, ABC-1234, Chevrolet NPR 2020, en Cuenca. */
export function makeVehicle(db: Db, fields: Partial<NewVehicle> = {}): Vehicle {
  return db
    .insert(vehicles)
    .values({
      plate: "ABC-1234",
      make: "Chevrolet",
      model: "NPR",
      year: 2020,
      type: "light_truck",
      base: "Cuenca",
      odometer_km: 100_000,
      status: "active",
      ...fields,
    })
    .returning()
    .get();
}

/** Un conductor; por omisión, Marco Pesántez, licencia C, en Cuenca. */
export function makeDriver(db: Db, fields: Partial<NewDriver> = {}): Driver {
  return db
    .insert(drivers)
    .values({
      first_name: "Marco",
      last_name: "Pesántez",
      cedula: "0103456786",
      license_type: "C",
      license_expires_on: "2030-01-01",
      base: "Cuenca",
      active: true,
      ...fields,
    })
    .returning()
    .get();
}

/**
 * Un plan de mantenimiento, directo en la base, como `insert_plan` de los tests de
 * Python: por omisión, cambio de aceite cada 5000 km, hecho el 2026-01-10 a 80000 km.
 */
export function createPlan(db: Db, vehicleId: number, plan: Partial<PlanFields> = {}): MaintenancePlan {
  return insertPlan(db, vehicleId, {
    kind: "oil",
    interval_km: 5000,
    interval_months: null,
    last_done_on: "2026-01-10",
    last_done_km: 80000,
    ...plan,
  });
}

// ---------------------------------------------------------------------------
// Las bases

/** Una copia nueva de `template` en la carpeta de la corrida, abierta. */
function openCopy(template: string): Db {
  const file = path.join(inject("testDir"), `${randomUUID()}.db`);
  fs.copyFileSync(template, file);
  const db = openDb(file);
  // Una base de test no tiene que sobrevivir a un apagón: sin fsync y con el diario
  // en memoria, cada transacción deja de crear, sincronizar y borrar un archivo. En
  // Windows eso costaba decenas de milisegundos por escritura, y los tests que
  // escriben mucho (paginar 25 vehículos, un viaje entero del simulador) pasaban de
  // los 5 segundos. Las reglas de la base (claves foráneas, rollback) no cambian.
  db.$client.exec("PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF");
  return db;
}

/** Cierra la base y borra su archivo. En Windows, una base abierta no se puede borrar. */
export function dropDb(db: Db): void {
  const file = db.$client.location();
  db.$client.close();
  if (file) fs.rmSync(file, { force: true });
}

/**
 * Una copia nueva de la base con los datos demo, la misma que deja `npm run setup`.
 * La plantilla sembrada se construye la primera vez que un test la pide. Quien la
 * pide la cierra con `dropDb`.
 */
export async function seededDb(): Promise<Db> {
  return openCopy(await seededTemplate());
}

// Cada archivo de tests carga este módulo de nuevo: la promesa evita esperar dos
// veces en un archivo, y `seeded.db` en la carpeta de la corrida sirve entre archivos.
let seeded: Promise<string> | undefined;

function seededTemplate(): Promise<string> {
  seeded ??= waitForSeededTemplate();
  return seeded;
}

/**
 * Varios archivos de tests corren a la vez, en procesos distintos. El primero que
 * crea `seeded.lock` construye la plantilla; los demás esperan a que aparezca
 * `seeded.db`. Si el que la construía falla, suelta el candado y otro lo intenta.
 */
async function waitForSeededTemplate(): Promise<string> {
  const file = path.join(inject("testDir"), "seeded.db");
  const lock = path.join(inject("testDir"), "seeded.lock");
  const deadline = Date.now() + 60_000;
  while (!fs.existsSync(file)) {
    if (takeLock(lock)) {
      try {
        if (!fs.existsSync(file)) await buildSeededTemplate(file);
      } finally {
        fs.rmSync(lock, { force: true });
      }
    } else if (Date.now() > deadline) {
      throw new Error("La plantilla sembrada no apareció en 60 segundos");
    } else {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  return file;
}

function takeLock(lock: string): boolean {
  try {
    fs.closeSync(fs.openSync(lock, "wx"));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

// Se siembra en un nombre propio y se renombra al final: nadie ve una plantilla a
// medias. El seed corre como función, con la hora real.
async function buildSeededTemplate(file: string): Promise<void> {
  const own = path.join(inject("testDir"), `seeded-${process.pid}-${randomUUID()}.db`);
  fs.copyFileSync(inject("templateDb"), own);
  const db = openDb(own);
  try {
    await seedDemo(db, { today: localToday(), now: utcNow() });
  } finally {
    db.$client.close();
  }
  fs.renameSync(own, file);
}

// ---------------------------------------------------------------------------
// El test con fixtures

type OnDutyOptions = { plate?: string; cedula?: string; base?: NewVehicle["base"] };

type Fixtures = {
  config: Config;
  db: Db;
  broadcaster: Broadcaster;
  app: Hono<any>;
  client: Client;
  newClient: () => Client;
  makeUser: (email?: string, fields?: Partial<NewUser>) => User;
  login: (email?: string, fields?: Partial<NewUser>) => User;
  onDuty: (opts?: OnDutyOptions) => { vehicle: Vehicle; driver: Driver };
};

type WorkerFixtures = {
  passwordHash: string;
};

/**
 * El `test` de los archivos de test, con fixtures como los de conftest.py. Cada
 * uno se crea solo si el test lo pide.
 */
export const test = base.extend<Fixtures & WorkerFixtures>({
  // El hash de PASSWORD, una vez por proceso: todos los usuarios de los tests lo
  // comparten, así makeUser no calcula ninguno.
  passwordHash: [
    // oxlint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use(await hashPassword(PASSWORD, TEST_CONFIG.passwordCost));
    },
    { scope: "worker" },
  ],

  config: TEST_CONFIG,

  // Una copia de la plantilla migrada por test: copiar cuesta menos que migrar, y
  // dos tests nunca comparten base.
  // oxlint-disable-next-line no-empty-pattern
  db: async ({}, use) => {
    const db = openCopy(inject("templateDb"));
    try {
      await use(db);
    } finally {
      dropDb(db);
    }
  },

  // El difusor de «En vivo» de la app, para suscribirse a él en los tests.
  // oxlint-disable-next-line no-empty-pattern
  broadcaster: async ({}, use) => {
    await use(new Broadcaster());
  },

  app: async ({ db, config, broadcaster }, use) => {
    await use(createApp(db, { config, broadcaster }));
  },

  client: async ({ app }, use) => {
    await use(makeClient(app));
  },

  // Otro cliente contra la misma app, con su propia cookie.
  newClient: async ({ app }, use) => {
    await use(() => makeClient(app));
  },

  // Como en Python, no pasa el correo a minúsculas.
  makeUser: async ({ db, passwordHash }, use) => {
    await use((email = "ana@rumbo.ec", fields = {}) =>
      db
        .insert(users)
        .values({ name: "Ana Torres", email, password_hash: passwordHash, ...fields })
        .returning()
        .get(),
    );
  },

  // Crea la sesión sin pasar por POST /api/auth/login: es más rápido, y los tests
  // del login prueban la ruta por su cuenta.
  login: async ({ db, config, client, makeUser }, use) => {
    await use((email, fields) => {
      const user = makeUser(email, fields);
      const session = createSession(db, user.id, config);
      client.cookies.set(SESSION_COOKIE, session.token);
      return user;
    });
  },

  // Un camión activo con su conductor asignado desde hace un mes.
  onDuty: async ({ db }, use) => {
    await use(({ plate = "ABC-1234", cedula = "0103456786", base = "Cuenca" } = {}) => {
      const vehicle = makeVehicle(db, {
        plate,
        make: "Hino",
        model: "Serie 500 GH",
        year: 2021,
        type: "heavy_truck",
        base,
        odometer_km: 120_000,
        status: "active",
      });
      const driver = makeDriver(db, { cedula, license_type: "E", base });
      db.insert(assignments)
        .values({ driver_id: driver.id, vehicle_id: vehicle.id, starts_on: addDays(localToday(), -30) })
        .run();
      return { vehicle, driver };
    });
  },
});
