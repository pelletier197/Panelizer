import {
  BufferAttribute,
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  Vector2,
  type BufferGeometry,
  type Color,
  type Texture,
} from 'three'
import type { Panel } from '../../types/panel'
import { MM_TO_M, axisField } from '../../lib/geometry'
import { finishInfo, variantOf } from '../../lib/finishes'
import { findBandingMaterial, type BandingMaterial } from '../../lib/banding'
import type { EdgeLook, Material } from '../../lib/materials'
import { EDGE_DIRS } from '../../lib/rounding'
import { drawPattern } from '../../lib/patterns'
import { photoOf, stainFactor } from './photos'

/** A raw edge's own colour. The chip and ply strips are luminance maps, and
 *  the board's core is tan whatever the face wears — a dark-faced PAL's edge
 *  is not the face's dark. An edge colour tints over this (see
 *  `panelSlotLooks`); the picker's first Edge colour cell shows it. */
export const RAW_EDGE = '#a8845a'

/**
 * How a material is drawn on a panel: its colour, the finish's texture and
 * relief, and how it catches the light.
 */
export interface Look {
  /** Where the surface is glossier or duller; with it, `roughness` scales it. */
  roughnessMap: Texture | null
  /** The paint colour; over a photo, the stain's factor on it. */
  color: string | Color
  map: Texture | null
  normalMap: Texture | null
  normalScale: Vector2
  roughness: number
  metalness: number
}

/** One drawn texture per pattern, shared by every panel that uses it; drawn
 *  the first time it's needed, and shown until the photo arrives. */
const textures = new Map<string, DataTexture | null>()

function textureFor(material: Material): DataTexture | null {
  const key = `${material.finish}:${material.variant}`
  if (textures.has(key)) return textures.get(key)!
  const tile = drawPattern(material.finish, material.variant)
  let texture: DataTexture | null = null
  if (tile) {
    const rgba = new Uint8Array(tile.size * tile.size * 4)
    tile.grey.forEach((g, i) => rgba.set([g, g, g, 255], i * 4))
    texture = new DataTexture(rgba, tile.size, tile.size, RGBAFormat)
    texture.colorSpace = SRGBColorSpace
    texture.wrapS = texture.wrapT = RepeatWrapping
    // Texture coordinates are in metres (see `applyPanelUVs`): one repeat per
    // tile's worth of surface.
    texture.repeat.set(1 / tile.metres, 1 / tile.metres)
    texture.magFilter = LinearFilter
    texture.minFilter = LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.anisotropy = 8
    texture.needsUpdate = true
  }
  textures.set(key, texture)
  return texture
}

/** Edge strip textures — one per (finish, variant) for a banding's stripe,
 *  one per thickness for plywood's plies, one for chipboard's speckle —
 *  drawn once each and shared by every panel that needs them. */
const strips = new Map<string, DataTexture>()

/** Stripes across the thickness at this nominal ply thickness (mm); the
 *  count rounds and the stripes tile exactly (18 mm → 12 of 1.5). */
const PLY_MM = 1.5

/** The glue-line trace: the share of the thickness, at each end, where the
 *  band meets the face. */
const GLUE_FRACTION = 0.045

/**
 * A roundover's shading across a band's thickness, v ∈ [0, 1]: the profile's
 * radius is half the band's own thickness, so the same normalised curve
 * serves every thickness — darker toward each glue line, a highlight along
 * the stripe's crown, and a thin darker trace where the band meets the face.
 */
function bandShade(v: number): number {
  const round = 0.72 + 0.28 * Math.sin(Math.PI * v)
  return Math.min(v, 1 - v) < GLUE_FRACTION ? round * 0.6 : round
}

/** A greyscale strip texture: `grey(x, y)` per texel, u repeating every
 *  `metres`, v clamped to one span (the thickness). */
function stripTexture(
  w: number,
  h: number,
  grey: (x: number, y: number) => number,
  metres: number,
): DataTexture {
  const rgba = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = Math.round(255 * Math.min(1, Math.max(0, grey(x, y))))
      rgba.set([g, g, g, 255], (y * w + x) * 4)
    }
  }
  const texture = new DataTexture(rgba, w, h, RGBAFormat)
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = RepeatWrapping
  texture.wrapT = ClampToEdgeWrapping
  // v spans the thickness in [0, 1] (see `applyPanelUVs`); u keeps the
  // pattern's real-world scale along the edge.
  texture.repeat.set(1 / metres, 1)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 8
  texture.needsUpdate = true
  return texture
}

/**
 * A banded edge's stripe: the banding's decor pattern along the edge,
 * multiplied by the roundover shading and the glue line across the thickness.
 * A band without a finish is a flat colour carrying only the shading.
 */
export function bandStripTexture(band: BandingMaterial): DataTexture {
  const key = `band:${band.finish ?? 'paint'}:${band.variant ?? ''}`
  const cached = strips.get(key)
  if (cached) return cached
  const tile = drawPattern(band.finish, band.variant)
  const h = 64
  const texture = stripTexture(
    tile?.size ?? 32,
    h,
    (x, y) => {
      const pattern = tile ? tile.grey[(y % tile.size) * tile.size + x] / 255 : 1
      return pattern * bandShade((y + 0.5) / h)
    },
    tile?.metres ?? 0.8,
  )
  strips.set(key, texture)
  return texture
}

/** Plywood's raw edge: plies and glue lines across the thickness. */
export function pliesTexture(thicknessMm: number): DataTexture {
  const key = `plies:${thicknessMm}`
  const cached = strips.get(key)
  if (cached) return cached
  const count = Math.max(1, Math.round(thicknessMm / PLY_MM))
  const h = 128
  const texture = stripTexture(
    4,
    h,
    (_x, y) => {
      const s = ((y + 0.5) / h) * count
      const local = s - Math.floor(s)
      // Veneers alternate light and dark; a glue line darkens each boundary.
      const base = Math.floor(s) % 2 === 0 ? 1 : 0.86
      return Math.min(local, 1 - local) < 0.07 ? base * 0.5 : base
    },
    1,
  )
  strips.set(key, texture)
  return texture
}

/** Faced chipboard's raw edge: the pressed wood's own slivers. Real PAL
 *  shows horizontal flakes — a few millimetres long, one to three thick —
 *  stacked with dark glue gaps between them, no linearity. The strip covers
 *  5 cm along the edge and the panel's whole thickness across it (see
 *  `applyPanelUVs`), so at 18 mm that's roughly 5 px per mm. */
export function chipTexture(): DataTexture {
  const cached = strips.get('chip')
  if (cached) return cached
  const W = 128
  const H = 96
  const hash = (x: number, y: number) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295
  }
  let seed = 7
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  // Each pixel: the flake it belongs to (−1 the glue gap) and the flake's
  // tone. Flakes run along the edge, stacked through the thickness — their
  // edges jagged a pixel here and there, so no two read as the same brick.
  const flake = new Int32Array(W * H).fill(-1)
  const tone = new Float32Array(W * H)
  let n = 0
  for (let y = 0; y < H; ) {
    const bandH = 3 + Math.floor(rand() * 6) // ≈ 1–2 mm thick
    let x = -Math.floor(rand() * 24)
    while (x < W) {
      const len = 10 + Math.floor(rand() * 30) // ≈ 4–16 mm long
      const v = 0.45 + rand() * 0.55
      for (let xx = Math.max(0, x); xx < Math.min(W, x + len); xx++) {
        // Jagged top and bottom: each column drops or keeps a pixel.
        const top = y + (hash(xx * 3 + n, n) < 0.3 ? 1 : 0)
        const bottom = y + bandH - (hash(xx * 5 + n, n + 1) < 0.3 ? 1 : 0)
        for (let yy = top; yy < bottom && yy < H; yy++) {
          if (yy < 0) continue
          flake[yy * W + xx] = n
          tone[yy * W + xx] = v
        }
      }
      n++
      x += len + 1 + (rand() < 0.3 ? 1 : 0) // the glue gap
    }
    y += bandH + 1
  }
  const texture = stripTexture(
    W,
    H,
    (x, y) => {
      const i = y * W + x
      const f = flake[i]
      if (f < 0) return 0.3 + 0.08 * hash(x, y) // the glue gap
      // A flake's own grain running along it, darkened where it meets
      // another flake or a gap.
      const edge =
        (x > 0 && flake[i - 1] !== f) ||
        (x < W - 1 && flake[i + 1] !== f) ||
        (y > 0 && flake[i - W] !== f) ||
        (y < H - 1 && flake[i + W] !== f)
      return tone[i] * (edge ? 0.78 : 0.88 + 0.24 * hash(x >> 1, y))
    },
    0.05,
  )
  strips.set('chip', texture)
  return texture
}

/**
 * The looks a panel's mesh takes, one per material slot in the order
 * panelGeometry's groups use: the face, one per edge, one per band. A
 * banded edge's raw part wears the material's raw-edge look like an
 * unbanded one; a band wears the banding's own colour with its decor and
 * roundover shading. A null slot reuses the face's look — an unbanded
 * edge's band slot simply never renders.
 */
export function panelSlotLooks(
  face: Look,
  panel: Pick<Panel, 'thickness' | 'banding'>,
  material: Material,
  bandingMaterials: BandingMaterial[],
  realistic = false,
): (Look | null)[] {
  const band = findBandingMaterial(bandingMaterials, panel.banding)
  const bandEdges = panel.banding?.edges
  const raw = (): Look | null => {
    if (material.edgeLook === 'plies') return { ...face, map: pliesTexture(panel.thickness), color: material.edgeColor ?? RAW_EDGE }
    if (material.edgeLook === 'chip') return { ...face, map: chipTexture(), color: material.edgeColor ?? RAW_EDGE }
    return null
  }
  const bands = [0, 1, 2, 3].map((e) =>
    band && bandEdges?.[e] ? { ...lookOf(band, realistic), map: bandStripTexture(band), color: band.color } : null,
  )
  return [face, raw(), raw(), raw(), raw(), ...bands]
}

/**
 * The look of a material: the finish's photo tinted by its stain once the
 * photo has loaded, the drawn pattern tinted by its colour until then, or the
 * flat colour for paint. Components using it re-render when a photo arrives
 * (`usePhotos`).
 *
 * Without an environment to reflect, metal renders nearly black, so the
 * editing view (`realistic` off) keeps it only a little metallic; the
 * presentation view has one and shows it fully.
 */
export function lookOf(material: Material, realistic = false): Look {
  const info = finishInfo(material.finish)
  const variant = variantOf(material.finish, material.variant)
  // The presentation view asks for the sharp set, showing the everyday one
  // until it arrives.
  const photo = variant ? ((realistic ? photoOf(variant, 'present') : null) ?? photoOf(variant)) : null
  const relief = variant?.photo.relief ?? 0
  // A gloss map varies the roughness around the finish's own: scaled so its
  // average lands there.
  const glossAverage = variant?.photo.gloss
  const gloss = photo?.gloss && glossAverage ? photo.gloss : null
  return {
    color: photo && variant ? stainFactor(material.color, variant) : material.color,
    map: photo?.color ?? textureFor(material),
    normalMap: photo?.normal ?? null,
    normalScale: new Vector2(relief, relief),
    roughnessMap: gloss,
    roughness: gloss && glossAverage ? Math.min(4, info.roughness / glossAverage) : info.roughness,
    metalness: realistic ? info.metalness : Math.min(info.metalness, 0.35),
  }
}

/** A small, stable offset (m) per panel, so boards cut from the same pattern
 *  don't all show the identical stretch of it. */
function offsetFor(id: string): [number, number] {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  return [((h >>> 0) % 1000) / 1000, ((h >>> 10) % 1000) / 1000]
}

/**
 * Give a panel's geometry texture coordinates in metres, so a pattern keeps
 * its real-world scale on any size of part. On each face, the first
 * coordinate runs along the part's grain (its length unless the grain is set
 * to its width) and the second across it; on the ends, where the grain runs
 * into the face, along the other face edge, then the thickness.
 *
 * An edge whose side face carries its own texture — a banded edge's stripe,
 * or the material's plies / chip look — is mapped differently instead: u
 * along the edge's own axis (the stripe's grain follows the edge), v
 * normalised to [0, 1] across the thickness, so the shading lands once, top
 * to bottom, whatever the panel's thickness. A banded edge's stripe also
 * lies on the face as a ring of the band's width around the outline (flush
 * banding eats into the face); those vertices map v across the ring's width
 * instead, so the decor and the glue lines land once over the strip.
 */
export interface PanelUVs {
  /** Per-vertex class (0 a face, 1..4 an edge, 5..8 a banded edge's band —
   *  edge *e*'s band is 5+*e*), from the geometry's grouping (see
   *  panelGeometry's `groupByEdge`). */
  classes: Uint8Array
  /** Which edges carry banding, and the material's raw-edge look — from the
   *  caller that knows the design (see panelGeometry's `PanelEdgeInfo`). */
  bandEdges?: readonly boolean[]
  edgeLook?: EdgeLook
  /** The band's thickness (mm): the width of its ring on the face, and what
   *  the ring's v spans. */
  bandThickness?: number
}

export function applyPanelUVs(
  geometry: BufferGeometry,
  panel: Pick<Panel, 'id' | 'normal' | 'grain' | 'length' | 'width' | 'thickness'>,
  uvs?: PanelUVs,
): void {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const along = ([0, 1, 2] as const).find((a) => axisField(panel.normal, a) === (panel.grain === 'width' ? 'width' : 'length'))!
  const across = ([0, 1, 2] as const).find((a) => a !== along && axisField(panel.normal, a) !== 'thickness')!
  const thick = ([0, 1, 2] as const).find((a) => axisField(panel.normal, a) === 'thickness')!
  const lengthAxis = ([0, 1, 2] as const).find((a) => axisField(panel.normal, a) === 'length')!
  const widthAxis = ([0, 1, 2] as const).find((a) => axisField(panel.normal, a) === 'width')!
  const [ou, ov] = offsetFor(panel.id)
  const thickM = panel.thickness * MM_TO_M

  // An edge's side face is strip-mapped when it carries its own texture.
  const strip = (e: number) =>
    uvs !== undefined && (uvs.bandEdges?.[e] === true || uvs.edgeLook === 'plies' || uvs.edgeLook === 'chip')

  const uv = new Float32Array(position.count * 2)
  for (let i = 0; i < position.count; i++) {
    const cls = uvs?.classes[i] ?? 0
    const edge = (cls >= 5 ? cls - 5 : cls - 1)
    if (edge >= 0 && strip(edge)) {
      // u along the edge's own axis — the one it runs along, not the one it
      // faces — so the stripe's grain follows the edge.
      const [du, dv] = EDGE_DIRS[edge]
      const run = du !== 0 ? widthAxis : lengthAxis
      uv[i * 2] = position.getComponent(i, run) + ou
      const n = [Math.abs(normal.getX(i)), Math.abs(normal.getY(i)), Math.abs(normal.getZ(i))]
      if (cls >= 5 && n.indexOf(Math.max(...n)) === thick && uvs?.bandThickness) {
        // The band's ring on the face: v across the band's width, from its
        // inner line out to the outline.
        const ax = du !== 0 ? lengthAxis : widthAxis
        const half = ((du !== 0 ? panel.length : panel.width) / 2) * MM_TO_M
        const bandM = uvs.bandThickness * MM_TO_M
        const p = position.getComponent(i, ax) * (du !== 0 ? du : dv)
        uv[i * 2 + 1] = Math.min(1, Math.max(0, (p - (half - bandM)) / bandM))
      } else {
        // The wall: v across the thickness in [0, 1].
        uv[i * 2 + 1] = position.getComponent(i, thick) / thickM + 0.5
      }
      continue
    }
    const n = [Math.abs(normal.getX(i)), Math.abs(normal.getY(i)), Math.abs(normal.getZ(i))]
    const facing = n.indexOf(Math.max(...n))
    // Axes of the face this vertex belongs to: the grain wherever it lies in
    // the face, else the other face edge; then whatever's left.
    const [a, b] = facing === thick ? [along, across] : facing === across ? [along, thick] : [across, thick]
    const coord = (axis: number) => position.getComponent(i, axis)
    uv[i * 2] = coord(a) + ou
    uv[i * 2 + 1] = coord(b) + ov
  }
  geometry.setAttribute('uv', new BufferAttribute(uv, 2))
}
