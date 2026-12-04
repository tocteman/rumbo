import { describe, expect } from "vitest";
import { seedDemo } from "../src/seed.ts";
import { weeklyReport } from "../src/services/reports.ts";
import { weeklyNarrative } from "../src/services/weekly-narrative.ts";
import { atEcuador, TEST_CONFIG, test } from "./helpers.ts";

const TODAY = "2026-12-03";
const NOON = new Date("2026-12-03T12:00:00-05:00");

async function seeded(db: Parameters<typeof seedDemo>[0]) {
  await seedDemo(db, { today: TODAY, now: NOON });
}

describe("weeklyReport", () => {
  test("usa los siete días completos hasta ayer y compara con los anteriores", async ({ db }) => {
    atEcuador("2026-12-04T12:00");
    await seeded(db);
    const report = weeklyReport(db);
    expect(report.period).toEqual({ from: "2026-11-27", to: "2026-12-03", days: 7 });
    expect(report.previous_period).toEqual({ from: "2026-11-20", to: "2026-11-26" });
    expect(report.fleet.total).toBe(38);
    expect(report.trips.total).toBeGreaterThan(0);
    expect(report.comparisons.trips.current).toBe(report.trips.total);
    expect(report.comparisons.trips.previous).toBeGreaterThanOrEqual(0);
    expect(report.incidents.by_severity.out_of_service + report.incidents.by_severity.must_stop + report.incidents.by_severity.can_continue).toBe(
      report.incidents.total,
    );
  }, 20_000);

  test("los filtros de sede y tipo reducen la flota", async ({ db }) => {
    atEcuador("2026-12-04T12:00");
    await seeded(db);
    const all = weeklyReport(db);
    const cuenca = weeklyReport(db, { base: "Cuenca" });
    const heavy = weeklyReport(db, { vehicle_type: "heavy_truck" });
    expect(cuenca.fleet.total).toBeLessThan(all.fleet.total);
    expect(cuenca.trips.total).toBeLessThanOrEqual(all.trips.total);
    expect(heavy.fleet.total).toBeLessThan(all.fleet.total);
    expect(cuenca.filters.base).toBe("Cuenca");
    expect(heavy.filters.vehicle_type).toBe("heavy_truck");
  }, 20_000);

  test("acepta un periodo explícito y calcula el anterior del mismo largo", async ({ db }) => {
    atEcuador("2026-12-04T12:00");
    await seeded(db);
    const report = weeklyReport(db, { from: "2026-11-27", to: "2026-12-03" });
    expect(report.period.days).toBe(7);
    expect(report.previous_period).toEqual({ from: "2026-11-20", to: "2026-11-26" });
  }, 20_000);

  test("rechaza un periodo incompleto o invertido", async ({ db }) => {
    expect(() => weeklyReport(db, { from: "2026-12-01" })).toThrow("Indica desde y hasta");
    expect(() => weeklyReport(db, { from: "2026-12-04", to: "2026-12-01" })).toThrow(
      "La fecha desde no puede ser posterior",
    );
    expect(() => weeklyReport(db, { from: "2026-01-01", to: "2026-03-01" })).toThrow("31 días");
  });

  test("la narrativa de respaldo usa las cifras del reporte", async ({ db }) => {
    atEcuador("2026-12-04T12:00");
    await seeded(db);
    const report = weeklyReport(db);
    const fallback = await weeklyNarrative({ ...TEST_CONFIG, llmBaseUrl: null, llmApiKey: null }, report);
    expect(fallback.source).toBe("fallback");
    expect(fallback.text).toContain("viajes");
    expect(fallback.text).toContain(String(report.trips.total));
  }, 20_000);
});

describe("la API del reporte", () => {
  test("un jefe de flota recibe los indicadores", async ({ client, login, db }) => {
    atEcuador("2026-12-04T12:00");
    await seeded(db);
    login(undefined, { role: "fleet_manager" });
    const res = await client.get("/api/reports/weekly", { query: { narrative: "false" } });
    expect(res.status).toBe(200);
    expect(res.body.period.days).toBe(7);
    expect(res.body.narrative).toBeNull();
    expect(res.body.comparisons.trips.current).toBe(res.body.trips.total);
  }, 20_000);

  test("un mecánico no puede verlo", async ({ client, login }) => {
    login(undefined, { role: "mechanic" });
    const res = await client.get("/api/reports/weekly", { query: { narrative: "false" } });
    expect(res.status).toBe(403);
  });

  test("un periodo incompleto es 422", async ({ client, login }) => {
    login();
    const res = await client.get("/api/reports/weekly", { query: { from: "2026-12-01", narrative: "false" } });
    expect(res.status).toBe(422);
  });
});
