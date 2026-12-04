/** Los tipos que acepta Rumbo. En el teléfono, el selector ofrece también la cámara. */
export const ACCEPTED_FILES = 'image/jpeg,image/png,image/webp,application/pdf'

/** La dirección del contenido de un archivo, para verlo o descargarlo. */
export function attachmentUrl(id: number): string {
  return `/api/attachments/${id}/content`
}
