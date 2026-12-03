import { timingSafeEqual } from "node:crypto";
import { Hono, type MiddlewareHandler } from "hono";
import type { AppEnv } from "../app.ts";
import { utcNow } from "../clock.ts";
import { fail, validate } from "../errors.ts";
import { createRng } from "../random.ts";
import { arrivalIn, departureIn, eventIn, positionIn } from "../schemas/telemetry.ts";
import { eventView, loadLiveTrip, tripView } from "../services/live.ts";
import { arrive, depart, getOpenTrip, recordEvent, recordPosition, state } from "../services/telemetry.ts";
import { getVehicleOr404 } from "../services/vehicles.ts";

/**
 * El GPS se autentica con la clave del equipo, no con una sesión. La comparación
 * tarda lo mismo acierte o no; con otro largo ni se compara.
 */
const requireDevice: MiddlewareHandler<AppEnv> = async (c, next) => {
  const given = Buffer.from(c.req.header("X-Device-Key") ?? "");
  const expected = Buffer.from(c.var.config.deviceKey);
  if (given.length === 0 || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    fail(401, "Clave de equipo no válida");
  }
  await next();
};

/** /api/telemetry: lo que manda el GPS de los camiones. Se publica después de cada transacción. */
export function telemetryRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  // La clave va antes que todo, también antes que el 422.
  routes.use(requireDevice);

  // A qué velocidad tiene que ir el simulador. `speed` null: a la suya.
  routes.get("/simulation", (c) => c.json({ speed: c.var.simulation.current(utcNow())?.speed ?? null }));

  routes.get("/state", (c) => c.json(state(c.var.db)));

  routes.post("/positions", validate({ json: positionIn }), (c) => {
    const { db, broadcaster } = c.var;
    const data = c.req.valid("json");
    db.transaction((tx) => {
      const trip = getOpenTrip(tx, data.trip_id);
      recordPosition(tx, trip, {
        lat: data.lat,
        lon: data.lon,
        km: data.km,
        speedKmh: data.speed_kmh,
        recordedAt: data.recorded_at,
      });
    });
    broadcaster.publish("trip", tripView(db, loadLiveTrip(db, data.trip_id)));
    return c.body(null, 204);
  });

  routes.post("/events", validate({ json: eventIn }), (c) => {
    const { db, broadcaster } = c.var;
    const data = c.req.valid("json");
    const { trip, event } = db.transaction((tx) => {
      const trip = getOpenTrip(tx, data.trip_id);
      const event = recordEvent(tx, trip, data.kind, {
        place: data.place,
        detail: data.detail,
        delayMinutes: data.delay_minutes,
        incidentId: data.incident_id,
      });
      return { trip, event };
    });
    const row = loadLiveTrip(db, trip.id);
    const view = eventView(event, trip, row.plate);
    broadcaster.publish("event", view);
    broadcaster.publish("trip", tripView(db, row));
    return c.json(view, 201);
  });

  routes.post("/departures", validate({ json: departureIn }), (c) => {
    const { db, broadcaster } = c.var;
    const data = c.req.valid("json");
    const { trip, event } = db.transaction((tx) => {
      const vehicle = getVehicleOr404(tx, data.vehicle_id);
      // La carga de los viajes del GPS no se repite: no la elige el simulador.
      return depart(tx, vehicle, data.destination, createRng(Date.now()));
    });
    const row = loadLiveTrip(db, trip.id);
    // La vista del instante de la salida: con la hora de después, los milisegundos
    // que tardó la respuesta ya movían el camión de la ciudad de origen.
    const view = tripView(db, row, trip.departed_at);
    broadcaster.publish("event", eventView(event, trip, row.plate));
    broadcaster.publish("trip", view);
    return c.json(view, 201);
  });

  routes.post("/arrivals", validate({ json: arrivalIn }), (c) => {
    const { db, broadcaster } = c.var;
    const data = c.req.valid("json");
    const { trip, event } = db.transaction((tx) => arrive(tx, getOpenTrip(tx, data.trip_id), data.end_km));
    const view = eventView(event, trip, loadLiveTrip(db, trip.id).plate);
    broadcaster.publish("event", view);
    broadcaster.publish("closed", { id: trip.id });
    return c.json(view);
  });

  return routes;
}
