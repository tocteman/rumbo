import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { api } from '../api/client'
import type { Comparison, WeeklyReport } from '../api/types'
import { Badge } from '../components/Badge'
import { PageHeader } from '../components/PageHeader'
import { useBreadcrumbs } from '../components/useBreadcrumbs'
import { Button, Card, ErrorMessage, Input, Loading, Muted, Select } from '../components/ui'
import { formatDate, formatKm, formatMoney, todayInEcuador } from '../lib/format'
import { baseOptions, toOptions, vehicleTypeLabels } from '../lib/labels'
import { Icon } from '../rumbo/components'
import type { IconName } from '../rumbo/icons'

function shiftDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const whole = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 0 })

function number(value: number): string {
  return whole.format(value)
}

const decimal = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 1 })

function percent(value: number | null): string {
  return value === null ? '—' : `${decimal.format(value)}%`
}

function changeText(comparison: Comparison): string {
  const sign = comparison.change > 0 ? '+' : comparison.change < 0 ? '−' : ''
  const amount = Math.abs(comparison.change)
  if (comparison.unit === 'usd') return `${sign}${formatMoney(amount)}`
  if (comparison.unit === 'km') return `${sign}${formatKm(amount)}`
  if (comparison.unit === 'pct') return `${sign}${decimal.format(amount)} pp`
  return `${sign}${number(amount)}`
}

function Change({ comparison, goodWhen = 'up' }: { comparison: Comparison; goodWhen?: 'up' | 'down' }) {
  if (comparison.previous === 0 && comparison.current === 0) return <Muted>Sin cambios</Muted>
  const good = comparison.change === 0 ? null : goodWhen === 'up' ? comparison.change > 0 : comparison.change < 0
  const tone = good === null ? 'neutral' : good ? 'success' : 'danger'
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge tone={tone}>{changeText(comparison)}</Badge>
      <Muted>
        antes{' '}
        {comparison.unit === 'usd'
          ? formatMoney(comparison.previous)
          : comparison.unit === 'km'
            ? formatKm(comparison.previous)
            : comparison.unit === 'pct'
              ? `${decimal.format(comparison.previous)}%`
              : number(comparison.previous)}
      </Muted>
    </span>
  )
}

function Figure({
  icon,
  label,
  value,
  comparison,
  goodWhen = 'up',
  note,
}: {
  icon: IconName
  label: string
  value: ReactNode
  comparison?: Comparison
  goodWhen?: 'up' | 'down'
  note?: ReactNode
}) {
  return (
    <Card className="p-4">
      <p className="flex items-center gap-1.5 text-sm text-kumo-subtle">
        <Icon name={icon} size={14} />
        {label}
      </p>
      <p className="rb-figure mt-1">{value}</p>
      {comparison && (
        <div className="mt-2 text-xs">
          <Change comparison={comparison} goodWhen={goodWhen} />
        </div>
      )}
      {note && <p className="mt-1 text-xs text-kumo-subtle">{note}</p>}
    </Card>
  )
}

export function WeeklyReportPage() {
  const today = todayInEcuador()
  const [from, setFrom] = useState(shiftDays(today, -7))
  const [to, setTo] = useState(shiftDays(today, -1))
  const [base, setBase] = useState('')
  const [vehicleType, setVehicleType] = useState('')
  useBreadcrumbs([{ label: 'Reporte semanal' }])

  const report = useQuery({
    queryKey: ['weekly-report', from, to, base, vehicleType],
    queryFn: () =>
      api<WeeklyReport>('/reports/weekly', {
        params: { from, to, base, vehicle_type: vehicleType, narrative: 'true' },
      }),
  })

  if (report.error) return <ErrorMessage error={report.error} />
  if (!report.data) return <Loading />

  const data = report.data
  const c = data.comparisons
  return (
    <div className="space-y-6">
      <PageHeader
        icon="reporte"
        title="Reporte semanal"
        actions={
          <Button onClick={() => report.refetch()} loading={report.isFetching}>
            Actualizar
          </Button>
        }
      />

      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Input label="Desde" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="Hasta" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <Select
            label="Sede"
            value={base}
            onChange={setBase}
            options={[{ value: '', label: 'Ambas sedes' }, ...baseOptions]}
          />
          <Select
            label="Tipo de vehículo"
            value={vehicleType}
            onChange={setVehicleType}
            options={[{ value: '', label: 'Todos los tipos' }, ...toOptions(vehicleTypeLabels)]}
          />
        </div>
        <p className="mt-3 text-sm text-kumo-subtle">
          {formatDate(data.period.from)} a {formatDate(data.period.to)} · comparado con{' '}
          {formatDate(data.previous_period.from)} a {formatDate(data.previous_period.to)}
        </p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Figure
          icon="viajes"
          label="Viajes"
          value={number(data.trips.total)}
          comparison={c.trips}
          note={`${data.trips.completed} completados · ${data.trips.open} abiertos`}
        />
        <Figure
          icon="km"
          label="Kilómetros recorridos"
          value={formatKm(data.trips.km)}
          comparison={c.km}
          note={`${formatKm(data.trips.avg_km)} por viaje`}
        />
        <Figure
          icon="operativo"
          label="Utilización de la flota"
          value={percent(data.fleet.utilization_pct)}
          comparison={c.utilization_pct}
          note={`${data.fleet.used} de ${data.fleet.total} vehículos usados`}
        />
        <Figure
          icon="orden-de-trabajo"
          label="Órdenes abiertas"
          value={number(data.workshop.orders_opened)}
          comparison={c.orders_opened}
          note={`${data.workshop.orders_completed} completadas en el período`}
        />
        <Figure
          icon="costo"
          label="Gasto de taller"
          value={formatMoney(data.workshop.spend_usd)}
          comparison={c.spend_usd}
          goodWhen="down"
          note={`${data.workshop.maintenance_records} mantenimientos registrados`}
        />
        <Figure
          icon="incidente"
          label="Incidentes"
          value={number(data.incidents.total)}
          comparison={c.incidents}
          goodWhen="down"
          note={`${data.incidents.pending} pendientes · ${data.incidents.delay_minutes} min de demora`}
        />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title="Flota al cierre">
          <ul className="divide-y divide-kumo-hairline">
            {[
              ['Disponibles', data.fleet.available],
              ['En taller', data.fleet.in_shop],
              ['Detenidos', data.fleet.stopped],
              ['Fuera de servicio', data.fleet.out_of_service],
              ['Total que trabaja', data.fleet.total],
            ].map(([label, value]) => (
              <li key={String(label)} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                <span>{label}</span>
                <span className="font-semibold text-kumo-strong">{number(Number(value))}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-kumo-subtle">Estado al {formatDate(data.fleet.as_of)}.</p>
        </Card>

        <Card title="Resumen ejecutivo">
          {data.narrative ? (
            <div className="space-y-2 whitespace-pre-line text-sm leading-relaxed">
              {data.narrative.replaceAll('**', '')}
            </div>
          ) : (
            <Muted>Sin resumen.</Muted>
          )}
          <p className="mt-3 text-xs text-kumo-subtle">
            {data.narrative_source === 'ai' ? 'Redactado con IA a partir de los indicadores.' : 'Resumen automático.'}
          </p>
        </Card>
      </div>

      {(data.highlights.length > 0 || data.warnings.length > 0) && (
        <div className="grid gap-6 md:grid-cols-2">
          {data.highlights.length > 0 && (
            <Card title="Lo positivo">
              <ul className="space-y-2 text-sm">
                {data.highlights.map((highlight) => (
                  <li key={highlight} className="flex items-start gap-2">
                    <Badge tone="success">Bien</Badge>
                    <span>{highlight}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {data.warnings.length > 0 && (
            <Card title="Requiere atención">
              <ul className="space-y-2 text-sm">
                {data.warnings.map((warning) => (
                  <li key={warning} className="flex items-start gap-2">
                    <Badge tone="warning">Revisar</Badge>
                    <span>{warning}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}
