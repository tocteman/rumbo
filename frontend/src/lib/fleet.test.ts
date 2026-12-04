import { describe, expect, test } from 'vitest'
import type { FleetVehicle, ServiceView } from '../api/types'
import { formatDuration, serviceDetail, tileNote, wearRatio } from './fleet'

function service(fields: Partial<ServiceView>): ServiceView {
  return {
    plan_id: 1,
    kind: 'brakes',
    kind_label: 'Frenos',
    status: 'ok',
    interval_km: 20000,
    interval_months: 6,
    last_done_on: '2026-06-01',
    last_done_km: 100000,
    next_due_on: '2026-12-01',
    next_due_km: 120000,
    days_left: 100,
    km_left: 10000,
    km_used: 10000,
    days_used: 80,
    ...fields,
  }
}

describe('serviceDetail', () => {
  test('late by km when km is further behind', () => {
    expect(serviceDetail(service({ status: 'overdue', km_left: -1770, days_left: -2 }))).toBe('1.770 km tarde')
  })
  test('late by days when the date is further behind', () => {
    expect(serviceDetail(service({ status: 'overdue', km_left: 500, days_left: -19 }))).toBe('19 días tarde')
    expect(serviceDetail(service({ status: 'overdue', km_left: null, days_left: -1, interval_km: null }))).toBe(
      '1 día tarde',
    )
  })
  test('what is left, by the dimension closest to its limit', () => {
    expect(serviceDetail(service({ status: 'due_soon', km_left: 600, days_left: 90 }))).toBe('faltan 600 km')
    expect(serviceDetail(service({ status: 'due_soon', km_left: 15000, days_left: 5 }))).toBe('en 5 días')
    expect(serviceDetail(service({ km_left: null, interval_km: null, days_left: 0 }))).toBe('hoy')
    expect(serviceDetail(service({ status: 'due_soon', km_left: 0, days_left: 90 }))).toBe('en el límite')
  })
})

test('wearRatio uses the furthest along', () => {
  expect(wearRatio(service({ km_used: 18000, days_used: 30 }))).toBeCloseTo(0.9)
  expect(wearRatio(service({ km_used: 1000, days_used: 182.4 }))).toBeCloseTo(1)
  expect(wearRatio(service({ interval_km: null, interval_months: null }))).toBe(0)
})

function vehicle(fields: Partial<FleetVehicle>): FleetVehicle {
  return {
    id: 1,
    plate: 'ABC-1234',
    make: 'Hino',
    model: 'Dutro',
    year: 2020,
    type: 'light_truck',
    base: 'Cuenca',
    odometer_km: 100000,
    status: 'active',
    state: 'operational',
    services: [],
    worst_service: null,
    overdue_services: [],
    work_order: null,
    open_orders: [],
    trip: null,
    driver: null,
    incident: null,
    valuation: null,
    ...fields,
  }
}

describe('tileNote', () => {
  test('stopped: the incident, or out of service', () => {
    const incident = {
      id: 1,
      incident_kind: 'overheating' as const,
      severity: 'must_stop' as const,
      status: 'pending' as const,
      place: 'Molleturo',
      detail: 'Frenos sobrecalentados, olor a quemado',
      occurred_at: '2026-12-03T07:41:00Z',
    }
    expect(tileNote(vehicle({ state: 'stopped', incident }))).toBe('Sobrecalentamiento')
    expect(tileNote(vehicle({ state: 'stopped' }))).toBe('Fuera de servicio')
  })
  test('in the shop: its order; on route: where it goes', () => {
    const order = {
      id: 1,
      code: 'OT-0022',
      description: 'Cerradura',
      status: 'in_progress' as const,
      priority: 'medium' as const,
      plan_id: null,
      opened_at: '',
      started_at: null,
      assignee_name: null,
    }
    expect(tileNote(vehicle({ state: 'in_shop', work_order: order }))).toBe('OT-0022')
    const trip = { id: 1, origin: 'Cuenca', destination: 'Guayaquil', departed_at: '', driver_name: '' }
    expect(tileNote(vehicle({ state: 'on_route', trip }))).toBe('→ Guayaquil')
  })
  test('operational: the worst service unless it is fine', () => {
    expect(tileNote(vehicle({ worst_service: service({ status: 'overdue', km_left: -310, days_left: 10 }) }))).toBe(
      'Frenos · 310 km tarde',
    )
    expect(tileNote(vehicle({ worst_service: service({}) }))).toBeUndefined()
  })
})

test('formatDuration', () => {
  expect(formatDuration(35)).toBe('35 min')
  expect(formatDuration(70)).toBe('1 h 10 min')
  expect(formatDuration(120)).toBe('2 h')
})
