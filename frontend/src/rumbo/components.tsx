// Los componentes de Rumbo para lo que solo esta app tiene: placas, estados de vehículo
// y de servicio, desgaste, la tarjeta de la flota e incidentes. Van sobre Kumo; sus
// estilos están en rumbo.css. Portados del sistema de diseño «Rumbo».
import { Tooltip, cn } from '@cloudflare/kumo'
import type { IconWeight } from '@phosphor-icons/react'
import { Link } from 'react-router'
import type { FleetState, IncidentKind, IncidentSeverity, MaintenanceStatus, ServiceView, VehicleType } from '../api/types'
import { Badge } from '../components/Badge'
import { INCIDENT_KIND, SERVICE, serviceDetail, SEVERITY, STATE, TYPE_ICON, wearRatio } from '../lib/fleet'
import { formatDate, formatMoney } from '../lib/format'
import { VOCABULARY, type IconName } from './icons'

export function Icon({
  name,
  size = 16,
  weight,
  className,
  title,
  decorative = false,
}: {
  name: IconName
  size?: number
  weight?: IconWeight
  className?: string
  title?: string
  // Junto a un texto que ya dice lo mismo (un título): los lectores de pantalla lo saltan.
  decorative?: boolean
}) {
  const [Component, defaultWeight, label] = VOCABULARY[name]
  return (
    <Component
      size={size}
      weight={weight ?? defaultWeight}
      className={cn('rb-icon', className)}
      {...(decorative ? { 'aria-hidden': true } : { 'aria-label': title ?? label, role: 'img' })}
    />
  )
}

/** El estado de un vehículo, en una insignia sobria; compacto, su ícono con la palabra al pasar encima. */
export function VehicleState({ state, compact = false, className }: { state: FleetState; compact?: boolean; className?: string }) {
  const { name, label, tone } = STATE[state]
  if (compact)
    return (
      <Tooltip content={label} render={<span className={cn('inline-flex', className)} />}>
        <Icon name={name} size={14} className={`rb-ink-${name}`} title={label} />
      </Tooltip>
    )
  return (
    <Badge tone={tone} className={className}>
      {label}
    </Badge>
  )
}

/**
 * El estado de un servicio: con `detail`, solo el dato («1.770 km tarde») y el estado al
 * pasar encima; sin él, la palabra. Compacto, el ícono.
 */
export function ServiceStatus({
  status,
  detail,
  compact = false,
  className,
}: {
  status: MaintenanceStatus
  detail?: string
  compact?: boolean
  className?: string
}) {
  const { name, label, tone } = SERVICE[status]
  const full = detail ? `${label} · ${detail}` : label
  if (compact)
    return (
      <Tooltip content={full} render={<span className={cn('inline-flex', className)} />}>
        <Icon name={name} size={14} className={`rb-ink-${name}`} title={full} />
      </Tooltip>
    )
  if (!detail)
    return (
      <Badge tone={tone} className={className}>
        {label}
      </Badge>
    )
  return (
    <Tooltip content={label} render={<span className={cn('inline-flex', className)} />}>
      <Badge tone={tone}>{detail}</Badge>
    </Tooltip>
  )
}

/** Una placa, como placa. Con `href`, lleva a ese lugar. */
export function PlateChip({
  plate,
  type,
  size = 'md',
  href,
  className,
}: {
  plate: string
  type?: VehicleType
  size?: 'sm' | 'md' | 'lg'
  href?: string
  className?: string
}) {
  const inner = (
    <>
      {type && <Icon name={TYPE_ICON[type]} size={size === 'lg' ? 28 : 14} className="rb-plate-type" />}
      <span className="rb-plate">
        <span className="rb-plate-number">{plate}</span>
      </span>
    </>
  )
  const cls = cn('rb-plate-chip', `rb-plate-${size}`, href && 'rb-plate-link', className)
  if (href)
    return (
      <Link to={href} className={cls}>
        {inner}
      </Link>
    )
  return <span className={cls}>{inner}</span>
}

/**
 * El desgaste de un servicio: la barra se llena con lo gastado del intervalo (por km o
 * por fecha, lo más avanzado) y toma el color de su estado.
 */
export function WearBar({
  service,
  icon = 'desgaste',
  compact = false,
  className,
}: {
  service: ServiceView
  icon?: IconName
  compact?: boolean
  className?: string
}) {
  const { name } = SERVICE[service.status]
  const ratio = wearRatio(service)
  return (
    <div className={cn('rb-wear', `rb-wear-${name}`, compact && 'rb-wear-compact', className)}>
      <div className="rb-wear-head">
        <span className="rb-wear-label">
          <Icon name={icon} size={14} />
          {service.kind_label}
        </span>
        <span className="rb-wear-summary">
          <Icon name={name} size={12} title={SERVICE[service.status].label} />
          {serviceDetail(service)}
        </span>
      </div>
      <div
        className="rb-wear-track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        aria-label={service.kind_label}
      >
        <div className="rb-wear-fill" style={{ width: `${Math.min(ratio, 1) * 100}%` }} />
      </div>
    </div>
  )
}

/** Un vehículo en la grilla de la flota: placa, modelo, sus dos estados y lo que hay que saber. */
export function FleetTile({
  valuation,
  plate,
  model,
  type,
  state,
  health,
  note,
  href,
}: {
  plate: string
  model: string
  type: VehicleType
  state: FleetState
  health: MaintenanceStatus
  valuation?: { amount_cents: number; status: string; valued_on: string } | null
  note?: string
  href: string
}) {
  const vehicle = STATE[state]
  const service = SERVICE[health]
  return (
    <Link
      to={href}
      className={cn('rb-tile', `rb-tile-${vehicle.name}`)}
      aria-label={`${plate} · ${vehicle.label} · Servicio ${service.label.toLowerCase()}${note ? ` · ${note}` : ''} · ${valuation ? `Valor de referencia ${formatMoney(valuation.amount_cents / 100)}` : 'Sin valoración'}`}
    >
      <span className="rb-tile-top">
        <Icon name={TYPE_ICON[type]} size={20} className="rb-tile-type" />
        <span className="rb-tile-marks">
          <Tooltip content={`Servicio: ${service.label.toLowerCase()}`} render={<span className="inline-flex" />}>
            <Icon name={service.name} size={14} className={`rb-ink-${service.name}`} title={service.label} />
          </Tooltip>
          <Tooltip content={`Estado: ${vehicle.label.toLowerCase()}`} render={<span className="inline-flex" />}>
            <Icon name={vehicle.name} size={14} className={`rb-ink-${vehicle.name}`} title={vehicle.label} />
          </Tooltip>
        </span>
      </span>
      <span className="rb-tile-plate">{plate}</span>
      <span className="rb-tile-model">{model}</span>
      {note && <span className="rb-tile-note">{note}</span>}
      <span className="mt-2 block text-xs text-kumo-subtle" title={valuation ? `Referencia al ${formatDate(valuation.valued_on)}` : undefined}>
        {valuation ? `Valor ref. ${formatMoney(valuation.amount_cents / 100)}${valuation.status === 'provisional' ? ' · Provisional' : ''}` : 'Sin valoración'}
      </span>
    </Link>
  )
}

/** Un incidente: el nombre de su tipo y, si el vehículo tuvo que parar, su gravedad. */
export function IncidentBadge({
  kind,
  severity,
  className,
}: {
  kind: IncidentKind | null
  severity?: IncidentSeverity | null
  className?: string
}) {
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
      <Badge>{kind ? INCIDENT_KIND[kind] : 'Incidente'}</Badge>
      {severity && severity !== 'can_continue' && <Badge tone="danger">{SEVERITY[severity]}</Badge>}
    </span>
  )
}
