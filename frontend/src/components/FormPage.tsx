import { ArrowLeftIcon } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { PageHeader } from './PageHeader'
import { Link, Muted } from './ui'

/**
 * Pantalla de un formulario (nuevo, editar): una columna centrada, sin tarjeta, con un enlace para
 * volver a donde se estaba. `description` solo para un dato que el formulario no muestre por sí solo.
 */
export function FormPage({
  back,
  title,
  description,
  aside,
  children,
}: {
  back: { href: string; label: string }
  title: string
  description?: string
  /** Algo para ver al lado del formulario mientras se llena (debajo, en el teléfono). */
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <div className={aside ? 'mx-auto max-w-5xl' : 'mx-auto max-w-2xl'}>
      <Link href={back.href} className="mb-3 inline-flex items-center gap-1.5 text-sm">
        <ArrowLeftIcon size={14} />
        {back.label}
      </Link>
      <PageHeader title={title} />
      {description && (
        <p className="-mt-4 mb-6">
          <Muted>{description}</Muted>
        </p>
      )}
      {aside ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div>{children}</div>
          <aside>{aside}</aside>
        </div>
      ) : (
        children
      )}
    </div>
  )
}
