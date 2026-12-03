import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { compareSchemas } from "../scripts/compare-schema.ts";
import { openDb } from "../src/db/index.ts";
import { migrateDb } from "../src/db/migrate.ts";

let dir: string;

function migrated(name: string, change?: string): string {
  const file = path.join(dir, name);
  const db = openDb(file);
  migrateDb(db);
  if (change) db.$client.exec(change);
  db.$client.close();
  return file;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-compare-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

describe("compareSchemas", () => {
  test("finds nothing between two equal schemas", () => {
    expect(compareSchemas(migrated("a.db"), migrated("b.db"))).toEqual({ errors: [], expected: [] });
  });

  test("reports a missing index", () => {
    const report = compareSchemas(migrated("a.db"), migrated("b.db", "DROP INDEX ix_trips_driver_id"));
    expect(report.errors).toEqual([expect.stringContaining("trips: falta el índice ix_trips_driver_id")]);
  });

  test("reports an extra column", () => {
    const report = compareSchemas(migrated("a.db"), migrated("b.db", "ALTER TABLE users ADD COLUMN phone text"));
    expect(report.errors).toEqual(["users.phone: sobra en Node"]);
  });
});
