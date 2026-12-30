import { describe, expect, it } from 'vitest'
import {
  bandingMeters,
  cutSize,
  edgesKey,
  findBandingMaterial,
  sanitizeBandingMaterial,
  totalBandingMeters,
  transposeEdges,
  type BandingMaterial,
} from './banding'
import type { Banding, Panel } from '../types/panel'

/**
 * Edge banding: the cut-size reduction with the factory's milling, the metres
 * a panel needs, and the dihedral-canonical edge key the parts list groups by.
 */

const BAND: BandingMaterial = { id: 'abs2', name: 'Cant ABS 2 mm', color: '#c99f63', thickness: 2 }
const TAPE: BandingMaterial = { id: 'foil04', name: 'Iron-on foil 0.4 mm', color: '#c99f63', thickness: 0.4 }

let seq = 0
const panel = (banding?: Banding, over: Partial<Panel> = {}): Panel => ({
  id: `p${seq++}`,
  name: 'Part',
  normal: 'z',
  length: 100,
  width: 50,
  thickness: 18,
  position: [0, 0, 0],
  materialId: 'plywood',
  grain: 'length',
  ...(banding && { banding }),
  ...over,
})

const all = (materialId = 'abs2'): Banding => ({ materialId, edges: [true, true, true, true] })

describe('cutSize', () => {
  it('shaves each banded edge by band − milling', () => {
    // The shop's worked example: 50×100 finished, 2 mm all round → 47×97.
    const p = panel(all(), { length: 50, width: 100 })
    expect(cutSize(p, BAND)).toEqual({ length: 47, width: 97 })
  })

  it('leaves a band no thicker than the milling uncompensated', () => {
    const p = panel(all('foil04'), { length: 50, width: 100 })
    expect(cutSize(p, TAPE)).toEqual({ length: 50, width: 100 })
  })

  it('adds a thin band\'s leftover back once it passes the tolerance', () => {
    // A 1 mm milling on a 0.4 tape leaves 0.6 on the edge — past the shop's
    // 0.2, so the cut takes it back, or the panel comes out 0.6 short.
    const p = panel(all('foil04'), { length: 50, width: 100 })
    expect(cutSize(p, { ...TAPE, milling: 1 })).toEqual({ length: 51.2, width: 101.2 })
  })

  it('keeps a leftover inside the tolerance uncompensated', () => {
    const p = panel(all('foil04'), { length: 50, width: 100 })
    expect(cutSize(p, { ...TAPE, milling: 0.6 })).toEqual({ length: 50, width: 100 })
    const past = cutSize(p, { ...TAPE, milling: 0.61 })
    expect(past.length).toBeCloseTo(50.42, 6)
    expect(past.width).toBeCloseTo(100.42, 6)
  })

  it('is continuous at band = its own milling', () => {
    const p = panel(all())
    expect(cutSize(p, { ...BAND, milling: 2 })).toEqual({ length: 100, width: 50 })
    // Just above it, each of the two edges on a dimension takes its shave.
    expect(cutSize(p, { ...BAND, milling: 1.999 })).toEqual({ length: 100 - 0.002, width: 50 - 0.002 })
  })

  it('loses the full thickness of a hand-glued band', () => {
    // A hand-glued band inherits none of the factory's chip-free pass: its
    // milling is 0, so the cut loses the band's whole width on every banded
    // edge — a 0.4 tape on a 99.5 face cuts 99.2 × 98.7.
    const p = panel(all('foil04'), { length: 100, width: 99.5 })
    expect(cutSize(p, { ...TAPE, milling: 0 })).toEqual({ length: 99.2, width: 98.7 })
  })

  it('shaves only the dimensions its banded edges run along', () => {
    // Edges 0/2 run along the length and shave the width — one at each end,
    // so both banded together take 1.5 mm each off it.
    const across = panel({ materialId: 'abs2', edges: [true, false, true, false] })
    expect(cutSize(across, BAND)).toEqual({ length: 100, width: 47 })
    // Edges 1/3 run along the width and shave the length.
    const along = panel({ materialId: 'abs2', edges: [false, true, false, true] })
    expect(cutSize(along, BAND)).toEqual({ length: 97, width: 50 })
  })

  it('is the finished size when there is no banding to speak of', () => {
    expect(cutSize(panel(), BAND)).toEqual({ length: 100, width: 50 })
    expect(cutSize(panel(all()), null)).toEqual({ length: 100, width: 50 })
  })
})

describe('bandingMeters', () => {
  it('is the cut perimeter, not the finished one', () => {
    // 50×100 with 2 mm all round: cut 47×97 → 288 mm of band, not 300.
    const p = panel(all(), { length: 50, width: 100 })
    expect(bandingMeters(p, BAND)).toBe(288)
  })

  it('is zero without banding', () => {
    expect(bandingMeters(panel(), BAND)).toBe(0)
    expect(bandingMeters(panel(all()), null)).toBe(0)
  })
})

describe('totalBandingMeters', () => {
  it('sums quantity × metres per part', () => {
    const rows = [
      { quantity: 2, banding: { metres: 0.288 } },
      { quantity: 1 },
      { quantity: 3, banding: { metres: 1 } },
    ]
    expect(totalBandingMeters(rows)).toBeCloseTo(3.576, 10)
  })
})

describe('findBandingMaterial', () => {
  it('resolves the panel material id, and null when there is none', () => {
    expect(findBandingMaterial([BAND, TAPE], all())).toBe(BAND)
    expect(findBandingMaterial([BAND], { materialId: 'ghost', edges: all().edges })).toBeNull()
    expect(findBandingMaterial([BAND], undefined)).toBeNull()
  })
})

describe('edgesKey', () => {
  const flags = (e0: boolean, e1: boolean, e2: boolean, e3: boolean): [boolean, boolean, boolean, boolean] => [
    e0,
    e1,
    e2,
    e3,
  ]

  it('is empty when nothing is banded', () => {
    expect(edgesKey(undefined, false)).toBe('')
    expect(edgesKey(flags(false, false, false, false), false)).toBe('')
  })

  it('groups a pattern turned end for end with itself', () => {
    // Edge 0 banded; turned end for end, the banded edge reads as edge 2.
    expect(edgesKey(flags(true, false, false, false), false)).toBe(
      edgesKey(flags(false, false, true, false), false),
    )
  })

  it('groups the diagonal flips a board can be handled by', () => {
    // Flipped along its width, edges 1 and 3 trade places.
    expect(edgesKey(flags(true, true, false, false), false)).toBe(edgesKey(flags(true, false, false, true), false))
  })

  it('keeps an adjacent pair apart from an opposite pair', () => {
    expect(edgesKey(flags(true, true, false, false), false)).not.toBe(edgesKey(flags(true, false, true, false), false))
  })

  it('a square face also matches itself turned a quarter', () => {
    // The quarter turn lands the pattern on another adjacent pair, which the
    // canonical orders already meet — square or not, the flags agree.
    const turned = edgesKey(flags(true, true, false, false), true)
    const quarter = edgesKey(flags(false, true, true, false), true)
    expect(turned).toBe(quarter)
  })
})

describe('transposeEdges', () => {
  it('reverses the order, like the corner transposition', () => {
    expect(transposeEdges([true, false, false, false])).toEqual([false, false, false, true])
    expect(transposeEdges([false, true, false, false])).toEqual([false, false, true, false])
    expect(transposeEdges([true, true, false, false])).toEqual([false, false, true, true])
  })
})

describe('sanitizeBandingMaterial', () => {
  it('keeps a usable one', () => {
    expect(sanitizeBandingMaterial({ id: 'b', name: 'Band', color: '#123456', thickness: 2 }, 0)).toEqual({
      id: 'b',
      name: 'Band',
      color: '#123456',
      thickness: 2,
    })
  })

  it('drops one without a usable thickness — the cut sizes need it', () => {
    expect(sanitizeBandingMaterial({ id: 'b', color: '#123456' }, 0)).toBeNull()
    expect(sanitizeBandingMaterial({ id: 'b', color: '#123456', thickness: 0 }, 0)).toBeNull()
    expect(sanitizeBandingMaterial({ id: 'b', color: '#123456', thickness: -2 }, 0)).toBeNull()
    expect(sanitizeBandingMaterial({ color: '#123456', thickness: 2 }, 0)).toBeNull()
  })

  it('back-fills the name and cycles the colour', () => {
    const band = sanitizeBandingMaterial({ id: 'b', thickness: 2 }, 1)
    expect(band!.name).toBe('Banding')
    expect(band!.color).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('keeps a known finish and variant, drops paint and unknowns', () => {
    expect(
      sanitizeBandingMaterial({ id: 'b', thickness: 2, finish: 'wood', variant: 'nope' }, 0)!.finish,
    ).toBe('wood')
    expect(sanitizeBandingMaterial({ id: 'b', thickness: 2, finish: 'paint' }, 0)!.finish).toBeUndefined()
    expect(sanitizeBandingMaterial({ id: 'b', thickness: 2, finish: 'plastic' }, 0)!.finish).toBeUndefined()
  })
})