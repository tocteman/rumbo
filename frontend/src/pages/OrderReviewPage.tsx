import { InputArea } from '@cloudflare/kumo'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api } from '../api/client'
import type {
  DocumentType,
  Mechanic,
  OcrExtraction,
  OcrLine,
  OcrWarning,
  Page,
  Priority,
  Supplier,
  Vehicle,
} from '../api/types'
import { attachmentUrl } from '../lib/attachments'
import { useBreadcrumbs } from '../components/useBreadcrumbs'
import { Badge } from '../components/Badge'
import { PageHeader } from '../components/PageHeader'
import {
  Button,
  Card,
  Checkbox,
  ErrorMessage,
  Input,
  LinkButton,
  Loading,
  Muted,
  Select,
} from '../components/ui'
import { formatDateTime, formatMoney } from '../lib/format'
import { documentTypeLabels, priorityLabels, toOptions, workOrderLineKindLabels } from '../lib/labels'

export function OrderReviewPage() {
  const extractionId = Number(useParams().id)
  const extraction = useQuery({
    queryKey: ['ocr', extractionId],
    queryFn: () => api<OcrExtraction>(`/ocr/extractions/${extractionId}`),
  })
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api<Supplier[]>('/suppliers'),
  })
  const vehicles = useQuery({
    queryKey: ['vehicles', 'list', 'all'],
    queryFn: () => api<Page<Vehicle>>('/vehicles', { params: { page_size: 100 } }),
  })
  const mechanics = useQuery({
    queryKey: ['work-orders', 'mechanics'],
    queryFn: () => api<Mechanic[]>('/work-orders/mechanics'),
  })
  useBreadcrumbs([{ label: 'Revisar documento' }])

  if (extraction.error) return <ErrorMessage error={extraction.error} />
  if (!extraction.data || !suppliers.data || !vehicles.data || !mechanics.data) return <Loading />

  if (extraction.data.status !== 'pending') {
    return (
      <div className="mx-auto max-w-2xl">
        <PageHeader title="Documento ya revisado" />
        {extraction.data.work_order_id ? (
          <Card>
            <p>
              Este documento ya creó la orden{' '}
              <Link to={`/ordenes/${extraction.data.work_order_id}`}>#{extraction.data.work_order_id}</Link>.
            </p>
            <div className="mt-4">
              <LinkButton href={`/ordenes/${extraction.data.work_order_id}`} variant="primary">
                Ver la orden
              </LinkButton>
            </div>
          </Card>
        ) : (
          <Card>
            <Muted>Esta lectura quedó descartada.</Muted>
          </Card>
        )}
      </div>
    )
  }

  return (
    <ReviewForm
      extraction={extraction.data}
      suppliers={suppliers.data}
      vehicles={vehicles.data.items}
      mechanics={mechanics.data}
    />
  )
}

function ReviewForm({
  extraction,
  suppliers,
  vehicles,
  mechanics,
}: {
  extraction: OcrExtraction
  suppliers: Supplier[]
  vehicles: Vehicle[]
  mechanics: Mechanic[]
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const data = extraction.data
  const initialSupplier =
    suppliers.find((supplier) => supplier.ruc && supplier.ruc === data.supplier.ruc) ??
    suppliers.find(
      (supplier) =>
        supplier.name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase() ===
        (data.supplier.name ?? '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase(),
    )
  const initialVehicle = vehicles.find((vehicle) => vehicle.plate === data.plates[0])

  const [vehicleId, setVehicleId] = useState(initialVehicle ? String(initialVehicle.id) : '')
  const [supplierId, setSupplierId] = useState(initialSupplier ? String(initialSupplier.id) : '')
  const [description, setDescription] = useState(data.description ?? '')
  const [priority, setPriority] = useState<Priority>('medium')
  const [assigneeId, setAssigneeId] = useState('')
  const [documentType, setDocumentType] = useState<DocumentType>(data.document_type)
  const [documentNumber, setDocumentNumber] = useState(data.document_number ?? '')
  const [documentDate, setDocumentDate] = useState(data.document_date ?? '')
  const [labor, setLabor] = useState(data.labor_usd ?? '')
  const [parts, setParts] = useState(data.parts_usd ?? '')
  const [subtotal, setSubtotal] = useState(data.subtotal_usd ?? '')
  const [tax, setTax] = useState(data.tax_usd ?? '')
  const [total, setTotal] = useState(data.total_usd ?? '')
  const [observations, setObservations] = useState(data.observations ?? '')
  const [lines, setLines] = useState<OcrLine[]>(data.lines)
  const [acknowledged, setAcknowledged] = useState(false)

  const confirm = useMutation({
    mutationFn: () =>
      api<{ id: number }>(`/ocr/extractions/${extraction.id}/confirm`, {
        method: 'POST',
        body: {
          vehicle_id: Number(vehicleId),
          supplier_id: Number(supplierId),
          description,
          priority,
          assignee_id: assigneeId ? Number(assigneeId) : null,
          document_type: documentType,
          document_number: documentNumber || null,
          document_date: documentDate || null,
          document_subtotal_usd: subtotal,
          document_tax_usd: tax,
          document_total_usd: total,
          observations,
          labor_usd: labor,
          parts_usd: parts,
          lines: lines.map((line) => ({
            description: line.description,
            quantity: line.quantity,
            unit_price_usd: line.unit_price_usd ?? '0',
            total_usd: line.total_usd ?? '0',
            kind: line.kind,
          })),
          acknowledge_warnings: acknowledged,
        },
      }),
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ['work-orders'] })
      queryClient.invalidateQueries({ queryKey: ['ocr'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      navigate(`/ordenes/${order.id}`)
    },
  })

  const warnings: OcrWarning[] = extraction.warnings
  const hasWarnings = warnings.some((warning) => warning.level === 'warning')
  const ready = vehicleId !== '' && supplierId !== '' && description.trim() !== ''

  function updateLine(index: number, patch: Partial<OcrLine>) {
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)))
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    confirm.mutate()
  }

  return (
    <div>
      <PageHeader
        icon="orden-de-trabajo"
        title="Revisar documento"
        actions={<LinkButton href="/ordenes">Volver a órdenes</LinkButton>}
      />
      <form onSubmit={handleSubmit} className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title="Documento">
          {extraction.attachment.content_type === 'application/pdf' ? (
            <a
              href={attachmentUrl(extraction.attachment.id)}
              target="_blank"
              rel="noreferrer"
              className="text-kumo-link"
            >
              {extraction.attachment.filename}
            </a>
          ) : (
            <a href={attachmentUrl(extraction.attachment.id)} target="_blank" rel="noreferrer">
              <img
                src={attachmentUrl(extraction.attachment.id)}
                alt={extraction.attachment.filename}
                className="w-full rounded"
              />
            </a>
          )}
          <dl className="mt-4 space-y-1 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">Modelo</dt>
              <dd>{extraction.model}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">Duración</dt>
              <dd>{Math.round(extraction.duration_ms / 1000)} s</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">Costo</dt>
              <dd>{formatMoney(extraction.cost_usd)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">Leído</dt>
              <dd>{formatDateTime(extraction.created_at)}</dd>
            </div>
          </dl>
        </Card>

        <div className="space-y-6">
          <Card title="Datos de la orden">
            <ErrorMessage error={confirm.error} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label="Vehículo"
                required
                value={vehicleId}
                onChange={setVehicleId}
                options={[
                  { value: '', label: 'Elegir…' },
                  ...vehicles.map((vehicle) => ({
                    value: String(vehicle.id),
                    label: `${vehicle.plate} · ${vehicle.make} ${vehicle.model}`,
                  })),
                ]}
              />
              <Select
                label="Proveedor"
                required
                value={supplierId}
                onChange={setSupplierId}
                options={[
                  { value: '', label: 'Elegir…' },
                  ...suppliers.map((supplier) => ({ value: String(supplier.id), label: supplier.name })),
                ]}
              />
              <Select
                label="Tipo de documento"
                value={documentType}
                onChange={(value) => setDocumentType(value as DocumentType)}
                options={toOptions(documentTypeLabels)}
              />
              <Input
                label="Número de documento"
                value={documentNumber}
                onChange={(event) => setDocumentNumber(event.target.value)}
              />
              <Input
                label="Fecha del documento"
                type="date"
                value={documentDate}
                onChange={(event) => setDocumentDate(event.target.value)}
              />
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
                  ...mechanics.map((mechanic) => ({ value: String(mechanic.id), label: mechanic.name })),
                ]}
              />
            </div>
            {!supplierId && (
              <div className="mt-3 rounded-lg border border-kumo-line p-3">
                <p className="mb-2 text-sm">
                  <Muted>El proveedor no está registrado.</Muted>
                </p>
                <NewSupplier
                  initialName={data.supplier.name ?? ''}
                  initialRuc={data.supplier.ruc ?? ''}
                  initialAddress={data.supplier.address ?? ''}
                  initialPhone={data.supplier.phone ?? ''}
                  onCreated={(supplier) => setSupplierId(String(supplier.id))}
                />
              </div>
            )}
            <div className="mt-3">
              <InputArea
                label="Descripción"
                required
                rows={3}
                maxLength={500}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            <div className="mt-3">
              <InputArea
                label="Observaciones"
                rows={2}
                maxLength={1000}
                value={observations}
                onChange={(event) => setObservations(event.target.value)}
              />
            </div>
          </Card>

          <Card title="Líneas del documento">
            <div className="space-y-2">
              {lines.map((line, index) => (
                <div
                  key={index}
                  className="grid gap-2 rounded-lg border border-kumo-line p-2 sm:grid-cols-[110px_1fr_80px_110px_110px_40px]"
                >
                  <Select
                    aria-label={`Tipo de la línea ${index + 1}`}
                    value={line.kind}
                    onChange={(value) => updateLine(index, { kind: value as OcrLine['kind'] })}
                    options={toOptions(workOrderLineKindLabels)}
                  />
                  <Input
                    aria-label={`Descripción de la línea ${index + 1}`}
                    value={line.description}
                    onChange={(event) => updateLine(index, { description: event.target.value })}
                  />
                  <Input
                    aria-label={`Cantidad de la línea ${index + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={line.quantity}
                    onChange={(event) => updateLine(index, { quantity: Number(event.target.value) })}
                  />
                  <Input
                    aria-label={`Precio unitario de la línea ${index + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={line.unit_price_usd ?? ''}
                    onChange={(event) => updateLine(index, { unit_price_usd: event.target.value })}
                  />
                  <Input
                    aria-label={`Total de la línea ${index + 1}`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={line.total_usd ?? ''}
                    onChange={(event) => updateLine(index, { total_usd: event.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                  >
                    Quitar
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setLines((current) => [
                    ...current,
                    { description: '', quantity: 1, unit_price_usd: '', total_usd: '', kind: 'part' },
                  ])
                }
              >
                Agregar línea
              </Button>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <Input label="Mano de obra (USD)" type="number" min={0} step="0.01" value={labor} onChange={(e) => setLabor(e.target.value)} />
              <Input label="Repuestos (USD)" type="number" min={0} step="0.01" value={parts} onChange={(e) => setParts(e.target.value)} />
              <Input label="Subtotal (USD)" type="number" min={0} step="0.01" value={subtotal} onChange={(e) => setSubtotal(e.target.value)} />
              <Input label="IVA (USD)" type="number" min={0} step="0.01" value={tax} onChange={(e) => setTax(e.target.value)} />
              <Input label="Total (USD)" type="number" min={0} step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} />
            </div>
          </Card>

          {warnings.length > 0 && (
            <Card title="Revisión">
              <ul className="space-y-2">
                {warnings.map((warning, index) => (
                  <li key={`${warning.code}-${index}`} className="flex items-start gap-2 text-sm">
                    <Badge tone={warning.level === 'blocking' ? 'danger' : 'warning'}>
                      {warning.level === 'blocking' ? 'Corregir' : 'Revisar'}
                    </Badge>
                    <span>{warning.message}</span>
                  </li>
                ))}
              </ul>
              {hasWarnings && (
                <div className="mt-3">
                  <Checkbox
                    label="Revisé las advertencias y los valores son correctos"
                    checked={acknowledged}
                    onChange={setAcknowledged}
                  />
                </div>
              )}
            </Card>
          )}

          <div className="flex justify-end gap-2">
            <LinkButton href="/ordenes">Cancelar</LinkButton>
            <Button type="submit" variant="primary" loading={confirm.isPending} disabled={!ready}>
              Crear orden
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}

function NewSupplier({
  initialName,
  initialRuc,
  initialAddress,
  initialPhone,
  onCreated,
}: {
  initialName: string
  initialRuc: string
  initialAddress: string
  initialPhone: string
  onCreated: (supplier: Supplier) => void
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(initialName)
  const [ruc, setRuc] = useState(initialRuc)
  const [address, setAddress] = useState(initialAddress)
  const [phone, setPhone] = useState(initialPhone)
  const create = useMutation({
    mutationFn: () =>
      api<Supplier>('/suppliers', {
        method: 'POST',
        body: { name, ruc: ruc || null, address, phone },
      }),
    onSuccess: (supplier) => {
      queryClient.invalidateQueries({ queryKey: ['suppliers'] })
      onCreated(supplier)
    },
  })
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        create.mutate()
      }}
      className="space-y-2"
    >
      <ErrorMessage error={create.error} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Input label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="RUC" value={ruc} onChange={(e) => setRuc(e.target.value)} />
        <Input label="Dirección" value={address} onChange={(e) => setAddress(e.target.value)} />
        <Input label="Teléfono" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <Button type="submit" size="sm" loading={create.isPending}>
        Crear proveedor
      </Button>
    </form>
  )
}
