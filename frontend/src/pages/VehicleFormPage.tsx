import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api } from '../api/client'
import type { Base, Vehicle, VehicleStatus, VehicleType } from '../api/types'
import { useBreadcrumbs } from '../components/useBreadcrumbs'
import { FormPage } from '../components/FormPage'
import { Button, Checkbox, ErrorMessage, Input, Loading, Select } from '../components/ui'
import { baseOptions, toOptions, vehicleStatusLabels, vehicleTypeLabels } from '../lib/labels'

type FormValues = {
  plate: string
  vin: string
  make: string
  model: string
  year: string
  type: VehicleType
  base: Base
  odometer_km: string
  status: VehicleStatus
}

const emptyForm: FormValues = {
  plate: '',
  vin: '',
  make: '',
  model: '',
  year: String(new Date().getFullYear()),
  type: 'light_truck',
  base: 'Cuenca',
  odometer_km: '0',
  status: 'active',
}

export function VehicleFormPage() {
  const { id } = useParams()
  const vehicle = useQuery({
    queryKey: ['vehicles', Number(id)],
    queryFn: () => api<Vehicle>(`/vehicles/${id}`),
    enabled: id !== undefined,
  })

  if (id !== undefined && !vehicle.data) {
    return vehicle.error ? <ErrorMessage error={vehicle.error} /> : <Loading />
  }
  return <VehicleForm vehicle={vehicle.data} />
}

function VehicleForm({ vehicle }: { vehicle?: Vehicle }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const editing = vehicle !== undefined
  useBreadcrumbs(
    vehicle
      ? [{ label: vehicle.plate, href: `/vehiculos/${vehicle.id}` }, { label: 'Editar' }]
      : [{ label: 'Nuevo vehículo' }],
  )
  const [applyDefaultPlans, setApplyDefaultPlans] = useState(true)
  const [form, setForm] = useState<FormValues>(
    vehicle ? toFormValues(vehicle) : emptyForm,
  )

  const save = useMutation({
    mutationFn: async () => {
      const body = { ...form, vin: form.vin.trim() || null, year: Number(form.year), odometer_km: Number(form.odometer_km) }
      if (editing) {
        // La placa no cambia y el kilometraje se actualiza con lecturas del odómetro.
        const { plate: _plate, odometer_km: _odometer, ...changes } = body
        return api<Vehicle>(`/vehicles/${vehicle.id}`, { method: 'PATCH', body: changes })
      }
      const created = await api<Vehicle>('/vehicles', { method: 'POST', body })
      if (applyDefaultPlans) {
        await api(`/maintenance/vehicles/${created.id}/plans/defaults`, { method: 'POST' })
      }
      return created
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ['vehicles'] })
      navigate(`/vehiculos/${saved.id}`)
    },
  })

  const back = editing
    ? { href: `/vehiculos/${vehicle.id}`, label: vehicle.plate }
    : { href: '/vehiculos', label: 'Vehículos' }

  function set<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <FormPage back={back} title={editing ? `Editar ${vehicle.plate}` : 'Nuevo vehículo'}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <ErrorMessage error={save.error} />
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Placa"
            required
            disabled={editing}
            placeholder="ABC-1234"
            value={form.plate}
            onChange={(e) => set('plate', e.target.value.toUpperCase())}
          />
          <Input
            label="VIN o número de chasis (opcional)"
            maxLength={60}
            value={form.vin}
            onChange={(e) => set('vin', e.target.value.toUpperCase())}
          />
          <Input label="Año" type="number" required value={form.year} onChange={(e) => set('year', e.target.value)} />
          <Input label="Marca" required value={form.make} onChange={(e) => set('make', e.target.value)} />
          <Input label="Modelo" required value={form.model} onChange={(e) => set('model', e.target.value)} />
          <Select
            label="Tipo"
            value={form.type}
            onChange={(value) => set('type', value as VehicleType)}
            options={toOptions(vehicleTypeLabels)}
          />
          <Select
            label="Sede"
            value={form.base}
            onChange={(value) => set('base', value as Base)}
            options={baseOptions}
          />
          {!editing && (
            <Input
              label="Kilometraje inicial"
              type="number"
              min={0}
              required
              value={form.odometer_km}
              onChange={(e) => set('odometer_km', e.target.value)}
            />
          )}
          <Select
            label="Estado"
            value={form.status}
            onChange={(value) => set('status', value as VehicleStatus)}
            options={toOptions(vehicleStatusLabels)}
          />
        </div>
        {!editing && (
          <Checkbox
            label="Aplicar los planes de mantenimiento por defecto de este tipo de vehículo"
            checked={applyDefaultPlans}
            onChange={setApplyDefaultPlans}
          />
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => navigate(-1)}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            Guardar
          </Button>
        </div>
      </form>
    </FormPage>
  )
}

function toFormValues(vehicle: Vehicle): FormValues {
  // Solo los campos del formulario: la API rechaza los que sobran (id, created_at…).
  const { plate, vin, make, model, year, type, base, odometer_km, status } = vehicle
  return {
    plate,
    vin: vin ?? '',
    make,
    model,
    year: String(year),
    type,
    base,
    odometer_km: String(odometer_km),
    status,
  }
}
