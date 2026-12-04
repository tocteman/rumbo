import fs from "node:fs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/index.ts";
import { valuation_comparables, vehicle_valuations, vehicles } from "../db/schema.ts";
import { vehicleCreate } from "../schemas/vehicles.ts";
import { recordReading } from "./odometer.ts";

export function importFleetReport(db: Db) {
  const inventory = z.array(vehicleCreate).parse(JSON.parse(fs.readFileSync(new URL("../../data/fleet-2026-12-04.json", import.meta.url), "utf8")));
  const references: {
    plate: string; amount_cents: number; valued_on: string; notes: string;
    comparables: Omit<typeof valuation_comparables.$inferInsert, "valuation_id">[];
  }[] = JSON.parse(fs.readFileSync(new URL("../../data/valuations-2026-12-04.json", import.meta.url), "utf8"));
  return db.transaction((tx) => {
    let added = 0;
    let valued = 0;
    for (const data of inventory) {
      let vehicle = tx.select().from(vehicles).where(eq(vehicles.plate, data.plate)).get();
      if (vehicle && (vehicle.make !== data.make || vehicle.model !== data.model || vehicle.year !== data.year)) {
        throw new Error(`La placa ${data.plate} ya existe con otra identidad; no se importó el lote.`);
      }
      if (!vehicle) {
        vehicle = tx.insert(vehicles).values(data).returning().get();
        recordReading(tx, vehicle, data.odometer_km, undefined, "initial");
        added++;
      }
      const reference = references.find((r) => r.plate === data.plate);
      if (!reference) continue;
      const importKey = `fleet-report-2026-12-04:${data.plate}`;
      if (tx.select().from(vehicle_valuations).where(eq(vehicle_valuations.import_key, importKey)).get()) continue;
      const value = tx.insert(vehicle_valuations).values({
        vehicle_id: vehicle.id, amount_cents: reference.amount_cents,
        valued_on: reference.valued_on, method: "listing_average", status: "provisional",
        notes: reference.notes, odometer_km: data.odometer_km, vehicle_status: data.status,
        base: data.base, import_key: importKey,
      }).returning().get();
      tx.insert(valuation_comparables).values(reference.comparables.map((r) => ({ ...r, valuation_id: value.id }))).run();
      valued++;
    }
    return { vehicles_added: added, valuations_added: valued };
  });
}
