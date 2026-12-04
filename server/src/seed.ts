// Los datos demo de Rumbo. Las fechas se calculan a partir de hoy, así el tablero
// siempre tiene algo que mostrar.
//
//     npm --prefix server run seed
//
// Como programa, rehace la base desde cero: borra el archivo, migra y siembra.

import fs from "node:fs";
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { hashPassword } from "./auth.ts";
import { addDays, daysBetween, localToday, utcNow } from "./clock.ts";
import { ConfigError, loadConfig, PRODUCTION_PASSWORD_COST, readEnv } from "./config.ts";
import { openDb, type Db } from "./db/index.ts";
import { migrateDb } from "./db/migrate.ts";
import {
  assignments,
  drivers,
  maintenance_plans,
  maintenance_records,
  odometer_readings,
  sessions,
  trip_events,
  trip_positions,
  trips,
  users,
  vehicle_valuations,
  vehicles,
  work_orders,
  type Base,
  type LicenseType,
  type MaintenanceKind,
  type ValuationBasis,
  type ValuationConfidence,
  type VehicleType,
} from "./db/schema.ts";
import { toCents } from "./money.ts";
import { createRng, type Rng } from "./random.ts";
import { roundHalfEven } from "./round.ts";
import { pickCargo } from "./services/cargo.ts";
import { checkDigit } from "./services/cedula.ts";
import { addMonths, DEFAULT_PLANS, KINDS } from "./services/maintenance.ts";
import { destinationsFrom, placeNear, road, ROUTE_WEIGHTS } from "./services/roads.ts";

export const DEMO_PASSWORD = "rumbo2026";

// (tipo, marca, modelo, cantidad)
const FLEET: readonly (readonly [VehicleType, string, string, number])[] = [
  ["heavy_truck", "Hino", "Serie 500 GH", 4],
  ["heavy_truck", "Chevrolet", "FVR", 2],
  ["heavy_truck", "Hyundai", "HD120", 2],
  ["light_truck", "Chevrolet", "NPR", 6],
  ["light_truck", "Chevrolet", "NHR", 4],
  ["light_truck", "Chevrolet", "NQR", 2],
  ["light_truck", "Hino", "Dutro 300", 3],
  ["light_truck", "Hyundai", "HD78", 2],
  ["light_truck", "JAC", "N80", 1],
  ["van", "Mercedes-Benz", "Sprinter 515", 4],
  ["van", "Chevrolet", "N300 Max Cargo", 2],
  ["van", "Hyundai", "H1", 2],
  ["pickup", "Chevrolet", "D-Max", 3],
  ["pickup", "Toyota", "Hilux", 2],
  ["pickup", "Mazda", "BT-50", 1],
];

// Kilómetros por año según el tipo: los camiones de ruta recorren más.
const KM_PER_YEAR: Readonly<Record<VehicleType, readonly [number, number]>> = {
  heavy_truck: [45_000, 65_000],
  light_truck: [30_000, 45_000],
  van: [25_000, 40_000],
  pickup: [18_000, 30_000],
};

// Talleres externos (nombres inventados) y el taller propio.
const SHOPS: Readonly<Record<MaintenanceKind, readonly string[]>> = {
  oil: ["Taller interno", "Lubricadora La Merced", "Lubricadora Ricaurte"],
  brakes: ["Taller interno", "Frenos y Embragues del Sur"],
  clutch: ["Frenos y Embragues del Sur", "Taller interno"],
  tires: ["Llantas Totoracocha", "Tecnillanta Guayaquil"],
  alignment: ["Llantas Totoracocha", "Tecnillanta Guayaquil", "Alineación Rápida Austro"],
  general: ["Taller interno", "Concesionario de la marca"],
};

// Costo en USD por tipo de mantenimiento (mínimo, máximo) para un camión liviano.
const COSTS: Readonly<Record<MaintenanceKind, readonly [number, number]>> = {
  oil: [70, 140],
  brakes: [150, 420],
  clutch: [380, 950],
  tires: [900, 2600],
  alignment: [35, 70],
  general: [160, 450],
};
const COST_FACTOR: Readonly<Record<VehicleType, number>> = {
  heavy_truck: 1.8,
  light_truck: 1.0,
  van: 0.8,
  pickup: 0.6,
};

const FIRST_NAMES = [
  "Marco Vinicio", "Diego", "Fernando", "Wilson", "Patricio", "Édison", "Christian", "Fabián",
  "Holger", "Freddy", "Darwin", "Kléber", "Segundo", "Ángel", "Rubén", "Javier", "Milton",
  "Washington", "Geovanny", "Andrés", "Juan Carlos", "Luis Alberto", "Jorge Enrique",
  "María Fernanda", "Verónica", "Manuel", "Oswaldo", "Hernán", "Iván", "Rolando",
];
const SURNAMES: Readonly<Record<Base, readonly string[]>> = {
  Cuenca: [
    "Zhunio", "Pesántez", "Coronel", "Tenesaca", "Quizhpi", "Sarmiento", "Merchán", "Bermeo",
    "Cabrera", "Durán", "Morocho", "Naula", "Saquicela", "Tapia", "Uyaguari", "Vázquez",
    "Zhindón", "Avilés", "Brito", "Jara",
  ],
  Guayaquil: [
    "Alvarado", "Bajaña", "Cedeño", "Chávez", "Franco", "Macías", "Mendoza", "Mero",
    "Moreira", "Murillo", "Plúas", "Salazar", "Solórzano", "Vera", "Zambrano", "Villacís",
  ],
};
// Prefijo provincial de la cédula: casi todos de la provincia de la sede, algunos de al lado.
const CEDULA_PROVINCES: Readonly<Record<Base, readonly string[]>> = {
  Cuenca: [...Array<string>(5).fill("01"), "03", "14"],
  Guayaquil: [...Array<string>(5).fill("09"), "07", "12", "13"],
};

// Primera letra de la placa: A Azuay, U Cañar (Cuenca); G Guayas, O El Oro (Guayaquil).
const PLATE_PROVINCES: Readonly<Record<Base, string>> = { Cuenca: "AAAU", Guayaquil: "GGGO" };

const REPAIRS = [
  "Revisar fuga de aceite en el cárter",
  "Cambiar foco de stop izquierdo",
  "Revisar ruido en la suspensión delantera",
  "Cambiar plumas del parabrisas",
  "Revisar el aire acondicionado de la cabina",
  "Reparar la cerradura del furgón",
  "Cambiar la batería",
  "Revisar la luz de check engine",
  "Ajustar el freno de mano",
  "Cambiar la manguera del radiador",
  "Reparar el retrovisor derecho",
  "Revisar vibración en el volante a más de 80 km/h",
];

// Días entre un viaje y el siguiente: los camiones salen más seguido.
const TRIP_GAP_DAYS: Readonly<Record<VehicleType, readonly [number, number]>> = {
  heavy_truck: [1, 3],
  light_truck: [1, 4],
  van: [2, 6],
  pickup: [3, 8],
};

// Rumbo se empezó a usar en enero de 2026: ahí se cargó la flota.
const GO_LIVE = "2026-01-26";

// Las tablas, en el orden del resumen.
const TABLES: readonly (readonly [string, SQLiteTable])[] = [
  ["users", users],
  ["sessions", sessions],
  ["vehicles", vehicles],
  ["maintenance_plans", maintenance_plans],
  ["maintenance_records", maintenance_records],
  ["odometer_readings", odometer_readings],
  ["drivers", drivers],
  ["assignments", assignments],
  ["work_orders", work_orders],
  ["trips", trips],
  ["trip_positions", trip_positions],
  ["trip_events", trip_events],
  ["vehicle_valuations", vehicle_valuations],
];

/** Cuántas filas quedaron en cada tabla, para imprimir. */
export type SeedSummary = Record<string, number>;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type User = typeof users.$inferSelect;
type Vehicle = typeof vehicles.$inferSelect;
type Plan = typeof maintenance_plans.$inferSelect;
type MaintenanceRecord = typeof maintenance_records.$inferSelect;
type Driver = typeof drivers.$inferSelect;
type Assignment = typeof assignments.$inferSelect;
type NewWorkOrder = typeof work_orders.$inferInsert;
type NewTrip = typeof trips.$inferInsert;

/**
 * Llena una base abierta, migrada y vacía con los datos demo. No lee el reloj: hoy
 * (`today`, la fecha de Ecuador) y la hora (`now`) entran como parámetros, así se
 * puede sembrar para cualquier momento. Ninguna fecha-hora queda después de `now`.
 *
 * Los pasos y las llamadas al azar siguen el orden de las funciones del seed que
 * tenía el backend en Python. Los números no coinciden con los de Python (otro
 * generador), pero la misma `today` y `now` dan los mismos datos.
 */
export async function seedDemo(db: Db, at: { today: string; now: Date }): Promise<SeedSummary> {
  const { today, now } = at;
  // El hash es lo único asíncrono: va antes de la transacción, que es sincrónica.
  const passwordHash = await hashPassword(DEMO_PASSWORD, PRODUCTION_PASSWORD_COST);
  const rng = createRng(2026);
  db.transaction((tx) => {
    const seeded = seedUsers(tx, passwordHash, now);
    const fleet = seedVehicles(tx, rng, today);
    const plans = seedMaintenancePlans(tx, rng, today, now, fleet);
    const records = seedMaintenanceRecords(tx, rng, today, now, plans, fleet);
    seedOdometerReadings(tx, rng, today, now, fleet);
    const roster = seedDrivers(tx, rng, today);
    const history = seedAssignments(tx, rng, today, now, fleet, roster);
    const mechanics = seeded.filter((u) => u.role === "mechanic");
    seedWorkOrders(tx, rng, today, now, fleet, records, mechanics);
    seedTrips(tx, rng, today, now, fleet, history);
    // Con su propio generador: los incidentes no cambian nada de lo sembrado antes.
    seedIncidents(tx, createRng(2027), today, now);
    // También con el suyo: las valoraciones no cambian nada de lo anterior.
    seedValuations(tx, createRng(2028), today);
  });
  return summarize(db);
}

function summarize(db: Db): SeedSummary {
  const summary: SeedSummary = {};
  for (const [name, table] of TABLES) {
    summary[name] = db.select({ n: count() }).from(table).get()?.n ?? 0;
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Fechas

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Fecha y hora de Ecuador convertida a UTC, como se guarda en la base. Ecuador está
 * siempre en UTC−5, sin horario de verano: no se usa la zona de la máquina.
 */
function atLocal(day: string, hour: number, minute = 0): Date {
  return new Date(`${day}T${pad(hour)}:${pad(minute)}:00-05:00`);
}

function minusMinutes(at: Date, minutes: number): Date {
  return new Date(at.getTime() - minutes * MINUTE_MS);
}

/** Sábado o domingo. Una fecha YYYY-MM-DD no tiene zona: se lee como día de calendario. */
function isWeekend(day: string): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function firstOfYear(year: number): string {
  return `${String(year).padStart(4, "0")}-01-01`;
}

// ---------------------------------------------------------------------------
// Kilometraje

function kmPerDay(vehicle: Vehicle, today: string): number {
  const daysInUse = Math.max(daysBetween(firstOfYear(vehicle.year), today), 180);
  return vehicle.odometer_km / daysInUse;
}

/** Kilometraje aproximado que tenía el vehículo en una fecha pasada. */
function kmOn(vehicle: Vehicle, day: string, today: string): number {
  const km = vehicle.odometer_km - daysBetween(day, today) * kmPerDay(vehicle, today);
  return Math.max(roundHalfEven(km, -1), 0);
}

// ---------------------------------------------------------------------------
// Los pasos

function seedUsers(tx: Tx, passwordHash: string, now: Date): User[] {
  const demo = [
    { name: "Juan Molchanvique", email: "admin@rumbo.ec", role: "admin" },
    { name: "Jorge Calle", email: "flota@rumbo.ec", role: "fleet_manager" },
    { name: "Luis Quezada", email: "taller@rumbo.ec", role: "mechanic" },
    { name: "Byron Guamán", email: "byron.guaman@rumbo.ec", role: "mechanic" },
    { name: "Santiago Ochoa", email: "santiago.ochoa@rumbo.ec", role: "mechanic" },
  ] as const;
  return demo.map((user) =>
    tx
      .insert(users)
      .values({ ...user, password_hash: passwordHash, created_at: now })
      .returning()
      .get(),
  );
}

function makePlate(rng: Rng, base: Base, taken: Set<string>): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (;;) {
    const plate =
      rng.choice([...PLATE_PROVINCES[base]]) +
      rng.choice([...letters]) +
      rng.choice([...letters]) +
      `-${rng.randint(1000, 9999)}`;
    if (!taken.has(plate)) {
      taken.add(plate);
      return plate;
    }
  }
}

function seedVehicles(tx: Tx, rng: Rng, today: string): Vehicle[] {
  const currentYear = Number(today.slice(0, 4));
  const fleet: (typeof vehicles.$inferInsert & { year: number; odometer_km: number })[] = [];
  const taken = new Set<string>();
  for (const [type, make, model, howMany] of FLEET) {
    for (let i = 0; i < howMany; i++) {
      const base: Base = rng.random() < 0.6 ? "Cuenca" : "Guayaquil";
      const year = rng.randint(2012, 2025);
      const yearsInUse = Math.max(currentYear - year, 0) + rng.random();
      const [low, high] = KM_PER_YEAR[type];
      const plate = makePlate(rng, base, taken);
      const odometerKm = roundHalfEven(yearsInUse * rng.randint(low, high), -1);
      fleet.push({
        plate,
        make,
        model,
        year,
        type,
        base,
        odometer_km: odometerKm,
        status: "active",
        // El alta en Rumbo, cuando se cargó la flota.
        created_at: atLocal(GO_LIVE, 9, rng.randint(0, 59)),
      });
    }
  }

  // Las unidades más viejas: dos dadas de baja y una fuera de servicio.
  const oldest = [...fleet].sort((a, b) => a.year - b.year || b.odometer_km - a.odometer_km);
  for (const vehicle of oldest.slice(0, 2)) vehicle.status = "retired";
  (oldest[2] as (typeof fleet)[number]).status = "out_of_service";

  return fleet.map((vehicle) => tx.insert(vehicles).values(vehicle).returning().get());
}

/**
 * Planes por omisión para cada vehículo, con la última vez repartida en el pasado.
 * Alrededor del 10 % queda vencido: el último servicio se hizo hace un poco más que
 * el intervalo. Un par de planes vencen justo hoy. Ninguno se hizo hoy (plan §8.8).
 */
function seedMaintenancePlans(tx: Tx, rng: Rng, today: string, now: Date, fleet: Vehicle[]): Plan[] {
  const plans: (typeof maintenance_plans.$inferInsert & { interval_km: number; last_done_on: string })[] = [];
  for (const vehicle of fleet) {
    if (vehicle.status === "retired") continue;
    const rate = kmPerDay(vehicle, today);
    for (const [kind, intervalKm, intervalMonths] of DEFAULT_PLANS[vehicle.type]) {
      // Días hasta el vencimiento: manda lo que ocurra primero, fecha o km.
      let daysToDue = intervalKm / rate;
      if (intervalMonths) daysToDue = Math.min(daysToDue, intervalMonths * 30.4);
      const daysAgo = Math.max(1, Math.trunc(daysToDue * rng.uniform(0.05, 1.12)));
      const lastDoneOn = addDays(today, -daysAgo);
      plans.push({
        vehicle_id: vehicle.id,
        kind,
        interval_km: intervalKm,
        interval_months: intervalMonths,
        last_done_on: lastDoneOn,
        last_done_km: kmOn(vehicle, lastDoneOn, today),
        created_at: now,
      });
    }
  }

  const vehiclesById = new Map(fleet.map((v) => [v.id, v]));
  const vehicleOf = (plan: (typeof plans)[number]) => vehiclesById.get(plan.vehicle_id) as Vehicle;
  const rateOf = (plan: (typeof plans)[number]) => kmPerDay(vehicleOf(plan), today);

  // Uno que vence hoy por fecha (donde la fecha llega antes que los km)...
  const byDate = plans.find(
    (p) => p.interval_months && p.interval_months * 30.4 < p.interval_km / rateOf(p),
  );
  if (byDate?.interval_months) {
    byDate.last_done_on = addMonths(today, -byDate.interval_months);
    byDate.last_done_km = kmOn(vehicleOf(byDate), byDate.last_done_on, today);
  }
  // ...y otro que vence justo en el kilometraje actual.
  const byKm = plans.find((p) => !p.interval_months);
  if (byKm) {
    byKm.last_done_km = vehicleOf(byKm).odometer_km - byKm.interval_km;
    byKm.last_done_on = addDays(today, -Math.max(1, Math.trunc(byKm.interval_km / rateOf(byKm))));
  }

  return plans.map((plan) => tx.insert(maintenance_plans).values(plan).returning().get());
}

/** Historial: el último registro coincide con el plan y hay uno a tres anteriores. */
function seedMaintenanceRecords(
  tx: Tx,
  rng: Rng,
  today: string,
  now: Date,
  plans: Plan[],
  fleet: Vehicle[],
): MaintenanceRecord[] {
  const vehiclesById = new Map(fleet.map((v) => [v.id, v]));
  const records: (typeof maintenance_records.$inferInsert)[] = [];
  for (const plan of plans) {
    const vehicle = vehiclesById.get(plan.vehicle_id) as Vehicle;
    let performedOn = plan.last_done_on;
    let odometerKm = plan.last_done_km;
    const times = rng.randint(2, 4);
    for (let i = 0; i < times; i++) {
      if (performedOn < firstOfYear(vehicle.year)) break;
      const [low, high] = COSTS[plan.kind];
      const cost = rng.uniform(low, high) * COST_FACTOR[vehicle.type];
      let shop = rng.choice(SHOPS[plan.kind]);
      if (shop === "Tecnillanta Guayaquil" && vehicle.base === "Cuenca") shop = "Llantas Totoracocha";
      records.push({
        plan_id: plan.id,
        vehicle_id: vehicle.id,
        kind: plan.kind,
        performed_on: performedOn,
        odometer_km: odometerKm,
        shop,
        cost_cents: toCents(cost.toFixed(2)) as number,
        notes: "",
        created_at: now,
      });
      if (plan.interval_months) {
        performedOn = addMonths(performedOn, -plan.interval_months);
      } else {
        performedOn = addDays(performedOn, -Math.trunc((plan.interval_km as number) / kmPerDay(vehicle, today)));
      }
      performedOn = addDays(performedOn, -rng.randint(0, 20));
      odometerKm = kmOn(vehicle, performedOn, today);
    }
  }
  return records.map((record) => tx.insert(maintenance_records).values(record).returning().get());
}

/** Lectura inicial al cargar la flota en Rumbo y una lectura manual cada mes. */
function seedOdometerReadings(tx: Tx, rng: Rng, today: string, now: Date, fleet: Vehicle[]): void {
  const readings: (typeof odometer_readings.$inferInsert)[] = [];
  for (const vehicle of fleet) {
    readings.push({
      vehicle_id: vehicle.id,
      reading_km: kmOn(vehicle, GO_LIVE, today),
      recorded_at: vehicle.created_at,
      source: "initial",
    });
    if (vehicle.status === "retired") continue;
    let day = addDays(GO_LIVE, 30);
    while (day < addDays(today, -7)) {
      // Las lecturas se toman en días laborables.
      while (isWeekend(day)) day = addDays(day, 1);
      readings.push({
        vehicle_id: vehicle.id,
        reading_km: kmOn(vehicle, day, today),
        recorded_at: atLocal(day, rng.randint(7, 17), rng.randint(0, 59)),
        source: "manual",
      });
      day = addDays(day, rng.randint(26, 34));
    }
    readings.push({
      vehicle_id: vehicle.id,
      reading_km: vehicle.odometer_km,
      recorded_at: minusMinutes(now, rng.randint(20, 300)),
      source: "manual",
    });
  }
  for (const part of chunks(readings)) tx.insert(odometer_readings).values(part).run();
}

function makeCedula(rng: Rng, base: Base, taken: Set<string>): string {
  for (;;) {
    let firstNine = rng.choice(CEDULA_PROVINCES[base]) + String(rng.randint(0, 5));
    for (let i = 0; i < 6; i++) firstNine += String(rng.randint(0, 9));
    const cedula = firstNine + String(checkDigit(firstNine));
    if (!taken.has(cedula)) {
      taken.add(cedula);
      return cedula;
    }
  }
}

/** 40 conductores: 13 con licencia tipo E (pesados) y el resto tipo C. */
function seedDrivers(tx: Tx, rng: Rng, today: string): Driver[] {
  // (sede, licencia, cuántos)
  const roster: readonly (readonly [Base, LicenseType, number])[] = [
    ["Cuenca", "E", 8],
    ["Guayaquil", "E", 5],
    ["Cuenca", "C", 14],
    ["Guayaquil", "C", 13],
  ];
  const people: (typeof drivers.$inferInsert)[] = [];
  const taken = new Set<string>();
  for (const [base, licenseType, howMany] of roster) {
    for (let i = 0; i < howMany; i++) {
      const surnames = rng.sample(SURNAMES[base], 2);
      const firstName = rng.choice(FIRST_NAMES);
      const cedula = makeCedula(rng, base, taken);
      let phone = "09";
      for (let d = 0; d < 8; d++) phone += String(rng.randint(0, 9));
      const licenseExpiresOn = addDays(today, rng.randint(60, 5 * 365));
      const createdAt = atLocal(addDays(GO_LIVE, rng.randint(180, 190)), 10);
      people.push({
        first_name: firstName,
        last_name: surnames.join(" "),
        cedula,
        phone,
        license_type: licenseType,
        license_expires_on: licenseExpiresOn,
        base,
        active: true,
        created_at: createdAt,
      });
    }
  }
  // Una licencia vencida, dos por vencer y dos conductores que ya no trabajan aquí.
  const person = (i: number) => people[i] as (typeof people)[number];
  person(20).license_expires_on = addDays(today, -12);
  person(5).license_expires_on = addDays(today, 9);
  person(30).license_expires_on = addDays(today, 24);
  person(25).active = false; // Cuenca
  person(39).active = false; // Guayaquil
  return people.map((p) => tx.insert(drivers).values(p).returning().get());
}

/**
 * Un conductor por vehículo desde que se cargó la flota, con algo de historia:
 * - cada sede deja un vehículo sin conductor: su conductor anterior ya no trabaja aquí;
 * - algunas parejas de conductores se intercambiaron los vehículos a mitad de año.
 */
function seedAssignments(
  tx: Tx,
  rng: Rng,
  today: string,
  now: Date,
  fleet: Vehicle[],
  roster: Driver[],
): Assignment[] {
  const rows: (typeof assignments.$inferInsert)[] = [];
  const assign = (driver: Driver, vehicle: Vehicle, startsOn: string, endsOn: string | null = null) => {
    rows.push({ driver_id: driver.id, vehicle_id: vehicle.id, starts_on: startsOn, ends_on: endsOn, created_at: now });
  };
  const leavers = roster.filter((d) => !d.active);
  for (const base of ["Cuenca", "Guayaquil"] as const) {
    const poolE = roster.filter((d) => d.active && d.base === base && d.license_type === "E");
    const poolC = roster.filter((d) => d.active && d.base === base && d.license_type === "C");
    const baseFleet = fleet.filter((v) => v.base === base && (v.status === "active" || v.status === "in_shop"));
    // Los pesados primero; el sort es estable.
    baseFleet.sort((a, b) => Number(a.type !== "heavy_truck") - Number(b.type !== "heavy_truck"));

    const pairs: [Vehicle, Driver][] = [];
    for (const vehicle of baseFleet) {
      const pool = vehicle.type === "heavy_truck" ? poolE : poolC.length > 0 ? poolC : poolE;
      if (pool.length > 0) {
        const [driver] = pool.splice(rng.randrange(0, pool.length), 1) as [Driver];
        pairs.push([vehicle, driver]);
      }
    }

    // El último vehículo se queda sin conductor: el anterior renunció.
    const [orphan] = pairs.pop() as [Vehicle, Driver];
    const leaver = leavers.find((d) => d.base === base);
    if (leaver) {
      leavers.splice(leavers.indexOf(leaver), 1);
      assign(leaver, orphan, GO_LIVE, addDays(today, -rng.randint(20, 45)));
    }

    const swapped = new Set<number>();
    for (let i = 0; i < pairs.length - 1; i += 4) {
      const [v1, d1] = pairs[i] as [Vehicle, Driver];
      const [v2, d2] = pairs[i + 1] as [Vehicle, Driver];
      const needsE = v1.type === "heavy_truck" || v2.type === "heavy_truck";
      if (needsE && !(d1.license_type === "E" && d2.license_type === "E")) continue;
      const day = addDays(GO_LIVE, rng.randint(60, 200));
      for (const [vehicle, before, after] of [
        [v1, d2, d1],
        [v2, d1, d2],
      ] as const) {
        assign(before, vehicle, GO_LIVE, addDays(day, -1));
        assign(after, vehicle, day);
      }
      swapped.add(v1.id);
      swapped.add(v2.id);
    }

    for (const [vehicle, driver] of pairs) {
      if (!swapped.has(vehicle.id)) assign(driver, vehicle, GO_LIVE);
    }
  }
  return rows.map((row) => tx.insert(assignments).values(row).returning().get());
}

/**
 * Órdenes del último mes: completadas, en curso, abiertas y alguna cancelada. Los
 * mantenimientos que el taller interno hizo este mes salen de una orden completada,
 * así que el registro lleva el número de la orden.
 */
function seedWorkOrders(
  tx: Tx,
  rng: Rng,
  today: string,
  now: Date,
  fleet: Vehicle[],
  records: MaintenanceRecord[],
  mechanics: User[],
): void {
  const working = fleet.filter((v) => v.status === "active");
  const orders: (NewWorkOrder & { opened_at: Date })[] = [];

  const order = (vehicle: Vehicle, opened: string, fields: Omit<NewWorkOrder, "vehicle_id" | "number">) => {
    const created = {
      vehicle_id: vehicle.id,
      opened_at: atLocal(opened, rng.randint(7, 11), rng.randint(0, 59)),
      ...fields,
      number: 0, // se numeran al final, por opened_at
    };
    orders.push(created);
    return created;
  };

  // Plan §8.8: una orden de hoy no puede tener horas que todavía no pasaron. Si
  // alguna quedó después de `now`, la orden entera pasa al día anterior, con las
  // mismas horas. El azar ya se sacó, así que la secuencia no cambia.
  const notAfterNow = (created: NewWorkOrder & { opened_at: Date }) => {
    const times = [created.opened_at, created.started_at].filter((t): t is Date => t instanceof Date);
    if (!times.some((t) => t > now)) return;
    created.opened_at = new Date(created.opened_at.getTime() - DAY_MS);
    if (created.started_at) created.started_at = new Date(created.started_at.getTime() - DAY_MS);
  };

  const repairCosts = () => ({
    labor_cents: (toCents(rng.randint(15, 80)) as number),
    parts_cents: toCents(rng.uniform(10, 300).toFixed(2)) as number,
  });

  // Completadas: los mantenimientos recientes del taller interno y algunas reparaciones.
  const recent = records.filter((r) => r.shop === "Taller interno" && daysBetween(r.performed_on, today) <= 30);
  const vehiclesById = new Map(fleet.map((v) => [v.id, v]));
  const fromOrders: [MaintenanceRecord, NewWorkOrder][] = [];
  for (const record of recent) {
    const opened = addDays(record.performed_on, -rng.randint(0, 2));
    // La mano de obra es el 35 % del costo; los repuestos, el resto.
    const laborCents = toCents(((record.cost_cents / 100) * 0.35).toFixed(2)) as number;
    const fields = {
      plan_id: record.plan_id,
      description: KINDS[record.kind],
      priority: rng.choice(["medium", "medium", "high"] as const),
      status: "completed" as const,
      assignee_id: rng.choice(mechanics).id,
      labor_cents: laborCents,
      parts_cents: record.cost_cents - laborCents,
      started_at: atLocal(record.performed_on, 8, rng.randint(0, 59)),
      completed_at: atLocal(record.performed_on, rng.randint(12, 17), rng.randint(0, 59)),
    };
    fromOrders.push([record, order(vehiclesById.get(record.vehicle_id) as Vehicle, opened, fields)]);
  }
  for (let i = 0; i < 6; i++) {
    const day = addDays(today, -rng.randint(4, 30));
    const vehicle = rng.choice(working);
    const fields = {
      description: rng.choice(REPAIRS),
      priority: rng.choice(["low", "medium", "high"] as const),
      status: "completed" as const,
      assignee_id: rng.choice(mechanics).id,
      started_at: atLocal(day, 13, rng.randint(0, 59)),
      completed_at: atLocal(addDays(day, 1), 11, rng.randint(0, 59)),
      ...repairCosts(),
    };
    order(vehicle, day, fields);
  }

  // En curso: esas unidades están en el taller.
  const inShop = rng.sample(working, 3);
  for (const vehicle of inShop) {
    const day = addDays(today, -rng.randint(0, 3));
    vehicle.status = "in_shop";
    const fields = {
      description: rng.choice(REPAIRS),
      priority: "high" as const,
      status: "in_progress" as const,
      assignee_id: rng.choice(mechanics).id,
      started_at: atLocal(day, 14, rng.randint(0, 59)),
      ...repairCosts(),
    };
    notAfterNow(order(vehicle, day, fields));
  }
  tx.update(vehicles)
    .set({ status: "in_shop" })
    .where(inArray(vehicles.id, inShop.map((v) => v.id)))
    .run();

  // Abiertas: algunas todavía sin mecánico.
  for (let n = 0; n < 6; n++) {
    const vehicle = rng.choice(working.filter((v) => v.status === "active"));
    const day = addDays(today, -rng.randint(0, 6));
    const fields = {
      description: rng.choice(REPAIRS),
      priority: rng.choice(["low", "medium"] as const),
      status: "open" as const,
      assignee_id: n % 2 ? rng.choice(mechanics).id : null,
    };
    notAfterNow(order(vehicle, day, fields));
  }

  for (let i = 0; i < 2; i++) {
    const day = addDays(today, -rng.randint(8, 25));
    const vehicle = rng.choice(working);
    const fields = {
      description: rng.choice(REPAIRS),
      priority: "low" as const,
      status: "cancelled" as const,
      cancelled_at: atLocal(addDays(day, 1), 9, rng.randint(0, 59)),
    };
    order(vehicle, day, fields);
  }

  // La última semana del taller: una reparación que entró y salió, y una orden
  // cancelada. Así el reporte semanal siempre tiene de qué hablar.
  const repairDay = addDays(today, -rng.randint(4, 6));
  const repair = {
    description: rng.choice(REPAIRS),
    priority: rng.choice(["medium", "high"] as const),
    status: "completed" as const,
    assignee_id: rng.choice(mechanics).id,
    started_at: atLocal(repairDay, 13, rng.randint(0, 59)),
    completed_at: atLocal(addDays(repairDay, rng.randint(1, 2)), 11, rng.randint(0, 59)),
    ...repairCosts(),
  };
  order(rng.choice(working.filter((v) => v.status === "active")), repairDay, repair);
  const cancelDay = addDays(today, -rng.randint(3, 6));
  const cancelled = {
    description: rng.choice(REPAIRS),
    priority: "low" as const,
    status: "cancelled" as const,
    cancelled_at: atLocal(addDays(cancelDay, 1), 9, rng.randint(0, 59)),
  };
  order(rng.choice(working), cancelDay, cancelled);

  // Numeradas por opened_at; el sort es estable.
  orders.sort((a, b) => a.opened_at.getTime() - b.opened_at.getTime());
  orders.forEach((created, i) => {
    created.number = i + 1;
  });
  for (const part of chunks(orders)) tx.insert(work_orders).values(part).run();
  for (const [record, created] of fromOrders) {
    tx.update(maintenance_records)
      .set({ notes: `${workOrderCode(created.number)}: ${created.description}` })
      .where(eq(maintenance_records.id, record.id))
      .run();
  }
}

// El código que ve el usuario: OT-0007.
function workOrderCode(number: number): string {
  return `OT-${String(number).padStart(4, "0")}`;
}

type Route = { destination: string; km: number; hours: number; weight: number };

/**
 * Los destinos desde una sede, del más frecuente al menos. Los km y las horas vienen
 * de las carreteras (services/roads.ts). El sort es estable: en un empate queda el
 * orden de las carreteras, del que depende el sorteo.
 */
function routesFrom(base: Base): Route[] {
  const weights = ROUTE_WEIGHTS[base] ?? {};
  return destinationsFrom(base)
    .filter((r) => r.destination in weights)
    .map((r) => ({ destination: r.destination, km: r.km, hours: r.hours, weight: weights[r.destination] as number }))
    .sort((a, b) => b.weight - a.weight);
}

/**
 * Seis meses de viajes de ida y vuelta, con el conductor asignado en cada fecha.
 * Cuatro vehículos están en ruta ahora mismo.
 */
function seedTrips(tx: Tx, rng: Rng, today: string, now: Date, fleet: Vehicle[], history: Assignment[]): void {
  const driverOn = (vehicle: Vehicle, day: string): number | null => {
    const found = history.find(
      (a) => a.vehicle_id === vehicle.id && a.starts_on <= day && (a.ends_on ?? day) >= day,
    );
    return found ? found.driver_id : null;
  };

  const trip = (
    vehicle: Vehicle,
    driverId: number,
    origin: string,
    destination: string,
    route: Route,
    day: string,
    hour: number,
    startKm: number,
  ): NewTrip & { end_km: number } => {
    const departed = atLocal(day, hour, rng.randint(0, 59));
    const [client, cargo, weightKg] = pickCargo(rng, origin, vehicle.type);
    const arrived = new Date(departed.getTime() + route.hours * rng.uniform(0.9, 1.25) * HOUR_MS);
    return {
      vehicle_id: vehicle.id,
      driver_id: driverId,
      origin,
      destination,
      departed_at: departed,
      arrived_at: arrived,
      start_km: startKm,
      end_km: startKm + route.km + rng.randint(-2, 6),
      client,
      cargo,
      weight_kg: weightKg,
      created_at: departed,
    };
  };

  /**
   * Las idas y vueltas de un vehículo, armadas hacia atrás: la última vuelta llega el
   * último día (o el anterior) y cada viaje termina antes de que empiece el siguiente,
   * con el recorrido local en medio. Así la semana pasada nunca queda vacía; lo que se
   * corta, cuando el kilometraje ya no da, es la historia más vieja.
   */
  const roundTrips = (vehicle: Vehicle, lastDay: string): NewTrip[] => {
    const routes = routesFrom(vehicle.base);
    const firstDay = addDays(today, -180);
    const floorKm = kmOn(vehicle, firstDay, today);
    // Lo más que puede marcar el odómetro al final de cada vuelta.
    let ceilingKm = kmOn(vehicle, lastDay, today);
    let back = addDays(lastDay, -rng.randint(0, 1));
    const planned: NewTrip[][] = [];
    for (;;) {
      const route = rng.choices(
        routes,
        routes.map((r) => r.weight),
      );
      const out = route.hours < 2 ? back : addDays(back, -1);
      if (out < firstDay) break;
      const driverId = driverOn(vehicle, out);
      if (driverId === null || driverOn(vehicle, back) !== driverId) {
        back = addDays(back, -1);
        continue;
      }
      // Lo más que puede sumar una ida y vuelta: dos veces la ruta, más 6 km de
      // desvío en cada tramo y hasta 15 km entre la llegada y la vuelta.
      const startKm = ceilingKm - rng.randint(5, 40) - (2 * route.km + 2 * 6 + 15);
      if (startKm < floorKm) break;
      const going = trip(vehicle, driverId, vehicle.base, route.destination, route, out, 6, startKm);
      const coming = trip(
        vehicle,
        driverId,
        route.destination,
        vehicle.base,
        route,
        back,
        14,
        going.end_km + rng.randint(0, 15),
      );
      planned.push([going, coming]);
      ceilingKm = startKm;
      const [minGap, maxGap] = TRIP_GAP_DAYS[vehicle.type];
      back = addDays(out, -rng.randint(minGap, maxGap));
    }
    // Del más viejo al más nuevo, como si se hubieran registrado en orden.
    return planned.reverse().flat();
  };

  const rows: NewTrip[] = [];
  const onTheRoad = new Set(
    rng.sample(
      fleet.filter((v) => v.status === "active" && driverOn(v, today) !== null),
      4,
    ),
  );
  for (const vehicle of fleet) {
    if (vehicle.status === "retired") continue;
    let lastDay = addDays(today, -1);
    if (vehicle.status === "out_of_service") lastDay = addDays(today, -60);
    else if (vehicle.status === "in_shop") lastDay = addDays(today, -4);
    rows.push(...roundTrips(vehicle, lastDay));

    if (onTheRoad.has(vehicle)) {
      const route = routesFrom(vehicle.base)[0] as Route;
      const departed = minusMinutes(now, rng.randint(30, 150));
      const [client, cargo, weightKg] = pickCargo(rng, vehicle.base, vehicle.type);
      rows.push({
        vehicle_id: vehicle.id,
        driver_id: driverOn(vehicle, today) as number,
        origin: vehicle.base,
        destination: route.destination,
        departed_at: departed,
        start_km: vehicle.odometer_km,
        client,
        cargo,
        weight_kg: weightKg,
        created_at: departed,
      });
    }
  }
  for (const part of chunks(rows)) tx.insert(trips).values(part).run();
}

// ---------------------------------------------------------------------------
// Incidentes

// [tipo, detalle, demora mínima y máxima en minutos]: paradas que el GPS ya despejó,
// en viajes de las dos últimas semanas.
const ROAD_STOPS = [
  ["road_blocked", "Derrumbe en la vía, paso a un carril", 30, 70],
  ["weather", "Neblina densa", 10, 25],
  ["roadworks", "Control policial", 8, 20],
  ["no_signal", "Sin señal GPS", 10, 15],
  ["long_stop", "Parada no programada", 20, 35],
] as const;

/**
 * Unos diez incidentes: cinco paradas de vía ya cerradas, uno cerrado sin orden, dos
 * que abrieron una orden de las que siguen abiertas, y dos por decidir: uno que
 * detuvo a un camión en ruta y otro en la base. Lee lo ya sembrado; no lo cambia.
 */
function seedIncidents(tx: Tx, rng: Rng, today: string, now: Date): void {
  const manager = tx.select().from(users).where(eq(users.role, "fleet_manager")).get();
  const recent = tx
    .select({ trip: trips, first_name: drivers.first_name, last_name: drivers.last_name })
    .from(trips)
    .innerJoin(drivers, eq(drivers.id, trips.driver_id))
    .where(and(isNotNull(trips.arrived_at), gte(trips.departed_at, atLocal(addDays(today, -14), 0))))
    .orderBy(asc(trips.departed_at), asc(trips.id))
    .all();
  const rows: (typeof trip_events.$inferInsert)[] = [];
  // Un momento del viaje y el lugar de la carretera por donde iba entonces.
  const during = (trip: typeof trips.$inferSelect, low: number, high: number): [Date, string] => {
    const end = (trip.arrived_at ?? now).getTime();
    const share = rng.uniform(low, high);
    const at = new Date(trip.departed_at.getTime() + (end - trip.departed_at.getTime()) * share);
    const r = road(trip.origin, trip.destination);
    return [at, r ? placeNear(r, r.km * share) : trip.destination];
  };

  // Las paradas de vía: el GPS las reporta y las despeja.
  for (const [kind, detail, low, high] of ROAD_STOPS) {
    const { trip } = rng.choice(recent);
    const [occurred, place] = during(trip, 0.2, 0.6);
    const delay = rng.randint(low, high);
    rows.push({
      vehicle_id: trip.vehicle_id,
      trip_id: trip.id,
      kind: "incident",
      occurred_at: occurred,
      place,
      detail,
      delay_minutes: delay,
      cleared_at: new Date(Math.min(occurred.getTime() + delay * MINUTE_MS, (trip.arrived_at as Date).getTime())),
      incident_kind: kind,
      severity: "can_continue",
      status: "closed",
      source: "gps",
    });
  }

  // Uno cerrado sin orden: se enfrió y siguió.
  const cooled = rng.choice(recent);
  const [cooledAt, cooledPlace] = during(cooled.trip, 0.3, 0.5);
  rows.push({
    vehicle_id: cooled.trip.vehicle_id,
    trip_id: cooled.trip.id,
    kind: "incident",
    occurred_at: cooledAt,
    place: cooledPlace,
    detail: "Motor sobrecalentado en la subida",
    cleared_at: new Date(cooledAt.getTime() + 35 * MINUTE_MS),
    incident_kind: "overheating",
    severity: "can_continue",
    status: "closed",
    source: "driver",
    reported_by: `${cooled.first_name} ${cooled.last_name}`,
    resolution: "Se enfrió en la parada y siguió; revisar el refrigerante en el próximo servicio",
  });

  // Dos que abrieron una de las órdenes que siguen abiertas, sin plan (reparaciones).
  const open = tx
    .select({ order: work_orders, base: vehicles.base })
    .from(work_orders)
    .innerJoin(vehicles, eq(vehicles.id, work_orders.vehicle_id))
    .where(and(inArray(work_orders.status, ["open", "in_progress"]), isNull(work_orders.plan_id)))
    .orderBy(asc(work_orders.number))
    .all()
    .slice(0, 2);
  open.forEach(({ order, base }, i) => {
    rows.push({
      vehicle_id: order.vehicle_id,
      kind: "incident",
      occurred_at: minusMinutes(order.opened_at, rng.randint(30, 90)),
      place: `Base ${base}`,
      detail: order.description,
      incident_kind: i === 0 ? "mechanical" : "electrical",
      severity: i === 0 ? "must_stop" : "can_continue",
      status: "ordered",
      source: "manager",
      reported_by: manager?.name ?? "",
      work_order_id: order.id,
    });
  });

  // Por decidir: un camión en ruta que tuvo que parar.
  const onTheRoad = tx
    .select({ trip: trips, first_name: drivers.first_name, last_name: drivers.last_name })
    .from(trips)
    .innerJoin(drivers, eq(drivers.id, trips.driver_id))
    .where(isNull(trips.arrived_at))
    .orderBy(asc(trips.id))
    .get();
  if (onTheRoad) {
    const { trip } = onTheRoad;
    const [occurred, place] = during(trip, 0.6, 0.8);
    rows.push({
      vehicle_id: trip.vehicle_id,
      trip_id: trip.id,
      kind: "incident",
      occurred_at: occurred,
      place,
      detail: "Frenos sobrecalentados. Olor a quemado y pedal largo al bajar; el conductor detuvo el camión",
      incident_kind: "overheating",
      severity: "must_stop",
      status: "pending",
      source: "driver",
      reported_by: `${onTheRoad.first_name} ${onTheRoad.last_name}`,
    });
  }

  // Y uno en la base, que puede seguir: un camión que hoy no ha salido.
  const busy = new Set(rows.filter((r) => r.status === "pending").map((r) => r.vehicle_id));
  const idle = tx
    .select()
    .from(vehicles)
    .where(eq(vehicles.status, "active"))
    .orderBy(asc(vehicles.plate))
    .all()
    .find((v) => !busy.has(v.id) && !tx.select().from(trips).where(and(eq(trips.vehicle_id, v.id), isNull(trips.arrived_at))).get());
  if (idle) {
    rows.push({
      vehicle_id: idle.id,
      kind: "incident",
      occurred_at: minusMinutes(now, rng.randint(60, 180)),
      place: `Base ${idle.base}`,
      detail: "Stop derecho no prende",
      incident_kind: "electrical",
      severity: "can_continue",
      status: "pending",
      source: "mechanic",
      reported_by: "",
    });
  }

  // En el orden en que ocurrieron: los ids siguen al tiempo, como si se hubieran reportado así.
  rows.sort((a, b) => (a.occurred_at as Date).getTime() - (b.occurred_at as Date).getTime());
  if (rows.length) tx.insert(trip_events).values(rows).run();
}

// SQLite limita cuántos parámetros lleva una consulta: los inserts grandes van por partes.
const CHUNK = 500;

function* chunks<T>(rows: T[]): Generator<T[]> {
  for (let i = 0; i < rows.length; i += CHUNK) yield rows.slice(i, i + CHUNK);
}

// ---------------------------------------------------------------------------
// Como programa: la base, desde cero


// ---------------------------------------------------------------------------
// Valoraciones

// El valor de mercado: un precio de referencia de nuevo, en dólares, y cómo se
// valoró cada modelo. Calibrado con anuncios de PatioTuerca y Cari Autos de 2026; los
// modelos con pocos anuncios en Ecuador quedan como estimados de confianza baja.
const MARKET: Readonly<Record<string, readonly [newUsd: number, basis: ValuationBasis, confidence: ValuationConfidence]>> = {
  "Serie 500 GH": [115_000, "comparables", "medium"],
  FVR: [90_000, "comparables", "medium"],
  HD120: [70_000, "estimated", "low"],
  NPR: [45_000, "comparables", "high"],
  NHR: [34_000, "estimated", "low"],
  NQR: [55_000, "estimated", "low"],
  "Dutro 300": [45_000, "comparables", "medium"],
  HD78: [48_000, "comparables", "medium"],
  N80: [40_000, "estimated", "low"],
  "Sprinter 515": [73_000, "estimated", "low"],
  "N300 Max Cargo": [17_000, "comparables", "medium"],
  H1: [42_000, "comparables", "medium"],
  "D-Max": [34_000, "comparables", "medium"],
  Hilux: [45_000, "comparables", "high"],
  "BT-50": [52_000, "comparables", "medium"],
};

// Cuánto conserva cada año: los camiones pesados se deprecian más despacio.
const KEEPS_PER_YEAR: Readonly<Record<VehicleType, number>> = {
  heavy_truck: 0.93,
  light_truck: 0.92,
  van: 0.9,
  pickup: 0.9,
};

const VALUATION_NOTES: Readonly<Record<ValuationBasis, string>> = {
  comparables: "Anuncios comparables en PatioTuerca y Cari Autos, ajustados por año y kilometraje.",
  estimated: "Estimado: hay pocos anuncios de este modelo en Ecuador.",
  appraisal: "Avalúo profesional.",
};

/**
 * Una valoración de hace pocos días y otra de hace seis meses para cada vehículo que
 * no está dado de baja. El valor baja con la edad y el kilometraje; uno fuera de
 * servicio vale como está, un 60 %.
 */
function seedValuations(tx: Tx, rng: Rng, today: string): void {
  const fleet = tx.select().from(vehicles).where(ne(vehicles.status, "retired")).orderBy(asc(vehicles.id)).all();
  for (const vehicle of fleet) {
    const [newUsd, basis, confidence] = MARKET[vehicle.model] ?? [40_000, "estimated", "low"];
    const latest = addDays(today, -rng.randint(1, 20));
    const days = [addMonths(latest, -6), latest].filter((day) => day >= GO_LIVE);
    for (const day of days) {
      const age = Math.max(daysBetween(`${vehicle.year}-07-01`, day) / 365, 0.3);
      const kmFactor = Math.max(0.6, 1 - kmOn(vehicle, day, today) / 2_000_000);
      const stopped = day === latest && vehicle.status === "out_of_service";
      const usd = newUsd * KEEPS_PER_YEAR[vehicle.type] ** age * kmFactor * rng.uniform(0.95, 1.05) * (stopped ? 0.6 : 1);
      tx.insert(vehicle_valuations)
        .values({
          vehicle_id: vehicle.id,
          valued_on: day,
          // Redondeado a 100 dólares, como el Excel de valoraciones.
          value_cents: Math.round(usd / 100) * 100 * 100,
          basis,
          confidence,
          notes: VALUATION_NOTES[basis] + (stopped ? " Fuera de servicio: valor tal como está." : ""),
          created_at: atLocal(day, 10, rng.randint(0, 59)),
        })
        .run();
    }
  }
}

/**
 * Borra el archivo de la base y sus compañeros. Si queda una migración reescrita
 * aplicada, Drizzle no la vuelve a correr; empezar de cero deja la base igual a la
 * de una carpeta recién creada.
 */
function removeDatabase(file: string): void {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(file + suffix, { force: true });
  }
}

async function main(): Promise<void> {
  let databasePath: string;
  try {
    databasePath = loadConfig(readEnv()).databasePath;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }

  try {
    removeDatabase(databasePath);
  } catch {
    // En Windows no se puede borrar un archivo abierto por otro proceso.
    console.error(`No se pudo borrar ${databasePath}: ¿está corriendo el servidor? Detenlo y vuelve a sembrar.`);
    process.exit(1);
  }

  const db = openDb(databasePath);
  try {
    migrateDb(db);
    const summary = await seedDemo(db, { today: localToday(), now: utcNow() });
    const width = Math.max(...Object.keys(summary).map((name) => name.length));
    for (const [name, rows] of Object.entries(summary)) {
      console.log(`  ${name.padEnd(width)}  ${rows}`);
    }
  } finally {
    db.$client.close();
  }
  console.log(`Datos de prueba cargados. Contraseña de los usuarios demo: ${DEMO_PASSWORD}`);
}

if (import.meta.main) {
  await main();
}
