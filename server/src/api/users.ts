import { asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppEnv } from "../app.ts";
import { publicUser, requireRole, requireSession } from "../auth.ts";
import { sessions, users } from "../db/schema.ts";
import { fail, validate } from "../errors.ts";
import { userCreate, userParam, userUpdate } from "../schemas/users.ts";

/** GET /api/users, POST /api/users y PATCH /api/users/{user_id}: solo el administrador. */
export function userRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const admin = [requireSession, requireRole("admin")] as const;

  routes.get("/", ...admin, (c) => {
    const rows = c.var.db
      .select()
      .from(users)
      .orderBy(desc(users.active), asc(users.name), asc(users.id))
      .all();
    return c.json(rows.map(publicUser));
  });

  routes.post("/", ...admin, validate({ json: userCreate }), async (c) => {
    const { db, config, passwords } = c.var;
    const data = c.req.valid("json");
    // El hash va antes: entre la comprobación del correo y el INSERT no hay ningún
    // await, así dos altas con el mismo correo no se cruzan.
    const passwordHash = await passwords.hash(data.password, config.passwordCost);
    if (db.select({ id: users.id }).from(users).where(eq(users.email, data.email)).get()) {
      fail(409, `Ya existe un usuario con el correo ${data.email}`);
    }
    const user = db
      .insert(users)
      .values({ name: data.name, email: data.email, role: data.role, password_hash: passwordHash })
      .returning()
      .get();
    return c.json(publicUser(user), 201);
  });

  routes.patch("/:user_id", ...admin, validate({ param: userParam, json: userUpdate }), async (c) => {
    const { db, config, passwords, user: me } = c.var;
    const { user_id: userId } = c.req.valid("param");
    const { password, ...changes } = c.req.valid("json");
    const found = db.select().from(users).where(eq(users.id, userId)).get();
    if (!found) fail(404, "Usuario no encontrado");
    // Así la app nunca se queda sin administradores (plan §8.4).
    if (found.id === me.id && changes.active === false) {
      fail(400, "No puede desactivar su propio usuario");
    }
    if (found.id === me.id && changes.role !== undefined && changes.role !== "admin") {
      fail(400, "No puede quitar su propio rol de administrador");
    }

    const passwordHash = password === undefined ? undefined : await passwords.hash(password, config.passwordCost);
    const values = { ...changes, ...(passwordHash === undefined ? {} : { password_hash: passwordHash }) };
    const updated = db.transaction((tx) => {
      const row =
        Object.keys(values).length === 0
          ? found
          : tx.update(users).set(values).where(eq(users.id, userId)).returning().get();
      // Desactivar cierra todas sus sesiones abiertas.
      if (changes.active === false) tx.delete(sessions).where(eq(sessions.user_id, userId)).run();
      return row ?? found;
    });
    return c.json(publicUser(updated));
  });

  return routes;
}
