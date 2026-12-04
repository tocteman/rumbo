import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FilePdfIcon } from '@phosphor-icons/react'
import { api, upload } from '../api/client'
import type { Attachment } from '../api/types'
import { useAuth, useCanManageFleet } from '../auth/context'
import { attachmentUrl } from '../lib/attachments'
import { formatDateTime } from '../lib/format'
import { ConfirmButton } from './ConfirmButton'
import { FilePicker } from './FilePicker'
import { Card, ErrorMessage, Muted } from './ui'

/** Los archivos de una orden: fotos del trabajo, la orden o la factura del taller. */
export function AttachmentsCard({ orderId }: { orderId: number }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const canManage = useCanManageFleet()
  const key = ['work-orders', orderId, 'attachments']

  const files = useQuery({
    queryKey: key,
    queryFn: () => api<Attachment[]>(`/work-orders/${orderId}/attachments`),
  })
  const add = useMutation({
    mutationFn: (file: File) => upload<Attachment>(`/work-orders/${orderId}/attachments`, file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  })
  const remove = useMutation({
    mutationFn: (id: number) => api(`/attachments/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  })

  return (
    <Card
      title="Archivos"
      actions={
        <FilePicker size="sm" onPick={(file) => add.mutate(file)} loading={add.isPending}>
          Subir archivo
        </FilePicker>
      }
    >
      <div className="space-y-3">
        <ErrorMessage error={add.error ?? remove.error ?? files.error} />
        {files.data?.length === 0 && <Muted>Sin archivos</Muted>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {files.data?.map((file) => (
            <li key={file.id} className="flex items-center gap-3 rounded-lg border border-kumo-line p-2">
              <a href={attachmentUrl(file.id)} target="_blank" rel="noreferrer" className="shrink-0">
                {file.content_type === 'application/pdf' ? (
                  <span className="flex size-16 items-center justify-center rounded bg-kumo-recessed text-kumo-subtle">
                    <FilePdfIcon size={28} />
                  </span>
                ) : (
                  <img src={attachmentUrl(file.id)} alt={file.filename} className="size-16 rounded object-cover" />
                )}
              </a>
              <div className="min-w-0 flex-1 text-sm">
                <a
                  href={attachmentUrl(file.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="block truncate text-kumo-strong hover:underline"
                >
                  {file.filename}
                </a>
                <Muted>
                  {file.uploaded_by_name} · {formatDateTime(file.created_at)}
                </Muted>
              </div>
              {(canManage || file.uploaded_by === user?.id) && (
                <ConfirmButton
                  size="sm"
                  title={`¿Quitar ${file.filename}?`}
                  description="El archivo se borra de Rumbo."
                  confirmLabel="Quitar"
                  onConfirm={() => remove.mutate(file.id)}
                  disabled={remove.isPending}
                >
                  Quitar
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  )
}
