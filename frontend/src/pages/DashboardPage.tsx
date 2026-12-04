import { cn } from '@cloudflare/kumo'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { api } from '../api/client'
import { PageTitle } from '../components/PageHeader'
import type { Dashboard, FleetState } from '../api/types'
import { useCanManageFleet } from '../auth/context'
import { Badge } from '../components/Badge'
import { Card, ErrorMessage, Link, LinkButton, Loading, Muted } from '../components/ui'
import { serviceDetail, STATE } from '../lib/fleet'
import { formatDate, formatDays, when } from '../lib/format'
import { useNow } from '../lib/useLive'
import { Icon, IncidentBadge, PlateChip, ServiceStatus, VehicleState } from '../rumbo/components'
import type { IconName } from '../rumbo/icons'

const STATES: Exclude<FleetState, 'retired'>[] = ['stopped', 'in_shop', 'on_route', 'operational']
// El color de cada tramo de la barra de la flota.
const STRIP: Record<(typeof STATES)[number], string> = {
  stopped: 'bg-kumo-danger',
  in_shop: 'bg-kumo-warning',
  on_route: 'bg-kumo-info',
  operational: 'bg-kumo-success',
}

const longDate = new Intl.DateTimeFormat('es-EC', {
  timeZone: 'America/Guayaquil',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})
const monthName = new Intl.DateTimeFormat('es-EC', { month: 'long', timeZone: 'UTC' })
const wholeDollars = new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function DashboardPage() {
  const canManage = useCanManageFleet()
  const now = useNow(60_000)
  const dashboard = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<Dashboard>('/dashboard'),
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  })

  if (dashboard.error) return <ErrorMessage error={dashboard.error} />
  if (!dashboard.data) return <Loading />
  const data = dashboard.data

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-kumo-subtle">{capitalize(longDate.format(now))}</p>
        <PageTitle icon="hoy">Hoy</PageTitle>
      </div>

      {data.fleet && <FleetStrip fleet={data.fleet} />}
      {data.fleet && data.overdue && data.orders && data.spend && <Figures data={data} />}
      {data.fleet_value && <FleetValue value={data.fleet_value} />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {data.to_decide && data.orders && <ToDecide data={data} />}
          <MostOverdue data={data} canManage={canManage} />
        </div>
        <div className="space-y-6">
          <InShop data={data} />
          {data.on_route && <OnRoute data={data} />}
        </div>
      </div>
    </div>
  )
}

function FleetStrip({ fleet }: { fleet: NonNullable<Dashboard['fleet']> }) {
  return (
    <section aria-label="Estado de la flota">
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-kumo-fill">
        {STATES.map((state) =>
          fleet.by_state[state] > 0 ? (
            <div key={state} className={STRIP[state]} style={{ flexGrow: fleet.by_state[state] }} />
          ) : null,
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {STATES.map((state) => (
          <Badge key={state} tone={STATE[state].tone}>
            {STATE[state].label} <span className="font-semibold text-kumo-strong">{fleet.by_state[state]}</span>
          </Badge>
        ))}
        <Muted>de {fleet.total} vehículos</Muted>
        <Link href="/vehiculos" className="ml-auto">
          Ver la flota
        </Link>
      </div>
    </section>
  )
}

function Figure({
  icon,
  label,
  value,
  unit,
  note,
}: {
  icon: IconName
  label: string
  value: ReactNode
  unit?: ReactNode
  note?: ReactNode
}) {
  return (
    <Card className="p-4">
      <p className="flex items-center gap-1.5 text-sm text-kumo-subtle">
        <Icon name={icon} size={14} />
        {label}
      </p>
      <p className="mt-1 flex items-baseline gap-2">
        <span className="rb-figure">{value}</span>
        {unit && <span className="text-sm text-kumo-subtle">{unit}</span>}
      </p>
      {note && <p className="mt-1 text-xs text-kumo-subtle">{note}</p>}
    </Card>
  )
}

function Figures({ data }: { data: Dashboard }) {
  const fleet = data.fleet!
  const overdue = data.overdue!
  const orders = data.orders!
  const spend = data.spend!
  const usd = Number(spend.usd)
  const previous = Number(spend.previous_usd)
  const change = previous > 0 ? Math.round((usd / previous - 1) * 100) : null
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Figure icon="operativo" label="Disponibles" value={fleet.available} unit={`de ${fleet.total}`} />
      <Figure
        icon="vencido"
        label="Servicios vencidos"
        value={overdue.plans}
        unit={`en ${overdue.vehicles} ${overdue.vehicles === 1 ? 'vehículo' : 'vehículos'}`}
      />
      <Figure
        icon="orden-de-trabajo"
        label="Órdenes abiertas"
        value={orders.open}
        unit={orders.unassigned.length > 0 ? `${orders.unassigned.length} sin mecánico` : undefined}
      />
      <Figure
        icon="costo"
        label={`Gasto de ${monthName.format(new Date(`${spend.month}-15`))}`}
        value={wholeDollars.format(usd)}
        unit={change !== null ? `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)}%` : undefined}
        note={`${capitalize(monthName.format(new Date(`${spend.previous_month}-15`)))}: ${wholeDollars.format(previous)}`}
      />
    </div>
  )
}

/** Cuánto vale la flota que trabaja, y cómo se reparte entre las sedes. */
function FleetValue({ value }: { value: NonNullable<Dashboard['fleet_value']> }) {
  const total = value.valued_vehicles + value.unvalued_vehicles
  return (
    <Card
      title="Valor de flota"
      actions={value.as_of ? <Muted>Corte al {formatDate(value.as_of)}</Muted> : undefined}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <p className="rb-figure">{wholeDollars.format(Number(value.total_usd))}</p>
          <p className="mt-1 text-sm text-kumo-subtle">
            {value.valued_vehicles} de {total} vehículos valorados
            {value.unvalued_vehicles > 0 && ` · faltan ${value.unvalued_vehicles}`}
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-8 gap-y-2">
          {value.by_base.map((base) => (
            <li key={base.base}>
              <p className="text-sm text-kumo-subtle">
                {base.base} · {base.vehicles} {base.vehicles === 1 ? 'vehículo' : 'vehículos'}
              </p>
              <p className="font-semibold text-kumo-strong">{wholeDollars.format(Number(base.value_usd))}</p>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  )
}

/** Una tarjeta con su título y, a la derecha, una cifra o un enlace. */
function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Card title={title} actions={aside}>
      {children}
    </Card>
  )
}

function ToDecide({ data }: { data: Dashboard }) {
  const { incidents, licenses } = data.to_decide!
  const unassigned = data.orders!.unassigned
  const count = incidents.length + licenses.length + (unassigned.length > 0 ? 1 : 0)
  return (
    <Section title="Pendientes" aside={count > 0 ? <Muted>{count}</Muted> : undefined}>
      {count === 0 && <Muted>Nada por atender.</Muted>}
      <ul className="divide-y divide-kumo-hairline">
        {incidents.map((incident, i) => (
          <Row
            key={`i${incident.id}`}
            lead={<IncidentBadge kind={incident.incident_kind} severity={incident.severity} />}
            action={
              // Un solo botón principal: el del incidente más grave, que va primero.
              <LinkButton href={`/incidentes?id=${incident.id}`} size="sm" variant={i === 0 ? 'primary' : 'secondary'}>
                Atender
              </LinkButton>
            }
          >
            <p className="flex flex-wrap items-center gap-2">
              <PlateChip plate={incident.vehicle.plate} type={incident.vehicle.type} size="sm" href={`/vehiculos/${incident.vehicle.id}`} />
              <span className="text-kumo-subtle">
                {incident.place} · {when(incident.occurred_at)}
              </span>
            </p>
          </Row>
        ))}
        {licenses.map((license) => (
          <Row
            key={`l${license.driver_id}`}
            lead={
              <Badge tone={license.days_left < 0 ? 'danger' : 'warning'}>
                {license.days_left < 0 ? 'Licencia vencida' : `Licencia vence en ${formatDays(license.days_left)}`}
              </Badge>
            }
            action={
              <LinkButton href={`/conductores/${license.driver_id}`} size="sm">
                Ver conductor
              </LinkButton>
            }
          >
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-kumo-strong">{license.name}</span>
              {license.vehicle && (
                <PlateChip plate={license.vehicle.plate} size="sm" href={`/vehiculos/${license.vehicle.id}`} />
              )}
            </p>
          </Row>
        ))}
        {unassigned.length > 0 && (
          <Row lead={<Badge>Sin mecánico</Badge>}>
            <p>
              {unassigned.map((order, i) => (
                <span key={order.id}>
                  {i > 0 && ' · '}
                  <Link href={`/ordenes/${order.id}`}>{order.code}</Link>
                </span>
              ))}
            </p>
          </Row>
        )}
      </ul>
    </Section>
  )
}

function Row({ lead, action, children }: { lead: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className="w-56 shrink-0 pt-0.5">{lead}</div>
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </li>
  )
}

function MostOverdue({ data, canManage }: { data: Dashboard; canManage: boolean }) {
  const { total, items } = data.most_overdue
  return (
    <Section
      title="Servicios más atrasados"
      aside={total > items.length ? <Link href="/mantenimiento?estado=overdue">Ver los {total}</Link> : undefined}
    >
      {items.length === 0 && <Muted>Ningún servicio vencido.</Muted>}
      <ul className="divide-y divide-kumo-hairline">
        {items.map(({ vehicle, service, work_order: order }) => (
          <li key={service.plan_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 first:pt-0 last:pb-0">
            <PlateChip plate={vehicle.plate} type={vehicle.type} size="sm" href={`/vehiculos/${vehicle.id}`} className="w-28" />
            <span className="min-w-40 flex-1">
              {service.kind_label}{' '}
              <span className="text-kumo-subtle">
                · {vehicle.make} {vehicle.model}
              </span>
            </span>
            <ServiceStatus status={service.status} detail={serviceDetail(service)} />
            <span className="w-32 text-right">
              {order ? (
                <Link href={`/ordenes/${order.id}`}>Ver {order.code}</Link>
              ) : (
                canManage && (
                  <LinkButton
                    href={`/ordenes/nueva?vehiculo=${vehicle.id}&plan=${service.plan_id}`}
                    size="sm"
                    variant="ghost"
                    icon={<Icon name="orden-de-trabajo" />}
                  >
                    Crear orden
                  </LinkButton>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function InShop({ data }: { data: Dashboard }) {
  return (
    <Section title="En el taller">
      {data.in_shop.length === 0 && <Muted>Ningún vehículo en el taller.</Muted>}
      <ul className="divide-y divide-kumo-hairline">
        {data.in_shop.map(({ vehicle, work_order: order, days }) => (
          <li key={vehicle.id} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-2">
              <PlateChip plate={vehicle.plate} type={vehicle.type} size="sm" href={`/vehiculos/${vehicle.id}`} />
              {days !== null && (
                <span className="flex items-center gap-1 text-sm text-kumo-subtle">
                  <Icon name="tiempo-detenido" size={14} />
                  {days === 0 ? 'Desde hoy' : formatDays(days)}
                </span>
              )}
            </div>
            <p className="mt-1">
              {order ? (
                <Link href={`/ordenes/${order.id}`}>
                  {order.code} · {order.description}
                </Link>
              ) : (
                <Muted>Sin orden de trabajo</Muted>
              )}
            </p>
            {order && <p className="text-sm text-kumo-subtle">{order.assignee_name ?? 'Sin mecánico'}</p>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

function OnRoute({ data }: { data: Dashboard }) {
  const trips = data.on_route ?? []
  return (
    <Section title="En ruta" aside={<Link href="/en-vivo">Ver en vivo</Link>}>
      {trips.length === 0 && <Muted>Ningún vehículo en ruta.</Muted>}
      <ul className="space-y-2">
        {trips.map(({ vehicle, trip, state }) => (
          <li key={vehicle.id} className={cn('flex items-center gap-3')}>
            <PlateChip plate={vehicle.plate} size="sm" href={`/vehiculos/${vehicle.id}`} />
            <span className="min-w-0 flex-1 truncate text-sm text-kumo-subtle">
              {trip.origin} → {trip.destination}
              {state === 'stopped' && ` · ${STATE.stopped.label.toLowerCase()}`}
            </span>
            <VehicleState state={state} compact />
          </li>
        ))}
      </ul>
    </Section>
  )
}
