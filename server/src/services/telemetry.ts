// Lo que manda el GPS de los camiones: posiciones, eventos, salidas y llegadas.
//
// Las salidas y las llegadas pasan por las mismas reglas de los viajes que usa el
// jefe de flota (services/trips.ts): el GPS no se salta ninguna.

import { and, asc, desc, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { localToday, utcNow } from "../clock.ts";
import type { Db, Tx } from "../db/index.ts";
import { trip_events, trip_positions, trips, vehicles, type EventKind } from "../db/schema.ts";
import { fail } from "../errors.ts";
import type { Rng } from "../random.ts";
import { assignmentOn } from "./assignments.ts";
import { pickCargo } from "./cargo.ts";
import { getDriverOr404 } from "./drivers.ts";
import { incidentView, latestPosition, openIncidents, openTrips, type TripEvent } from "./live.ts";
import { road } from "./roads.ts";
import { closeTrip, getTripOr404, openTrip, type Trip } from "./trips.ts";
import type { Vehicle } from "./vehicles.ts";

// Las posiciones de los viajes que terminaron hace más que esto se borran: ya no se
// dibujan y la tabla crecería sin fin con el simulador encendido día y noche.
export const KEEP_POSITIONS_MS = 48 * 60 * 60 * 1000;

/** Dónde está un vehículo que no está en viaje: donde terminó el último, o su sede. */
export function currentCity(db: Db | Tx, vehicle: Vehicle): [city: string, arrivedAt: Date | null] {
  const last = db
    .select({ destination: trips.destination, arrived_at: trips.arrived_at })
    .from(trips)
    .where(and(eq(trips.vehicle_id, vehicle.id), isNotNull(trips.arrived_at)))
    .orderBy(desc(trips.arrived_at), desc(trips.id))
    .get();
  if (!last) return [vehicle.base, null];
  return [last.destination, last.arrived_at];
}

/** Lo que el simulador necesita para retomar: viajes abiertos y vehículos libres. */
export function state(db: Db | Tx) {
  const today = localToday();
  const busy = new Set<number>();
  const open = openTrips(db).map(({ trip, plate, vehicle_type, base }) => {
    busy.add(trip.vehicle_id);
    return {
      id: trip.id,
      vehicle_id: trip.vehicle_id,
      plate,
      vehicle_type,
      base,
      origin: trip.origin,
      destination: trip.destination,
      departed_at: trip.departed_at.toISOString(),
      km: latestPosition(db, trip.id)?.km ?? null,
      incidents: openIncidents(db, trip.id).map(incidentView),
    };
  });
  const idle = db
    .select()
    .from(vehicles)
    .where(eq(vehicles.status, "active"))
    .orderBy(asc(vehicles.id))
    .all()
    .filter((vehicle) => !busy.has(vehicle.id))
    .map((vehicle) => {
      const [city, arrivedAt] = currentCity(db, vehicle);
      return {
        id: vehicle.id,
        plate: vehicle.plate,
        type: vehicle.type,
        base: vehicle.base,
        city,
        // Hoy en Ecuador, no en UTC.
        has_driver: assignmentOn(db, vehicle.id, today) !== undefined,
        last_arrived_at: arrivedAt?.toISOString() ?? null,
      };
    });
  return { server_time: utcNow().toISOString(), trips: open, vehicles: idle };
}

/** El viaje en ruta: 404 si no existe, 409 si ya llegó. */
export function getOpenTrip(db: Db | Tx, tripId: number): Trip {
  const trip = getTripOr404(db, tripId);
  if (trip.arrived_at !== null) fail(409, "El viaje ya está cerrado");
  return trip;
}

export type PositionFields = {
  lat: number;
  lon: number;
  km: number;
  speedKmh: number;
  recordedAt: Date | null;
};

export function recordPosition(db: Db | Tx, trip: Trip, fields: PositionFields): void {
  const now = utcNow();
  // Un reloj adelantado en el equipo no pone posiciones en el futuro.
  const at = fields.recordedAt !== null && fields.recordedAt.getTime() < now.getTime() ? fields.recordedAt : now;
  db.insert(trip_positions)
    .values({
      trip_id: trip.id,
      recorded_at: at,
      lat: fields.lat,
      lon: fields.lon,
      km: fields.km,
      speed_kmh: fields.speedKmh,
    })
    .run();
}

export type EventFields = {
  place?: string;
  detail?: string;
  delayMinutes?: number | null;
  incidentId?: number | null;
};

export function recordEvent(tx: Tx, trip: Trip, kind: EventKind, fields: EventFields = {}): TripEvent {
  const now = utcNow();
  let place = fields.place ?? "";
  let detail = fields.detail ?? "";
  if (kind === "incident_cleared") {
    const incident =
      fields.incidentId === undefined || fields.incidentId === null
        ? undefined
        : tx.select().from(trip_events).where(eq(trip_events.id, fields.incidentId)).get();
    if (!incident || incident.trip_id !== trip.id || incident.kind !== "incident") {
      fail(404, "Incidente no encontrado");
    }
    if (incident.cleared_at !== null) fail(409, "El incidente ya estaba despejado");
    tx.update(trip_events).set({ cleared_at: now }).where(eq(trip_events.id, incident.id)).run();
    place ||= incident.place;
    detail ||= incident.detail;
  }
  return tx
    .insert(trip_events)
    .values({
      trip_id: trip.id,
      kind,
      occurred_at: now,
      place,
      detail,
      // La demora solo cuenta en un incidente.
      delay_minutes: kind === "incident" ? (fields.delayMinutes ?? null) : null,
    })
    .returning()
    .get();
}

/**
 * El camión sale de la ciudad donde está hacia `destination`, con su conductor de
 * hoy. Antes de las reglas de openTrip, el GPS comprueba la carretera (409, no el
 * 422 del alta manual) y el conductor de hoy, en ese orden.
 */
export function depart(tx: Tx, vehicle: Vehicle, destination: string, rng: Rng): { trip: Trip; event: TripEvent } {
  const [origin] = currentCity(tx, vehicle);
  if (road(origin, destination) === null) fail(409, `No hay carretera de ${origin} a ${destination}`);
  const assignment = assignmentOn(tx, vehicle.id, localToday());
  if (!assignment) fail(409, `El vehículo ${vehicle.plate} no tiene conductor asignado hoy`);
  const [client, cargo, weightKg] = pickCargo(rng, origin, vehicle.type);
  const trip = openTrip(tx, vehicle, getDriverOr404(tx, assignment.driver_id), {
    origin,
    destination,
    departedAt: utcNow(),
    client,
    cargo,
    weightKg,
  });
  const event = recordEvent(tx, trip, "departed", { place: origin, detail: `hacia ${destination}` });
  return { trip, event };
}

/**
 * El camión llegó. Sin `endKm`, los km de la carretera. closeTrip despeja los
 * incidentes abiertos; aquí se agrega el evento `arrived` y se podan las posiciones.
 * Devuelve el viaje ya cerrado, para el mensaje de la bitácora.
 */
export function arrive(tx: Tx, trip: Trip, endKm: number | null): { trip: Trip; event: TripEvent } {
  const r = road(trip.origin, trip.destination);
  const closed = closeTrip(tx, trip, utcNow(), endKm ?? trip.start_km + (r ? r.km : 0));
  const event = recordEvent(tx, closed, "arrived", { place: closed.destination });
  prunePositions(tx);
  return { trip: closed, event };
}

/** Borra las posiciones de todos los viajes que terminaron hace más de 48 horas. */
export function prunePositions(db: Db | Tx): void {
  const cutoff = new Date(utcNow().getTime() - KEEP_POSITIONS_MS);
  const oldTrips = db.select({ id: trips.id }).from(trips).where(lt(trips.arrived_at, cutoff));
  db.delete(trip_positions).where(inArray(trip_positions.trip_id, oldTrips)).run();
}
