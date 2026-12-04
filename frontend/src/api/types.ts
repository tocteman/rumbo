export type Role = 'admin' | 'fleet_manager' | 'mechanic'

export type User = {
  id: number
  name: string
  email: string
  role: Role
  active: boolean
}

export type VehicleType = 'heavy_truck' | 'light_truck' | 'van' | 'pickup'
export type VehicleStatus = 'active' | 'in_shop' | 'out_of_service' | 'retired'
export type Base = 'Cuenca' | 'Guayaquil'

export type Vehicle = {
  id: number
  plate: string
  make: string
  model: string
  year: number
  type: VehicleType
  base: Base
  odometer_km: number
  status: VehicleStatus
  created_at: string
}

export type MaintenanceKind = 'oil' | 'brakes' | 'clutch' | 'tires' | 'alignment' | 'general'

export type MaintenancePlan = {
  id: number
  vehicle_id: number
  kind: MaintenanceKind
  kind_label: string
  interval_km: number | null
  interval_months: number | null
  last_done_on: string
  last_done_km: number
  next_due_on?: string | null
  next_due_km?: number | null
  days_left?: number | null
  km_left?: number | null
  status?: MaintenanceStatus
}

export type MaintenanceStatus = 'ok' | 'due_soon' | 'overdue'

export type FleetPlan = MaintenancePlan & {
  plate: string
  make: string
  model: string
  odometer_km: number
}

export type MaintenanceRecord = {
  id: number
  plan_id: number | null
  vehicle_id: number
  kind: MaintenanceKind
  kind_label: string
  performed_on: string
  odometer_km: number
  shop: string
  cost_usd: string
  notes: string
}

export type Page<T> = {
  items: T[]
  total: number
  page: number
  page_size: number
}

export type OdometerSource = 'initial' | 'manual' | 'maintenance' | 'trip'

export type OdometerReading = {
  id: number
  reading_km: number
  recorded_at: string
  source: OdometerSource
}

export type LicenseType = 'C' | 'E'

export type Driver = {
  id: number
  first_name: string
  last_name: string
  full_name: string
  cedula: string
  phone: string
  license_type: LicenseType
  license_expires_on: string
  base: Base
  active: boolean
  created_at: string
}

export type Assignment = {
  id: number
  driver_id: number
  driver_name: string
  vehicle_id: number
  plate: string
  starts_on: string
  ends_on: string | null
}

export type Dashboard = {
  maintenance: {
    overdue: number
    due_soon: number
    items: FleetPlan[]
    due_soon_days: number
    due_soon_km: number
  }
  vehicles_by_status?: Partial<Record<VehicleStatus, number>>
  vehicles_without_driver?: Pick<Vehicle, 'id' | 'plate' | 'make' | 'model' | 'base'>[]
  // «Hoy». El mecánico recibe solo most_overdue e in_shop.
  most_overdue: { total: number; items: { vehicle: VehicleRef; service: ServiceView; work_order: FleetOrder | null }[] }
  in_shop: { vehicle: VehicleRef; work_order: FleetOrder | null; days: number | null; overdue_services: string[] }[]
  fleet?: { total: number; by_state: Record<Exclude<FleetState, 'retired'>, number>; available: number }
  overdue?: { plans: number; vehicles: number; top_kinds: { label: string; count: number }[] }
  orders?: { open: number; average_days: number | null; unassigned: { id: number; code: string }[] }
  spend?: { month: string; usd: string; previous_month: string; previous_usd: string }
  to_decide?: {
    incidents: (FleetIncident & { code: string; vehicle: VehicleRef; worst_service: ServiceView | null })[]
    licenses: {
      driver_id: number
      name: string
      license_type: string
      expires_on: string
      days_left: number
      vehicle: { id: number; plate: string; type: VehicleType | null } | null
    }[]
  }
  on_route?: { vehicle: VehicleRef; trip: FleetTrip; state: FleetState }[]
}

export type NavCounts = { open_orders: number; pending_incidents: number; live_trips: number; license_problems: number }

// La flota vista desde el taller: GET /api/fleet y /api/fleet/:id.

export type FleetState = 'stopped' | 'in_shop' | 'on_route' | 'operational' | 'retired'

export type VehicleRef = { id: number; plate: string; type: VehicleType; make: string; model: string }

export type ServiceView = {
  plan_id: number
  kind: string
  kind_label: string
  status: MaintenanceStatus
  interval_km: number | null
  interval_months: number | null
  last_done_on: string
  last_done_km: number
  next_due_on: string | null
  next_due_km: number | null
  days_left: number | null
  km_left: number | null
  km_used: number
  days_used: number
}

export type FleetOrder = {
  id: number
  code: string
  description: string
  status: WorkOrderStatus
  priority: Priority
  plan_id: number | null
  opened_at: string
  started_at: string | null
  assignee_name: string | null
}

export type FleetTrip = { id: number; origin: string; destination: string; departed_at: string; driver_name: string }

export type IncidentKind =
  | 'mechanical'
  | 'tire'
  | 'overheating'
  | 'electrical'
  | 'road_blocked'
  | 'roadworks'
  | 'weather'
  | 'no_signal'
  | 'long_stop'
export type IncidentSeverity = 'can_continue' | 'must_stop' | 'out_of_service'
export type IncidentStatus = 'pending' | 'ordered' | 'closed'
export type IncidentSource = 'driver' | 'mechanic' | 'manager' | 'gps'

export type FleetIncident = {
  id: number
  incident_kind: IncidentKind | null
  severity: IncidentSeverity | null
  status: IncidentStatus | null
  place: string
  detail: string
  occurred_at: string
}

export type FleetVehicle = {
  id: number
  plate: string
  make: string
  model: string
  year: number
  type: VehicleType
  base: Base
  odometer_km: number
  status: VehicleStatus
  state: FleetState
  services: ServiceView[]
  worst_service: ServiceView | null
  overdue_services: string[]
  work_order: FleetOrder | null
  open_orders: FleetOrder[]
  trip: FleetTrip | null
  driver: { id: number; name: string; phone: string } | null
  incident: FleetIncident | null
}

export type TimelineItem =
  | { type: 'order'; date: string; order: FleetOrder }
  | { type: 'incident'; date: string; incident: FleetIncident }
  | {
      type: 'trip'
      date: string
      trip: { id: number; origin: string; destination: string; km: number | null; driver_name: string; open: boolean }
    }
  | {
      type: 'record'
      date: string
      record: { id: number; kind_label: string; shop: string; odometer_km: number; cost_usd: string }
    }

export type VehicleOverview = {
  vehicle: FleetVehicle
  services: ServiceView[]
  year: { km: number; since_km: number | null; since_at: string | null; cost_usd: string; cost_per_km_usd: string | null }
  timeline: TimelineItem[]
}

// Los incidentes: GET /api/incidents y /api/incidents/:id.

export type Incident = {
  id: number
  code: string
  incident_kind: IncidentKind | null
  category: 'mechanical' | 'road'
  severity: IncidentSeverity | null
  status: IncidentStatus | null
  source: IncidentSource | null
  reported_by: string
  place: string
  detail: string
  delay_minutes: number | null
  occurred_at: string
  cleared_at: string | null
  stopped_minutes: number | null
  resolution: string | null
  vehicle: VehicleRef & { year: number; base: Base }
  trip: { id: number; origin: string; destination: string } | null
  work_order: {
    id: number
    code: string
    description: string
    status: WorkOrderStatus
    started_at: string | null
    assignee_name: string | null
  } | null
}

export type IncidentList = { items: Incident[]; counts: { all: number; pending: number; ordered: number; closed: number } }

export type IncidentDetail = Incident & {
  services: ServiceView[]
  open_orders: FleetOrder[]
  driver: { id: number; name: string; phone: string } | null
  vehicle_state: FleetState
  odometer_km: number
}

export type Priority = 'low' | 'medium' | 'high'
export type WorkOrderStatus = 'open' | 'in_progress' | 'completed' | 'cancelled'

export type WorkOrder = {
  id: number
  number: number
  code: string
  vehicle_id: number
  plate: string
  plan_id: number | null
  description: string
  priority: Priority
  status: WorkOrderStatus
  assignee_id: number | null
  assignee_name: string | null
  labor_usd: string
  parts_usd: string
  total_usd: string
  opened_at: string
  started_at: string | null
  completed_at: string | null
  cancelled_at: string | null
}

export type Mechanic = { id: number; name: string }

export type Trip = {
  id: number
  vehicle_id: number
  plate: string
  driver_id: number
  driver_name: string
  origin: string
  destination: string
  departed_at: string
  arrived_at: string | null
  start_km: number
  end_km: number | null
  distance_km: number | null
  client: string
  cargo: string
  weight_kg: number
}

/** GET /api/trips: la página y cuántos hay con los mismos filtros, por estado. */
export type TripPage = Page<Trip> & { counts: { all: number; open: number; closed: number } }

/** GET /api/trips/:id: el panel de «Viajes». */
export type TripDetail = Trip & {
  vehicle: { make: string; model: string; type: VehicleType; base: Base }
  incidents: Incident[]
}

// «En vivo»: lo que manda GET /api/live y, después, el stream de /api/live/stream.

export type RoadPoint = { name: string; lat: number; lon: number; km: number }

export type LiveRoad = { origin: string; destination: string; km: number; points: RoadPoint[] }

export type LiveCity = { name: string; lat: number; lon: number }

export type LiveIncident = {
  id: number
  place: string
  detail: string
  delay_minutes: number | null
  occurred_at: string
  incident_kind: IncidentKind | null
  severity: IncidentSeverity | null
  status: IncidentStatus | null
  source: IncidentSource | null
}

export type LiveTrip = {
  id: number
  vehicle_id: number
  plate: string
  vehicle_type: VehicleType
  driver_name: string
  origin: string
  destination: string
  departed_at: string
  client: string
  cargo: string
  weight_kg: number
  km_done: number
  km_total: number
  lat: number | null
  lon: number | null
  speed_kmh: number | null
  last_seen_at: string | null
  near: string
  eta: string
  incidents: LiveIncident[]
}

export type LiveEventKind = 'departed' | 'passed' | 'incident' | 'incident_cleared' | 'arrived'

export type LiveEvent = {
  id: number
  trip_id: number
  plate: string
  kind: LiveEventKind
  occurred_at: string
  place: string
  detail: string
  delay_minutes: number | null
  message: string
}

export type LiveSnapshot = {
  server_time: string
  roads: LiveRoad[]
  cities: LiveCity[]
  trips: LiveTrip[]
  events: LiveEvent[]
}

export type Comparison = {
  current: number
  previous: number
  change: number
  change_pct: number | null
  unit: 'count' | 'usd' | 'km' | 'pct'
}

export type WeeklyComparisons = {
  trips: Comparison
  completed_trips: Comparison
  km: Comparison
  vehicles_used: Comparison
  utilization_pct: Comparison
  drivers_with_trips: Comparison
  orders_opened: Comparison
  orders_completed: Comparison
  maintenance_records: Comparison
  spend_usd: Comparison
  incidents: Comparison
  pending_incidents: Comparison
  overdue_services: Comparison
}

export type WeeklyReport = {
  period: { from: string; to: string; days: number }
  previous_period: { from: string; to: string }
  filters: { base: Base | null; vehicle_type: VehicleType | null }
  generated_at: string
  fleet: {
    total: number
    used: number
    available: number
    in_shop: number
    stopped: number
    out_of_service: number
    utilization_pct: number | null
    as_of: string
  }
  trips: { total: number; completed: number; open: number; km: number; avg_km: number }
  drivers: { active: number; with_trips: number }
  workshop: {
    orders_opened: number
    orders_completed: number
    maintenance_records: number
    spend_usd: string
    overdue_services: number
  }
  incidents: {
    total: number
    pending: number
    delay_minutes: number
    by_severity: { out_of_service: number; must_stop: number; can_continue: number }
  }
  comparisons: WeeklyComparisons
  highlights: string[]
  warnings: string[]
  narrative: string | null
  narrative_source: 'ai' | 'fallback' | null
}

/** Aceleración del simulador, que un administrador sube desde «En vivo». Sin ella, todo en null. */
export type Simulation = { speed: number | null; until: string | null; set_by: string | null }
