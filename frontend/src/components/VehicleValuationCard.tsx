import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { api } from '../api/client'
import type { VehicleValuation } from '../api/types'
import { useCanManageFleet } from '../auth/context'
import { invalidateFleet } from '../lib/queries'
import { formatDate, formatMoney, todayInEcuador } from '../lib/format'
import { Badge } from './Badge'
import { Button, Card, ErrorMessage, Input, Loading, Muted } from './ui'

export function VehicleValuationCard({ vehicleId }: { vehicleId: number }) {
  const canManage = useCanManageFleet()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayInEcuador)
  const [notes, setNotes] = useState('')
  const key = ['vehicles', vehicleId, 'valuation']
  const valuation = useQuery({ queryKey: key, queryFn: () => api<VehicleValuation | null>(`/vehicles/${vehicleId}/valuation`) })
  const save = useMutation({
    mutationFn: () => api(`/vehicles/${vehicleId}/valuation`, {
      method: 'POST', body: { amount_cents: Math.round(Number(amount) * 100), valued_on: date, notes },
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key })
      invalidateFleet(queryClient)
      setEditing(false)
    },
  })
  const value = valuation.data
  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }
  function edit() {
    setAmount(value ? String(value.amount_cents / 100) : '')
    setDate(todayInEcuador())
    setNotes('')
    save.reset()
    setEditing(true)
  }
  return (
    <Card title="Valor de referencia (USD)">
      <ErrorMessage error={valuation.error} />
      {valuation.isPending && <Loading />}
      {!valuation.isPending && !valuation.error && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="rb-figure">{value ? formatMoney(value.amount_cents / 100) : 'Sin registrar'}</p>
              {value && <p className="mt-1 text-sm text-kumo-subtle">{formatDate(value.valued_on)} · {value.method === 'listing_average' ? `PatioTuerca · ${value.sample_count} anuncios` : 'Estimación manual'}</p>}
            </div>
            {value && <Badge tone={value.status === 'validated' ? 'success' : 'warning'}>{value.status === 'validated' ? 'Validada' : 'Provisional'}</Badge>}
            {canManage && !editing && <Button onClick={edit}>{value ? 'Actualizar valor' : 'Registrar valor'}</Button>}
          </div>
          {value && <p className="mt-3 text-sm text-kumo-subtle">{value.notes}</p>}
          {value && value.comparables.length > 0 && (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer font-medium">Ver cálculo y fuentes</summary>
              <p className="my-3">Promedio de anuncios: {formatMoney((value.mean_cents ?? 0) / 100)}. Valor aplicado redondeado a USD 100.</p>
              <ul className="space-y-2">
                {value.comparables.map((item) => (
                  <li key={item.id}>
                    <a className="underline" href={item.url} target="_blank" rel="noopener noreferrer">{item.model_variant} · {item.year} · {item.city}</a>
                    {' — '}{formatMoney(item.price_cents / 100)} · consultado {formatDate(item.observed_on)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {editing && (
        <form onSubmit={submit} className="mt-4 space-y-4">
          <ErrorMessage error={save.error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Valor de referencia (USD)" type="number" min="0.01" max="1000000000" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input label="Fecha de referencia" type="date" max={todayInEcuador()} required value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <Input label="Fuente y justificación" required maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <Muted>Se registra como estimación manual provisional y se conserva el historial anterior.</Muted>
          <div className="flex gap-2"><Button type="submit" variant="primary" loading={save.isPending}>Guardar valor</Button><Button type="button" disabled={save.isPending} onClick={() => setEditing(false)}>Cancelar</Button></div>
        </form>
      )}
    </Card>
  )
}
