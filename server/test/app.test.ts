import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { openDb, type Db } from "../src/db/index.ts";

let db: Db;

beforeEach(() => {
  db = openDb(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function makeApp() {
  return createApp(db, {
    config: { ...loadConfig({}), devHost: "rumbo.localhost", frontendDist: "/no/existe" },
  });
}

describe("GET /api/health", () => {
  test("answers ok without a session", async () => {
    const res = await makeApp().request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
