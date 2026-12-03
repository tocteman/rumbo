// Lo que ve el despachador en «En vivo»: los viajes en curso y la bitácora.
//
// Arma, a partir de las posiciones y los eventos, cómo va cada viaje (dónde está,
// cuánto le falta, cuándo llega, qué incidentes tiene abiertos) y un mensaje listo
// para mostrar por cada evento.

import { and, asc, desc, eq, gte, isNull } from "drizzle-orm";
import { utcNow } from "../clock.ts";
import type { Db, Tx } from "../db/index.ts";
import { drivers, trip_events, trip_positions, trips, vehicles, type Base, type VehicleType } from "../db/schema.ts";
import { roundHalfEven } from "../round.ts";
import { estimateArrival, WINDOW_MS, type Sample } from "./eta.ts";
import { averageKmh, CITY_COORDINATES, placeNear, positionAt, road, roads, type Road } from "./roads.ts";
import type { Trip } from "./trips.ts";

export const RECENT_EVENTS = 40;
// Un viaje sin posiciones todavía (recién llegado de los datos de prueba, o antes de
// que el GPS reporte) se ubica por el tiempo transcurrido, sin pasar de esta fracción.
export const MAX_ESTIMATED_PROGRESS = 0.9;
// Sin carretera no hay promedio: se usa este.
const DEFAULT_AVERAGE_KMH = 50;

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export type TripEvent = typeof trip_events.$inferSelect;

/** Un viaje con lo que la vista necesita del vehículo y del conductor. */
export type LiveTripRow = { trip: Trip; plate: string; vehicle_type: VehicleType; base: Base; driver_name: string };

export function estimatedKm(trip: Trip, r: Road, now: Date): number {
  const hours = Math.max((now.getTime() - trip.departed_at.getTime()) / HOUR_MS, 0);
  return Math.min(hours * averageKmh(r), r.km * MAX_ESTIMATED_PROGRESS);
}

/** Los incidentes sin despejar del viaje, del más antiguo al más nuevo. */
export function openIncidents(db: Db | Tx, tripId: number): TripEvent[] {
  return db
    .select()
    .from(trip_events)
    .where(and(eq(trip_events.trip_id, tripId), eq(trip_events.kind, "incident"), isNull(trip_events.cleared_at)))
    .orderBy(asc(trip_events.occurred_at), asc(trip_events.id))
    .all();
}

export function incidentView(event: TripEvent) {
  return {
    id: event.id,
    place: event.place,
    detail: event.detail,
    delay_minutes: event.delay_minutes,
    occurred_at: event.occurred_at.toISOString(),
  };
}

function selectLiveTrips(db: Db | Tx) {
  return db
    .select({
      trip: trips,
      plate: vehicles.plate,
      vehicle_type: vehicles.type,
      base: vehicles.base,
      first_name: drivers.first_name,
      last_name: drivers.last_name,
    })
    .from(trips)
    .innerJoin(vehicles, eq(vehicles.id, trips.vehicle_id))
    .innerJoin(drivers, eq(drivers.id, trips.driver_id));
}

type JoinedRow = Omit<LiveTripRow, "driver_name"> & { first_name: string; last_name: string };

function toLiveRow({ first_name, last_name, ...row }: JoinedRow): LiveTripRow {
  return { ...row, driver_name: `${first_name} ${last_name}` };
}

/** El viaje con su vehículo y su conductor. */
export function loadLiveTrip(db: Db | Tx, tripId: number): LiveTripRow {
  const row = selectLiveTrips(db).where(eq(trips.id, tripId)).get();
  if (!row) throw new Error(`El viaje ${tripId} no existe`);
  return toLiveRow(row);
}

/** La última posición del viaje: la más reciente por hora de registro. */
export function latestPosition(db: Db | Tx, tripId: number) {
  return db
    .select()
    .from(trip_positions)
    .where(eq(trip_positions.trip_id, tripId))
    .orderBy(desc(trip_positions.recorded_at), desc(trip_positions.id))
    .get();
}

/** Cómo va un viaje en curso. El orden de las claves es el del stream. */
export function tripView(db: Db | Tx, { trip, plate, vehicle_type, driver_name }: LiveTripRow, now = utcNow()) {
  const r = road(trip.origin, trip.destination);
  // Python: (end_km or start_km); un end_km de 0 cuenta como vacío.
  const kmTotal = r ? r.km : (trip.end_km || trip.start_km) - trip.start_km;
  const latest = latestPosition(db, trip.id);
  let kmDone: number;
  let lat: number | null;
  let lon: number | null;
  let recent: Sample[] = [];
  if (latest) {
    ({ km: kmDone, lat, lon } = latest);
    recent = db
      .select({ recorded_at: trip_positions.recorded_at, km: trip_positions.km })
      .from(trip_positions)
      .where(
        and(
          eq(trip_positions.trip_id, trip.id),
          gte(trip_positions.recorded_at, new Date(latest.recorded_at.getTime() - WINDOW_MS)),
        ),
      )
      .all()
      .map((p) => [p.recorded_at, p.km] as const);
  } else {
    kmDone = r ? estimatedKm(trip, r, now) : 0;
    [lat, lon] = r ? positionAt(r, kmDone) : [null, null];
  }
  const incidents = openIncidents(db, trip.id);
  const kmLeft = Math.max(kmTotal - kmDone, 0);
  const average = r ? averageKmh(r) : DEFAULT_AVERAGE_KMH;
  const eta = estimateArrival(
    now,
    kmLeft,
    average,
    recent,
    incidents.map((i) => i.delay_minutes ?? 0),
  );
  return {
    id: trip.id,
    vehicle_id: trip.vehicle_id,
    plate,
    vehicle_type,
    driver_name,
    origin: trip.origin,
    destination: trip.destination,
    departed_at: trip.departed_at.toISOString(),
    client: trip.client,
    cargo: trip.cargo,
    weight_kg: trip.weight_kg,
    km_done: roundHalfEven(kmDone, 1),
    km_total: kmTotal,
    lat,
    lon,
    // El simulador manda velocidades como 40.5: al par, como el round() de Python.
    speed_kmh: latest ? roundHalfEven(latest.speed_kmh) : null,
    last_seen_at: latest ? latest.recorded_at.toISOString() : null,
    near: r ? placeNear(r, kmDone) : trip.origin,
    eta: eta.toISOString(),
    incidents: incidents.map(incidentView),
  };
}

export type TripView = ReturnType<typeof tripView>;

function duration(start: Date, end: Date): string {
  const total = Math.max(roundHalfEven((end.getTime() - start.getTime()) / MINUTE_MS), 0);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return hours ? `${hours} h ${String(minutes).padStart(2, "0")} min` : `${minutes} min`;
}

/** La línea de la bitácora. */
export function eventMessage(event: TripEvent, trip: Trip, plate: string): string {
  switch (event.kind) {
    case "departed":
      return `${plate} salió de ${trip.origin} hacia ${trip.destination}`;
    case "passed":
      return `${plate} pasó por ${event.place}`;
    case "incident": {
      const delay = event.delay_minutes ? `, +${event.delay_minutes} min` : "";
      return `${plate} reporta ${event.detail.toLowerCase()} cerca de ${event.place}${delay}`;
    }
    case "incident_cleared":
      return `${plate}: se despejó ${event.detail.toLowerCase()} cerca de ${event.place}`;
    case "arrived": {
      const distance = trip.end_km === null ? "" : `${trip.end_km - trip.start_km} km en `;
      const took = duration(trip.departed_at, trip.arrived_at ?? event.occurred_at);
      return `${plate} llegó a ${trip.destination} · ${distance}${took}`;
    }
    default:
      return `${plate}: ${event.detail}`;
  }
}

export function eventView(event: TripEvent, trip: Trip, plate: string) {
  return {
    id: event.id,
    trip_id: trip.id,
    plate,
    kind: event.kind,
    occurred_at: event.occurred_at.toISOString(),
    place: event.place,
    detail: event.detail,
    delay_minutes: event.delay_minutes,
    message: eventMessage(event, trip, plate),
  };
}

/** Los viajes en ruta, por hora de salida. */
export function openTrips(db: Db | Tx): LiveTripRow[] {
  return selectLiveTrips(db)
    .where(isNull(trips.arrived_at))
    .orderBy(asc(trips.departed_at), asc(trips.id))
    .all()
    .map(toLiveRow);
}

/** Los últimos eventos de cualquier viaje, abierto o cerrado, del más nuevo al más viejo. */
export function recentEvents(db: Db | Tx, limit = RECENT_EVENTS) {
  return db
    .select({ event: trip_events, trip: trips, plate: vehicles.plate })
    .from(trip_events)
    .innerJoin(trips, eq(trips.id, trip_events.trip_id))
    .innerJoin(vehicles, eq(vehicles.id, trips.vehicle_id))
    .orderBy(desc(trip_events.occurred_at), desc(trip_events.id))
    .limit(limit)
    .all()
    .map(({ event, trip, plate }) => eventView(event, trip, plate));
}

/** Lo que carga «En vivo» al abrir: el mapa, los viajes en ruta y la bitácora. */
export function snapshot(db: Db | Tx) {
  const now = utcNow();
  // Todas las eta salen en el mismo formato: compararlas como texto es compararlas
  // como fechas. sort es estable, como sorted() de Python.
  const views = openTrips(db)
    .map((row) => tripView(db, row, now))
    .sort((a, b) => (a.eta < b.eta ? -1 : a.eta > b.eta ? 1 : 0));
  return {
    server_time: now.toISOString(),
    roads: roads().map((r) => ({
      origin: r.origin,
      destination: r.destination,
      km: r.km,
      points: r.points.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, km: p.km })),
    })),
    cities: Object.entries(CITY_COORDINATES)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, [lat, lon]]) => ({ name, lat, lon })),
    trips: views,
    events: recentEvents(db),
  };
}
