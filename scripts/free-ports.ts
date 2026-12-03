// El primer par de puertos libres para la API y el frontend.
//
//   node scripts/free-ports.ts 8000 5173   ->   8000 5173  (o 8001 5174, ...)
//
// Así dos copias del repo (clones o worktrees) corren `npm run dev` a la vez sin
// configurar nada: la segunda toma el par siguiente.

import net from "node:net";

/**
 * Si se puede escuchar en el puerto. Como uvicorn y Vite, un puerto recién liberado
 * (TIME_WAIT) cuenta como libre: en Linux y macOS libuv pone SO_REUSEADDR en todo
 * servidor TCP, y en Windows ese caso no existe.
 */
export function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

/** El primer par libre desde (api, web), probando (api + n, web + n). */
export async function freePair(api: number, web: number, tries = 100): Promise<[number, number]> {
  for (let n = 0; n < tries; n++) {
    if ((await isFree(api + n)) && (await isFree(web + n))) return [api + n, web + n];
  }
  throw new Error(`No hay puertos libres desde ${api} y ${web}.`);
}

if (import.meta.main) {
  const [api, web] = process.argv.slice(2).map(Number);
  if (!Number.isInteger(api) || !Number.isInteger(web)) {
    console.error("Uso: node scripts/free-ports.ts <puerto-api> <puerto-web>");
    process.exit(2);
  }
  try {
    const [a, w] = await freePair(api!, web!);
    console.log(`${a} ${w}`);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
