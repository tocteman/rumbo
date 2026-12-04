import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { api } from '../api/client'
import type { Assignment, OdometerReading, TimelineItem, Valuation, ValuationBasis, ValuationConfidence, Vehicle } from '../api/types'
import { useCanManageFleet } from '../auth/context'
import { DescriptionItem, DescriptionList } from '../components/DescriptionList'
import { Button, Card, ErrorMessage, Input, Link, Muted, Select } from '../components/ui'
import { INCIDENT_KIND, INCIDENT_STATUS } from '../lib/fleet'
import { formatDate, formatDateTime, formatKm, formatMoney, todayInEcuador } from '../lib/format'
import {
  odometerSourceLabels,
  toOptions,
  valuationBasisLabels,
  valuationConfidenceLabels,
} from '../lib/labels'
import { invalidateFleet, useVehicleOverview } from '../lib/queries'
import { Icon, WearBar } from '../rumbo/components'
import type { IconName } from '../rumbo/icons'
import { useVehicle } from './vehicleContext'

export function VehicleSummaryTab() {
  const vehicle = useVehicle()
  const overview = useVehicleOverview(vehicle.id)
  const assignments = useQuery({
    queryKey: ['vehicles', vehicle.id, 'assignments'],
    queryFn: () => api<Assignment[]>(`/vehicles/${vehicle.id}/assignments`),
  })
  const current = assignments.data?.find((a) => a.ends_on === null)
  const year = overview.data?.year
  const canManage = useCanManageFleet()
  // El mecánico no ve valores: ni la consulta sale.
  const valuations = useQuery({
    queryKey: ['vehicles', vehicle.id, 'valuations'],
    queryFn: () => api<Valuation[]>(`/vehicles/${vehicle.id}/valuations`),
    enabled: canManage,
  })
  const latest = valuations.data?.[0]

  return (
    <div className="space-y-6">
      <div className={canManage ? 'grid gap-4 sm:grid-cols-2 lg:grid-cols-4' : 'grid gap-4 sm:grid-cols-3'}>
        <Figure icon="km" label="Odómetro" value={formatKm(vehicle.odometer_km)} />
        <Figure
          icon="viajes"
          label="Recorrido en 12 meses"
          value={year ? formatKm(year.km) : '—'}
          note={year?.since_at ? `Desde el ${formatDate(year.since_at)}` : undefined}
        />
        <Figure
          icon="costo"
          label="Costo por km"
          value={year?.cost_per_km_usd ? perKm.format(Number(year.cost_per_km_usd)) : '—'}
          note={year ? `${formatMoney(year.cost_usd)} en 12 meses` : undefined}
        />
        {canManage && (
          <Figure
            icon="costo"
            label="Valor de mercado"
            value={latest ? formatMoney(latest.value_usd) : '—'}
            note={latest ? `Al ${formatDate(latest.valued_on)}` : 'Sin valoración'}
          />
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Card title="Desgaste">
          {overview.data && overview.data.services.length === 0 && <Muted>Sin planes de mantenimiento.</Muted>}
          <div className="space-y-4">
            {overview.data?.services.map((service) => (
              <WearBar key={service.plan_id} service={service} icon={service.kind === 'tires' ? 'llanta' : 'desgaste'} />
            ))}
          </div>
        </Card>
        <Card title="Historial">
          {overview.data && overview.data.timeline.length === 0 && <Muted>Nada registrado todavía.</Muted>}
          <ol className="divide-y divide-kumo-hairline">
            {overview.data?.timeline.map((item) => (
              <TimelineRow key={`${item.type}-${item.date}`} item={item} />
            ))}
          </ol>
        </Card>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <DescriptionList>
            <DescriptionItem label="Conductor actual">
              {current ? (
                <Link href={`/conductores/${current.driver_id}`}>{current.driver_name}</Link>
              ) : (
                <Muted>Sin asignar</Muted>
              )}
            </DescriptionItem>
            <DescriptionItem label="Registrado en Rumbo">{formatDate(vehicle.created_at)}</DescriptionItem>
          </DescriptionList>
        </Card>
        <OdometerPanel vehicle={vehicle} />
      </div>

      {canManage && <ValuationPanel vehicle={vehicle} valuations={valuations.data} error={valuations.error} />}
    </div>
  )
}

// El costo por km tiene tres decimales: $0,023.
const perKm = new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD', minimumFractionDigits: 3 })

function Figure({ icon, label, value, note }: { icon: IconName; label: string; value: string; note?: string }) {
  return (
    <Card className="p-4">
      <p className="flex items-center gap-1.5 text-sm text-kumo-subtle">
        <Icon name={icon} size={14} />
        {label}
      </p>
      <p className="rb-figure mt-1">{value}</p>
      {note && <p className="mt-1 text-xs text-kumo-subtle">{note}</p>}
    </Card>
  )
}


/** Una línea por cosa: qué fue, una cifra y la fecha. */
function TimelineRow({ item }: { item: TimelineItem }) {
  let icon: IconName
  let title: ReactNode
  let figure: ReactNode = null
  if (item.type === 'order') {
    const { order } = item
    icon = 'orden-de-trabajo'
    title = <Link href={`/ordenes/${order.id}`}>{order.code}</Link>
    figure = order.description
  } else if (item.type === 'incident') {
    const { incident } = item
    icon = incident.incident_kind ?? 'incidente'
    title = (
      <Link href={`/incidentes?id=${incident.id}`}>
        {incident.incident_kind ? INCIDENT_KIND[incident.incident_kind] : 'Incidente'}
      </Link>
    )
    figure = incident.status ? INCIDENT_STATUS[incident.status].label : null
  } else if (item.type === 'trip') {
    const { trip } = item
    icon = 'viajes'
    title = `${trip.origin} → ${trip.destination}`
    figure = trip.km !== null ? formatKm(trip.km) : 'En ruta'
  } else {
    const { record } = item
    icon = 'mantenimiento'
    title = record.kind_label
    figure = formatMoney(record.cost_usd)
  }
  return (
    <li className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
      <Icon name={icon} size={16} className="shrink-0 text-kumo-subtle" />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-kumo-strong">{title}</span>
        {figure && <span className="text-kumo-subtle"> · {figure}</span>}
      </span>
      <span className="shrink-0 text-sm text-kumo-subtle">{formatDate(item.date)}</span>
    </li>
  )
}

function OdometerPanel({ vehicle }: { vehicle: Vehicle }) {
  const canManage = useCanManageFleet()
  const queryClient = useQueryClient()
  const [readingKm, setReadingKm] = useState('')

  const readings = useQuery({
    queryKey: ['vehicles', vehicle.id, 'odometer'],
    queryFn: () => api<OdometerReading[]>(`/vehicles/${vehicle.id}/odometer`),
  })

  const save = useMutation({
    mutationFn: () =>
      api(`/vehicles/${vehicle.id}/odometer`, { method: 'POST', body: { reading_km: Number(readingKm) } }),
    onSuccess: () => {
      setReadingKm('')
      // Cambia el kilometraje: también el estado de los planes de mantenimiento.
      queryClient.invalidateQueries({ queryKey: ['vehicles'] })
      queryClient.invalidateQueries({ queryKey: ['maintenance'] })
      invalidateFleet(queryClient)
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <Card title="Kilometraje">
      {canManage && (
        <form onSubmit={handleSubmit} className="mb-4 space-y-2">
          <ErrorMessage error={save.error} />
          <div className="flex gap-2">
            <div className="flex-1">
              <Input
                aria-label="Lectura actual del odómetro (km)"
                type="number"
                min={0}
                required
                placeholder="Lectura actual del odómetro (km)"
                value={readingKm}
                onChange={(e) => setReadingKm(e.target.value)}
              />
            </div>
            <Button type="submit" variant="primary" loading={save.isPending} className="shrink-0">
              Actualizar
            </Button>
          </div>
        </form>
      )}
      <ErrorMessage error={readings.error} />
      <ul className="divide-y divide-kumo-hairline">
        {readings.data?.slice(0, 8).map((reading) => (
          <li key={reading.id} className="flex justify-between py-2">
            <Muted>
              {formatDateTime(reading.recorded_at)} · {odometerSourceLabels[reading.source]}
            </Muted>
            {formatKm(reading.reading_km)}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function ValuationPanel({
  vehicle,
  valuations,
  error,
}: {
  vehicle: Vehicle
  valuations: Valuation[] | undefined
  error: unknown
}) {
  const queryClient = useQueryClient()
  const [valueUsd, setValueUsd] = useState('')
  const [valuedOn, setValuedOn] = useState(todayInEcuador)
  const [basis, setBasis] = useState<ValuationBasis>('comparables')
  const [confidence, setConfidence] = useState<ValuationConfidence>('medium')
  const [notes, setNotes] = useState('')

  const save = useMutation({
    mutationFn: () =>
      api(`/vehicles/${vehicle.id}/valuations`, {
        method: 'POST',
        body: { value_usd: valueUsd, valued_on: valuedOn, basis, confidence, notes },
      }),
    onSuccess: () => {
      setValueUsd('')
      setNotes('')
      queryClient.invalidateQueries({ queryKey: ['vehicles', vehicle.id, 'valuations'] })
      // La lista de vehículos muestra la valoración más reciente.
      invalidateFleet(queryClient)
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  const latest = valuations?.[0]
  return (
    <Card title="Valoración">
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <ErrorMessage error={error} />
          {valuations && !latest && <Muted>Sin valoraciones todavía.</Muted>}
          {latest && (
            <div className="mb-4">
              <p className="rb-figure">{formatMoney(latest.value_usd)}</p>
              <p className="mt-1 text-sm text-kumo-subtle">
                {valuationBasisLabels[latest.basis]} · Confianza {valuationConfidenceLabels[latest.confidence].toLowerCase()}{' '}
                · {formatDate(latest.valued_on)}
              </p>
              {latest.notes && <p className="mt-2 text-sm">{latest.notes}</p>}
            </div>
          )}
          <ul className="divide-y divide-kumo-hairline">
            {valuations?.slice(1, 8).map((valuation) => (
              <li key={valuation.id} className="flex justify-between py-2">
                <Muted>
                  {formatDate(valuation.valued_on)} · {valuationBasisLabels[valuation.basis]}
                </Muted>
                {formatMoney(valuation.value_usd)}
              </li>
            ))}
          </ul>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <ErrorMessage error={save.error} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Valor (USD)"
              type="number"
              min={0.01}
              step={0.01}
              required
              value={valueUsd}
              onChange={(e) => setValueUsd(e.target.value)}
            />
            <Input
              label="Fecha"
              type="date"
              required
              max={todayInEcuador()}
              value={valuedOn}
              onChange={(e) => setValuedOn(e.target.value)}
            />
            <Select
              aria-label="Base de la valoración"
              value={basis}
              onChange={(value) => setBasis(value as ValuationBasis)}
              options={toOptions(valuationBasisLabels)}
            />
            <Select
              aria-label="Confianza"
              value={confidence}
              onChange={(value) => setConfidence(value as ValuationConfidence)}
              options={toOptions(valuationConfidenceLabels).map((o) => ({ ...o, label: `Confianza ${o.label.toLowerCase()}` }))}
            />
          </div>
          <Input
            label="Nota"
            placeholder="De dónde sale el valor"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <Button type="submit" variant="primary" loading={save.isPending}>
            Registrar valoración
          </Button>
        </form>
      </div>
    </Card>
  )
}
