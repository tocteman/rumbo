// Reglas de los viajes.
//
// - El conductor tiene que estar asignado al vehículo el día de la salida, en hora
//   de Ecuador.
// - Un viaje va por una carretera conocida (plan §8.19).
// - Un vehículo en taller o fuera de servicio no sale de viaje.
// - Un vehículo no puede tener dos viajes abiertos.
// - Al cerrar el viaje, los km de llegada pasan a ser el kilometraje del vehículo.
//
// El cierre a mano y la llegada del GPS usan el mismo closeTrip.

import { and, eq, isNull } from "drizzle-orm";
import { toLocalDate } from "../clock.ts";
import type { Db, Tx } from "../db/index.ts";
import { drivers, odometer_readings, trip_events, trips, vehicles } from "../db/schema.ts";
import { fail } from "../errors.ts";
import { assignmentOn } from "./assignments.ts";
import { fullName, type Driver } from "./drivers.ts";
import { road } from "./roads.ts";
import type { Vehicle } from "./vehicles.ts";

export const CITIES = ["Azogues", "Cuenca", "Gualaceo", "Guayaquil", "Loja", "Machala", "Paute"] as const;
export type City = (typeof CITIES)[number];

export type Trip = typeof trips.$inferSelect;

export type TripFields = {
  origin: string;
  destination: string;
  departedAt: Date;
  startKm?: number | null; // por omisión, el kilometraje del vehículo
  client?: string;
  cargo?: string;
  weightKg?: number;
};

/** El viaje, o 404. */
export function getTripOr404(db: Db | Tx, tripId: number): Trip {
  const trip = db.select().from(trips).where(eq(trips.id, tripId)).get();
  if (!trip) fail(404, "Viaje no encontrado");
  return trip;
}

/** El viaje abierto del vehículo, si tiene uno. */
export function openTripOf(db: Db | Tx, vehicleId: number): Trip | undefined {
  return db
    .select()
    .from(trips)
    .where(and(eq(trips.vehicle_id, vehicleId), isNull(trips.arrived_at)))
    .get();
}

/** Abre un viaje. Los errores salen en este orden. */
export function openTrip(tx: Tx, vehicle: Vehicle, driver: Driver, fields: TripFields): Trip {
  const { origin, destination, departedAt } = fields;
  if (origin === destination) fail(409, "El origen y el destino son la misma ciudad");
  if (road(origin, destination) === null) fail(422, `No hay carretera de ${origin} a ${destination}`);
  if (vehicle.status !== "active") fail(409, `El vehículo ${vehicle.plate} no está disponible para viajar`);
  if (openTripOf(tx, vehicle.id)) fail(409, `El vehículo ${vehicle.plate} ya está en un viaje`);

  const assignment = assignmentOn(tx, vehicle.id, toLocalDate(departedAt));
  if (!assignment || assignment.driver_id !== driver.id) {
    fail(409, `${fullName(driver)} no está asignado a ${vehicle.plate} en esa fecha`);
  }

  return tx
    .insert(trips)
    .values({
      vehicle_id: vehicle.id,
      driver_id: driver.id,
      origin,
      destination,
      departed_at: departedAt,
      start_km: fields.startKm ?? vehicle.odometer_km,
      client: fields.client ?? "",
      cargo: fields.cargo ?? "",
      weight_kg: fields.weightKg ?? 0,
    })
    .returning()
    .get();
}

/**
 * Cierra el viaje: los km de llegada pasan al vehículo, quedan como lectura del
 * odómetro y los incidentes abiertos se despejan a la hora de llegada (plan §8.18).
 * Quien llama publica `closed` después de la transacción.
 */
export function closeTrip(tx: Tx, trip: Trip, arrivedAt: Date, endKm: number): Trip {
  if (trip.arrived_at !== null) fail(409, "El viaje ya está cerrado");
  if (arrivedAt.getTime() < trip.departed_at.getTime()) fail(409, "La llegada no puede ser anterior a la salida");
  if (endKm < trip.start_km) fail(422, "El kilometraje final no puede ser menor que el inicial");

  const closed = tx
    .update(trips)
    .set({ arrived_at: arrivedAt, end_km: endKm })
    .where(eq(trips.id, trip.id))
    .returning()
    .get();
  if (!closed) throw new Error(`El viaje ${trip.id} no existe`);
  // La llegada es la lectura más reciente del odómetro.
  tx.update(vehicles).set({ odometer_km: endKm }).where(eq(vehicles.id, trip.vehicle_id)).run();
  tx.insert(odometer_readings)
    .values({ vehicle_id: trip.vehicle_id, reading_km: endKm, recorded_at: arrivedAt, source: "trip" })
    .run();
  tx.update(trip_events)
    .set({ cleared_at: arrivedAt })
    .where(and(eq(trip_events.trip_id, trip.id), eq(trip_events.kind, "incident"), isNull(trip_events.cleared_at)))
    .run();
  return closed;
}

/** Los viajes con la placa y el nombre del conductor, para la lista y las respuestas. */
export function selectTrips(db: Db | Tx) {
  return db
    .select({ trip: trips, plate: vehicles.plate, first_name: drivers.first_name, last_name: drivers.last_name })
    .from(trips)
    .innerJoin(vehicles, eq(vehicles.id, trips.vehicle_id))
    .innerJoin(drivers, eq(drivers.id, trips.driver_id));
}

type TripRow = { trip: Trip; plate: string; first_name: string; last_name: string };

/** El viaje como lo devuelve la API, con las fechas-hora en UTC con Z. */
export function tripOut({ trip, plate, ...driver }: TripRow) {
  return {
    id: trip.id,
    vehicle_id: trip.vehicle_id,
    plate,
    driver_id: trip.driver_id,
    driver_name: fullName(driver),
    // Lo guardado se muestra tal cual, aunque la ciudad ya no se ofrezca (Quito).
    origin: trip.origin,
    destination: trip.destination,
    departed_at: trip.departed_at.toISOString(),
    arrived_at: trip.arrived_at?.toISOString() ?? null,
    start_km: trip.start_km,
    end_km: trip.end_km,
    distance_km: trip.end_km === null ? null : trip.end_km - trip.start_km,
    client: trip.client,
    cargo: trip.cargo,
    weight_kg: trip.weight_kg,
  };
}

/** Un viaje como lo devuelve la API. */
export function loadTripOut(db: Db | Tx, tripId: number) {
  const row = selectTrips(db).where(eq(trips.id, tripId)).get();
  if (!row) throw new Error(`El viaje ${tripId} no existe`);
  return tripOut(row);
}
