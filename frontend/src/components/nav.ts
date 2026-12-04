import type { Icon } from '@phosphor-icons/react'
import { matchPath } from 'react-router'
import type { NavCounts } from '../api/types'
import { iconOf } from '../rumbo/icons'

// La cifra junto a un ítem: neutra si solo cuenta, en rojo si pide atención.
export type NavBadge = { count: keyof NavCounts; alert: boolean }

export type NavItem = {
  to: string
  label: string
  icon: Icon
  end?: boolean
  badge?: NavBadge
  /** Solo administradores y jefes de flota. */
  managerOnly?: boolean
}

/** Secciones del menú lateral: el taller (lo que se decide y se repara) y la flota. */
export const navGroups: { label?: string; items: NavItem[] }[] = [
  {
    label: 'Taller',
    items: [
      { to: '/', label: 'Hoy', icon: iconOf('hoy'), end: true },
      {
        to: '/ordenes',
        label: 'Órdenes de trabajo',
        icon: iconOf('orden-de-trabajo'),
        badge: { count: 'open_orders', alert: false },
      },
      {
        to: '/incidentes',
        label: 'Incidentes',
        icon: iconOf('incidente'),
        badge: { count: 'pending_incidents', alert: true },
      },
      { to: '/mantenimiento', label: 'Mantenimiento', icon: iconOf('mantenimiento') },
      { to: '/reportes/semanal', label: 'Reporte semanal', icon: iconOf('reporte'), managerOnly: true },
    ],
  },
  {
    label: 'Flota',
    items: [
      { to: '/vehiculos', label: 'Vehículos', icon: iconOf('flota') },
      { to: '/en-vivo', label: 'En vivo', icon: iconOf('en-vivo'), badge: { count: 'live_trips', alert: false } },
      { to: '/viajes', label: 'Viajes', icon: iconOf('viajes') },
      { to: '/conductores', label: 'Conductores', icon: iconOf('conductores') },
    ],
  },
]

/** Solo para administradores; va aparte, al pie del menú. */
export const adminItem: NavItem = { to: '/usuarios', label: 'Usuarios', icon: iconOf('usuarios') }

export function isActive(item: NavItem, pathname: string) {
  return matchPath({ path: item.to, end: item.end ?? false }, pathname) !== null
}

/** La sección del menú a la que pertenece una ruta (la raíz de las migas de pan). */
export function sectionOf(pathname: string) {
  return [...navGroups.flatMap((group) => group.items), adminItem].find((item) => isActive(item, pathname))
}
