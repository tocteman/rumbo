import { Collapsible } from '@cloudflare/kumo'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { api } from '../api/client'
import type { FleetValuation, Valuation, Vehicle } from '../api/types'
import { formatDate, formatKm, formatMoney, todayInEcuador } from '../lib/format'
import { PlateChip } from '../rumbo/components'
import { Button, ErrorMessage, Input, Loading, Muted } from './ui'

// El valor de mercado lo usa solo la gerencia, y de vez en cuando: va cerrado al pie
// de la pantalla y no se pide al servidor hasta que se abre.

/** El disparador discreto de las dos pantallas: texto secundario, sin tarjeta. */
function Disclosure({
  label,
  open,
  onOpenChange,
  children,
}: {
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <Collapsible.Root open={open} onOpenChange={onOpenChange} className="mt-10 border-t border-kumo-hairline pt-3">
      <Collapsible.DefaultTrigger className="text-sm text-kumo-subtle">{label}</Collapsible.DefaultTrigger>
      <Collapsible.Panel className="mt-3">{children}</Collapsible.Panel>
    </Collapsible.Root>
  )
}

/** Al pie de «Resumen» de un vehículo: el valor vigente, el historial y una valoración nueva. */
export function VehicleMarketValue({ vehicle }: { vehicle: Vehicle }) {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()
  const [value, setValue] = useState('')
  const [valuedOn, setValuedOn] = useState(todayInEcuador)
  const [notes, setNotes] = useState('')

  const history = useQuery({
    queryKey: ['vehicles', vehicle.id, 'valuations'],
    queryFn: () => api<Valuation[]>(`/vehicles/${vehicle.id}/valuations`),
    enabled: open,
  })

  const save = useMutation({
    mutationFn: () =>
      api(`/vehicles/${vehicle.id}/valuations`, {
        method: 'POST',
        body: { value_usd: value, valued_on: valuedOn, notes },
      }),
    onSuccess: () => {
      setValue('')
      setNotes('')
      queryClient.invalidateQueries({ queryKey: ['vehicles', vehicle.id, 'valuations'] })
      queryClient.invalidateQueries({ queryKey: ['valuations'] })
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  const [current, ...past] = history.data ?? []

  return (
    <Disclosure label="Valor de mercado" open={open} onOpenChange={setOpen}>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div>
          <ErrorMessage error={history.error} />
          {history.isPending ? (
            <Loading />
          ) : !current ? (
            <Muted>Sin valoraciones.</Muted>
          ) : (
            <>
              <p className="text-kumo-strong">
                <span className="text-lg font-semibold">{formatMoney(current.value_usd)}</span>{' '}
                <Muted>
                  al {formatDate(current.valued_on)} · {formatKm(current.odometer_km)}
                </Muted>
              </p>
              {current.notes && <p className="mt-1 text-sm text-kumo-subtle">{current.notes}</p>}
              {past.length > 0 && (
                <ul className="mt-3 divide-y divide-kumo-hairline text-sm">
                  {past.map((valuation) => (
                    <li key={valuation.id} className="flex justify-between gap-4 py-1.5">
                      <Muted>
                        {formatDate(valuation.valued_on)} · {formatKm(valuation.odometer_km)}
                      </Muted>
                      <span>{formatMoney(valuation.value_usd)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <ErrorMessage error={save.error} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Valor (USD)"
              inputMode="decimal"
              required
              placeholder="46500"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <Input
              label="Fecha"
              type="date"
              required
              max={todayInEcuador()}
              value={valuedOn}
              onChange={(e) => setValuedOn(e.target.value)}
            />
          </div>
          <Input
            label="Notas y fuentes"
            placeholder="Anuncios consultados, ajustes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <Button type="submit" loading={save.isPending}>
            Registrar valoración
          </Button>
        </form>
      </div>
    </Disclosure>
  )
}

/** Al pie de «Vehículos»: el valor vigente de la flota, por sede y por vehículo. */
export function FleetMarketValue() {
  const [open, setOpen] = useState(false)
  const valuation = useQuery({
    queryKey: ['valuations'],
    queryFn: () => api<FleetValuation>('/valuations'),
    enabled: open,
  })
  const data = valuation.data

  return (
    <Disclosure label="Valor de mercado de la flota" open={open} onOpenChange={setOpen}>
      <ErrorMessage error={valuation.error} />
      {!data ? (
        valuation.isPending && <Loading />
      ) : data.items.length === 0 ? (
        <Muted>Ningún vehículo valorado.</Muted>
      ) : (
        <div className="max-w-2xl space-y-4">
          <p className="flex flex-wrap gap-x-6 gap-y-1">
            {data.totals.by_base.map((total) => (
              <span key={total.base}>
                <Muted>{total.base}</Muted>{' '}
                <span className="text-kumo-strong">{formatMoney(total.value_usd)}</span>
              </span>
            ))}
            <span>
              <Muted>Flota</Muted>{' '}
              <span className="font-semibold text-kumo-strong">{formatMoney(data.totals.value_usd)}</span>
            </span>
          </p>
          <ul className="divide-y divide-kumo-hairline text-sm">
            {data.items.map((item) => (
              <li key={item.vehicle_id} className="flex items-center gap-3 py-1.5">
                <PlateChip plate={item.plate} type={item.type} size="sm" href={`/vehiculos/${item.vehicle_id}`} />
                <span className="min-w-0 flex-1 truncate">
                  {item.make} {item.model} <Muted>· {item.year}</Muted>
                </span>
                <span className="hidden text-kumo-subtle sm:inline">{formatDate(item.valued_on)}</span>
                <span className="w-28 shrink-0 text-right">{formatMoney(item.value_usd)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Disclosure>
  )
}
