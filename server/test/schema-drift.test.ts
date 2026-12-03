// El esquema (src/db/schema.ts) y las migraciones (drizzle/) dicen lo mismo. Si este
// test falla, cambiaste el esquema sin generar su migración: corre
// `npx drizzle-kit generate` en server/ y comete lo que genere.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, inject, test } from "vitest";

const SERVER = path.resolve(import.meta.dirname, "..");
const DRIZZLE_KIT = path.join(SERVER, "node_modules", "drizzle-kit", "bin.js");

/** Cada archivo de la carpeta, con su ruta relativa y su contenido. */
function snapshot(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    files.set(path.relative(dir, file).split(path.sep).join("/"), fs.readFileSync(file, "utf8"));
  }
  return files;
}

test("the migrations match the schema", { timeout: 60_000 }, () => {
  // drizzle-kit escribe en una copia de drizzle/, nunca en la de verdad.
  const out = path.join(inject("testDir"), "drizzle-drift");
  fs.cpSync(path.join(SERVER, "drizzle"), out, { recursive: true });
  try {
    const before = snapshot(out);
    // Node lanzando Node, sin shell: funciona igual en Windows. Sin terminal (stdin
    // cerrado) y con tiempo límite, por si drizzle-kit pregunta si una columna se
    // renombró: mejor que falle a que se quede esperando.
    const run = spawnSync(
      process.execPath,
      [DRIZZLE_KIT, "generate", "--dialect", "sqlite", "--schema", "./src/db/schema.ts", "--out", out],
      { cwd: SERVER, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 30_000 },
    );
    if (run.error || run.status !== 0) {
      throw new Error(
        `drizzle-kit generate no terminó bien (${run.error?.message ?? `código ${run.status}`}):\n${run.stdout}${run.stderr}`,
      );
    }

    const after = snapshot(out);
    const changes: string[] = [];
    const sql: string[] = [];
    for (const [file, content] of after) {
      if (before.get(file) === content) continue;
      changes.push(`${before.has(file) ? "cambiado" : "nuevo"}: ${file}`);
      if (file.endsWith(".sql")) sql.push(content.trim());
    }
    for (const file of before.keys()) {
      if (!after.has(file)) changes.push(`borrado: ${file}`);
    }
    const message =
      "Falta una migración: corre `npx drizzle-kit generate` en `server/`. " +
      `Generaría esto:\n\n${sql.join("\n\n")}\n`;
    expect(changes, message).toEqual([]);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
