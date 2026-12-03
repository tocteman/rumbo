import { eq, lte } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../app.ts";
import { createSession, FILLER_HASH, publicUser, requireSession, sessionCookie, SESSION_COOKIE } from "../auth.ts";
import { utcNow } from "../clock.ts";
import { sessions, users } from "../db/schema.ts";
import { fail, validate } from "../errors.ts";
import { loginBody } from "../schemas/auth.ts";

/** POST /api/auth/login, POST /api/auth/logout y GET /api/auth/me. */
export function authRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.post("/login", validate({ json: loginBody }), async (c) => {
    const { db, config, passwords } = c.var;
    const { email, password } = c.req.valid("json");
    const user = db
      .select()
      .from(users)
      .where(eq(users.email, email.trim().toLowerCase()))
      .get();
    // El mismo mensaje y el mismo trabajo si el correo no existe o el usuario está
    // inactivo: se verifica contra un hash de relleno, para que el tiempo de
    // respuesta no delate qué cuentas existen (plan §8.3).
    let ok = false;
    if (user?.active) ok = await passwords.verify(user.password_hash, password);
    else await passwords.verify(FILLER_HASH, password);
    if (!user || !ok) fail(401, "Correo o contraseña incorrectos");

    // Las sesiones vencidas no sirven para nada: se borran aquí, las de todos
    // (plan §8.5).
    db.delete(sessions).where(lte(sessions.expires_at, utcNow())).run();
    const session = createSession(db, user.id, config);
    setCookie(c, SESSION_COOKIE, session.token, sessionCookie(config));
    return c.json(publicUser(user));
  });

  // Sin sesión también responde 204: salir siempre funciona.
  routes.post("/logout", (c) => {
    const { db, config } = c.var;
    const token = getCookie(c, SESSION_COOKIE);
    if (token) db.delete(sessions).where(eq(sessions.token, token)).run();
    // Con los mismos atributos con que se creó (plan §8.26).
    deleteCookie(c, SESSION_COOKIE, sessionCookie(config));
    return c.body(null, 204);
  });

  routes.get("/me", requireSession, (c) => c.json(publicUser(c.var.user)));

  return routes;
}
