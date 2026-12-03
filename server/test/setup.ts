import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { openDb } from "../src/db/index.ts";
import { migrateDb } from "../src/db/migrate.ts";

declare module "vitest" {
  export interface ProvidedContext {
    testDir: string;
    templateDb: string;
  }
}

/**
 * Crea `template.db` en `dir` y la migra. Corre una vez por corrida: cada test
 * copia este archivo en vez de migrar, que cuesta mucho más.
 */
export function buildTemplate(dir: string): string {
  const file = path.join(dir, "template.db");
  const db = openDb(file);
  try {
    migrateDb(db);
  } finally {
    db.$client.close();
  }
  return file;
}

/**
 * globalSetup de vitest: corre en el proceso principal, antes de cualquier test.
 * Nada se guarda entre corridas: cada una migra desde cero, para no probar contra
 * un esquema viejo sin darse cuenta.
 */
export default function setup(project: TestProject): () => void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-tests-"));
  try {
    project.provide("testDir", dir);
    project.provide("templateDb", buildTemplate(dir));
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return () => fs.rmSync(dir, { recursive: true, force: true });
}
