import { describe, expect, it } from 'vitest'
import { ClampToEdgeWrapping, RepeatWrapping, Vector2, type DataTexture } from 'three'
import type { BandingMaterial } from '../../lib/banding'
import type { Material } from '../../lib/materials'
import { bandStripTexture, chipTexture, pliesTexture, panelSlotLooks, RAW_EDGE, type Look } from './finishLook'

/**
 * The edge strip textures are pure JS (drawn greyscale grids), so they test
 * headless: their wrapping, their repeat along the edge, and the shading
 * rows — the roundover's crown and glue lines, the plies' stripes.
 */

const grey = (texture: DataTexture, x: number, y: number) => {
  const image = texture.image as { data: Uint8Array; width: number; height: number }
  return image.data[(y * image.width + x) * 4]
}

const BAND: BandingMaterial = { id: 'b1', name: 'Cant ABS', color: '#c99f63', thickness: 2 }

describe('bandStripTexture', () => {
  it('carries the roundover shading: a bright crown, darker glue lines', () => {
    const texture = bandStripTexture(BAND)
    const h = texture.image.height
    expect(texture.wrapS).toBe(RepeatWrapping)
    expect(texture.wrapT).toBe(ClampToEdgeWrapping)
    // v = 0.5 is the crown; v ≈ 0 sits in the glue-line trace.
    expect(grey(texture, 0, Math.floor(h / 2))).toBeGreaterThan(grey(texture, 0, 0))
    expect(grey(texture, 0, 0)).toBeLessThan(160)
  })

  it('multiplies a decor pattern in, tiling it at the variant\'s metres', () => {
    const texture = bandStripTexture({ ...BAND, finish: 'wood', variant: 'h3043' })
    expect(texture.repeat.x).toBeCloseTo(1 / 2.8)
    expect(texture.repeat.y).toBe(1)
  })
})

describe('pliesTexture', () => {
  it('tiles the plies exactly across the thickness', () => {
    const texture = pliesTexture(18)
    expect(texture.image.height).toBe(128)
    const h = texture.image.height
    // 18 / 1.5 = 12 stripes: a glue line darkens each boundary, and the
    // veneers alternate — so dark rows sit at both ends and in between.
    const dark = (y: number) => grey(texture, 0, y) < 160
    expect(dark(0)).toBe(true)
    expect(dark(h - 1)).toBe(true)
    expect(dark(Math.floor(h / 2))).toBe(true)
  })
})

describe('chipTexture', () => {
  it('stacks flakes along the edge, at the board\'s own scale', () => {
    const texture = chipTexture()
    expect(texture.repeat.x).toBeCloseTo(20)
    const values = new Set<number>()
    for (let i = 0; i < 64; i++) values.add(grey(texture, i % 64, Math.floor(i / 64)))
    expect(values.size).toBeGreaterThan(10)
  })
})

describe('panelSlotLooks', () => {
  const panel = { thickness: 18, banding: undefined }
  const face = {
    roughnessMap: null, color: '#261916', map: null, normalMap: null,
    normalScale: new Vector2(1, 1), roughness: 0.5, metalness: 0,
  } as Look
  const material = (extra: Partial<Material>): Material =>
    ({ id: 'm1', name: 'PAL', color: '#261916', finish: 'wood', variant: 'h3043', ...extra })

  it('gives a textured raw edge the board\'s tan, not the dark face\'s', () => {
    const looks = panelSlotLooks(face, panel, material({ edgeLook: 'chip' }), [])
    expect(looks[1]?.color).toBe(RAW_EDGE)
    expect(looks[4]?.color).toBe(RAW_EDGE)
  })

  it('an edge colour tints over the raw tan', () => {
    const looks = panelSlotLooks(face, panel, material({ edgeLook: 'chip', edgeColor: '#d4a25c' }), [])
    expect(looks[2]?.color).toBe('#d4a25c')
  })

  it('the same look lets the edges reuse the face', () => {
    const looks = panelSlotLooks(face, panel, material({ edgeLook: 'same' }), [])
    expect(looks[1]).toBeNull()
  })
})