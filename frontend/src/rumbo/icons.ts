// El vocabulario de íconos de Rumbo: un ícono de Phosphor por concepto. Es el único lugar
// donde se escoge un ícono; las pantallas piden el concepto (`<Icon name="en-taller" />`).
import {
  ArchiveIcon,
  BarricadeIcon,
  BroadcastIcon,
  CalendarBlankIcon,
  CalendarCheckIcon,
  ChartLineUpIcon,
  CarBatteryIcon,
  CheckCircleIcon,
  ClipboardTextIcon,
  ClockIcon,
  CloudFogIcon,
  CurrencyDollarIcon,
  EngineIcon,
  GaugeIcon,
  IdentificationCardIcon,
  JeepIcon,
  ListChecksIcon,
  MapPinIcon,
  NavigationArrowIcon,
  PathIcon,
  PhoneIcon,
  PlusIcon,
  RowsIcon,
  SpeedometerIcon,
  SquaresFourIcon,
  SteeringWheelIcon,
  ThermometerHotIcon,
  TimerIcon,
  TireIcon,
  TrafficConeIcon,
  TruckIcon,
  TruckTrailerIcon,
  UserPlusIcon,
  UsersIcon,
  VanIcon,
  WarningCircleIcon,
  WarningDiamondIcon,
  WarningOctagonIcon,
  WifiSlashIcon,
  WrenchIcon,
  XIcon,
  type Icon as PhosphorIcon,
  type IconWeight,
} from '@phosphor-icons/react'

type Entry = readonly [icon: PhosphorIcon, weight: IconWeight, label: string]

export const VOCABULARY = {
  // Navegación
  hoy: [ListChecksIcon, 'regular', 'Hoy'],
  flota: [TruckIcon, 'regular', 'Vehículos'],
  'en-vivo': [BroadcastIcon, 'regular', 'En vivo'],
  reporte: [ChartLineUpIcon, 'regular', 'Reporte'],
  'orden-de-trabajo': [ClipboardTextIcon, 'regular', 'Orden de trabajo'],
  incidente: [WarningDiamondIcon, 'regular', 'Incidentes'],
  mantenimiento: [CalendarCheckIcon, 'regular', 'Mantenimiento'],
  viajes: [PathIcon, 'regular', 'Viajes'],
  conductores: [IdentificationCardIcon, 'regular', 'Conductores'],
  usuarios: [UsersIcon, 'regular', 'Usuarios'],
  // Tipos de vehículo
  camioneta: [JeepIcon, 'regular', 'Camioneta'],
  furgoneta: [VanIcon, 'regular', 'Furgoneta'],
  'camion-liviano': [TruckIcon, 'regular', 'Camión liviano'],
  'camion-pesado': [TruckTrailerIcon, 'regular', 'Camión pesado'],
  // Estados del vehículo
  operativo: [CheckCircleIcon, 'fill', 'Operativo'],
  'en-ruta': [NavigationArrowIcon, 'fill', 'En ruta'],
  'en-taller': [WrenchIcon, 'fill', 'En taller'],
  detenido: [WarningOctagonIcon, 'fill', 'Detenido'],
  baja: [ArchiveIcon, 'fill', 'Dado de baja'],
  // Estado de un servicio
  'al-dia': [CheckCircleIcon, 'fill', 'Al día'],
  'por-vencer': [ClockIcon, 'fill', 'Por vencer'],
  vencido: [WarningCircleIcon, 'fill', 'Vencido'],
  // Tipos de incidente
  mechanical: [EngineIcon, 'regular', 'Falla mecánica'],
  tire: [TireIcon, 'regular', 'Llanta'],
  overheating: [ThermometerHotIcon, 'regular', 'Sobrecalentamiento'],
  electrical: [CarBatteryIcon, 'regular', 'Eléctrico'],
  road_blocked: [BarricadeIcon, 'regular', 'Vía bloqueada'],
  roadworks: [TrafficConeIcon, 'regular', 'Control u obra'],
  weather: [CloudFogIcon, 'regular', 'Clima'],
  no_signal: [WifiSlashIcon, 'regular', 'Sin señal GPS'],
  long_stop: [TimerIcon, 'regular', 'Parada prolongada'],
  // Personas
  licencia: [IdentificationCardIcon, 'regular', 'Licencia de conducir'],
  conductor: [SteeringWheelIcon, 'regular', 'Conductor'],
  llamar: [PhoneIcon, 'regular', 'Llamar'],
  // Medidas
  km: [SpeedometerIcon, 'regular', 'Kilometraje'],
  desgaste: [GaugeIcon, 'regular', 'Desgaste'],
  llanta: [TireIcon, 'regular', 'Llantas'],
  fecha: [CalendarBlankIcon, 'regular', 'Fecha'],
  costo: [CurrencyDollarIcon, 'regular', 'Costo'],
  'tiempo-detenido': [TimerIcon, 'regular', 'Tiempo detenido'],
  ubicacion: [MapPinIcon, 'regular', 'Ubicación'],
  // Acciones
  crear: [PlusIcon, 'regular', 'Crear'],
  asignar: [UserPlusIcon, 'regular', 'Asignar'],
  cerrar: [XIcon, 'regular', 'Cerrar'],
  tarjetas: [SquaresFourIcon, 'regular', 'Tarjetas'],
  tabla: [RowsIcon, 'regular', 'Tabla'],
} as const satisfies Record<string, Entry>

export type IconName = keyof typeof VOCABULARY

/** El componente de un concepto, para los props `icon` de Kumo (Button, Sidebar). */
export function iconOf(name: IconName): PhosphorIcon {
  return VOCABULARY[name][0]
}
