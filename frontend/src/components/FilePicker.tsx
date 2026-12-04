import { useRef } from 'react'
import { ACCEPTED_FILES } from '../lib/attachments'
import { Button } from './ui'

/** Un botón que abre el selector de archivos y entrega el archivo elegido. */
export function FilePicker({
  onPick,
  children,
  loading = false,
  loadingText,
  size,
}: {
  onPick: (file: File) => void
  children: string
  loading?: boolean
  loadingText?: string
  size?: 'sm' | 'base'
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPTED_FILES}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          // Se limpia para que elegir otra vez el mismo archivo vuelva a avisar.
          event.target.value = ''
          if (file) onPick(file)
        }}
      />
      <Button type="button" size={size} loading={loading} disabled={loading} onClick={() => input.current?.click()}>
        {loading ? (loadingText ?? 'Subiendo…') : children}
      </Button>
    </>
  )
}
