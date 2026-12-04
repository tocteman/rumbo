import { createContext, useContext } from 'react'
import type { Role, User } from '../api/types'

export type AuthState = {
  user: User | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
  /** true si el usuario tiene alguno de los roles. */
  hasRole: (...roles: Role[]) => boolean
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth debe usarse dentro de <AuthProvider>')
  return auth
}

/** Administradores y jefes de flota: los que gestionan vehículos y planes. */
export function useCanManageFleet(): boolean {
  return useAuth().hasRole('admin', 'fleet_manager')
}

/** Solo la gerencia (admin): el valor de mercado de la flota. */
export function useIsAdmin(): boolean {
  return useAuth().hasRole('admin')
}
