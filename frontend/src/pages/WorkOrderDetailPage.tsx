import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { api } from '../api/client'
import type { Mechanic, WorkOrder } from '../api/types'
import { useCanManageFleet } from '../auth/context'
import { AttachmentsCard } from '../components/AttachmentsCard'
import { useBreadcrumbs } from '../components/useBreadcrumbs'
import { ConfirmButton } from '../components/ConfirmButton'
import { DescriptionItem, DescriptionList } from '../components/DescriptionList'
import { PageHeader } from '../components/PageHeader'
import { PriorityLabel, WorkOrderStatusBadge } from '../components/WorkOrderBadges'
import { Button, Card, ErrorMessage, Input, Link, Loading, Muted, Select } from '../components/ui'
import { formatDateTime, formatMoney } from '../lib/format'

export function WorkOrderDetailPage() {
  const orderId = Number(useParams().id)
  const canManage = useCanManageFleet()
  const queryClient = useQueryClient()

  const order = useQuery({
    queryKey: ['work-orders', orderId],
    queryFn: () => api<WorkOrder>(`/work-orders/${orderId}`),
  })
  useBreadcrumbs(order.data ? [{ label: order.data.code }] : [])

  const changeStatus = useMutation({
    mutationFn: (body: { to: string; odometer_km?: number }) =>
      api<WorkOrder>(`/work-orders/${orderId}/transition`, { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['work-orders'] })
      queryClient.invalidateQueries({ queryKey: ['vehicles'] })
      queryClient.invalidateQueries({ queryKey: ['maintenance'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })

  if (order.error) return <ErrorMessage error={order.error} />
  if (!order.data) return <Loading />
  const o = order.data
  const closed = o.status === 'completed' || o.status === 'cancelled'

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title={
          <>
            {o.code}
            <WorkOrderStatusBadge status={o.status} />
          </>
        }
        actions={
          <>
            {o.status === 'open' && (
              <Button
                variant="primary"
                onClick={() => changeStatus.mutate({ to: 'in_progress' })}
                loading={changeStatus.isPending}
              >
                Empezar trabajo
              </Button>
            )}
            {canManage && !closed && (
              <ConfirmButton
                title={`¿Cancelar la orden ${o.code}?`}
                description="Una orden cancelada ya no se puede reabrir ni completar."
                confirmLabel="Cancelar orden"
                onConfirm={() => changeStatus.mutate({ to: 'cancelled' })}
                disabled={changeStatus.isPending}
              >
                Cancelar orden
              </ConfirmButton>
            )}
          </>
        }
      />
      <ErrorMessage error={changeStatus.error} />
      <Card>
        <p className="mb-4 text-lg text-kumo-strong">{o.description}</p>
        <DescriptionList columns={3}>
          <DescriptionItem label="Vehículo">
            <Link href={`/vehiculos/${o.vehicle_id}`}>
              {o.plate}
            </Link>
          </DescriptionItem>
          <DescriptionItem label="Prioridad">
            <PriorityLabel priority={o.priority} />
          </DescriptionItem>
          <DescriptionItem label="Mecánico">{o.assignee_name ?? <Muted>Sin asignar</Muted>}</DescriptionItem>
          <DescriptionItem label="Plan de mantenimiento">{o.plan_id ? 'Sí' : 'No (reparación)'}</DescriptionItem>
          <DescriptionItem label="Abierta">{formatDateTime(o.opened_at)}</DescriptionItem>
          <DescriptionItem label="Empezada">{formatDateTime(o.started_at)}</DescriptionItem>
          <DescriptionItem label={o.status === 'cancelled' ? 'Cancelada' : 'Completada'}>
            {formatDateTime(o.status === 'cancelled' ? o.cancelled_at : o.completed_at)}
          </DescriptionItem>
          <DescriptionItem label="Mano de obra">{formatMoney(o.labor_usd)}</DescriptionItem>
          <DescriptionItem label="Repuestos">{formatMoney(o.parts_usd)}</DescriptionItem>
          <DescriptionItem label="Total">
            <span className="font-semibold">{formatMoney(o.total_usd)}</span>
          </DescriptionItem>
        </DescriptionList>
      </Card>
      {!closed && <CostsForm order={o} />}
      <AttachmentsCard orderId={o.id} />
      {canManage && !closed && <ReassignForm order={o} />}
      {o.status === 'in_progress' && (
        <CompleteForm
          order={o}
          pending={changeStatus.isPending}
          onComplete={(odometerKm) => changeStatus.mutate({ to: 'completed', odometer_km: odometerKm })}
        />
      )}
    </div>
  )
}

function useUpdateOrder(orderId: number) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<WorkOrder>(`/work-orders/${orderId}`, { method: 'PATCH', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['work-orders'] }),
  })
}

function CostsForm({ order }: { order: WorkOrder }) {
  const update = useUpdateOrder(order.id)
  const [labor, setLabor] = useState(order.labor_usd)
  const [parts, setParts] = useState(order.parts_usd)

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    update.mutate({ labor_usd: labor, parts_usd: parts })
  }

  return (
    <Card title="Costos">
      <form onSubmit={handleSubmit} className="space-y-4">
        <ErrorMessage error={update.error} />
        <div className="grid grid-cols-3 items-end gap-4">
          <Input
            label="Mano de obra (USD)"
            type="number"
            min={0}
            step="0.01"
            value={labor}
            onChange={(e) => setLabor(e.target.value)}
          />
          <Input
            label="Repuestos (USD)"
            type="number"
            min={0}
            step="0.01"
            value={parts}
            onChange={(e) => setParts(e.target.value)}
          />
          <div>
            <Button type="submit" loading={update.isPending}>
              Guardar costos
            </Button>
          </div>
        </div>
      </form>
    </Card>
  )
}

function ReassignForm({ order }: { order: WorkOrder }) {
  const update = useUpdateOrder(order.id)
  const mechanics = useQuery({
    queryKey: ['work-orders', 'mechanics'],
    queryFn: () => api<Mechanic[]>('/work-orders/mechanics'),
  })

  return (
    <Card title="Mecánico">
      <div className="space-y-3">
        <ErrorMessage error={update.error} />
        <Select
          label="Asignar a"
          className="w-64"
          value={order.assignee_id === null ? '' : String(order.assignee_id)}
          onChange={(value) => update.mutate({ assignee_id: value ? Number(value) : null })}
          options={[
            { value: '', label: 'Sin asignar' },
            ...(mechanics.data?.map((m) => ({ value: String(m.id), label: m.name })) ?? []),
          ]}
        />
      </div>
    </Card>
  )
}

function CompleteForm({
  order,
  pending,
  onComplete,
}: {
  order: WorkOrder
  pending: boolean
  onComplete: (odometerKm?: number) => void
}) {
  const [odometerKm, setOdometerKm] = useState('')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    onComplete(odometerKm ? Number(odometerKm) : undefined)
  }

  return (
    <Card title="Completar orden">
      {order.plan_id && (
        <p className="mb-4">
          <Muted>
            Esta orden cumple un plan de mantenimiento: al completarla queda registrado en el historial del vehículo.
          </Muted>
        </p>
      )}
      <form onSubmit={handleSubmit} className="flex items-end gap-4">
        <div className="w-64">
          <Input
            label="Kilometraje del vehículo"
            required={false}
            type="number"
            min={0}
            value={odometerKm}
            onChange={(e) => setOdometerKm(e.target.value)}
          />
        </div>
        <Button type="submit" variant="primary" loading={pending}>
          Completar
        </Button>
      </form>
    </Card>
  )
}
