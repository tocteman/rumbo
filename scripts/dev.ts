// npm run dev: la API y el frontend, en el primer par de puertos libres.
//
// Antes de arrancar, pone la carpeta al día: instala server/ y frontend/ si cambió su
// package-lock.json. Las migraciones pendientes las aplica el servidor al arrancar.
// Nunca vuelve a sembrar: los datos de prueba se quedan como los dejaste
// (npm run seed los rehace). Solo usa módulos de Node para que corra igual en
// Windows, sin bash.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { freePair } from "./free-ports.ts";

const REPO = path.resolve(import.meta.dirname, "..");

// npm reescribe node_modules/.package-lock.json en cada instalación: sirve de marca
// de «instalé con este lockfile». Al cambiar de rama, git deja el lockfile con la
// hora del cambio; un falso positivo solo cuesta un npm ci.
function installIfNeeded(folder: string): void {
  const dir = path.join(REPO, folder);
  const marker = path.join(dir, "node_modules", ".package-lock.json");
  const lockfile = path.join(dir, "package-lock.json");
  let reason: string | null = null;
  if (!existsSync(marker)) reason = `falta ${folder}/node_modules`;
  else if (statSync(lockfile).mtimeMs > statSync(marker).mtimeMs) reason = `cambió ${folder}/package-lock.json`;
  if (!reason) return;

  console.log(`==> Instalando ${folder}/: ${reason}`);
  // En Windows npm es npm.cmd, que Node no lanza sin shell. Con npm run, npm deja la
  // ruta de su propio programa en npm_execpath: Node lanza Node, sin shell.
  const execpath = process.env.npm_execpath;
  const r = execpath
    ? spawnSync(process.execPath, [execpath, "ci"], { cwd: dir, stdio: "inherit" })
    : spawnSync("npm", ["ci"], { cwd: dir, stdio: "inherit", shell: process.platform === "win32" });
  if (r.error) console.error(`No se pudo correr npm: ${r.error.message}`);
  if (r.status !== 0) {
    console.error(`==> Falló npm ci en ${folder}/.`);
    process.exit(r.status || 1);
  }
}

installIfNeeded("server");
installIfNeeded("frontend");

// Después de instalar: la config usa zod, que vive en server/node_modules.
const { ConfigError, loadConfig, readEnv } = await import("../server/src/config.ts");
const env = readEnv();
let config;
try {
  config = loadConfig(env);
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exit(1);
}

if (!existsSync(config.databasePath)) console.log("==> No hay base todavía: corre npm run seed");

const DEV_TOKEN = "rumbo-dev-flota";

/**
 * ¿La base tiene el token de desarrollo que imprime la línea del agente? Una base
 * sembrada antes del MCP no lo tiene: el servidor la migra, pero no la vuelve a sembrar.
 */
function hasDevToken(file: string): boolean {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'api_tokens'").get();
    if (!table) return false;
    const hash = createHash("sha256").update(DEV_TOKEN).digest("hex");
    return db.prepare("SELECT 1 FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL").get(hash) !== undefined;
  } finally {
    db.close();
  }
}

let api: number;
let web: number;
try {
  [api, web] = await freePair(config.apiPort, Number(env.RUMBO_WEB_PORT ?? 5173));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

console.log(`==> Rumbo en http://${path.basename(REPO)}.localhost:${web} (API en el puerto ${api})`);
console.log(`==> Simulador: npm run simulate -- --url http://127.0.0.1:${api}`);
// El token es el de flota@rumbo.ec, que siembra el seed (README, «Conectar un agente»).
console.log(
  `==> Agente: claude mcp add --transport http rumbo http://127.0.0.1:${api}/mcp ` +
    `--header "Authorization: Bearer ${DEV_TOKEN}"`,
);
if (existsSync(config.databasePath) && !hasDevToken(config.databasePath)) {
  console.log(`==> Tu base es de antes del MCP: no tiene el token ${DEV_TOKEN} y el agente recibiría 401.`);
  console.log("    Detén npm run dev, corre npm run seed (rehace los datos de prueba) y vuelve a arrancar.");
}

// Los dos con el mismo node, no con npm: en Windows npm es un .cmd que no se lanza
// sin shell.
const childEnv = { ...process.env, RUMBO_API_PORT: String(api), RUMBO_WEB_PORT: String(web) };
const children: ChildProcess[] = [
  spawn(process.execPath, ["--watch", "src/server.ts"], {
    cwd: path.join(REPO, "server"),
    stdio: "inherit",
    env: childEnv,
  }),
  spawn(process.execPath, ["node_modules/vite/bin/vite.js"], {
    cwd: path.join(REPO, "frontend"),
    stdio: "inherit",
    env: childEnv,
  }),
];

// Si uno termina, o con Ctrl+C o SIGTERM, se detienen los dos, como el trap 'kill 0'
// del antiguo Makefile. Sale con el código del primero que terminó.
let exitCode: number | null = null;
// Sin pid, no llegó a arrancar.
const running = (child: ChildProcess) =>
  child.pid !== undefined && child.exitCode === null && child.signalCode === null;

function stopAll(code: number): void {
  if (exitCode !== null) return;
  exitCode = code;
  for (const child of children) if (running(child)) child.kill("SIGTERM");
  // Si alguno no se detiene a tiempo, a la fuerza.
  setTimeout(() => {
    for (const child of children) if (running(child)) child.kill("SIGKILL");
  }, 5000).unref();
}

for (const child of children) {
  child.on("error", (error) => {
    console.error(`No se pudo lanzar un proceso: ${error.message}`);
    stopAll(1);
    if (!children.some(running)) process.exit(exitCode ?? 1);
  });
  child.on("exit", (code, signal) => {
    // Ctrl+C llega a los hijos también: terminar por esa señal no es un error.
    stopAll(code ?? (signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1));
    if (!children.some(running)) process.exit(exitCode ?? 0);
  });
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
