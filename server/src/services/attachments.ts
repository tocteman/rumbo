// Archivos adjuntos: fotos y PDF que se suben a Rumbo y se guardan en la base.

import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db, Tx } from "../db/index.ts";
import { attachments, users, type Role } from "../db/schema.ts";
import { fail } from "../errors.ts";
import { getOrderOr404, MANAGERS } from "./work-orders.ts";

export const MAX_BYTES = 10 * 1024 * 1024;

export const TOO_LARGE = "El archivo pesa más de 10 MB";
export const WRONG_TYPE = "Solo se aceptan fotos (JPG, PNG, WebP) o PDF";
export const MISSING_FILE = "Falta el archivo";
export const NOT_AVAILABLE = "El archivo no está disponible";
const NOT_FOUND = "Archivo no encontrado";

type Actor = { id: number; role: Role };
export type Attachment = typeof attachments.$inferSelect;

/**
 * El tipo de un archivo por sus primeros bytes, no por su nombre ni por lo que dice
 * el navegador: un .txt renombrado a .jpg no pasa. `null` si no es de los aceptados.
 */
export function sniffType(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  const ascii = (offset: number, text: string) =>
    [...text].every((ch, i) => bytes[offset + i] === ch.charCodeAt(0));
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(0, "%PDF-")) return "application/pdf";
  return null;
}

/**
 * Lo que devuelve la API de un archivo, sin el contenido. Las consultas de metadatos
 * eligen estas columnas a mano: nunca leen `data`.
 */
function selectMeta(db: Db | Tx) {
  return db
    .select({
      id: attachments.id,
      work_order_id: attachments.work_order_id,
      filename: attachments.filename,
      content_type: attachments.content_type,
      size_bytes: attachments.size_bytes,
      uploaded_by: attachments.uploaded_by,
      uploaded_by_name: users.name,
      created_at: attachments.created_at,
    })
    .from(attachments)
    .innerJoin(users, eq(users.id, attachments.uploaded_by));
}

type MetaRow = Awaited<ReturnType<ReturnType<typeof selectMeta>["all"]>>[number];

export function attachmentOut(row: MetaRow) {
  return { ...row, created_at: row.created_at.toISOString() };
}

/** Valida y guarda un archivo. Con `workOrderId`, ya pertenece a esa orden. */
export async function storeAttachment(
  db: Db,
  file: unknown,
  user: Actor,
  workOrderId: number | null = null,
) {
  if (!(file instanceof File)) fail(422, MISSING_FILE);
  if (file.size > MAX_BYTES) fail(413, TOO_LARGE);
  const data = Buffer.from(await file.arrayBuffer());
  if (data.length === 0) fail(422, MISSING_FILE);
  const contentType = sniffType(data);
  if (!contentType) fail(422, WRONG_TYPE);
  const created = db
    .insert(attachments)
    .values({
      work_order_id: workOrderId,
      // El nombre, sin carpetas: algunos navegadores mandan la ruta entera.
      filename: (file.name.split(/[\\/]/).at(-1) || "archivo").slice(0, 200),
      content_type: contentType,
      size_bytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
      data,
      uploaded_by: user.id,
    })
    .returning({ id: attachments.id })
    .get();
  return loadAttachmentOut(db, created.id);
}

export function loadAttachmentOut(db: Db | Tx, id: number) {
  const row = selectMeta(db).where(eq(attachments.id, id)).get();
  if (!row) fail(404, NOT_FOUND);
  return attachmentOut(row);
}

/** Los archivos de una orden, del más nuevo al más viejo. */
export function attachmentsOfOrder(db: Db | Tx, workOrderId: number) {
  return selectMeta(db)
    .where(eq(attachments.work_order_id, workOrderId))
    .orderBy(desc(attachments.created_at), desc(attachments.id))
    .all()
    .map(attachmentOut);
}

/**
 * El archivo, o 404. Si tiene orden, lo ve quien puede ver la orden (un mecánico,
 * solo las suyas); si no, solo quien lo subió. Sin `data`.
 */
export function getAttachmentOr404(db: Db | Tx, id: number, user: Actor) {
  const found = db
    .select({
      id: attachments.id,
      work_order_id: attachments.work_order_id,
      uploaded_by: attachments.uploaded_by,
    })
    .from(attachments)
    .where(eq(attachments.id, id))
    .get();
  if (!found) fail(404, NOT_FOUND);
  if (found.work_order_id === null) {
    if (found.uploaded_by !== user.id) fail(404, NOT_FOUND);
  } else {
    try {
      getOrderOr404(db, found.work_order_id, user);
    } catch {
      fail(404, NOT_FOUND);
    }
  }
  return found;
}

/** El contenido, para descargarlo. Llama antes a `getAttachmentOr404`. */
export function readContent(db: Db | Tx, id: number) {
  const row = db
    .select({ data: attachments.data, content_type: attachments.content_type, filename: attachments.filename })
    .from(attachments)
    .where(eq(attachments.id, id))
    .get();
  if (!row) fail(404, NOT_FOUND);
  return row;
}

/** Borran los jefes de flota, los administradores y quien lo subió. */
export function canDelete(found: { uploaded_by: number }, user: Actor): boolean {
  return MANAGERS.includes(user.role) || found.uploaded_by === user.id;
}

export function deleteAttachment(db: Db | Tx, id: number): void {
  db.delete(attachments).where(eq(attachments.id, id)).run();
}

/**
 * Liga a una orden nueva archivos sin orden que subió `user`. Si alguno no existe,
 * ya tiene orden o es de otra persona, 422 y nada cambia (corre en la transacción
 * de la orden).
 */
export function linkToOrder(tx: Tx, ids: readonly number[], workOrderId: number, user: Actor): void {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const free = tx
    .select({ id: attachments.id })
    .from(attachments)
    .where(
      and(
        inArray(attachments.id, unique),
        isNull(attachments.work_order_id),
        eq(attachments.uploaded_by, user.id),
      ),
    )
    .all();
  if (free.length !== unique.length) fail(422, NOT_AVAILABLE);
  tx.update(attachments).set({ work_order_id: workOrderId }).where(inArray(attachments.id, unique)).run();
}
