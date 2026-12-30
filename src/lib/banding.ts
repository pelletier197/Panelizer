import { newId } from './id'
import type { Banding, Panel } from '../types/panel'
import { isFinish, isHexColor, variantOf, type Finish } from './finishes'
import { MATERIAL_COLORS } from './materials'
import { SAME_PART, SAME_SQUARE_PART } from './rounding'

/**
 * Edge banding: a thin decorative strip (ABS, PVC, iron-on foil, veneer)
 * glued over a panel's raw edge.
 *
 * The panel's stored sizes are the FINISHED ones — the band is part of them.
 * The machine mills the perimeter by the band's milling (the factory's
 * chip-free glue area, 0.5 mm by default — an industry-standard pass on
 * professional binders), glues the band in the recess and trims flush, so the
 * cut is `finished + milling − band` per banded edge. A band thinner than
 * the milling leaves a leftover that stays on the edge instead: while it
 * fits inside the shop's 0.2 mm tolerance the cut takes nothing back
 * (shop-tested on cut drawers — a 0.4 tape against the 0.5 pass cuts at the
 * finished size, on its round increments); a leftover past the tolerance is
 * added back in full. A band glued by hand carries milling 0 and loses its
 * full thickness.
 *
 * Edges follow the face's corner numbering (see `lib/rounding.ts`): edge *i*
 * runs from corner *i* to corner *i+1* (mod 4). Edges 0 and 2 run along the
 * panel's LENGTH — they shave the WIDTH dimension — and edges 1 and 3 run
 * along the width, shaving the length.
 */

/** A banding material: the shop's lamination name, its colour, and its
 *  thickness. Banding arrives from the supplier either printed with a wood
 *  grain (the decor name lives in `finish` + `variant`, like a material's) or
 *  as a single colour (no finish). */
export interface BandingMaterial {
  id: string
  name: string
  /** `#rrggbb`. With a finish, it tints the pattern like a stain. */
  color: string
  /** Band thickness (mm) — the one field a material doesn't carry. */
  thickness: number
  /** The chip-free glue-area pass (mm) for THIS band: what the router leaves
   *  standing around the perimeter when the panel is milled to its finished
   *  size. A band thinner than this leaves a leftover that stays on the edge
   *  while it fits inside {@link BANDING_TOLERANCE}; a bigger leftover is
   *  added back to the cut. A factory band carries the supplier's pass
   *  (0.5 mm); a band glued by hand inherits none of it — set 0 and the cut
   *  loses the band's full thickness. Absent means {@link DEFAULT_BANDING_MILLING}. */
  milling?: number
  /** Absent means a flat colour, as materials had before finishes. */
  finish?: Finish
  /** The pattern within the finish (`oak`, `willow`…); absent means its first. */
  variant?: string
}

/** The default chip-free glue-area pass (mm) for a band that doesn't carry
 *  one of its own: what the router leaves standing around the perimeter when
 *  it mills the panel to its finished size. A band thinner than this leaves
 *  a leftover judged against {@link BANDING_TOLERANCE}. */
export const DEFAULT_BANDING_MILLING = 0.5

/** The shop's tolerance: a band's leftover inside it stays on the edge
 *  instead of being compensated — under it the cut keeps its round 0.5 mm
 *  increments either way, past it the cut takes the difference back. */
export const BANDING_TOLERANCE = 0.2

/**
 * A banding material read from a file or link, made safe to use: like
 * `sanitizeMaterial`, plus the thickness check that makes it a banding
 * material at all. Returns null when there is no material to speak of.
 */
export function sanitizeBandingMaterial(value: unknown, index: number): BandingMaterial | null {
  if (!value || typeof value !== 'object') return null
  const m = value as Record<string, unknown>
  if (typeof m.id !== 'string' || !m.id) return null
  if (typeof m.thickness !== 'number' || !Number.isFinite(m.thickness) || m.thickness <= 0) return null
  const band: BandingMaterial = {
    id: m.id,
    name: typeof m.name === 'string' ? m.name : 'Banding',
    color: isHexColor(m.color) ? m.color : MATERIAL_COLORS[index % MATERIAL_COLORS.length],
    thickness: m.thickness,
  }
  if (isFinish(m.finish) && m.finish !== 'paint') {
    band.finish = m.finish
    const variant = variantOf(m.finish, typeof m.variant === 'string' ? m.variant : undefined)
    if (variant) band.variant = variant.id
  }
  if (typeof m.milling === 'number' && Number.isFinite(m.milling) && m.milling >= 0) {
    band.milling = m.milling
  }
  return band
}

/** A fresh banding material: the same cycling colour as materials, 2 mm thick
 *  — the plan's worked example, and the thickness the shop's solid ABS comes
 *  in. Name and thickness are edited on the row it lands on. */
export function createBandingMaterial(existingCount: number): BandingMaterial {
  return {
    id: newId(),
    name: 'New banding',
    color: MATERIAL_COLORS[existingCount % MATERIAL_COLORS.length],
    thickness: 2,
    milling: DEFAULT_BANDING_MILLING,
  }
}

/** The banding material a panel's `banding` points at, or null when it carries
 *  no banding (or the list doesn't know its material). */
export function findBandingMaterial(
  bandingMaterials: BandingMaterial[],
  banding: Banding | undefined,
): BandingMaterial | null {
  if (!banding) return null
  return bandingMaterials.find((m) => m.id === banding.materialId) ?? null
}

/**
 * The CUT ORDER's size: what the raw board is sawn to, so the band stands
 * proud of it and trims flush to the finished size. Every banded edge
 * takes `band − milling` off the dimension it runs along — negative when the
 * band sits in the recess, adding the difference back. A thin band's
 * leftover (`milling − band`) stays on the edge while it fits inside the
 * shop's 0.2 mm tolerance and nothing is compensated; past it the cut takes
 * the whole difference back. A hand-glued band carries milling 0 and loses
 * its full thickness.
 */
export function cutSize(
  panel: Pick<Panel, 'length' | 'width' | 'banding'>,
  band: BandingMaterial | null | undefined,
): { length: number; width: number } {
  if (!band || !panel.banding) return { length: panel.length, width: panel.width }
  const shave = band.thickness - (band.milling ?? DEFAULT_BANDING_MILLING)
  // A thin band's leftover within the tolerance stays on the edge.
  if (shave <= 0 && shave >= -BANDING_TOLERANCE) return { length: panel.length, width: panel.width }
  const [e0, e1, e2, e3] = panel.banding.edges
  // Every banded edge takes its shave off the dimension it runs along — and a
  // dimension has two edges on it: 0/2 run along the length and shave the
  // width (one at each end), 1/3 the other way.
  const alongWidth = (e0 ? shave : 0) + (e2 ? shave : 0)
  const alongLength = (e1 ? shave : 0) + (e3 ? shave : 0)
  return {
    length: panel.length - alongLength,
    width: panel.width - alongWidth,
  }
}

/**
 * How much band a panel needs, in mm: the perimeter of the CUT outline, since
 * the bander runs on the cut panel — a banded edge arrives `shave` short of
 * its finished length, and the band is trimmed flush to the finished edge
 * after gluing. (50×100 with 2 mm all round: cut 47×97 → 288 mm of band, not
 * the finished 300.) Zero for a panel without banding.
 */
export function bandingMeters(
  panel: Pick<Panel, 'length' | 'width' | 'banding'>,
  band: BandingMaterial | null | undefined,
): number {
  if (!band || !panel.banding) return 0
  const cut = cutSize(panel, band)
  return 2 * (cut.length + cut.width)
}

/**
 * Total banding length in metres over a set of rows: Σ quantity × metres per
 * part. Generic over the row shape so both `PartRow`s and anything else that
 * carries a per-part metre count works.
 */
export function totalBandingMeters<T extends { quantity: number; banding?: { metres: number } }>(
  rows: T[],
): number {
  return rows.reduce((sum, r) => sum + r.quantity * (r.banding?.metres ?? 0), 0)
}

/**
 * Edge flags as they read in the row's frame: when the face is transposed
 * (width drawn as length), corners swap 1 ↔ 3, which reverses the edge order
 * — edge *e* between corners *e*, *e+1* becomes the edge between their
 * swapped corners (0 ↔ 3, 1 ↔ 2).
 */
export function transposeEdges(edges: [boolean, boolean, boolean, boolean]): [boolean, boolean, boolean, boolean] {
  const [e0, e1, e2, e3] = edges
  return [e3, e2, e1, e0]
}

/**
 * A key that is equal for any two arrangements of the same physical banding
 * pattern, for grouping the parts list: the smallest of the flags' equivalent
 * orders under the corner rearrangements a board can be handled by — the same
 * canonicalisation `cornerKey` does for radii (see `SAME_PART` /
 * `SAME_SQUARE_PART`). `edges` must already be in the frame the part is
 * compared in. Empty when nothing is banded.
 */
export function edgesKey(edges: [boolean, boolean, boolean, boolean] | undefined, square: boolean): string {
  if (!edges || !edges.some(Boolean)) return ''
  const orders = square ? SAME_SQUARE_PART : SAME_PART
  return orders
    .map((order) => {
      // Slot *i* of the new frame holds old slot `order[i]`, so new edge *e*
      // (between new corners e, e+1) reads old corners order[e], order[e+1] —
      // which edge of the old frame is that pair?
      let out = ''
      for (let e = 0; e < 4; e++) {
        // New edge *e* spans new corners e, e+1, which hold old corners
        // order[e], order[e+1] — the old edge is the one spanning that pair.
        const a = order[e]
        const b = order[(e + 1) % 4]
        const from = [0, 1, 2, 3].find(
          (f) => (f === a && (f + 1) % 4 === b) || (f === b && (f + 1) % 4 === a),
        )!
        out += edges[from] ? '1' : '0'
      }
      return out
    })
    .sort()[0]
}