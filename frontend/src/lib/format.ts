// La empresa opera en Ecuador: todas las fechas se muestran en su hora,
// sin importar la zona horaria del navegador.
const TIME_ZONE = 'America/Guayaquil'

const kmFormat = new Intl.NumberFormat('es-EC', { maximumFractionDigits: 0 })
const moneyFormat = new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' })
const dateFormat = new Intl.DateTimeFormat('es-EC', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})
const dateTimeFormat = new Intl.DateTimeFormat('es-EC', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function formatKm(km: number): string {
  return `${kmFormat.format(km)} km`
}

export function formatMoney(amount: string | number): string {
  return moneyFormat.format(Number(amount))
}

/** 06/03/2026 */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  // Una fecha sin hora ya es un día de Ecuador. Con Date se leería como medianoche
  // UTC, que en Ecuador todavía es el día anterior.
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (day) return `${day[3]}/${day[2]}/${day[1]}`
  return dateFormat.format(new Date(value))
}

/** 06/03/2026, 10:30 */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  return dateTimeFormat.format(new Date(value))
}

/** Fecha de hoy en Ecuador, como AAAA-MM-DD (sirve para comparar con fechas de la API). */
export function todayInEcuador(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date())
}

/** Ahora en Ecuador, en el formato de <input type="datetime-local">: AAAA-MM-DDTHH:mm. */
export function nowForInput(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

/** Valor de <input type="datetime-local"> (hora de Ecuador) a ISO con zona. */
export function inputToIso(value: string): string {
  return `${value}:00-05:00`
}

/** "1 día", "3 días". */
export function formatDays(days: number): string {
  return `${days} ${days === 1 ? 'día' : 'días'}`
}

/** Saludo según la hora en Ecuador. */
export function greeting(now: Date = new Date()): string {
  const hourFormat = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hour: 'numeric',
    hourCycle: 'h23',
  })
  const hour = Number(hourFormat.format(now))
  if (hour < 12) return 'Buenos días'
  if (hour < 19) return 'Buenas tardes'
  return 'Buenas noches'
}

const timeFormat = new Intl.DateTimeFormat('es-EC', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** 10:30, en hora de Ecuador. */
export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  return timeFormat.format(typeof value === 'string' ? new Date(value) : value)
}

/** "hace 4 s", "hace 3 min", "hace 2 h": para la última señal de un camión. */
export function formatAgo(value: string | null | undefined, now: Date = new Date()): string {
  if (!value) return '—'
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(value).getTime()) / 1000))
  if (seconds < 60) return `hace ${seconds} s`
  if (seconds < 3600) return `hace ${Math.floor(seconds / 60)} min`
  return `hace ${Math.floor(seconds / 3600)} h`
}

/** Kilos a toneladas con un decimal: 9200 → "9,2 t". Por debajo de una tonelada, en kilos. */
export function formatWeight(kg: number): string {
  if (kg < 1000) return `${kmFormat.format(kg)} kg`
  return `${new Intl.NumberFormat('es-EC', { maximumFractionDigits: 1 }).format(kg / 1000)} t`
}
