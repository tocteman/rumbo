import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, upload } from '../api/client'
import type { Attachment, Page, WorkOrder, WorkOrderStatus } from '../api/types'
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

  // Sube el papel primero y abre «Nueva orden» con él al lado, para llenarla viéndolo.
  const fromFile = useMutation({
    mutationFn: (file: File) => upload<Attachment>('/attachments', file),
    onSuccess: (file) => navigate(`/ordenes/nueva?adjunto=${file.id}`),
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
              <FilePicker onPick={(file) => fromFile.mutate(file)} loading={fromFile.isPending}>
                Nueva orden desde un archivo
              </FilePicker>
              <LinkButton href="/ordenes/nueva" variant="primary">
                Nueva orden
              </LinkButton>
            </>
          )
        }
      />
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
      <ErrorMessage error={fromFile.error ?? orders.error} />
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
