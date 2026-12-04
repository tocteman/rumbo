import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { describe, expect } from "vitest";
import { createSession, SESSION_COOKIE } from "../src/auth.ts";
import type { Config } from "../src/config.ts";
import type { Db } from "../src/db/index.ts";
import { attachments, work_orders } from "../src/db/schema.ts";
import { MAX_BYTES, sniffType } from "../src/services/attachments.ts";
import { makeVehicle, test, type Client, type User } from "./helpers.ts";

// Las firmas de cada tipo, con algo de relleno: bastan para que el archivo pase.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const WEBP = new TextEncoder().encode("RIFF\x24\x00\x00\x00WEBPVP8 ");
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n");
const TEXT = new TextEncoder().encode("Esto no es una foto");

/** Sube un archivo como lo hace el navegador: multipart, campo `file`. */
async function upload(
  app: Hono<any>,
  client: Client,
  path: string,
  bytes: Uint8Array | null,
  name = "orden.jpg",
  type = "image/jpeg",
) {
  const form = new FormData();
  if (bytes) form.append("file", new File([new Uint8Array(bytes)], name, { type }));
  const cookie = [...client.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  const res = await app.request(`http://testserver${path}`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: form,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

function switchTo(ctx: { db: Db; config: Config; client: Client }, user: User): void {
  ctx.client.cookies.clear();
  ctx.client.cookies.set(SESSION_COOKIE, createSession(ctx.db, user.id, ctx.config).token);
}

function makeOrder(db: Db, fields: Partial<typeof work_orders.$inferInsert> = {}) {
  const vehicle = makeVehicle(db);
  return db
    .insert(work_orders)
    .values({ number: 1, vehicle_id: vehicle.id, description: "Cambio de pastillas", ...fields })
    .returning()
    .get();
}

describe("sniffType", () => {
  test("reads each accepted type by its first bytes", () => {
    expect(sniffType(JPEG)).toBe("image/jpeg");
    expect(sniffType(PNG)).toBe("image/png");
    expect(sniffType(WEBP)).toBe("image/webp");
    expect(sniffType(PDF)).toBe("application/pdf");
    expect(sniffType(TEXT)).toBeNull();
    expect(sniffType(new Uint8Array())).toBeNull();
  });
});

describe("uploads", () => {
  test.for([
    [JPEG, "image/jpeg"],
    [PNG, "image/png"],
    [WEBP, "image/webp"],
    [PDF, "application/pdf"],
  ] as const)("accepts %#: %s", async ([bytes, type], { app, client, login }) => {
    login();
    const res = await upload(app, client, "/api/attachments", bytes, "archivo", "application/octet-stream");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ content_type: type, size_bytes: bytes.length, work_order_id: null });
    expect(res.body).not.toHaveProperty("data");
  });

  test("rejects a text file renamed to .jpg, by its signature", async ({ app, client, login }) => {
    login();
    const res = await upload(app, client, "/api/attachments", TEXT, "foto.jpg", "image/jpeg");
    expect(res).toEqual({ status: 422, body: { detail: "Solo se aceptan fotos (JPG, PNG, WebP) o PDF" } });
  });

  test("rejects a file over 10 MB", async ({ app, client, login }) => {
    login();
    const big = new Uint8Array(MAX_BYTES + 1);
    big.set(JPEG);
    const res = await upload(app, client, "/api/attachments", big);
    expect(res).toEqual({ status: 413, body: { detail: "El archivo pesa más de 10 MB" } });
  });

  test("rejects a request without a file", async ({ app, client, login }) => {
    login();
    const res = await upload(app, client, "/api/attachments", null);
    expect(res).toEqual({ status: 422, body: { detail: "Falta el archivo" } });
  });

  test("a body that is not a form is a missing file, not a 500", async ({ db, client, login }) => {
    login();
    const order = makeOrder(db);
    // Sin boundary, el multipart no se puede leer.
    const opts = { headers: { "Content-Type": "multipart/form-data" }, body: "basura" };
    for (const path of ["/api/attachments", `/api/work-orders/${order.id}/attachments`]) {
      const res = await client.request("POST", path, opts);
      expect({ status: res.status, body: res.body }).toEqual({ status: 422, body: { detail: "Falta el archivo" } });
    }
  });

  test("asks for a session", async ({ app, client }) => {
    const res = await upload(app, client, "/api/attachments", JPEG);
    expect(res.status).toBe(401);
  });

  test("the download returns the same bytes with their type", async ({ app, client, login }) => {
    login();
    const { body } = await upload(app, client, "/api/attachments", PNG, "foto.png");
    const res = await client.raw("GET", `/api/attachments/${body.id}/content`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Content-Disposition")).toContain("inline");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("sandbox");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  test("an order's list does not carry the content, even for a 5 MB file", async ({ db, app, client, login }) => {
    login();
    const order = makeOrder(db);
    const big = new Uint8Array(5 * 1024 * 1024);
    big.set(JPEG);
    const created = await upload(app, client, `/api/work-orders/${order.id}/attachments`, big);
    expect(created.status).toBe(201);
    const list = await client.get(`/api/work-orders/${order.id}/attachments`);
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ work_order_id: order.id, size_bytes: big.length, uploaded_by_name: "Ana Torres" });
    expect(list.text.length).toBeLessThan(1000);
  });
});

describe("who sees what", () => {
  test("a mechanic does not see the files of an order that is not theirs", async ({ db, app, client, login, makeUser, config }) => {
    const ctx = { db, config, client };
    login();
    const order = makeOrder(db);
    const { body } = await upload(app, client, `/api/work-orders/${order.id}/attachments`, JPEG);
    switchTo(ctx, makeUser("taller@rumbo.ec", { role: "mechanic" }));
    expect((await client.get(`/api/work-orders/${order.id}/attachments`)).status).toBe(404);
    expect((await client.get(`/api/attachments/${body.id}`)).status).toBe(404);
    expect((await client.raw("GET", `/api/attachments/${body.id}/content`)).status).toBe(404);
    const res = await upload(app, client, `/api/work-orders/${order.id}/attachments`, JPEG);
    expect(res.status).toBe(404);
  });

  test("a mechanic uploads to an order assigned to them", async ({ db, app, client, makeUser, config }) => {
    const ctx = { db, config, client };
    const mechanic = makeUser("taller@rumbo.ec", { role: "mechanic" });
    const order = makeOrder(db, { assignee_id: mechanic.id });
    switchTo(ctx, mechanic);
    const res = await upload(app, client, `/api/work-orders/${order.id}/attachments`, JPEG);
    expect(res.status).toBe(201);
  });

  test("a file without an order is only seen by who uploaded it", async ({ db, app, client, login, makeUser, config }) => {
    const ctx = { db, config, client };
    login();
    const { body } = await upload(app, client, "/api/attachments", JPEG);
    expect((await client.get(`/api/attachments/${body.id}`)).status).toBe(200);
    switchTo(ctx, makeUser("otra@rumbo.ec", { role: "admin" }));
    expect((await client.get(`/api/attachments/${body.id}`)).status).toBe(404);
  });
});

describe("deleting", () => {
  test("who uploaded it can delete it", async ({ db, app, client, makeUser, config }) => {
    const ctx = { db, config, client };
    const mechanic = makeUser("taller@rumbo.ec", { role: "mechanic" });
    const order = makeOrder(db, { assignee_id: mechanic.id });
    switchTo(ctx, mechanic);
    const { body } = await upload(app, client, `/api/work-orders/${order.id}/attachments`, JPEG);
    expect((await client.delete(`/api/attachments/${body.id}`)).status).toBe(204);
    expect(db.select().from(attachments).all()).toEqual([]);
  });

  test("a mechanic cannot delete what a fleet manager uploaded", async ({ db, app, client, login, makeUser, config }) => {
    const ctx = { db, config, client };
    login();
    const mechanic = makeUser("taller@rumbo.ec", { role: "mechanic" });
    const order = makeOrder(db, { assignee_id: mechanic.id });
    const { body } = await upload(app, client, `/api/work-orders/${order.id}/attachments`, JPEG);
    switchTo(ctx, mechanic);
    const res = await client.delete(`/api/attachments/${body.id}`);
    expect(res).toMatchObject({ status: 403, body: { detail: "No tiene permiso para esta acción" } });
  });

  test("a fleet manager deletes what a mechanic uploaded", async ({ db, app, client, makeUser, config }) => {
    const ctx = { db, config, client };
    const mechanic = makeUser("taller@rumbo.ec", { role: "mechanic" });
    const manager = makeUser("flota@rumbo.ec", { role: "fleet_manager" });
    const order = makeOrder(db, { assignee_id: mechanic.id });
    switchTo(ctx, mechanic);
    const { body } = await upload(app, client, `/api/work-orders/${order.id}/attachments`, JPEG);
    switchTo(ctx, manager);
    expect((await client.delete(`/api/attachments/${body.id}`)).status).toBe(204);
  });

  test("deleting an order deletes its files", async ({ db, app, client, login }) => {
    login();
    const order = makeOrder(db);
    await upload(app, client, `/api/work-orders/${order.id}/attachments`, JPEG);
    db.delete(work_orders).where(eq(work_orders.id, order.id)).run();
    expect(db.select({ id: attachments.id }).from(attachments).all()).toEqual([]);
  });
});

describe("creating an order with its costs and files", () => {
  test("links the uploaded files and saves the costs", async ({ db, app, client, login }) => {
    login();
    const vehicle = makeVehicle(db);
    const photo = (await upload(app, client, "/api/attachments", JPEG)).body;
    const res = await client.post("/api/work-orders", {
      vehicle_id: vehicle.id,
      description: "Cambio de aceite y filtros",
      labor_usd: "45.50",
      parts_usd: 82.5,
      attachment_ids: [photo.id],
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ labor_usd: "45.50", parts_usd: "82.50", total_usd: "128.00" });
    const files = await client.get(`/api/work-orders/${res.body.id}/attachments`);
    expect(files.body.map((f: { id: number }) => f.id)).toEqual([photo.id]);
  });

  test("without the new fields, it works as before", async ({ db, client, login }) => {
    login();
    const vehicle = makeVehicle(db);
    const res = await client.post("/api/work-orders", { vehicle_id: vehicle.id, description: "Revisar frenos" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ labor_usd: "0.00", parts_usd: "0.00" });
  });

  test("rejects an amount with more than two decimals", async ({ db, client, login }) => {
    login();
    const vehicle = makeVehicle(db);
    const res = await client.post("/api/work-orders", {
      vehicle_id: vehicle.id,
      description: "Revisar frenos",
      labor_usd: "10.555",
    });
    expect(res.status).toBe(422);
  });

  test.for(["someone else's", "already linked", "missing"])(
    "a file that is %s gives 422 and creates nothing",
    async (kind, { db, app, client, config, login, makeUser }) => {
      const ctx = { db, config, client };
      const me = login();
      const vehicle = makeVehicle(db);
      let id = 999;
      if (kind === "someone else's") {
        switchTo(ctx, makeUser("otra@rumbo.ec", { role: "fleet_manager" }));
        id = (await upload(app, client, "/api/attachments", JPEG)).body.id;
        switchTo(ctx, me);
      } else if (kind === "already linked") {
        id = (await upload(app, client, "/api/attachments", JPEG)).body.id;
        await client.post("/api/work-orders", { vehicle_id: vehicle.id, description: "Primera", attachment_ids: [id] });
      }
      const before = db.select({ id: work_orders.id }).from(work_orders).all().length;
      const res = await client.post("/api/work-orders", {
        vehicle_id: vehicle.id,
        description: "Revisar frenos",
        attachment_ids: [id],
      });
      expect(res).toMatchObject({ status: 422, body: { detail: "El archivo no está disponible" } });
      expect(db.select({ id: work_orders.id }).from(work_orders).all()).toHaveLength(before);
    },
  );
});
