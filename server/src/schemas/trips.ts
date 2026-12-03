import { z } from "zod";
import { CITIES } from "../services/trips.ts";
import { dateTimeWithZone, idParam, int, intField, pageQuery } from "./common.ts";

const id = intField(int());
const city = z.enum(CITIES);

export const tripParam = z.object({ trip_id: idParam() });

export const tripListQuery = z.object({
  // 0 se ignora, como hoy.
  vehicle_id: id.optional(),
  driver_id: id.optional(),
  status: z.enum(["open", "closed"]).optional(),
  ...pageQuery,
});

export const tripCreate = z.strictObject({
  vehicle_id: id,
  driver_id: id,
  origin: city,
  destination: city,
  departed_at: dateTimeWithZone,
  start_km: intField(int().min(0)).nullable().default(null),
  client: z.string().max(120).default(""),
  cargo: z.string().max(120).default(""),
  weight_kg: intField(int().min(0)).default(0),
});

// Los campos de más se ignoran, como hoy.
export const tripClose = z.object({
  arrived_at: dateTimeWithZone,
  end_km: intField(int().min(0)),
});
