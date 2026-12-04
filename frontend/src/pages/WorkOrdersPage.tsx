import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, upload } from '../api/client'
import type { Attachment, OcrExtraction, OcrExtractionSummary, Page, WorkOrder, WorkOrderStatus } from '../api/types'
import { useAuth, useCanManageFleet } from '../auth/context'
import { FilePicker } from '../components/FilePicker'
import { PageHeader } from '../components/PageHeader'
import { PAGE_SIZE, Pagination } from '../components/Pagination'
import { WorkOrderTable } from '../components/WorkOrderTable'
import { WORK_ORDER_SORTS, apiSort } from '../lib/sort'
import { ErrorMessage, LinkButton, Select } from '../components/ui'
import { toOptions, workOrderStatusLabels } from '../lib/labels'

const statusOptions = [{ value: '', label: 'Todos los estados' }, ...toOptions(workOrderStatusLabels)]

export function WorkOrdersPage() {
  const { hasRole } = useAuth()
  const canManage = useCanManageFleet()
  const [status, setStatus] = useState<WorkOrderStatus | ''>('')
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState('')
  const navigate = useNavigate()

  // Sube el papel y lo manda a leer. La orden todavía no existe: primero se revisa.
  const scan = useMutation({
    mutationFn: async (file: File) => {
      const attachment = await upload<Attachment>('/attachments', file)
      return api<OcrExtraction>(`/ocr/attachments/${attachment.id}/analyze`, { method: 'POST' })
    },
    onSuccess: (extraction) => navigate(`/ordenes/revisar/${extraction.id}`),
  })
  const pending = useQuery({
    queryKey: ['ocr', 'pending'],
    queryFn: () => api<{ items: OcrExtractionSummary[] }>('/ocr/extractions', { params: { status: 'pending' } }),
    enabled: canManage,
  })

  const orders = useQuery({
    queryKey: ['work-orders', 'list', status, sort, page],
    queryFn: () =>
      api<Page<WorkOrder>>('/work-orders', {
        params: { status, ...apiSort(sort, WORK_ORDER_SORTS), page, page_size: PAGE_SIZE },
      }),
    placeholderData: keepPreviousData,
  })

  return (
    <div>
      <PageHeader
        icon="orden-de-trabajo"
        title={hasRole('mechanic') ? 'Mis órdenes de trabajo' : 'Órdenes de trabajo'}
        actions={
          canManage && (
            <>
              <FilePicker
                onPick={(file) => scan.mutate(file)}
                loading={scan.isPending}
                loadingText="Leyendo el documento…"
              >
                Escanear orden
              </FilePicker>
              <LinkButton href="/ordenes/nueva" variant="primary">
                Nueva orden
              </LinkButton>
            </>
          )
        }
      />
      {pending.data && pending.data.items.length > 0 && (
        <div className="mb-4 rounded-lg border border-kumo-line p-3">
          <p className="mb-2 text-sm font-medium">Revisiones pendientes</p>
          <ul className="divide-y divide-kumo-hairline">
            {pending.data.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="truncate">{item.filename}</span>
                <LinkButton href={`/ordenes/revisar/${item.id}`} size="sm">
                  Revisar
                </LinkButton>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mb-4">
        <Select
          aria-label="Estado"
          className="w-48"
          value={status}
          onChange={(value) => {
            setStatus(value as WorkOrderStatus | '')
            setPage(1)
          }}
          options={statusOptions}
        />
      </div>
      <ErrorMessage error={scan.error ?? pending.error ?? orders.error} />
      <WorkOrderTable
        orders={orders.data?.items}
        sort={sort}
        onSort={(value) => {
          setSort(value)
          setPage(1)
        }}
      />
      <Pagination data={orders.data} onChange={setPage} />
    </div>
  )
}
