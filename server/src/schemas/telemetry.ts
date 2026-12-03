import { z } from "zod";
import { CITIES } from "../services/trips.ts";
import { dateTimeWithZone, int, intField } from "./common.ts";

// Todos los cuerpos del GPS rechazan los campos de más, como hoy.

const id = intField(int());

export const positionIn = z.strictObject({
  trip_id: id,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  km: z.number().min(0),
  speed_kmh: z.number().min(0).default(0),
  // Sin hora, la del servidor; con hora, tiene que traer zona (plan §8.7).
  recorded_at: dateTimeWithZone.nullable().default(null),
});

export const eventIn = z.strictObject({
  trip_id: id,
  kind: z.enum(["passed", "incident", "incident_cleared"]),
  place: z.string().max(60).default(""),
  detail: z.string().max(200).default(""),
  delay_minutes: intField(int().min(0).max(24 * 60))
    .nullable()
    .default(null),
  incident_id: id.nullable().default(null),
});

export const departureIn = z.strictObject({
  vehicle_id: id,
  destination: z.enum(CITIES),
});

export const arrivalIn = z.strictObject({
  trip_id: id,
  end_km: intField(int().min(0)).nullable().default(null),
});
