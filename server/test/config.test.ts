import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { ConfigError, REPO_DIR, loadConfig, readEnv } from "../src/config.ts";

describe("loadConfig", () => {
  test("uses the defaults when there are no variables", () => {
    const config = loadConfig({});
    expect(config.databasePath).toBe(path.join(REPO_DIR, "server", "rumbo.db"));
    expect(config.sessionHours).toBe(8);
    expect(config.cookieSecure).toBe(false);
    expect(config.devHost).toBe(`${path.basename(REPO_DIR)}.localhost`);
    expect(config.frontendDist).toBe(path.join(REPO_DIR, "frontend", "dist"));
    expect(config.deviceKey).toBe("rumbo-dev-gps");
    expect(config.apiPort).toBe(8000);
  });

  test("reads every RUMBO_ variable", () => {
    // Rutas absolutas en el sistema donde corre el test: en Windows, /srv/dist no es
    // absoluta (le falta la unidad) y se resolvería como D:\srv\dist.
    const databasePath = path.join(os.tmpdir(), "rumbo", "rumbo.db");
    const frontendDist = path.join(os.tmpdir(), "dist");
    const config = loadConfig({
      RUMBO_DATABASE_PATH: databasePath,
      RUMBO_SESSION_HOURS: "12",
      RUMBO_COOKIE_SECURE: "true",
      RUMBO_DEV_HOST: "otra.localhost",
      RUMBO_FRONTEND_DIST: frontendDist,
      RUMBO_DEVICE_KEY: "clave",
      RUMBO_API_PORT: "8083",
    });
    expect(config).toMatchObject({
      databasePath,
      sessionHours: 12,
      cookieSecure: true,
      devHost: "otra.localhost",
      frontendDist,
      deviceKey: "clave",
      apiPort: 8083,
    });
  });

  test("resolves relative paths from the repo root, not from the working directory", () => {
    const config = loadConfig({ RUMBO_DATABASE_PATH: "tmp/x.db", RUMBO_FRONTEND_DIST: "web" });
    expect(config.databasePath).toBe(path.join(REPO_DIR, "tmp", "x.db"));
    expect(config.frontendDist).toBe(path.join(REPO_DIR, "web"));
  });

  test.each([
    ["true", true],
    ["TRUE", true],
    ["1", true],
    ["yes", true],
    ["On", true],
    ["false", false],
    ["0", false],
    ["no", false],
    ["OFF", false],
  ])("reads RUMBO_COOKIE_SECURE=%s as %s, like pydantic", (value, expected) => {
    expect(loadConfig({ RUMBO_COOKIE_SECURE: value }).cookieSecure).toBe(expected);
  });

  test("ignores variables that are not its own", () => {
    expect(() => loadConfig({ RUMBO_WEB_PORT: "5173", PATH: "/bin" })).not.toThrow();
  });

  test.each([
    ["RUMBO_COOKIE_SECURE", "quizás"],
    ["RUMBO_SESSION_HOURS", "ocho"],
    ["RUMBO_SESSION_HOURS", "0"],
    ["RUMBO_API_PORT", "70000"],
    ["RUMBO_DEVICE_KEY", ""],
  ])("names the wrong variable: %s=%j", (name, value) => {
    expect(() => loadConfig({ [name]: value })).toThrow(ConfigError);
    expect(() => loadConfig({ [name]: value })).toThrow(name);
  });
});

describe("readEnv", () => {
  test("reads the .env file, and the environment wins", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-env-"));
    const file = path.join(dir, ".env");
    fs.writeFileSync(file, "RUMBO_API_PORT=9000\nRUMBO_DEVICE_KEY=del-archivo\n");
    const env = readEnv({ RUMBO_DEVICE_KEY: "del-entorno" }, file);
    expect(env.RUMBO_API_PORT).toBe("9000");
    expect(env.RUMBO_DEVICE_KEY).toBe("del-entorno");
    fs.rmSync(dir, { recursive: true });
  });

  test("works without a .env file", () => {
    expect(readEnv({ A: "1" }, "/no/existe/.env")).toEqual({ A: "1" });
  });
});
