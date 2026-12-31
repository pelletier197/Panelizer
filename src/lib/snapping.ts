import type { Panel } from '../types/panel'
import { axisField, panelBoxSize } from './geometry'
import { findBandingMaterial, type BandingMaterial } from './banding'
import { EDGE_DIRS } from './rounding'
import {
  JOINT_TOL,
  boundsFromCentre,
  contactRect,
  overlapsPerpendicular,
  panelBounds,
  type Bounds,
} from './bounds'

/** How close (mm) a panel must be to a snap target before it magnetically
 *  jumps to it while dragging. */
export const SNAP_THRESHOLD_MM = 15

/** Bounds tagged with the axis its thickness runs along (its smallest extent) —
 *  the only axis on which its centre line is a meaningful snap target. */
interface ThinBounds extends Bounds {
  thinAxis: 0 | 1 | 2
}

function withThinAxis(b: Bounds): ThinBounds {
  const ext = [0, 1, 2].map((i) => b.max[i] - b.min[i])
  const thinAxis = (ext.indexOf(Math.min(...ext)) as 0 | 1 | 2) ?? 0
  return { ...b, thinAxis }
}

/**
 * What kind of line on the target (neighbour) panel a drag snapped to, along a
 * single axis. Reported so the viewport can label the snap:
 *  - `butt`   — one of our faces lands on a neighbour face (whether the panels
 *               end up adjacent or overlapping — flush laps and butt joints are
 *               the same snap, not worth distinguishing and prone to flicker).
 *  - `middle` — our nearest face or centre lands on the neighbour's centre line;
 *               handy for roughing in a rabbet or dado.
 *  - `glue`   — our face lands on a banded neighbour's glue line: the
 *               band/face boundary, `band` inside the finished face —
 *               flush banding eats in by its full thickness, so a raw edge
 *               settling there clears the band's ring.
 */
export type SnapKind = 'butt' | 'middle' | 'glue'

/** The winning snap on one axis: the correction (mm) to add to the raw delta,
 *  plus every target line that same correction lands on. When a panel goes flush
 *  with a neighbour both faces satisfy the *same* correction, so both are
 *  reported (and highlighted) at once instead of the guide flicking between
 *  them. */
/** One highlighted target: the snapped plane, its kind, and the *contact
 *  rectangle* — the axis-aligned overlap (mm) of the two panels. On the snap
 *  axis the overlap is degenerate; the viewport draws the guide from the other
 *  two axes so it marks only where the faces actually meet, not the whole face. */
export interface SnapHitTarget {
  plane: number
  kind: SnapKind
  lo: [number, number, number]
  hi: [number, number, number]
}

export interface AxisSnap {
  correction: number
  hits: SnapHitTarget[]
}

/** Result of {@link snapGroupDelta}: a per-axis correction plus, for each axis,
 *  the winning snap (or null when nothing was within threshold). */
export interface GroupSnap {
  correction: [number, number, number]
  snaps: [AxisSnap | null, AxisSnap | null, AxisSnap | null]
}

/** A live snap marker for the viewport: an active snap plane and where to draw
 *  it. `at` is a point on the plane near the moving panel; `size` is the moving
 *  panel's box size (mm) so the marker can be drawn to match. */
export interface SnapHint {
  axis: 0 | 1 | 2
  kind: SnapKind
  at: [number, number, number]
  size: [number, number, number]
  /** Whether to draw the text label. When several faces snap at once only the
   *  first carries a label so the words don't stack. Defaults to shown. */
  label?: boolean
}

/**
 * The glue-line planes a banded neighbour offers along `axis`: the band/face
 * boundary — flush banding eats into the face by its full thickness, so the
 * boundary is `band` inside each finished face a banded edge stands on. Each
 * edge's outward direction (see `EDGE_DIRS`) decides which face it stands on;
 * only edges facing along `axis` offer a plane.
 */
function gluePlanes(panel: Panel, b: Bounds, bandingMaterials: BandingMaterial[], axis: 0 | 1 | 2): number[] {
  const band = findBandingMaterial(bandingMaterials, panel.banding)
  if (!band || !panel.banding) return []
  const r = band.thickness
  const uAxis = ([0, 1, 2] as const).find((a) => axisField(panel.normal, a) === 'length')!
  const vAxis = ([0, 1, 2] as const).find((a) => axisField(panel.normal, a) === 'width')!
  const planes: number[] = []
  panel.banding.edges.forEach((banded, i) => {
    if (!banded) return
    const [du, dv] = EDGE_DIRS[i]
    const out = [0, 0, 0]
    if (du !== 0) out[uAxis] = du
    if (dv !== 0) out[vAxis] = dv
    if (out[axis] === 1) planes.push(b.max[axis] - r)
    else if (out[axis] === -1) planes.push(b.min[axis] + r)
  })
  return planes
}

/**
 * Turn a snapped target into the viewport marker for it: the guide sits on the
 * snapped plane, and on the other two axes spans the contact rectangle — so it
 * marks only the patch where the faces actually meet, not the whole face.
 *
 * Shared by the move drag (which may report several coincident targets at once,
 * labelling only the first) and the resize drag (always a single target).
 */
export function snapHintFromTarget(axis: 0 | 1 | 2, target: SnapHitTarget, label = true): SnapHint {
  const at: [number, number, number] = [0, 0, 0]
  const size: [number, number, number] = [0, 0, 0]

  for (const k of [0, 1, 2] as const) {
    if (k === axis) {
      at[k] = target.plane
    } else {
      at[k] = (target.lo[k] + target.hi[k]) / 2
      size[k] = Math.max(0, target.hi[k] - target.lo[k])
    }
  }

  return { axis, kind: target.kind, at, size, label }
}

/**
 * Snap a whole group of panels as one rigid body. Each axis is considered
 * independently: across every group member we look for the single closest
 * snap relationship to a non-group neighbour and return the correction that
 * lands that one member on its target. Applied to the group's raw drag delta,
 * this lets *any* member's edge pull the whole formation — not just the
 * dragged one.
 *
 * Relationships considered per axis: centre↔centre, flush face alignment
 * (min↔min, max↔max), face-to-face contact (butt joints), and — for roughing
 * in rabbets/dados — either face landing on the neighbour's centre line.
 *
 * `members` carries each panel plus its *proposed* centre (raw delta already
 * applied). `bandingMaterials` is the design's banding list, so a banded
 * neighbour can offer its glue lines. Returns a per-axis correction to add on
 * top of the raw delta (0 on axes with no nearby target) plus the winning snap
 * on each axis for display.
 */
export function snapGroupDelta(
  members: { panel: Panel; position: [number, number, number] }[],
  others: Panel[],
  threshold: number,
  bandingMaterials: BandingMaterial[] = [],
): GroupSnap {
  const neighbours = others.map((p) => withThinAxis(panelBounds(p)))
  const correction: [number, number, number] = [0, 0, 0]
  const snaps: [AxisSnap | null, AxisSnap | null, AxisSnap | null] = [null, null, null]

  for (let axis = 0; axis < 3; axis++) {
    // Candidates depend on whether our box already overlaps the neighbour on
    // this axis:
    //  - Overlapping → we're sliding *over* it, so offer edge-alignment (our
    //    min→their min, our max→their max) and centre-to-centre. For equal-size
    //    panels these all share ONE correction, so a flush fit lights up both
    //    faces and the centre together, dead stable. No contact/butt snap here —
    //    yanking an overlapping panel back to "just touching" is never wanted,
    //    and it was the source of the flush flicker.
    //  - Outside → offer the butt (our near face onto their near face).
    // Middle stays available while overlapping, so co-centring parallel faces
    // works. Nearest correction wins; every target sharing it is highlighted.
    const cands: (SnapHitTarget & { corr: number })[] = []
    const gluePerNeighbour = neighbours.map((n, i) => gluePlanes(others[i], n, bandingMaterials, axis as 0 | 1 | 2))

    for (const m of members) {
      const mBounds = boundsFromCentre(m.position, panelBoxSize(m.panel))
      const centre = m.position[axis]
      const min = mBounds.min[axis]
      const max = mBounds.max[axis]
      for (const [ni, n] of neighbours.entries()) {
        // Only snap this axis if the two panels actually overlap on the *other*
        // two axes — i.e. their faces could really meet here. Without this a
        // panel passing a distant block in a different plane would snap to it in
        // empty space, drawing an intersection guide where nothing touches.
        if (!overlapsPerpendicular(mBounds, n, axis)) continue
        const nMin = n.min[axis]
        const nMax = n.max[axis]
        const nCentre = (nMin + nMax) / 2

        // The contact rectangle: where the two boxes overlap on every axis. The
        // guide is drawn from this (minus the snap axis) so it marks only the
        // patch where the faces meet, not the whole dragged face.
        const { lo, hi } = contactRect(mBounds, n)
        const at = (corr: number, plane: number, kind: SnapKind) => cands.push({ corr, plane, kind, lo, hi })

        if (min < nMax && max > nMin) {
          at(nMin - min, nMin, 'butt') // align low edges
          at(nMax - max, nMax, 'butt') // align high edges
        } else {
          at(nMax - min, nMax, 'butt') // our min butts their max
          at(nMin - max, nMin, 'butt') // our max butts their min
        }

        // A banded neighbour's glue lines — the band/face boundary, each
        // `band` inside a finished face its band stands on. Offered
        // whether or not we overlap: a raw edge slid in past the band settles
        // on the boundary instead of over the band's ring.
        for (const plane of gluePerNeighbour[ni]) {
          at(plane - min, plane, 'glue')
          at(plane - max, plane, 'glue')
        }

        // The neighbour's centre line, offered as a peer of its faces exactly
        // like `snapResizeFace` does — either of our faces may land on it, and
        // so may our centre (co-centring two parallel panels). Landing a *face*
        // there is the dado/rabbet reference: a shelf dropped onto the
        // mid-thickness of a side. Offered whether or not we already overlap,
        // since a dado is usually approached from outside.
        //
        // Only against a neighbour whose *thickness* runs along this axis (its
        // face is perpendicular to the drag): that centre is a real
        // mid-thickness reference. Skip panels that merely span the axis — the
        // centre of a shelf's width isn't something to snap to.
        if (axis === n.thinAxis) {
          at(nCentre - centre, nCentre, 'middle') // co-centre
          at(nCentre - min, nCentre, 'middle') // our low face onto their centre
          at(nCentre - max, nCentre, 'middle') // our high face onto their centre
        }
      }
    }

    const win = cands.reduce<(typeof cands)[number] | null>(
      (best, c) =>
        Math.abs(c.corr) < threshold && (!best || Math.abs(c.corr) < Math.abs(best.corr)) ? c : best,
      null,
    )
    if (!win) continue

    // Highlight every target either sharing the winning correction (flush shows
    // both faces + centre together) OR one the panel is already essentially on
    // (so a part nestled between two neighbours lights up BOTH butts). Dedupe by
    // plane AND contact rectangle, so several panels meeting the SAME plane (e.g.
    // a side butting the ends of two rails + the bottom) each light up — a
    // plane-only key would collapse them into one.
    const seen = new Set<string>()
    const hits: SnapHitTarget[] = []
    for (const c of cands) {
      if (Math.abs(c.corr) >= threshold) continue
      if (Math.abs(c.corr - win.corr) > 0.5 && Math.abs(c.corr) > JOINT_TOL) continue
      const r = (v: number) => Math.round(v)
      const key = `${r(c.plane)}|${c.lo.map(r).join(',')}|${c.hi.map(r).join(',')}`
      if (seen.has(key)) continue
      seen.add(key)
      hits.push({ plane: c.plane, kind: c.kind, lo: c.lo, hi: c.hi })
    }

    correction[axis] = win.corr
    snaps[axis] = { correction: win.corr, hits }
  }

  return { correction, snaps }
}

/** Result of {@link snapResizeFace}: the (possibly snapped) face delta plus the
 *  winning target for display (with its contact rectangle), or null when nothing
 *  was within threshold. */
export interface FaceSnap {
  delta: number
  snap: SnapHitTarget | null
}

/**
 * While resizing, magnetically snap the moving face onto a nearby neighbour
 * line on the same axis — either of a neighbour's faces (`butt`) or its centre
 * line (`middle`, for roughing a rabbet/dado onto a fixed reference).
 *
 * `rawDelta` is the pointer's raw face displacement (mm). We turn it into the
 * face's would-be world coordinate, look for the closest target within
 * `threshold`, and if one is close enough return the delta that lands the face
 * exactly on it (plus the target for the guide). Otherwise the raw delta passes
 * through untouched with no snap.
 */
export function snapResizeFace(
  panel: Panel,
  axis: number,
  faceSign: 1 | -1,
  rawDelta: number,
  others: Panel[],
  threshold: number,
): FaceSnap {
  const self = boundsFromCentre(panel.position, panelBoxSize(panel))
  const faceStart = faceSign === 1 ? self.max[axis] : self.min[axis]
  const faceNow = faceStart + rawDelta

  // Nearest target wins — a neighbour's two faces (`butt`) plus, for panels
  // whose thickness runs along this axis, their centre line (`middle`, a dado
  // reference). Faces and centre compete as peers so the centre snap actually
  // shows as the edge nears it (tiering hid it behind the ever-closer face).
  let best = threshold
  let winner: { delta: number; snap: SnapHitTarget } | null = null
  for (const other of others) {
    const b = withThinAxis(panelBounds(other))
    // Only snap to neighbours the resized face actually spans in-plane.
    if (!overlapsPerpendicular(self, b, axis)) continue
    // Contact rectangle: the panel-vs-neighbour overlap, so the guide marks only
    // where they meet. On the resize axis it's pinned to the snapped plane below.
    const { lo, hi } = contactRect(self, b)
    const targets: [number, SnapKind][] = [
      [b.min[axis], 'butt'],
      [b.max[axis], 'butt'],
    ]
    if (axis === b.thinAxis) targets.push([(b.min[axis] + b.max[axis]) / 2, 'middle'])
    for (const [plane, kind] of targets) {
      const distance = Math.abs(faceNow - plane)
      if (distance >= best) continue
      best = distance
      winner = { delta: plane - faceStart, snap: { plane, kind, lo, hi } }
    }
  }
  return winner ?? { delta: rawDelta, snap: null }
}
