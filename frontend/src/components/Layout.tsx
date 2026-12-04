import { Sidebar, cn, useSidebar } from '@cloudflare/kumo'
import { ListIcon, SignOutIcon } from '@phosphor-icons/react'
import { useEffect } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { useAuth } from '../auth/context'
import { roleLabels } from '../lib/labels'
import { useNavCounts } from '../lib/queries'
import { BreadcrumbsProvider, TopbarBreadcrumbs } from './Breadcrumbs'
import { adminItem, isActive, navGroups, type NavItem } from './nav'
import { Button } from './ui'

export function Layout() {
  const { user, logout, hasRole } = useAuth()
  const navigate = useNavigate()

  async function handleLogout() {
    await logout()
    navigate('/login')
  }

  return (
    <BreadcrumbsProvider>
      <Sidebar.Provider collapsible="icon">
        {/* En el teléfono Kumo dibuja el menú como un panel fijo que entra y sale: el sticky
            va solo desde md (su corte, 768 px), o el panel oculto ocupa su ancho en la página. */}
        <Sidebar className="h-svh md:sticky md:top-0">
          <CloseOnNavigate />
          <Sidebar.Header>
            <img src="/favicon.svg" alt="" className="size-7 shrink-0" />
            <div className="min-w-0 group-data-[state=collapsed]/sidebar:hidden">
              <p className="font-semibold text-kumo-strong">Rumbo</p>
              <p className="truncate text-xs text-kumo-subtle">Transportes Rumbo Austral</p>
            </div>
          </Sidebar.Header>
          <Sidebar.Content>
            {navGroups.map((group, i) => (
              <Sidebar.Group key={group.label ?? i}>
                {group.label && <Sidebar.GroupLabel>{group.label}</Sidebar.GroupLabel>}
                <NavMenu items={group.items.filter((item) => !item.managerOnly || hasRole('admin', 'fleet_manager'))} />
              </Sidebar.Group>
            ))}
            {hasRole('admin') && (
              <>
                <Sidebar.Separator />
                <Sidebar.Group>
                  <NavMenu items={[adminItem]} />
                </Sidebar.Group>
              </>
            )}
          </Sidebar.Content>
          <Sidebar.Footer>
            {user && (
              <div className="min-w-0 flex-1 leading-tight group-data-[state=collapsed]/sidebar:hidden">
                <p className="truncate text-sm text-kumo-strong">{user.name}</p>
                <p className="text-xs text-kumo-subtle">{roleLabels[user.role]}</p>
              </div>
            )}
            <Button
              variant="ghost"
              size="sm"
              shape="square"
              icon={SignOutIcon}
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
              onClick={handleLogout}
            />
          </Sidebar.Footer>
          {/* Como en el panel de Cloudflare, el botón de contraer va al pie del menú y deja la barra
              superior para las migas de pan. */}
          <Sidebar.Footer>
            <SidebarToggle />
          </Sidebar.Footer>
        </Sidebar>
        <div className="min-w-0 flex-1">
          {/* Misma altura y borde que la cabecera del menú lateral (Sidebar.Header): las dos líneas coinciden. */}
          <header className="flex h-[58px] items-center gap-2 border-b border-kumo-line bg-kumo-base px-4 md:px-6">
            <MobileMenuButton />
            <TopbarBreadcrumbs />
          </header>
          {/* Hasta 1280 px y centrado: en pantallas anchas las tablas no se estiran hasta perder la fila. */}
          <main className="p-4 md:p-6">
            <div className="mx-auto max-w-7xl">
              <Outlet />
            </div>
          </main>
        </div>
      </Sidebar.Provider>
    </BreadcrumbsProvider>
  )
}

function NavMenu({ items }: { items: NavItem[] }) {
  const { pathname } = useLocation()
  const counts = useNavCounts()
  return (
    <Sidebar.Menu>
      {items.map((item) => {
        const count = item.badge && counts ? counts[item.badge.count] : 0
        return (
          <Sidebar.MenuButton
            key={item.to}
            href={item.to}
            icon={item.icon}
            tooltip={item.label}
            active={isActive(item, pathname)}
          >
            {item.label}
            {count > 0 && (
              <span
                className={cn(
                  'ml-auto rounded-full px-1.5 text-xs leading-5 font-medium group-data-[state=collapsed]/sidebar:hidden',
                  item.badge?.alert ? 'bg-kumo-danger-tint text-kumo-danger' : 'bg-kumo-fill text-kumo-subtle',
                )}
              >
                {count}
              </span>
            )}
          </Sidebar.MenuButton>
        )
      })}
    </Sidebar.Menu>
  )
}

function SidebarToggle() {
  const { open } = useSidebar()
  return <Sidebar.Trigger aria-label={open ? 'Contraer menú' : 'Expandir menú'} />
}

/** En el teléfono el menú está oculto: este botón, en la barra superior, lo abre. */
function MobileMenuButton() {
  const { isMobile, setOpenMobile } = useSidebar()
  if (!isMobile) return null
  return (
    <Button
      variant="ghost"
      size="sm"
      shape="square"
      icon={ListIcon}
      aria-label="Abrir menú"
      onClick={() => setOpenMobile(true)}
    />
  )
}

/** En el teléfono, elegir una sección cierra el menú: si no, tapa la pantalla a la que se fue. */
function CloseOnNavigate() {
  const { pathname } = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  useEffect(() => {
    if (isMobile) setOpenMobile(false)
  }, [pathname, isMobile, setOpenMobile])
  return null
}
