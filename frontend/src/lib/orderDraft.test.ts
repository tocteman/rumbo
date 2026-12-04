import { describe, expect, it } from 'vitest'
import { readOrderDraft } from './orderDraft'

const read = (query: string) => readOrderDraft(new URLSearchParams(query))

describe('readOrderDraft', () => {
  it('sin nada en la URL, todo vacío y prioridad media', () => {
    expect(read('')).toEqual({
      vehicleId: '',
      planId: '',
      description: '',
      priority: 'medium',
      labor: '',
      parts: '',
      attachmentId: '',
    })
  })

  it('lee cada campo', () => {
    expect(
      read('vehiculo=12&plan=3&descripcion=Cambio%20de%20pastillas&prioridad=high&mano_de_obra=45.50&repuestos=82.5&adjunto=7'),
    ).toEqual({
      vehicleId: '12',
      planId: '3',
      description: 'Cambio de pastillas',
      priority: 'high',
      labor: '45.50',
      parts: '82.5',
      attachmentId: '7',
    })
  })

  it('acepta la coma decimal en los montos', () => {
    expect(read('mano_de_obra=45,50').labor).toBe('45.50')
  })

  it('ignora los valores que no sirven', () => {
    expect(read('vehiculo=abc&plan=-1&prioridad=urgente&mano_de_obra=10.555&repuestos=1e3&adjunto=0')).toMatchObject({
      vehicleId: '',
      planId: '',
      priority: 'medium',
      labor: '',
      parts: '',
      attachmentId: '',
    })
  })

  it('recorta la descripción a 500 caracteres', () => {
    expect(read(`descripcion=${'a'.repeat(600)}`).description).toHaveLength(500)
  })
})
