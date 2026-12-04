import type { Priority } from '../api/types'

/** Lo que «Nueva orden» puede traer ya lleno. Cada campo vacío es ''. */
export type OrderDraft = {
  vehicleId: string
  planId: string
  description: string
  priority: Priority
  labor: string
  parts: string
  attachmentId: string
}

const PRIORITIES: readonly Priority[] = ['low', 'medium', 'high']
const ID = /^[1-9]\d{0,9}$/
const MONEY = /^\d{1,9}(\.\d{1,2})?$/

/**
 * Los valores iniciales de «Nueva orden», desde la URL:
 * `?vehiculo=12&descripcion=Cambio%20de%20pastillas&mano_de_obra=45.50&adjunto=7`.
 * Un valor que no sirve se ignora y el campo queda vacío: la página nunca se rompe
 * por un enlace mal armado. Que el vehículo o el plan existan lo revisa la página.
 */
export function readOrderDraft(params: URLSearchParams): OrderDraft {
  const id = (key: string) => {
    const value = params.get(key)?.trim() ?? ''
    return ID.test(value) ? value : ''
  }
  const money = (key: string) => {
    const value = (params.get(key) ?? '').trim().replace(',', '.')
    return MONEY.test(value) ? value : ''
  }
  const priority = params.get('prioridad') as Priority | null
  return {
    vehicleId: id('vehiculo'),
    planId: id('plan'),
    description: (params.get('descripcion') ?? '').trim().slice(0, 500),
    priority: priority && PRIORITIES.includes(priority) ? priority : 'medium',
    labor: money('mano_de_obra'),
    parts: money('repuestos'),
    attachmentId: id('adjunto'),
  }
}
