import { expect, test } from "vitest";
import { addMonths } from "../src/services/maintenance.ts";

// Los de add_months de test_maintenance.py. La fase 4 agrega aquí el resto.

test.each([
  ["2026-01-31", 1, "2026-02-28"],
  ["2028-01-31", 1, "2028-02-29"],
  ["2028-02-29", 12, "2029-02-28"],
  ["2026-11-15", 3, "2027-02-15"],
  ["2026-12-31", 1, "2027-01-31"],
])("add months clips to the end of the month: %s + %i", (start, months, expected) => {
  expect(addMonths(start, months)).toBe(expected);
});

// El seed cuenta meses hacia atrás.
test.each([
  ["2026-03-31", -1, "2026-02-28"],
  ["2026-01-15", -1, "2025-12-15"],
  ["2026-03-31", -4, "2025-11-30"],
  ["2026-12-02", -24, "2024-12-02"],
])("add months goes back across years: %s %i", (start, months, expected) => {
  expect(addMonths(start, months)).toBe(expected);
});
