import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppEnv } from "../app.ts";
import { requireRole, requireSession } from "../auth.ts";
import { utcNow } from "../clock.ts";
import { fail, validate } from "../errors.ts";
import { simulationIn } from "../schemas/live.ts";
import { snapshot } from "../services/live.ts";
import { simulationView } from "../services/simulation.ts";

// Un comentario cada tanto mantiene viva la conexión a través de proxies (Caddy).
export const HEARTBEAT_MS = 15_000;

/** /api/live: «En vivo», los viajes en curso, la bitácora y lo que va pasando. */
export function liveRoutes({ heartbeatMs = HEARTBEAT_MS } = {}): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const admin = [requireSession, requireRole("admin")] as const;

  routes.get("/", requireSession, (c) => c.json(snapshot(c.var.db)));

  // Server-Sent Events: `trip` (cómo va un viaje), `event` (una línea de la
  // bitácora), `closed` (un viaje que terminó) y `simulation` (la velocidad del
  // simulador). La sesión se comprueba una vez, al conectar. El texto se escribe a
  // mano: writeSSE no escribe comentarios.
  routes.get("/stream", requireSession, (c) => {
    const { broadcaster } = c.var;
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      // Antes de cualquier await: lo que se publique después de responder ya llega.
      const subscription = broadcaster.subscribe();
      // El navegador cerró: se va enseguida, sin esperar al próximo latido.
      stream.onAbort(() => subscription.close());
      try {
        // retry: cuánto espera el navegador para reconectarse si se corta.
        await stream.write("retry: 3000\n: conectado\n\n");
        while (!stream.aborted) {
          const message = await subscription.next(heartbeatMs);
          if (subscription.closed) break;
          await stream.write(message ?? ": latido\n\n");
        }
      } finally {
        subscription.close();
      }
    });
  });

  // La velocidad del simulador: un control de desarrollo, solo para administradores.
  routes.get("/simulation", ...admin, (c) => c.json(simulationView(c.var.simulation.current(utcNow()))));

  // Acelera el simulador una hora, o lo devuelve a su velocidad normal con 1.
  routes.put("/simulation", ...admin, validate({ json: simulationIn }), (c) => {
    const { speed } = c.req.valid("json");
    let boost;
    try {
      boost = c.var.simulation.set(speed, c.var.user.name, utcNow());
    } catch (error) {
      if (error instanceof RangeError) fail(422, error.message);
      throw error;
    }
    const view = simulationView(boost);
    c.var.broadcaster.publish("simulation", view);
    return c.json(view);
  });

  return routes;
}
