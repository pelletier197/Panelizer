import { describe, expect, it } from 'vitest'
import { bandingCodes, materialCodes } from './materialCodes'
import type { Material } from './materials'
import type { BandingMaterial } from './banding'

const mat = (id: string, finish?: Material['finish']): Material => ({
  id,
  name: id,
  color: '#000',
  ...(finish && { finish }),
})
const band = (id: string): BandingMaterial => ({ id, name: id, color: '#000', thickness: 2 })

describe('materialCodes', () => {
  it('numbers each finish series independently, paint by default', () => {
    const codes = materialCodes([mat('a', 'wood'), mat('b'), mat('c', 'wood'), mat('d', 'stone'), mat('e', 'metal')])
    expect([...codes.entries()]).toEqual([
      ['a', 'W1'],
      ['b', 'P1'],
      ['c', 'W2'],
      ['d', 'S1'],
      ['e', 'M1'],
    ])
  })

  it('renumbers on removal, but each id keeps its own material', () => {
    // W1 deleted: the old W2 is now W1 — and a panel naming it still names
    // the same material, code and all.
    const codes = materialCodes([mat('b', 'wood'), mat('c', 'wood')])
    expect(codes.get('c')).toBe('W2')
    const after = materialCodes([mat('c', 'wood')])
    expect(after.get('c')).toBe('W1')
  })
})

describe('bandingCodes', () => {
  it('is one B series in list order', () => {
    const codes = bandingCodes([band('x'), band('y')])
    expect([...codes.entries()]).toEqual([
      ['x', 'B1'],
      ['y', 'B2'],
    ])
  })
})
