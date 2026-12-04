import type {
  DocumentType,
  MaintenanceStatus,
  OdometerSource,
  Priority,
  Role,
  VehicleStatus,
  VehicleType,
  WorkOrderLine,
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

export const maintenanceStatusLabels: Record<MaintenanceStatus, string> = {
  ok: 'Al día',
  due_soon: 'Por vencer',
  overdue: 'Vencido',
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

export const documentTypeLabels: Record<DocumentType, string> = {
  work_order: 'Orden de trabajo',
  invoice: 'Factura',
  quote: 'Cotización',
  delivery_act: 'Acta de entrega',
  service_sheet: 'Hoja de servicio',
  statement: 'Liquidación',
  receipt: 'Comprobante',
  email: 'Correo',
  letter: 'Carta',
  registration: 'Matrícula',
  other: 'Otro documento',
}

export const workOrderLineKindLabels: Record<WorkOrderLine['kind'], string> = {
  part: 'Repuesto',
  labor: 'Mano de obra',
  other: 'Otro',
}
