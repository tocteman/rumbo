import { cn } from '@cloudflare/kumo'
import { PageTitle } from '../components/PageHeader'
import type { FleetState, FleetVehicle } from '../api/types'
import { useCanManageFleet } from '../auth/context'
import { Count, Segmented } from '../components/Segmented'
import { EmptyRow, SortableTh, Table, TableBody, TableHead, Td, Tr } from '../components/Table'
import { ErrorMessage, LinkButton, Loading, SearchInput } from '../components/ui'
import { formatKm, formatMoney } from '../lib/format'
import { serviceDetail, STATE, tileNote, wearRatio } from '../lib/fleet'
import { bases } from '../lib/labels'
import { useFleet } from '../lib/queries'
import { useUrlState } from '../lib/useUrlState'
import { FleetTile, Icon, PlateChip, ServiceStatus, VehicleState } from '../rumbo/components'

const STATE_FILTERS: FleetState[] = ['stopped', 'in_shop', 'on_route', 'operational', 'retired']

// Columnas que ordenan la tabla. Sin orden, el de la flota: estado y peor servicio.
const SORTS: Record<string, (a: FleetVehicle, b: FleetVehicle) => number> = {
  placa: (a, b) => a.plate.localeCompare(b.plate),
  vehiculo: (a, b) => `${a.make} ${a.model}`.localeCompare(`${b.make} ${b.model}`) || a.year - b.year,
  km: (a, b) => a.odometer_km - b.odometer_km,
  valor: (a, b) => Number(a.valuation?.market_value_usd ?? 0) - Number(b.valuation?.market_value_usd ?? 0),
  conductor: (a, b) => (a.driver?.name ?? '~').localeCompare(b.driver?.name ?? '~'),
  sede: (a, b) => a.base.localeCompare(b.base),
  // Como la flota: detenidos, en taller, en ruta, operativos, de baja; dentro, lo más atrasado.
  estado: (a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || worstRank(a) - worstRank(b),
  // Lo más atrasado primero; sin servicios, al final.
  servicio: (a, b) => worstRank(a) - worstRank(b),
}

const STATE_ORDER: FleetState[] = ['stopped', 'in_shop', 'on_route', 'operational', 'retired']

const SERVICE_RANK = { overdue: 0, due_soon: 1, ok: 2 } as const

/** El peor servicio como número: el estado y, dentro de él, lo más gastado de su intervalo. */
function worstRank(vehicle: FleetVehicle): number {
  const worst = vehicle.worst_service
  if (!worst) return 9
  return SERVICE_RANK[worst.status] - Math.min(wearRatio(worst), 9) / 10
}

function matches(vehicle: FleetVehicle, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return [vehicle.plate, vehicle.make, vehicle.model, vehicle.driver?.name ?? ''].some((text) =>
    text.toLowerCase().includes(needle),
  )
}

export function VehiclesPage() {
  const canManage = useCanManageFleet()
  const [params, setParam] = useUrlState(['estado', 'sede', 'q', 'vista', 'orden'] as const)
  const fleet = useFleet()

  if (fleet.error) return <ErrorMessage error={fleet.error} />
  const all = fleet.data?.vehicles ?? []
  const retired = all.filter((v) => v.state === 'retired').length
  const working = all.filter((v) => v.state !== 'retired')
  const valued = working.filter((v) => v.valuation !== null).length
  const fleetValue = working.reduce((sum, vehicle) => sum + Number(vehicle.valuation?.market_value_usd ?? 0), 0)
  const counts = Object.fromEntries(STATE_FILTERS.map((s) => [s, all.filter((v) => v.state === s).length]))
  // «Todos» es la flota que trabaja; los dados de baja se ven solo con su filtro.
  const shown = all.filter(
    (v) =>
      (params.estado ? v.state === params.estado : v.state !== 'retired') &&
      (!params.sede || v.base === params.sede) &&
      matches(v, params.q),
  )
  const table = params.vista === 'tabla'

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div>
          {fleet.data && (
            <p className="text-sm text-kumo-subtle">
              {working.length} vehículos · {retired} {retired === 1 ? 'dado' : 'dados'} de baja
              {valued > 0 ? (
                <>
                  {' '}· {valued < working.length ? 'Valor de flota parcial' : 'Valor de flota'}{' '}
                  <span className="font-medium text-kumo-strong">{formatMoney(fleetValue)}</span>
                  {valued < working.length && ` · ${valued} de ${working.length} valorados`}
                </>
              ) : (
                <> · Sin valoración de flota</>
              )}
            </p>
          )}
          <PageTitle icon="flota">Vehículos</PageTitle>
        </div>
        {canManage && (
          <LinkButton href="/vehiculos/nuevo" variant="primary" icon={<Icon name="crear" />}>
            Nuevo vehículo
          </LinkButton>
        )}
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Segmented
          label="Estado"
          value={params.estado}
          onChange={(value) => setParam('estado', value)}
          segments={[
            { value: '', label: <Count label="Todos" n={all.length - retired} /> },
            ...STATE_FILTERS.filter((s) => s !== 'retired' || retired > 0).map((s) => ({
              value: s,
              label: <Count label={STATE[s].plural} n={counts[s] ?? 0} />,
            })),
          ]}
        />
        <Segmented
          label="Sede"
          value={params.sede}
          onChange={(value) => setParam('sede', value)}
          segments={[{ value: '', label: 'Ambas sedes' }, ...bases.map((b) => ({ value: b, label: b }))]}
        />
        <div className="ml-auto flex items-center gap-2">
          <div className="w-64">
            <SearchInput
              aria-label="Buscar vehículo"
              placeholder="Placa, modelo o conductor"
              value={params.q}
              onChange={(e) => setParam('q', e.target.value)}
            />
          </div>
          <ViewToggle table={table} onChange={(next) => setParam('vista', next ? 'tabla' : '')} />
        </div>
      </div>

      {!fleet.data ? (
        <Loading />
      ) : table ? (
        <FleetTable vehicles={shown} sort={params.orden} onSort={(value) => setParam('orden', value)} />
      ) : (
        <FleetCards vehicles={shown} />
      )}
    </div>
  )
}

function ViewToggle({ table, onChange }: { table: boolean; onChange: (table: boolean) => void }) {
  const button = (isTable: boolean, name: 'tabla' | 'tarjetas', label: string) => (
    <button
      type="button"
      aria-pressed={table === isTable}
      aria-label={label}
      title={label}
      onClick={() => onChange(isTable)}
      className={cn(
        'flex size-8 items-center justify-center rounded-md text-kumo-subtle',
        table === isTable ? 'bg-kumo-base text-kumo-strong shadow-sm ring-1 ring-kumo-line' : 'hover:text-kumo-strong',
      )}
    >
      <Icon name={name} size={18} title={label} />
    </button>
  )
  return (
    <div role="group" aria-label="Vista" className="flex gap-0.5 rounded-lg bg-kumo-recessed p-0.5">
      {button(false, 'tarjetas', 'Tarjetas')}
      {button(true, 'tabla', 'Tabla')}
    </div>
  )
}

function FleetCards({ vehicles }: { vehicles: FleetVehicle[] }) {
  if (vehicles.length === 0) return <p className="text-kumo-subtle">Ningún vehículo coincide.</p>
  return (
    <div className="space-y-6">
      {bases.map((base) => {
        const group = vehicles.filter((v) => v.base === base)
        if (group.length === 0) return null
        return (
          <section key={base} aria-label={base}>
            <h2 className="mb-2 text-xs font-medium text-kumo-subtle">
              {base} · {group.length} {group.length === 1 ? 'vehículo' : 'vehículos'}
            </h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
              {group.map((vehicle) => (
                <FleetTile
                  key={vehicle.id}
                  href={`/vehiculos/${vehicle.id}`}
                  plate={vehicle.plate}
                  model={vehicle.model}
                  type={vehicle.type}
                  state={vehicle.state}
                  health={vehicle.worst_service?.status ?? 'ok'}
                  note={tileNote(vehicle)}
                  value={vehicle.valuation ? formatMoney(vehicle.valuation.market_value_usd) : 'Sin valoración'}
                  valueMuted={vehicle.valuation === null}
                />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function FleetTable({
  vehicles,
  sort,
  onSort,
}: {
  vehicles: FleetVehicle[]
  sort: string
  onSort: (value: string) => void
}) {
  const key = sort.replace(/^-/, '')
  const compare = SORTS[key]
  const rows = compare ? [...vehicles].sort((a, b) => (sort.startsWith('-') ? -1 : 1) * compare(a, b)) : vehicles

  const header = (column: string, label: string, className?: string) => (
    <SortableTh column={column} label={label} sort={sort} defaultSort="estado" onSort={onSort} className={className} />
  )

  return (
    <Table>
      <TableHead>
        {header('placa', 'Placa')}
        {header('vehiculo', 'Vehículo')}
        {header('estado', 'Estado')}
        {header('servicio', 'Peor servicio')}
        {header('km', 'Odómetro', 'text-right')}
        {header('valor', 'Valor', 'text-right')}
        {header('conductor', 'Conductor')}
        {header('sede', 'Sede')}
      </TableHead>
      <TableBody>
        {vehicles.length === 0 && <EmptyRow colSpan={8}>Ningún vehículo coincide.</EmptyRow>}
        {rows.map((vehicle) => (
          <Tr key={vehicle.id}>
            <Td>
              <PlateChip plate={vehicle.plate} type={vehicle.type} size="sm" href={`/vehiculos/${vehicle.id}`} />
            </Td>
            <Td className="whitespace-normal">
              {vehicle.make} {vehicle.model} <span className="text-kumo-subtle">· {vehicle.year}</span>
            </Td>
            <Td>
              <VehicleState state={vehicle.state} />
            </Td>
            <Td className="whitespace-normal">
              {vehicle.worst_service ? (
                <span className="flex items-center gap-2">
                  <ServiceStatus
                    status={vehicle.worst_service.status}
                    detail={serviceDetail(vehicle.worst_service)}
                    compact
                  />
                  <span>
                    {vehicle.worst_service.kind_label}{' '}
                    <span className="text-kumo-subtle">· {serviceDetail(vehicle.worst_service)}</span>
                  </span>
                </span>
              ) : (
                <span className="text-kumo-subtle">—</span>
              )}
            </Td>
            <Td className="text-right">{formatKm(vehicle.odometer_km)}</Td>
            <Td className="text-right">
              {vehicle.valuation ? (
                formatMoney(vehicle.valuation.market_value_usd)
              ) : (
                <span className="text-kumo-subtle">—</span>
              )}
            </Td>
            <Td className="whitespace-normal">
              {vehicle.driver ? vehicle.driver.name : <span className="text-kumo-subtle">Sin conductor</span>}
            </Td>
            <Td>{vehicle.base}</Td>
          </Tr>
        ))}
      </TableBody>
    </Table>
  )
}
