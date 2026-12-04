import { useState, type FormEvent } from 'react'
import { api } from '../api/client'
import type { Page, Vehicle, WorkOrder } from '../api/types'
import { useQuery } from '@tanstack/react-query'
import { FormPage } from '../components/FormPage'
import { Button, ErrorMessage, Select } from '../components/ui'

type Proposal = {
  order_number: string | null
  issued_on: string | null
  supplier: string | null
  supplier_ruc: string | null
  plates: string[]
  odometer_km: number | null
  description: string | null
  lines: { detail: string; quantity: number | null; unit_price_usd: string | null; amount_usd: string | null }[]
  labor_usd: string | null
  parts_usd: string | null
  subtotal_usd: string | null
  vat_usd: string | null
  total_usd: string | null
  confidence: 'high' | 'medium' | 'low'
  warnings: string[]
}

type OcrResponse = { id: number; status: 'pending'; original_name: string; extracted: Proposal }

export function OcrOrderPage() {
  const [document, setDocument] = useState<OcrResponse | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [vehicleId, setVehicleId] = useState('')
  const [description, setDescription] = useState('')
  const [labor, setLabor] = useState('')
  const [parts, setParts] = useState('')
  const [priority, setPriority] = useState('medium')
  const [error, setError] = useState<Error | null>(null)
  const [saving, setSaving] = useState(false)

  const vehicles = useQuery({
    queryKey: ['vehicles', 'list', 'ocr'],
    queryFn: () => api<Page<Vehicle>>('/vehicles', { params: { page_size: 100 } }),
  })

  async function readDocument(nextFile: File) {
    setError(null)
    setFile(nextFile)
    const form = new FormData()
    form.set('file', nextFile)
    try {
      const result = await api<OcrResponse>('/ocr/documents', { method: 'POST', body: form })
      setDocument(result)
      setDescription(result.extracted.description ?? '')
      setLabor(result.extracted.labor_usd ?? '')
      setParts(result.extracted.parts_usd ?? '')
      const plate = result.extracted.plates.length === 1 ? result.extracted.plates[0] : ''
      const match = vehicles.data?.items.find((vehicle) => vehicle.plate === plate)
      setVehicleId(match ? String(match.id) : '')
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('No se pudo procesar el documento'))
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault()
    if (!document) return
    setSaving(true)
    setError(null)
    try {
      const order = await api<WorkOrder>(`/ocr/documents/${document.id}/confirm`, {
        method: 'POST',
        body: {
          vehicle_id: Number(vehicleId),
          description,
          priority,
          plan_id: null,
          assignee_id: null,
          labor_usd: labor || null,
          parts_usd: parts || null,
        },
      })
      window.location.assign(`/ordenes/${order.id}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('No se pudo confirmar la orden'))
    } finally {
      setSaving(false)
    }
  }

  const preview = file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null
  return (
    <FormPage back={{ href: '/ordenes', label: 'Órdenes de trabajo' }} title="Nueva orden desde un documento">
      <form onSubmit={confirm} className="space-y-5">
        <ErrorMessage error={error} />
        <label className="block rounded-lg border border-dashed p-5">
          <span className="mb-2 block font-medium">Foto o PDF de la orden</span>
          <input
            type="file"
            accept="image/png,image/jpeg,application/pdf"
            onChange={(event) => {
              const selected = event.target.files?.[0]
              if (selected) void readDocument(selected)
            }}
          />
        </label>
        {preview && <img src={preview} alt={file?.name ?? 'Documento'} className="max-h-72 rounded border object-contain" />}
        {document && (
          <section className="space-y-4 rounded-lg border p-5">
            <div>
              <h2 className="font-semibold">Revisa la propuesta</h2>
              <p className="text-sm">Confianza: {document.extracted.confidence}</p>
            </div>
            {document.extracted.warnings.length > 0 && (
              <div className="rounded bg-kumo-warning-tint p-3 text-sm">{document.extracted.warnings.join(' ')}</div>
            )}
            <Select
              label="Vehículo"
              required
              value={vehicleId}
              onChange={setVehicleId}
              options={[
                { value: '', label: 'Elegir…' },
                ...(vehicles.data?.items.map((vehicle) => ({
                  value: String(vehicle.id),
                  label: `${vehicle.plate} · ${vehicle.make} ${vehicle.model}`,
                })) ?? []),
              ]}
            />
            <label className="block">
              <span className="mb-1 block font-medium">Descripción</span>
              <textarea className="min-h-24 w-full rounded border p-2" required value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-4">
              <label className="block">
                <span className="mb-1 block font-medium">Mano de obra (USD)</span>
                <input className="w-full rounded border p-2" type="number" min="0" step="0.01" value={labor} onChange={(event) => setLabor(event.target.value)} />
              </label>
              <label className="block">
                <span className="mb-1 block font-medium">Repuestos (USD)</span>
                <input className="w-full rounded border p-2" type="number" min="0" step="0.01" value={parts} onChange={(event) => setParts(event.target.value)} />
              </label>
            </div>
            <Select
              label="Prioridad"
              value={priority}
              onChange={setPriority}
              options={[
                { value: 'low', label: 'Baja' },
                { value: 'medium', label: 'Media' },
                { value: 'high', label: 'Alta' },
              ]}
            />
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-kumo-subtle">Proveedor</dt><dd>{document.extracted.supplier ?? 'No leído'}</dd></div>
              <div><dt className="text-kumo-subtle">RUC</dt><dd>{document.extracted.supplier_ruc ?? 'No leído'}</dd></div>
              <div><dt className="text-kumo-subtle">Fecha</dt><dd>{document.extracted.issued_on ?? 'No leída'}</dd></div>
              <div><dt className="text-kumo-subtle">Placas</dt><dd>{document.extracted.plates.join(', ') || 'No leídas'}</dd></div>
              <div><dt className="text-kumo-subtle">Total</dt><dd>{document.extracted.total_usd ?? 'No leído'}</dd></div>
              <div><dt className="text-kumo-subtle">Subtotal / IVA</dt><dd>{document.extracted.subtotal_usd ?? '—'} / {document.extracted.vat_usd ?? '—'}</dd></div>
              <div><dt className="text-kumo-subtle">Kilometraje</dt><dd>{document.extracted.odometer_km ?? 'No leído'}</dd></div>
            </dl>
            {document.extracted.lines.length > 0 && (
              <div className="overflow-x-auto">
                <h3 className="mb-2 font-medium">Líneas leídas</h3>
                <table className="w-full text-left text-sm">
                  <thead><tr><th>Detalle</th><th>Cantidad</th><th>Importe</th></tr></thead>
                  <tbody>
                    {document.extracted.lines.map((line, index) => (
                      <tr key={`${line.detail}-${index}`}><td>{line.detail}</td><td>{line.quantity ?? '—'}</td><td>{line.amount_usd ?? '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={saving} disabled={!vehicleId || !description.trim()}>
                Confirmar y abrir orden
              </Button>
            </div>
          </section>
        )}
      </form>
    </FormPage>
  )
}
