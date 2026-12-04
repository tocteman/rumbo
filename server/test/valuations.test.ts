import { describe, expect } from "vitest";
import { vehicle_valuations } from "../src/db/schema.ts";
import { makeVehicle, test } from "./helpers.ts";

describe("vehicle valuations", () => {
  test("the fleet uses the latest valuation and leaves the others out", async ({ client, db, login }) => {
    login();
    const valued = makeVehicle(db, { plate: "AAA-0001", odometer_km: 100_000 });
    makeVehicle(db, { plate: "BBB-0002" });

    db.insert(vehicle_valuations)
      .values([
        {
          vehicle_id: valued.id,
          valued_on: "2026-11-01",
          market_value_cents: 2_000_000,
          odometer_km: 95_000,
          status: "active",
          method: "market_comparison",
          confidence: "medium",
          comparables_count: 2,
          source: "Comparables de prueba",
          notes: "Valoración anterior",
        },
        {
          vehicle_id: valued.id,
          valued_on: "2026-12-01",
          market_value_cents: 2_150_000,
          odometer_km: 100_000,
          status: "active",
          method: "replacement_cost",
          confidence: "low",
          comparables_count: 0,
          source: "Comparables de prueba",
          notes: "Valoración vigente",
        },
      ])
      .run();

    const response = await client.get("/api/fleet");
    expect(response.status).toBe(200);
    const vehicles = response.body.vehicles as {
      plate: string;
      valuation: Record<string, unknown> | null;
    }[];
    const byPlate = Object.fromEntries(vehicles.map((vehicle) => [vehicle.plate, vehicle]));

    expect(byPlate["AAA-0001"]?.valuation).toMatchObject({
      valued_on: "2026-12-01",
      market_value_usd: "21500.00",
      odometer_km: 100_000,
      status: "active",
      method: "replacement_cost",
      confidence: "low",
      comparables_count: 0,
    });
    expect(byPlate["BBB-0002"]?.valuation).toBeNull();
  });

  test("the vehicle overview returns the valuation history newest first", async ({ client, db, login }) => {
    login();
    const vehicle = makeVehicle(db);
    db.insert(vehicle_valuations)
      .values([
        {
          vehicle_id: vehicle.id,
          valued_on: "2026-10-01",
          market_value_cents: 1_800_000,
          odometer_km: 90_000,
          status: "active",
          method: "market_comparison",
          confidence: "medium",
          source: "Comparables de prueba",
          notes: "",
        },
        {
          vehicle_id: vehicle.id,
          valued_on: "2026-12-01",
          market_value_cents: 1_950_000,
          odometer_km: 100_000,
          status: "in_shop",
          method: "market_comparison",
          confidence: "medium",
          source: "Comparables de prueba",
          notes: "",
        },
      ])
      .run();

    const response = await client.get(`/api/fleet/${vehicle.id}`);
    expect(response.status).toBe(200);
    expect(response.body.valuations.map((valuation: { valued_on: string }) => valuation.valued_on)).toEqual([
      "2026-12-01",
      "2026-10-01",
    ]);
    expect(response.body.vehicle.valuation).toMatchObject({
      valued_on: "2026-12-01",
      market_value_usd: "19500.00",
      status: "in_shop",
    });
  });
});
