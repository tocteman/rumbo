import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../api/client'
import type { WeeklyMetric, WeeklyReport } from '../api/types'
import { useAuth } from '../auth/context'
import { PageTitle } from '../components/PageHeader'
import { Button, Card, Checkbox, ErrorMessage, Input, Loading, Select } from '../components/ui'
import { formatDate, formatKm } from '../lib/format'

const metricLabels: { key: keyof WeeklyMetric; label: string; format?: (value: number) => string }[] = [
  { key: 'trips', label: 'Viajes realizados' },
  { key: 'vehicles_used', label: 'Vehículos utilizados' },
  { key: 'total_vehicles', label: 'Vehículos en la flota' },
  { key: 'available_vehicles', label: 'Vehículos disponibles' },
  { key: 'out_of_service_vehicles', label: 'Fuera de servicio' },
  { key: 'workshop_entries', label: 'Ingresos al taller' },
  { key: 'workshop_exits', label: 'Salidas del taller' },
  { key: 'active_drivers', label: 'Conductores activos' },
  { key: 'kilometers', label: 'Kilómetros recorridos', format: formatKm },
  { key: 'incidents', label: 'Incidentes registrados' },
  { key: 'utilization_percent', label: 'Utilización de la flota', format: (value) => `${value}%` },
]

export function WeeklyReportPage() {
  const { hasRole } = useAuth()
  const [weekEnding, setWeekEnding] = useState('')
  const [currentWeek, setCurrentWeek] = useState(false)
  const [base, setBase] = useState('')
  const [vehicleType, setVehicleType] = useState('')
  const report = useQuery({
    queryKey: ['weekly-report', weekEnding, currentWeek, base, vehicleType],
    queryFn: () => api<WeeklyReport>('/weekly-report', { params: { week_ending: currentWeek ? undefined : weekEnding, current_week: currentWeek, base, vehicle_type: vehicleType } }),
    enabled: false,
  })

  if (!hasRole('admin')) return <ErrorMessage error={new Error('Solo un administrador puede consultar este reporte')} />

  const data = report.data
  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm text-kumo-subtle">Generación bajo demanda</p>
        <PageTitle icon="hoy">Reporte semanal</PageTitle>
      </div>
      <Card title="Periodo y filtros">
        <div className="grid gap-4 md:grid-cols-3">
          <Input label="Domingo de la semana" type="date" disabled={currentWeek} value={weekEnding} onChange={(event) => setWeekEnding(event.target.value)} />
          <Select label="Sede" value={base} onChange={setBase} options={[{ value: '', label: 'Todas las sedes' }, { value: 'Cuenca', label: 'Cuenca' }, { value: 'Guayaquil', label: 'Guayaquil' }]} />
          <Select label="Tipo de vehículo" value={vehicleType} onChange={setVehicleType} options={[{ value: '', label: 'Todos los tipos' }, { value: 'heavy_truck', label: 'Camión pesado' }, { value: 'light_truck', label: 'Camión liviano' }, { value: 'van', label: 'Furgoneta' }, { value: 'pickup', label: 'Camioneta' }]} />
        </div>
        <div className="mt-4"><Checkbox label="Semana actual en curso (parcial)" checked={currentWeek} onChange={setCurrentWeek} /></div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="primary" loading={report.isFetching} onClick={() => void report.refetch()}>Generar reporte</Button>
          {data && <><Button variant="secondary" onClick={() => downloadExcel(data)}>Descargar Excel</Button><Button variant="secondary" onClick={() => printReport(data)}>Descargar PDF</Button></>}
        </div>
        <p className="mt-3 text-sm text-kumo-subtle">Si no eliges una fecha, se usa la última semana completa de lunes a domingo.</p>
      </Card>
      <ErrorMessage error={report.error} />
      {report.isFetching && <Loading />}
      {data && <ReportContent report={data} />}
    </div>
  )
}

function ReportContent({ report }: { report: WeeklyReport }) {
  return <>
    <Card title={`Resumen ejecutivo · ${formatDate(report.period.from)} al ${formatDate(report.period.to)}`}>
      <p className="mb-4 whitespace-pre-line text-lg leading-relaxed">{cleanNarrative(report.narrative)}</p>
      <p className="text-sm text-kumo-subtle">Narrativa: {report.narrative_source === 'ia' ? 'generada por IA' : 'resumen automático'}</p>
    </Card>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {metricLabels.map(({ key, label, format }) => <Card key={key} className="p-4"><p className="text-sm text-kumo-subtle">{label}</p><p className="mt-1 rb-figure">{format ? format(report.metrics[key]) : report.metrics[key]}</p><p className="mt-1 text-xs text-kumo-subtle">Semana anterior: {format ? format(report.previous[key]) : report.previous[key]}</p></Card>)}
    </div>
    <Card title="Notas de lectura"><ul className="list-disc space-y-1 pl-5 text-sm text-kumo-subtle">{report.notes.map((note) => <li key={note}>{note}</li>)}</ul></Card>
  </>
}

function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char)
}

function cleanNarrative(value: string): string {
  return value
    .replace(/\|/g, ' · ')
    .replace(/-{3,}/g, '')
    .replace(/#{1,6}\s*/g, '')
    .replace(/\*\*/g, '')
    .replace(/\s+(?=\d+\.\s)/g, '\n')
    .replace(/\s+(?=(Resultado general|Indicadores clave|Puntos de atención gerencial|Recomendación)\b)/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function downloadExcel(report: WeeklyReport) {
  const rows = metricLabels.map(({ key, label }) => `<tr><td>${escapeHtml(label)}</td><td>${report.metrics[key]}</td><td>${report.previous[key]}</td></tr>`).join('')
  const html = `<table><tr><th>Indicador</th><th>Semana ${escapeHtml(report.period.from)} a ${escapeHtml(report.period.to)}</th><th>Semana anterior</th></tr>${rows}</table>`
  const blob = new Blob([`\ufeff${html}`], { type: 'application/vnd.ms-excel;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `reporte-semanal-${report.period.to}.xls`
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  setTimeout(() => {
    URL.revokeObjectURL(link.href)
    link.remove()
  }, 1000)
}

function printReport(report: WeeklyReport) {
  const rows = metricLabels.map(({ key, label, format }) => `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(format ? format(report.metrics[key]) : report.metrics[key])}</td><td>${escapeHtml(format ? format(report.previous[key]) : report.previous[key])}</td></tr>`).join('')
  const narrative = escapeHtml(cleanNarrative(report.narrative)).replace(/\n/g, '<br>')
  const html = `<html><head><title>Reporte semanal</title><style>body{font:14px Arial;color:#222;margin:40px}h1{font-size:24px}table{border-collapse:collapse;width:100%;margin-top:20px}td,th{border:1px solid #ccc;padding:8px;text-align:left}th{background:#eee}.narrative{font-size:16px;line-height:1.5}</style></head><body><h1>Reporte semanal</h1><p>Semana del ${escapeHtml(formatDate(report.period.from))} al ${escapeHtml(formatDate(report.period.to))}</p><p class="narrative">${narrative}</p><table><tr><th>Indicador</th><th>Semana actual</th><th>Semana anterior</th></tr>${rows}</table><script>window.onload=()=>window.print()</script></body></html>`
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  setTimeout(() => {
    URL.revokeObjectURL(link.href)
    link.remove()
  }, 1000)
}
