// Sin E2E_BASE_URL, las pruebas levantan su propia app: una base nueva en una
// carpeta temporal, sembrada con el seed, y el frontend compilado servido por el
// mismo servidor de Node, como en producción. Al terminar, se borra todo.

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..");
// Un host propio: localhost a secas redirige a <carpeta>.localhost, y así las
// cookies no se cruzan con las de otra app abierta en el navegador.
const HOST = "rumbo-e2e.localhost";
const DEVICE_KEY = "rumbo-e2e-gps";

export default async function globalSetup(): Promise<() => Promise<void>> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rumbo-e2e-"));
  let server: ChildProcess | undefined;
  const teardown = async () => {
    if (server) await stop(server);
    fs.rmSync(dir, { recursive: true, force: true });
  };

  try {
    const port = await freePort();
    const env = {
      ...process.env,
      RUMBO_DATABASE_PATH: path.join(dir, "rumbo.db"),
      RUMBO_FRONTEND_DIST: path.join(dir, "dist"),
      RUMBO_API_PORT: String(port),
      RUMBO_DEV_HOST: HOST,
      RUMBO_DEVICE_KEY: DEVICE_KEY,
      RUMBO_COOKIE_SECURE: "false",
    };

    console.log("==> Compilando el frontend");
    // npm pasa lo que va después de -- a vite build: el frontend compilado va a la
    // carpeta temporal y no pisa frontend/dist.
    npm(["--prefix", "frontend", "run", "build", "--", "--outDir", env.RUMBO_FRONTEND_DIST, "--emptyOutDir"], env);
    console.log("==> Sembrando una base nueva");
    run(process.execPath, ["server/src/seed.ts"], env);

    server = spawn(process.execPath, ["server/src/server.ts"], { cwd: REPO, env, stdio: ["ignore", "pipe", "inherit"] });
    server.stdout?.resume();
    await waitUntilUp(port, server);

    const url = `http://${HOST}:${port}`;
    console.log(`==> Rumbo para las pruebas en ${url}`);
    // Los workers heredan estas variables: playwright.config.ts lee la URL y las
    // pruebas del GPS, la clave.
    process.env.E2E_STACK_URL = url;
    process.env.E2E_DEVICE_KEY = DEVICE_KEY;
    return teardown;
  } catch (error) {
    await teardown();
    throw error;
  }
}

// En Windows npm es npm.cmd, que Node no lanza sin shell. Con npm run, npm deja la
// ruta de su propio programa en npm_execpath: Node lanza Node, como en dev.ts.
function npm(args: string[], env: NodeJS.ProcessEnv): void {
  const execpath = process.env.npm_execpath;
  if (execpath) run(process.execPath, [execpath, ...args], env);
  else run("npm", args, env, process.platform === "win32");
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv, shell = false): void {
  const r = spawnSync(command, args, { cwd: REPO, env, shell, stdio: ["ignore", "ignore", "inherit"] });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`Falló: ${command} ${args.join(" ")}`);
}

/** Un puerto libre que elige el sistema: nunca choca con los de npm run dev. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

// Node no resuelve *.localhost (Chromium sí): se pregunta a 127.0.0.1. Ahí la app
// responde con una redirección, y cualquier respuesta dice que ya escucha.
async function waitUntilUp(port: number, server: ChildProcess): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`El servidor terminó con el código ${server.exitCode}`);
    try {
      await fetch(`http://127.0.0.1:${port}/api/health`, { redirect: "manual" });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error("El servidor no respondió en 30 s");
}

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    child.kill("SIGTERM");
  });
}
