// Lo que comparten las pruebas. Cada prueba crea sus propios datos, con nombres
// únicos: la misma suite corre contra una app donde otras personas trabajan a la
// vez, y no puede contar con los datos del seed ni con cuántos hay.

import { expect, test as base, type Page } from "@playwright/test";

export const PASSWORD = "rumbo2026";

export const USERS = {
  admin: { email: "admin@rumbo.ec", role: "Administrador" },
  fleet: { email: "flota@rumbo.ec", role: "Jefe de flota" },
  mechanic: { email: "taller@rumbo.ec", role: "Mecánico", name: "Luis Quezada" },
} as const;

export type Role = keyof typeof USERS;

/** La clave del GPS: la del servidor que levantan las pruebas, o E2E_DEVICE_KEY. */
export const DEVICE_KEY = process.env.E2E_DEVICE_KEY;

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const pick = (chars: string) => chars[Math.floor(Math.random() * chars.length)];
const digits = (n: number) => Array.from({ length: n }, () => pick("0123456789")).join("");

/** Un sufijo que no se repite entre pruebas ni entre corridas. */
export function uid(): string {
  return `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Una placa nueva. Empieza por «AA»: las listas de vehículos de los formularios se
 * ordenan por placa y muestran las 100 primeras, y así la nuestra sale entre ellas.
 */
export function newPlate(): string {
  return `AA${pick(LETTERS)}-${pick("123456789")}${digits(3)}`;
}

/** Una cédula válida: provincia, tercer dígito menor que 6 y dígito verificador. */
export function newCedula(): string {
  const province = String(1 + Math.floor(Math.random() * 24)).padStart(2, "0");
  const firstNine = `${province}${pick("012345")}${digits(6)}`;
  let total = 0;
  [...firstNine].forEach((d, i) => {
    const product = Number(d) * (i % 2 === 0 ? 2 : 1);
    total += product > 9 ? product - 9 : product;
  });
  return `${firstNine}${(10 - (total % 10)) % 10}`;
}

/** Fecha de Ecuador como AAAA-MM-DD, con `days` días de diferencia con hoy. */
export function ecuadorDate(days = 0): string {
  const when = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guayaquil" }).format(when);
}

/** AAAA-MM-DD → DD/MM/AAAA, como la muestra la app. */
export function displayDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Llama a la API desde la página, con su sesión. Node no resuelve los hosts
 * *.localhost y Chromium sí: por eso la llamada sale del navegador.
 */
export async function api<T = unknown>(
  page: Page,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const result = await page.evaluate(
    async ({ method, path, body, headers }) => {
      const res = await fetch(`/api${path}`, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? headers : { ...headers, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, text };
    },
    { method, path, body, headers },
  );
  if (result.status >= 400) throw new Error(`${method} ${path}: ${result.status} ${result.text}`);
  return (result.text ? JSON.parse(result.text) : undefined) as T;
}

/** Inicia sesión sin pasar por el formulario: las pruebas del formulario están en auth.spec.ts. */
export async function login(page: Page, who: Role | { email: string; password: string }): Promise<void> {
  const { email, password } = typeof who === "string" ? { email: USERS[who].email, password: PASSWORD } : who;
  // Una página del mismo origen, para que fetch lleve y guarde la cookie.
  await page.goto("/login");
  await api(page, "POST", "/auth/login", { email, password });
}

/** Elige una opción de una lista desplegable de Kumo (Base UI): no es un <select>. */
export async function choose(page: Page, label: string, option: string | RegExp): Promise<void> {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option }).click();
  await expect(page.getByRole("listbox")).toBeHidden();
}

export type Vehicle = { id: number; plate: string; make: string; model: string; base: string; odometer_km: number };
export type Driver = { id: number; first_name: string; last_name: string; full_name: string };

/**
 * Datos de apoyo creados por la API, para las pruebas que no tratan de crearlos.
 * Al terminar la prueba, el vehículo se da de baja y el conductor se desactiva: así
 * no se acumulan en las listas de los formularios de una app compartida.
 */
export class Fleet {
  private vehicles: number[] = [];
  private drivers: number[] = [];

  constructor(private page: Page) {}

  async vehicle(changes: Partial<Vehicle> & { type?: string; defaultPlans?: boolean } = {}): Promise<Vehicle> {
    const { defaultPlans, ...fields } = changes;
    const vehicle = await api<Vehicle>(this.page, "POST", "/vehicles", {
      plate: newPlate(),
      make: "Chevrolet",
      model: `NPR E2E ${uid()}`,
      year: 2022,
      type: "light_truck",
      base: "Cuenca",
      odometer_km: 10000,
      ...fields,
    });
    this.vehicles.push(vehicle.id);
    if (defaultPlans) await api(this.page, "POST", `/maintenance/vehicles/${vehicle.id}/plans/defaults`);
    return vehicle;
  }

  async driver(): Promise<Driver> {
    const driver = await api<Driver>(this.page, "POST", "/drivers", {
      first_name: "Prueba",
      last_name: `Abad ${uid()}`,
      cedula: newCedula(),
      phone: "0991234567",
      license_type: "E",
      license_expires_on: ecuadorDate(365),
      base: "Cuenca",
    });
    this.drivers.push(driver.id);
    return driver;
  }

  /** Un vehículo con su conductor asignado desde hoy: listo para salir de viaje. */
  async vehicleWithDriver(): Promise<{ vehicle: Vehicle; driver: Driver }> {
    const vehicle = await this.vehicle();
    const driver = await this.driver();
    await api(this.page, "POST", "/assignments", {
      driver_id: driver.id,
      vehicle_id: vehicle.id,
      starts_on: ecuadorDate(),
    });
    return { vehicle, driver };
  }

  /** Para los que se crearon desde la pantalla: también se limpian al final. */
  track(kind: "vehicle" | "driver", id: number): void {
    (kind === "vehicle" ? this.vehicles : this.drivers).push(id);
  }

  async cleanup(page: Page): Promise<void> {
    for (const id of this.vehicles) await api(page, "PATCH", `/vehicles/${id}`, { status: "retired" }).catch(() => {});
    for (const id of this.drivers) await api(page, "PATCH", `/drivers/${id}`, { active: false }).catch(() => {});
  }
}

/**
 * `fleet` crea datos de apoyo con la sesión del jefe de flota, en una pestaña
 * aparte, y los limpia al final aunque la prueba falle.
 */
export const test = base.extend<{ fleet: Fleet }>({
  fleet: async ({ browser }, use) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await login(page, "fleet");
    const fleet = new Fleet(page);
    await use(fleet);
    await fleet.cleanup(page);
    await context.close();
  },
});

export { expect };
