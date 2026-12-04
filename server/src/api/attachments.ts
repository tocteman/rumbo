import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "../app.ts";
import { requireSession } from "../auth.ts";
import { fail, validate } from "../errors.ts";
import { attachmentParam } from "../schemas/attachments.ts";
import {
  canDelete,
  deleteAttachment,
  getAttachmentOr404,
  loadAttachmentOut,
  MAX_BYTES,
  MISSING_FILE,
  readContent,
  storeAttachment,
  TOO_LARGE,
} from "../services/attachments.ts";

/**
 * Corta antes de leer un cuerpo que no cabe. El margen es para las cabeceras del
 * multipart; el tamaño exacto del archivo se revisa al guardarlo.
 */
export const uploadLimit: MiddlewareHandler = bodyLimit({
  maxSize: MAX_BYTES + 64 * 1024,
  onError: () => fail(413, TOO_LARGE),
});

/**
 * El campo `file` de un multipart. Un cuerpo que no se deja leer como formulario (sin
 * boundary, cortado) es lo mismo que no mandar el archivo: 422, no 500.
 */
export async function uploadedFile(c: Context<AppEnv>): Promise<unknown> {
  try {
    return (await c.req.parseBody()).file;
  } catch {
    fail(422, MISSING_FILE);
  }
}

/** /api/attachments: subir un archivo sin orden, verlo, descargarlo y borrarlo. */
export function attachmentRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Un archivo para crear una orden con él: todavía no tiene orden.
  routes.post("/", requireSession, uploadLimit, async (c) => {
    return c.json(await storeAttachment(c.var.db, await uploadedFile(c), c.var.user), 201);
  });

  routes.get("/:attachment_id", requireSession, validate({ param: attachmentParam }), (c) => {
    const { db, user } = c.var;
    const found = getAttachmentOr404(db, c.req.valid("param").attachment_id, user);
    return c.json(loadAttachmentOut(db, found.id));
  });

  routes.get("/:attachment_id/content", requireSession, validate({ param: attachmentParam }), (c) => {
    const { db, user } = c.var;
    const found = getAttachmentOr404(db, c.req.valid("param").attachment_id, user);
    const file = readContent(db, found.id);
    return c.body(new Uint8Array(file.data), 200, {
      "Content-Type": file.content_type,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "Cache-Control": "private, max-age=3600",
      // Lo subió una persona: el navegador no adivina otro tipo ni corre lo que traiga.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
    });
  });

  routes.delete("/:attachment_id", requireSession, validate({ param: attachmentParam }), (c) => {
    const { db, user } = c.var;
    const found = getAttachmentOr404(db, c.req.valid("param").attachment_id, user);
    if (!canDelete(found, user)) fail(403, "No tiene permiso para esta acción");
    deleteAttachment(db, found.id);
    return c.body(null, 204);
  });

  return routes;
}
