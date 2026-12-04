import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { api } from '../api/client'
import type { FleetVehicle, VehicleValuation } from '../api/types'
import { useAuth } from '../auth/context'
import { Button, ErrorMessage, Input, Link, Select } from './ui'
import { formatDate, formatKm, formatMoney } from '../lib/format'

type Props =
  | { vehicleId: number; vehicles?: never }
  | { vehicleId?: never; vehicles: FleetVehicle[] }

export function VehicleValuationPanel(props: Props) {
  const { hasRole } = useAuth()
  if (!hasRole('admin')) return null

  return props.vehicleId !== undefined ? <SingleVehicleValuations vehicleId={props.vehicleId} /> : <FleetValuations vehicles={props.vehicles} />
}

function SingleVehicleValuations({ vehicleId }: { vehicleId: number }) {
  const valuations = useValuations(`/vehicles/${vehicleId}/valuations`, ['vehicle-valuations', vehicleId])
  return (
    <details className="mt-8 rounded-lg border border-kumo-line bg-kumo-base">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-kumo-strong">Valoraciones</summary>
      <div className="border-t border-kumo-line p-4">
        <ValuationForm vehicleId={vehicleId} />
        <ValuationTable valuations={valuations.data} />
        <ErrorMessage error={valuations.error} />
      </div>
    </details>
  )
}

function FleetValuations({ vehicles }: { vehicles: FleetVehicle[] }) {
  const valuations = useValuations('/vehicles/valuations', ['vehicle-valuations'])
  const names = new Map(vehicles.map((vehicle) => [vehicle.id, `${vehicle.plate} · ${vehicle.make} ${vehicle.model}`]))
  const [selectedVehicleId, setSelectedVehicleId] = useState(vehicles[0] ? String(vehicles[0].id) : '')

  return (
    <details className="mt-8 rounded-lg border border-kumo-line bg-kumo-base">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-kumo-strong">Valoraciones de la flota</summary>
      <div className="border-t border-kumo-line p-4">
        <ValuationForm vehicleId={Number(selectedVehicleId)} vehicles={vehicles} onVehicleChange={setSelectedVehicleId} />
        <ValuationTable
          valuations={valuations.data}
          vehicleName={(vehicleId) => names.get(vehicleId) ?? `Vehículo ${vehicleId}`}
        />
        <ErrorMessage error={valuations.error} />
      </div>
    </details>
  )
}

function useValuations(url: string, queryKey: readonly unknown[]) {
  return useQuery({ queryKey, queryFn: () => api<VehicleValuation[]>(url) })
}

function ValuationForm({
  vehicleId,
  vehicles,
  onVehicleChange,
}: {
  vehicleId: number
  vehicles?: FleetVehicle[]
  onVehicleChange?: (value: string) => void
}) {
  const queryClient = useQueryClient()
  const [valuedOn, setValuedOn] = useState('')
  const [odometerKm, setOdometerKm] = useState('')
  const [valueUsd, setValueUsd] = useState('')
  const save = useMutation({
    mutationFn: () =>
      api(`/vehicles/${vehicleId}/valuations`, {
        method: 'POST',
        body: { valued_on: valuedOn, odometer_km: Number(odometerKm), value_usd: valueUsd, source: 'Patiotuerca' },
      }),
    onSuccess: () => {
      setOdometerKm('')
      setValueUsd('')
      queryClient.invalidateQueries({ queryKey: ['vehicle-valuations'] })
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={submit} className="mb-5 grid gap-3 border-b border-kumo-hairline pb-5 md:grid-cols-[1.2fr_1fr_1fr_auto] md:items-end">
      {vehicles && onVehicleChange && (
        <Select
          label="Vehículo"
          value={String(vehicleId)}
          onChange={onVehicleChange}
          options={vehicles.map((vehicle) => ({ value: String(vehicle.id), label: `${vehicle.plate} · ${vehicle.model}` }))}
        />
      )}
      <Input label="Fecha" type="date" value={valuedOn} onChange={(event) => setValuedOn(event.target.value)} required />
      <Input
        label="Kilometraje"
        type="number"
        min={0}
        value={odometerKm}
        onChange={(event) => setOdometerKm(event.target.value)}
        placeholder="km del momento"
        required
      />
      <Input
        label="Valor USD"
        type="number"
        min={0}
        step="0.01"
        value={valueUsd}
        onChange={(event) => setValueUsd(event.target.value)}
        placeholder="0.00"
        required
      />
      <Button type="submit" variant="primary" loading={save.isPending} disabled={!vehicleId}>
        Registrar
      </Button>
      <div className="md:col-span-full">
        <ErrorMessage error={save.error} />
      </div>
    </form>
  )
}

function ValuationTable({
  valuations,
  vehicleName,
}: {
  valuations?: VehicleValuation[]
  vehicleName?: (vehicleId: number) => string
}) {
  if (!valuations) return null
  if (valuations.length === 0) return <p className="text-sm text-kumo-subtle">No hay valoraciones registradas.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-kumo-subtle">
          <tr>
            {vehicleName && <th className="pb-2 pr-4 font-medium">Vehículo</th>}
            <th className="pb-2 pr-4 font-medium">Fecha</th>
            <th className="pb-2 pr-4 text-right font-medium">Km</th>
            <th className="pb-2 pr-4 text-right font-medium">Valor</th>
            <th className="pb-2 font-medium">Fuente</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-kumo-hairline">
          {valuations.map((valuation) => (
            <tr key={valuation.id}>
              {vehicleName && (
                <td className="py-2 pr-4">
                  <Link href={`/vehiculos/${valuation.vehicle_id}`}>{vehicleName(valuation.vehicle_id)}</Link>
                </td>
              )}
              <td className="py-2 pr-4">{formatDate(valuation.valued_on)}</td>
              <td className="py-2 pr-4 text-right">{formatKm(valuation.odometer_km)}</td>
              <td className="py-2 pr-4 text-right font-medium">{formatMoney(valuation.value_usd)}</td>
              <td className="py-2 text-kumo-subtle">{valuation.source}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
