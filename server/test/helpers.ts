import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Hono } from "hono";
import { inject, test as base } from "vitest";
import { createApp } from "../src/app.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { openDb, type Db } from "../src/db/index.ts";

/**
 * La config de los tests: la de omisión, sin SPA (la carpeta no existe) y con un
 * host fijo, para no depender del nombre de la carpeta del repo. La base no sale
 * de aquí: entra por el fixture `db`.
 */
export const TEST_CONFIG: Config = {
  ...loadConfig({}),
  databasePath: path.join(import.meta.dirname, "no-se-usa.db"),
  frontendDist: path.join(import.meta.dirname, "sin-frontend"),
  devHost: "rumbo.localhost",
};

type Fixtures = {
  config: Config;
  db: Db;
  app: Hono;
};

/**
 * El `test` de los archivos de test, con fixtures como los de conftest.py. Cada
 * uno se crea solo si el test lo pide.
 */
export const test = base.extend<Fixtures>({
  config: TEST_CONFIG,

  // Una copia de la plantilla migrada por test: copiar cuesta menos que migrar, y
  // dos tests nunca comparten base.
  // oxlint-disable-next-line no-empty-pattern
  db: async ({}, use) => {
    const file = path.join(inject("testDir"), `${randomUUID()}.db`);
    fs.copyFileSync(inject("templateDb"), file);
    const db = openDb(file);
    try {
      await use(db);
    } finally {
      db.$client.close();
      fs.rmSync(file, { force: true });
    }
  },

  app: async ({ db, config }, use) => {
    await use(createApp(db, { config }));
  },
});
