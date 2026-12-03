import { describe, expect, it } from 'vitest'
import { formatAgo, formatDate, formatDateTime, formatDays, formatKm, formatMoney, formatTime, formatWeight, greeting } from './format'

describe('formatKm', () => {
  it('separa los miles con punto', () => {
    expect(formatKm(182000)).toBe('182.000 km')
  })
})

describe('formatMoney', () => {
  it('muestra dólares con dos decimales', () => {
    expect(formatMoney('85.5')).toBe('$85,50')
  })
})

describe('fechas en hora de Ecuador', () => {
  it('convierte UTC a la hora local', () => {
    expect(formatDateTime('2026-03-06T15:30:00Z')).toBe('06/03/2026, 10:30')
  })

  it('cambia de día si en UTC ya es mañana', () => {
    expect(formatDate('2026-03-07T02:00:00Z')).toBe('06/03/2026')
  })

  it('muestra una fecha sin hora tal cual, sin pasar a UTC', () => {
    expect(formatDate('2026-03-01')).toBe('01/03/2026')
  })

  it('usa el día de Ecuador entre las 19:00 y las 24:00, cuando en UTC ya es mañana', () => {
    expect(formatDate('2026-03-02T00:00:00Z')).toBe('01/03/2026')
    expect(formatDate('2026-03-02T02:30:00Z')).toBe('01/03/2026')
    expect(formatDate('2026-03-02T04:59:00Z')).toBe('01/03/2026')
    expect(formatDate('2026-03-02T05:00:00Z')).toBe('02/03/2026')
  })

  it('muestra un guion si no hay fecha', () => {
    expect(formatDate(null)).toBe('—')
  })
})

describe('formatDays', () => {
  it('usa singular para un día', () => {
    expect(formatDays(1)).toBe('1 día')
    expect(formatDays(3)).toBe('3 días')
  })
})

describe('greeting', () => {
  it('saluda según la hora de Ecuador', () => {
    expect(greeting(new Date('2026-10-12T13:00:00Z'))).toBe('Buenos días')
    expect(greeting(new Date('2026-10-12T20:00:00Z'))).toBe('Buenas tardes')
    expect(greeting(new Date('2026-10-13T01:30:00Z'))).toBe('Buenas noches')
  })
})

describe('formatTime', () => {
  it('muestra la hora de Ecuador', () => {
    expect(formatTime('2026-03-06T15:30:00Z')).toBe('10:30')
  })
})

describe('formatAgo', () => {
  const now = new Date('2026-03-06T15:30:00Z')
  it('cuenta segundos, minutos y horas', () => {
    expect(formatAgo('2026-03-06T15:29:56Z', now)).toBe('hace 4 s')
    expect(formatAgo('2026-03-06T15:27:00Z', now)).toBe('hace 3 min')
    expect(formatAgo('2026-03-06T13:00:00Z', now)).toBe('hace 2 h')
  })
})

describe('formatWeight', () => {
  it('pasa a toneladas desde mil kilos', () => {
    expect(formatWeight(9200)).toBe('9,2 t')
    expect(formatWeight(12000)).toBe('12 t')
    expect(formatWeight(850)).toBe('850 kg')
  })
})
