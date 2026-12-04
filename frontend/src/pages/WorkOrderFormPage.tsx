import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { InputArea } from '@cloudflare/kumo'
import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api } from '../api/client'
import type { Attachment, MaintenancePlan, Mechanic, Page, Priority, Vehicle, WorkOrder } from '../api/types'
import { useBreadcrumbs } from '../components/useBreadcrumbs'
import { FormPage } from '../components/FormPage'
import { Button, Card, ErrorMessage, Input, Link, Muted, Select } from '../components/ui'
import { priorityLabels, toOptions } from '../lib/labels'
import { attachmentUrl } from '../lib/attachments'
import { readOrderDraft } from '../lib/orderDraft'

export function WorkOrderFormPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  // Los valores iniciales salen de la URL: así otra pantalla (o una lectura con IA)
  // abre el formulario ya lleno, y una persona lo revisa antes de guardar.
  const [draft] = useState(() => readOrderDraft(searchParams))
  const [vehicleId, setVehicleId] = useState(draft.vehicleId)
  const [planId, setPlanId] = useState(draft.planId)
  const [description, setDescription] = useState(draft.description)
  const [priority, setPriority] = useState<Priority>(draft.priority)
  const [assigneeId, setAssigneeId] = useState('')
  const [labor, setLabor] = useState(draft.labor)
  const [parts, setParts] = useState(draft.parts)
  useBreadcrumbs([{ label: 'Nueva orden' }])

  const vehicles = useQuery({
    queryKey: ['vehicles', 'list', 'all'],
    queryFn: () => api<Page<Vehicle>>('/vehicles', { params: { page_size: 100 } }),
  })
  // Un vehículo o un plan que vino en la URL y no existe se descarta: el campo queda
  // vacío. Se calcula al dibujar, no se guarda.
  const shownVehicleId =
    vehicles.data && !vehicles.data.items.some((v) => String(v.id) === vehicleId) ? '' : vehicleId
  const plans = useQuery({
    queryKey: ['maintenance', 'plans', Number(shownVehicleId)],
    queryFn: () => api<MaintenancePlan[]>(`/maintenance/vehicles/${shownVehicleId}/plans`),
    enabled: shownVehicleId !== '',
  })
  const shownPlanId =
    !shownVehicleId || (plans.data && !plans.data.some((p) => String(p.id) === planId)) ? '' : planId
  const attachment = useQuery({
    queryKey: ['attachments', Number(draft.attachmentId)],
    queryFn: () => api<Attachment>(`/attachments/${draft.attachmentId}`),
    enabled: draft.attachmentId !== '',
  })
  // Si el archivo ya es de una orden (se volvió atrás o se recargó después de guardar),
  // se muestra cuál y no se vuelve a mandar: la API lo rechazaría.
  const linkedOrderId = attachment.data?.work_order_id ?? null
  const linkedOrder = useQuery({
    queryKey: ['work-orders', linkedOrderId],
    queryFn: () => api<WorkOrder>(`/work-orders/${linkedOrderId}`),
    enabled: linkedOrderId !== null,
  })
  const attachmentToLink = attachment.data && linkedOrderId === null ? [attachment.data.id] : []
  const mechanics = useQuery({
    queryKey: ['work-orders', 'mechanics'],
    queryFn: () => api<Mechanic[]>('/work-orders/mechanics'),
  })

  const save = useMutation({
    mutationFn: () =>
      api<WorkOrder>('/work-orders', {
        method: 'POST',
        body: {
          vehicle_id: Number(shownVehicleId),
          plan_id: shownPlanId ? Number(shownPlanId) : null,
          description,
          priority,
          assignee_id: assigneeId ? Number(assigneeId) : null,
          ...(labor ? { labor_usd: labor } : {}),
          ...(parts ? { parts_usd: parts } : {}),
          attachment_ids: attachmentToLink,
        },
      }),
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ['work-orders'] })
      navigate(`/ordenes/${order.id}`)
    },
  })

  // Si se llegó desde la ficha de un vehículo, se vuelve a ella. Si se abrió desde un
  // archivo, o el vehículo de la URL no existe, se vuelve a la lista de órdenes.
  const fromPlate = vehicles.data?.items.find((v) => String(v.id) === shownVehicleId)?.plate
  const back =
    shownVehicleId && !draft.attachmentId
      ? { href: `/vehiculos/${shownVehicleId}/ordenes`, label: fromPlate ?? 'Vehículo' }
      : { href: '/ordenes', label: 'Órdenes de trabajo' }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <FormPage
      back={back}
      title="Nueva orden de trabajo"
      aside={
        draft.attachmentId ? (
          <AttachmentPreview attachment={attachment.data} error={attachment.error} order={linkedOrder.data} />
        ) : undefined
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <ErrorMessage error={save.error} />
        <div className="grid grid-cols-2 gap-4">
          <Select
            label="Vehículo"
            required
            value={shownVehicleId}
            onChange={(value) => {
              setVehicleId(value)
              setPlanId('')
            }}
            options={[
              { value: '', label: 'Elegir…' },
              ...(vehicles.data?.items.map((v) => ({
                value: String(v.id),
                label: `${v.plate} · ${v.make} ${v.model}`,
              })) ?? []),
            ]}
          />
          <Select
            label="Plan de mantenimiento"
            required={false}
            value={shownPlanId}
            disabled={!shownVehicleId}
            onChange={setPlanId}
            options={[
              { value: '', label: 'Ninguno: reparación' },
              ...(plans.data?.map((plan) => ({ value: String(plan.id), label: plan.kind_label })) ?? []),
            ]}
          />
        </div>
        <InputArea
          label="Descripción"
          required
          rows={4}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-4">
          <Select
            label="Prioridad"
            value={priority}
            onChange={(value) => setPriority(value as Priority)}
            options={toOptions(priorityLabels)}
          />
          <Select
            label="Mecánico"
            value={assigneeId}
            onChange={setAssigneeId}
            options={[
              { value: '', label: 'Sin asignar' },
              ...(mechanics.data?.map((m) => ({ value: String(m.id), label: m.name })) ?? []),
            ]}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Mano de obra (USD)"
            required={false}
            type="number"
            min={0}
            step="0.01"
            value={labor}
            onChange={(e) => setLabor(e.target.value)}
          />
          <Input
            label="Repuestos (USD)"
            required={false}
            type="number"
            min={0}
            step="0.01"
            value={parts}
            onChange={(e) => setParts(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => navigate(-1)}>
            Cancelar
          </Button>
          {/* Mientras llega el archivo no se guarda: la orden quedaría sin su foto. */}
          <Button type="submit" variant="primary" loading={save.isPending} disabled={attachment.isLoading}>
            Abrir orden
          </Button>
        </div>
      </form>
    </FormPage>
  )
}

/** El archivo del que sale la orden, a la vista mientras se llena el formulario. */
function AttachmentPreview({
  attachment,
  error,
  order,
}: {
  attachment?: Attachment
  error: unknown
  order?: WorkOrder
}) {
  return (
    <Card title="Archivo">
      <ErrorMessage error={error} />
      {attachment &&
        (attachment.content_type === 'application/pdf' ? (
          <a href={attachmentUrl(attachment.id)} target="_blank" rel="noreferrer" className="text-kumo-link">
            {attachment.filename}
          </a>
        ) : (
          <a href={attachmentUrl(attachment.id)} target="_blank" rel="noreferrer">
            <img src={attachmentUrl(attachment.id)} alt={attachment.filename} className="w-full rounded" />
          </a>
        ))}
      {attachment && attachment.work_order_id === null && (
        <p className="mt-2 text-sm">
          <Muted>Queda guardado con la orden.</Muted>
        </p>
      )}
      {attachment && attachment.work_order_id !== null && (
        <p className="mt-2 text-sm">
          Este archivo ya es de la orden{' '}
          <Link href={`/ordenes/${attachment.work_order_id}`}>{order?.code ?? `#${attachment.work_order_id}`}</Link>.
          La orden nueva se abre sin él.
        </p>
      )}
    </Card>
  )
}
