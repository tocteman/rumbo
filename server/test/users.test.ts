import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { SESSION_COOKIE } from "../src/auth.ts";
import { sessions, users } from "../src/db/schema.ts";
import { PASSWORD, test, type TestResponse } from "./helpers.ts";

const NEW_USER = {
  name: "Carla Vintimilla",
  email: "Carla.Vintimilla@rumbo.ec",
  role: "mechanic",
  password: "temporal123",
};

function firstError(res: TestResponse) {
  expect(res.status).toBe(422);
  return res.body.detail[0];
}

// ---------------------------------------------------------------------------
// Los de test_users.py

test("admin creates a user with a temporary password", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.post("/api/users", NEW_USER);

  expect(res.status).toBe(201);
  expect(res.body.email).toBe("carla.vintimilla@rumbo.ec");
  expect(res.body.role).toBe("mechanic");
  const loginRes = await client.post("/api/auth/login", {
    email: "carla.vintimilla@rumbo.ec",
    password: "temporal123",
  });
  expect(loginRes.status).toBe(200);
});

test("email must be unique", async ({ client, login }) => {
  login("admin@rumbo.ec", { role: "admin" });

  const res = await client.post("/api/users", { ...NEW_USER, email: "Admin@Rumbo.EC" });

  expect(res.status).toBe(409);
  expect(res.body).toEqual({ detail: "Ya existe un usuario con el correo admin@rumbo.ec" });
});

test("temporary password needs eight characters", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.post("/api/users", { ...NEW_USER, password: "corta" });

  // El 422 en español, con loc y msg exactos.
  expect(res.status).toBe(422);
  expect(res.body.detail).toEqual([
    { loc: ["body", "password"], msg: "password debe tener al menos 8 caracteres", type: "value_error" },
  ]);
});

test("admin changes the role", async ({ client, login, makeUser }) => {
  login(undefined, { role: "admin" });
  const user = makeUser("luis@rumbo.ec", { role: "mechanic" });

  const res = await client.patch(`/api/users/${user.id}`, { role: "fleet_manager" });

  expect(res.body.role).toBe("fleet_manager");
});

test("deactivating a user closes their sessions", async ({ db, client, login, makeUser }) => {
  const user = makeUser("luis@rumbo.ec", { role: "mechanic" });
  await client.post("/api/auth/login", { email: "luis@rumbo.ec", password: PASSWORD });
  const luisToken = client.cookies.get(SESSION_COOKIE) ?? "";
  client.cookies.clear();
  login("admin@rumbo.ec", { role: "admin" });

  const res = await client.patch(`/api/users/${user.id}`, { active: false });

  expect(res.body.active).toBe(false);
  expect(luisToken).not.toBe("");
  expect(db.select().from(sessions).where(eq(sessions.token, luisToken)).get()).toBeUndefined();
});

test("admin cannot deactivate themselves", async ({ client, login }) => {
  const admin = login(undefined, { role: "admin" });

  const res = await client.patch(`/api/users/${admin.id}`, { active: false });

  expect(res.status).toBe(400);
  expect(res.body).toEqual({ detail: "No puede desactivar su propio usuario" });
});

test("only admins manage users", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  expect((await client.get("/api/users")).status).toBe(403);
  expect((await client.post("/api/users", NEW_USER)).status).toBe(403);
});

test("the new user comes back active", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.post("/api/users", NEW_USER);

  expect(res.body).toEqual({
    id: res.body.id,
    name: "Carla Vintimilla",
    email: "carla.vintimilla@rumbo.ec",
    role: "mechanic",
    active: true,
  });
});

test("the name is trimmed on create", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.post("/api/users", { ...NEW_USER, name: "  Carla Vintimilla  " });

  expect(res.body.name).toBe("Carla Vintimilla");
});

test.for([
  [{ email: "nope" }, ["body", "email"]],
  [{ email: "carla@rumbo" }, ["body", "email"]],
  [{ role: "boss" }, ["body", "role"]],
  [{ name: "" }, ["body", "name"]],
  [{ name: "x".repeat(121) }, ["body", "name"]],
  [{ password: "corta" }, ["body", "password"]],
  [{ active: false }, ["body", "active"]],
] as const)("create validates each field: %o", async ([changes, loc], { client, login }) => {
  login(undefined, { role: "admin" });

  const error = firstError(await client.post("/api/users", { ...NEW_USER, ...changes }));

  expect(error.loc).toEqual(loc);
});

test("create reports every missing field in order", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.post("/api/users", {});

  expect(res.status).toBe(422);
  expect(res.body.detail.map((error: { loc: string[] }) => error.loc)).toEqual([
    ["body", "name"],
    ["body", "email"],
    ["body", "role"],
    ["body", "password"],
  ]);
});

test("admin lists users active first then by name", async ({ client, login, makeUser }) => {
  const admin = login("admin@rumbo.ec", { role: "admin", name: "Mario Admin" });
  makeUser("zoe@rumbo.ec", { name: "Zoe Arias", role: "mechanic" });
  makeUser("beto@rumbo.ec", { name: "Beto Sánchez", active: false });
  makeUser("ana@rumbo.ec", { name: "Ana Torres", role: "fleet_manager" });

  const res = await client.get("/api/users");

  expect(res.status).toBe(200);
  expect(res.body.map((u: { name: string }) => u.name)).toEqual([
    "Ana Torres",
    "Mario Admin",
    "Zoe Arias",
    "Beto Sánchez",
  ]);
  expect(res.body[1]).toEqual({
    id: admin.id,
    name: "Mario Admin",
    email: "admin@rumbo.ec",
    role: "admin",
    active: true,
  });
});

test("admin renames a user", async ({ client, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec", { name: "Luis" });

  const res = await client.patch(`/api/users/${user.id}`, { name: "Luis Ordóñez" });

  expect(res.status).toBe(200);
  expect(res.body.name).toBe("Luis Ordóñez");
});

test("admin changes a password and the user logs in with it", async ({ client, newClient, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec");

  const res = await client.patch(`/api/users/${user.id}`, { password: "nuevaclave1" });

  expect(res.status).toBe(200);
  const luis = newClient();
  const old = await luis.post("/api/auth/login", { email: "luis@rumbo.ec", password: PASSWORD });
  const fresh = await luis.post("/api/auth/login", { email: "luis@rumbo.ec", password: "nuevaclave1" });
  expect(old.status).toBe(401);
  expect(fresh.status).toBe(200);
});

test("admin reactivates a user", async ({ client, newClient, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec", { active: false });

  const res = await client.patch(`/api/users/${user.id}`, { active: true });

  expect(res.body.active).toBe(true);
  const loginRes = await newClient().post("/api/auth/login", { email: "luis@rumbo.ec", password: PASSWORD });
  expect(loginRes.status).toBe(200);
});

test("an empty patch changes nothing", async ({ client, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec", { name: "Luis", role: "mechanic" });

  const res = await client.patch(`/api/users/${user.id}`, {});

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ id: user.id, name: "Luis", email: "luis@rumbo.ec", role: "mechanic", active: true });
});

test("admin can change the role of another admin", async ({ client, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const other = makeUser("otra@rumbo.ec", { role: "admin" });

  const res = await client.patch(`/api/users/${other.id}`, { role: "mechanic" });

  expect(res.body.role).toBe("mechanic");
});

test("patching an unknown user is 404", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.patch("/api/users/999", { name: "Nadie" });

  expect(res.status).toBe(404);
  expect(res.body).toEqual({ detail: "Usuario no encontrado" });
});

test("the user id must be a number", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const error = firstError(await client.patch("/api/users/abc", {}));

  expect(error).toEqual({ loc: ["path", "user_id"], msg: "user_id debe ser un número entero", type: "value_error" });
});

test.for([
  [{ email: "otro@rumbo.ec" }, ["body", "email"]],
  [{ role: "boss" }, ["body", "role"]],
  [{ name: "" }, ["body", "name"]],
  [{ password: "corta" }, ["body", "password"]],
] as const)("patch validates each field: %o", async ([changes, loc], { client, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec");

  const error = firstError(await client.patch(`/api/users/${user.id}`, changes));

  expect(error.loc).toEqual(loc);
});

test("mechanics cannot manage users", async ({ client, login, makeUser }) => {
  login(undefined, { role: "mechanic" });
  const other = makeUser("luis@rumbo.ec");

  for (const res of [
    await client.get("/api/users"),
    await client.post("/api/users", NEW_USER),
    await client.patch(`/api/users/${other.id}`, { name: "Luis" }),
  ]) {
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ detail: "No tiene permiso para esta acción" });
  }
});

test("users require a session", async ({ client }) => {
  for (const res of [
    await client.get("/api/users"),
    await client.post("/api/users", {}),
    await client.patch("/api/users/1", { name: "" }),
  ]) {
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ detail: "Sesión no válida o expirada" });
  }
});

test("the role check comes before validation", async ({ client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.post("/api/users", { name: "" });

  expect(res.status).toBe(403);
});

// Plan §8.4. En Python era un xfail.
test.for([false, true])(
  "an admin cannot remove their own admin role (another admin: %s)",
  async (anotherAdmin, { db, client, login, makeUser }) => {
    const admin = login("admin@rumbo.ec", { role: "admin" });
    if (anotherAdmin) makeUser("otra@rumbo.ec", { role: "admin" });

    const res = await client.patch(`/api/users/${admin.id}`, { role: "fleet_manager" });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ detail: "No puede quitar su propio rol de administrador" });
    expect(db.select().from(users).where(eq(users.id, admin.id)).get()?.role).toBe("admin");
  },
);

// Plan §8.9. En Python era un xfail.
test.for(["name", "role", "active", "password"])(
  "null in a user patch is rejected: %s",
  async (field, { client, login, makeUser }) => {
    login("admin@rumbo.ec", { role: "admin" });
    const user = makeUser("luis@rumbo.ec");

    const error = firstError(await client.patch(`/api/users/${user.id}`, { [field]: null }));

    expect(error.loc).toEqual(["body", field]);
    expect(error.msg).toBe(`${field} no puede ser nulo`);
  },
);

// Plan §8.11. En Python era un xfail.
test("a blank name is rejected on create", async ({ client, login }) => {
  login(undefined, { role: "admin" });

  const error = firstError(await client.post("/api/users", { ...NEW_USER, name: "   " }));

  expect(error.loc).toEqual(["body", "name"]);
  expect(error.msg).toBe("name no puede estar vacío");
});

// Plan §8.11. En Python era un xfail.
test("a blank name is rejected on patch", async ({ client, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec");

  const error = firstError(await client.patch(`/api/users/${user.id}`, { name: "   " }));

  expect(error.loc).toEqual(["body", "name"]);
  expect(error.msg).toBe("name no puede estar vacío");
});

// Plan §8.11. En Python era un xfail.
test("the name is trimmed on patch", async ({ client, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec");

  const res = await client.patch(`/api/users/${user.id}`, { name: "  Luis Ordóñez  " });

  expect(res.body.name).toBe("Luis Ordóñez");
});

// Plan §8.12. En Python era un xfail, con "yes" y "0"; aquí también 1.
test.for(["yes", "0", 1])("active only accepts true or false: %o", async (value, { client, login, makeUser }) => {
  login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec");

  const error = firstError(await client.patch(`/api/users/${user.id}`, { active: value }));

  expect(error.loc).toEqual(["body", "active"]);
  expect(error.msg).toBe("active debe ser true o false");
});

// ---------------------------------------------------------------------------
// Nuevos

test("an admin can send their own admin role", async ({ client, login }) => {
  // Mandar su propio rol de administrador no es quitárselo.
  const admin = login("admin@rumbo.ec", { role: "admin" });

  const res = await client.patch(`/api/users/${admin.id}`, { role: "admin", name: "Mario" });

  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ role: "admin", name: "Mario" });
});

test("deactivating someone else keeps the admin's own session", async ({ db, client, login, makeUser }) => {
  const admin = login("admin@rumbo.ec", { role: "admin" });
  const user = makeUser("luis@rumbo.ec");

  await client.patch(`/api/users/${user.id}`, { active: false });

  expect(db.select().from(sessions).where(eq(sessions.user_id, admin.id)).all()).toHaveLength(1);
  expect((await client.get("/api/users")).status).toBe(200);
});

test("the password is stored as a hash", async ({ db, client, login }) => {
  login(undefined, { role: "admin" });

  const res = await client.post("/api/users", NEW_USER);

  const stored = db.select().from(users).where(eq(users.id, res.body.id)).get();
  expect(stored?.password_hash).not.toContain("temporal123");
  expect(stored?.password_hash.startsWith("scrypt$")).toBe(true);
});

test.for(["ñandú@rumbo.ec", "a@ñandú.ec", "a+b@rumbo.ec", " A.B@RUMBO.EC "])(
  "accepts the email %s",
  async (email, { client, login }) => {
    login("admin@rumbo.ec", { role: "admin" });

    const res = await client.post("/api/users", { ...NEW_USER, email });

    expect(res.status).toBe(201);
    expect(res.body.email).toBe(email.trim().toLowerCase());
  },
);

test.for(["nope", "a@b", "a b@rumbo.ec", "a..b@rumbo.ec", "a@@rumbo.ec", "Ana <ana@rumbo.ec>", ""])(
  "rejects the email %o in Spanish",
  async (email, { client, login }) => {
    login("admin@rumbo.ec", { role: "admin" });

    const error = firstError(await client.post("/api/users", { ...NEW_USER, email }));

    expect(error).toEqual({ loc: ["body", "email"], msg: "Correo electrónico inválido", type: "value_error" });
  },
);

test("an email longer than 254 characters is rejected", async ({ client, login }) => {
  login("admin@rumbo.ec", { role: "admin" });

  const email = `${"a".repeat(246)}@rumbo.ec`;
  const error = firstError(await client.post("/api/users", { ...NEW_USER, email }));

  expect(error.loc).toEqual(["body", "email"]);
});
