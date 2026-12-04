import { describe, expect, test as vitestTest, vi } from "vitest";
import { reportPeriod } from "../src/services/weekly-report.ts";
import { test } from "./helpers.ts";

describe("weekly report periods", () => {
  vitestTest("uses the last complete Monday-to-Sunday week by default", () => {
    vi.setSystemTime(new Date("2026-12-04T17:00:00.000Z"));
    expect(reportPeriod()).toEqual({ from: "2026-11-23", to: "2026-11-29", previous_from: "2026-11-16", previous_to: "2026-11-22" });
    vi.useRealTimers();
  });

  vitestTest("builds a seven-day comparison from the selected Sunday", () => {
    expect(reportPeriod("2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-06", previous_from: "2026-11-23", previous_to: "2026-11-29" });
  });

  vitestTest("can build the current partial week", () => {
    vi.setSystemTime(new Date("2026-12-04T17:00:00.000Z"));
    expect(reportPeriod(undefined, true)).toEqual({ from: "2026-11-30", to: "2026-12-04", previous_from: "2026-11-23", previous_to: "2026-11-27" });
    vi.useRealTimers();
  });
});

test("weekly report is only available to administrators", async ({ client, login }) => {
  login("report-manager@rumbo.ec", { role: "fleet_manager" });
  expect((await client.get("/api/weekly-report")).status).toBe(403);

  login("report-admin@rumbo.ec", { role: "admin" });
  const response = await client.get("/api/weekly-report", { query: { week_ending: "2026-12-06" } });
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ period: { from: "2026-11-30", to: "2026-12-06" }, narrative_source: "resumen automático" });
  expect(response.body.metrics).toHaveProperty("trips");
});
