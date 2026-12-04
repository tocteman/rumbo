import type {
  OdometerSource,
  Priority,
  Role,
  ValuationBasis,
  ValuationConfidence,
  VehicleStatus,
  VehicleType,
  WorkOrderStatus,
} from '../api/types'

export const vehicleTypeLabels: Record<VehicleType, string> = {
  heavy_truck: 'Camión pesado',
  light_truck: 'Camión liviano',
  van: 'Furgoneta',
  pickup: 'Camioneta',
}

export const vehicleStatusLabels: Record<VehicleStatus, string> = {
  active: 'Activo',
  in_shop: 'En taller',
  out_of_service: 'Fuera de servicio',
  retired: 'Dado de baja',
}

export const bases = ['Cuenca', 'Guayaquil'] as const

export type Option = { value: string; label: string }

/** Convierte un mapa de etiquetas ({ active: 'Activo' }) en opciones de un Select. */
export function toOptions(labels: Record<string, string>): Option[] {
  return Object.entries(labels).map(([value, label]) => ({ value, label }))
}

export const baseOptions: Option[] = bases.map((base) => ({ value: base, label: base }))

export const roleLabels: Record<Role, string> = {
  admin: 'Administrador',
  fleet_manager: 'Jefe de flota',
  mechanic: 'Mecánico',
}

export const odometerSourceLabels: Record<OdometerSource, string> = {
  initial: 'Kilometraje inicial',
  manual: 'Lectura manual',
  maintenance: 'Mantenimiento',
  trip: 'Viaje',
}

export const priorityLabels: Record<Priority, string> = {
  low: 'Baja',
  medium: 'Media',
  high: 'Alta',
}

export const workOrderStatusLabels: Record<WorkOrderStatus, string> = {
  open: 'Abierta',
  in_progress: 'En curso',
  completed: 'Completada',
  cancelled: 'Cancelada',
}

export const valuationBasisLabels: Record<ValuationBasis, string> = {
  comparables: 'Anuncios comparables',
  estimated: 'Estimado',
  appraisal: 'Avalúo profesional',
}

export const valuationConfidenceLabels: Record<ValuationConfidence, string> = {
  high: 'Alta',
  medium: 'Media',
  low: 'Baja',
}
