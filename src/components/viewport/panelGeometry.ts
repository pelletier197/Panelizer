import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Matrix4,
  Shape,
  Vector2,
  Vector3,
} from 'three'
import type { Panel } from '../../types/panel'
import type { Bounds } from '../../lib/bounds'
import { MM_TO_M, axisField, panelBoxSize, toMetres } from '../../lib/geometry'
import { cornerRadii, hasRounding, roundedOutline, EDGE_DIRS } from '../../lib/rounding'
import type { EdgeLook } from '../../lib/materials'
import { applyPanelUVs } from './finishLook'

type ShapeFields = Pick<Panel, 'length' | 'width' | 'thickness' | 'normal' | 'corners'>

/** Straight pieces per rounded corner — smooth at any zoom a cabinet sees. */
const ARC_SEGMENTS = 10

const axisOf = (normal: Panel['normal'], field: 'length' | 'width' | 'thickness'): 0 | 1 | 2 =>
  ([0, 1, 2] as const).find((a) => axisField(normal, a) === field)!

/**
 * The mesh geometry for a panel with rounded corners, centred on the origin
 * like the plain box it replaces: the face outline (see `roundedOutline`)
 * extruded to the panel's thickness, then turned so the outline's u / v run
 * along the panel's length / width axes and the extrusion along its normal.
 * Returns null for a square-cornered panel, which keeps the cheaper box.
 */
export function roundedPanelGeometry(panel: ShapeFields): BufferGeometry | null {
  if (!hasRounding(panel)) return null

  const outline = roundedOutline(panel.length, panel.width, cornerRadii(panel), ARC_SEGMENTS)
  const shape = new Shape(outline.map(([u, v]) => new Vector2(u * MM_TO_M, v * MM_TO_M)))
  const depth = panel.thickness * MM_TO_M
  const geometry = new ExtrudeGeometry(shape, { depth, bevelEnabled: false })
  geometry.translate(0, 0, -depth / 2)

  // The extrusion is built in (u, v, w); map those onto world axes. A basis
  // that came out left-handed would turn the mesh inside out, so flip the
  // extrusion direction in that case — the box is centred, so it's the same
  // volume either way.
  const unit = (axis: 0 | 1 | 2) => new Vector3().setComponent(axis, 1)
  const u = unit(axisOf(panel.normal, 'length'))
  const v = unit(axisOf(panel.normal, 'width'))
  const w = unit(axisOf(panel.normal, 'thickness'))
  if (u.clone().cross(v).dot(w) < 0) w.negate()
  geometry.applyMatrix4(new Matrix4().makeBasis(u, v, w))
  return geometry
}

type Point = [number, number]

/** Below this (mm) two coordinates are the same line. */
const EPS = 1e-4

/** The part of a convex polygon inside the rectangle [u0, u1] × [v0, v1]
 *  (Sutherland–Hodgman), still counter-clockwise. */
function clipToRect(polygon: Point[], u0: number, u1: number, v0: number, v1: number): Point[] {
  const edges: [0 | 1, number, 1 | -1][] = [
    [0, u0, 1],
    [0, u1, -1],
    [1, v0, 1],
    [1, v1, -1],
  ]
  let out = polygon
  for (const [axis, at, keep] of edges) {
    const input = out
    out = []
    const inside = (p: Point) => (p[axis] - at) * keep >= -EPS
    input.forEach((p, i) => {
      const q = input[(i + 1) % input.length]
      if (inside(p)) out.push(p)
      if (inside(p) !== inside(q)) {
        const t = (at - p[axis]) / (q[axis] - p[axis])
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])
      }
    })
    if (out.length < 3) return []
  }
  return out
}

/**
 * The mesh geometry for a panel with cuts taken out of it, centred on the
 * origin like the plain box. `solid` is the wood that's left, as boxes in mm
 * from the panel's centre (see `localSolid`). `edgeClasses`, when given,
 * receives one class per emitted triangle (0 a face, 1..4 a panel edge —
 * see `edgeClassifier`): a side wall on the outline is one of the panel's
 * edges, one between two filled columns is a joint's raw wall, and counts
 * as a face.
 *
 * The panel is diced along every face of those boxes: slabs through its
 * thickness, and columns across its face, each column trimmed to the face
 * outline so rounded corners stay rounded. Only the faces of a cell that look
 * onto air are kept, so the inside of the wood has no faces — and since every
 * face is one whole cell side, neighbouring faces meet edge to edge, which
 * keeps the drawn edges to the real ones.
 */
export function cutPanelGeometry(panel: ShapeFields, local: Bounds[], edgeClasses?: number[]): BufferGeometry {
  const u = axisOf(panel.normal, 'length')
  const v = axisOf(panel.normal, 'width')
  const w = axisOf(panel.normal, 'thickness')
  const classify = edgeClassifier(panel)

  const lines = ([0, 1, 2] as const).map((k) => {
    const sorted = local.flatMap((b) => [b.min[k], b.max[k]]).sort((a, b) => a - b)
    return sorted.filter((x, i) => i === 0 || x - sorted[i - 1] > EPS)
  })
  const count = lines.map((l) => l.length - 1)
  const at = (cell: number[], k: number) => (lines[k][cell[k]] + lines[k][cell[k] + 1]) / 2
  const filled = (cell: number[]) =>
    cell.every((c, k) => c >= 0 && c < count[k]) &&
    local.some((b) => [0, 1, 2].every((k) => at(cell, k) > b.min[k] && at(cell, k) < b.max[k]))

  // The face outline, and each column's share of it.
  const outline: Point[] = hasRounding(panel)
    ? roundedOutline(panel.length, panel.width, cornerRadii(panel), ARC_SEGMENTS)
    : [
        [-panel.length / 2, -panel.width / 2],
        [panel.length / 2, -panel.width / 2],
        [panel.length / 2, panel.width / 2],
        [-panel.length / 2, panel.width / 2],
      ]
  // Which side walls are pieces of the outline itself — the panel's edges —
  // and which are a joint's raw wall between two filled columns. A wall
  // counts as outline when its ends and its middle all sit on an outline
  // segment (a chord across a corner dips inside between its ends).
  const segments = outline.map((p, i) => [p, outline[(i + 1) % outline.length]] as const)
  const distToSegment = (pt: Point, a: Point, b: Point) => {
    const abx = b[0] - a[0]
    const aby = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * abx + (pt[1] - a[1]) * aby) / (abx * abx + aby * aby)))
    return Math.hypot(pt[0] - (a[0] + abx * t), pt[1] - (a[1] + aby * t))
  }
  const onOutline = (pt: Point) => segments.some(([a, b]) => distToSegment(pt, a, b) < EPS)
  const wallOnOutline = (p: Point, q: Point) =>
    onOutline(p) && onOutline(q) && onOutline([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2])
  const columns = new Map<string, Point[]>()
  const column = (iu: number, iv: number) => {
    const key = `${iu},${iv}`
    if (!columns.has(key)) {
      columns.set(key, clipToRect(outline, lines[u][iu], lines[u][iu + 1], lines[v][iv], lines[v][iv + 1]))
    }
    return columns.get(key)!
  }

  const positions: number[] = []
  const normals: number[] = []
  const world = (pu: number, pv: number, pw: number) => {
    const p = [0, 0, 0]
    p[u] = pu
    p[v] = pv
    p[w] = pw
    return p
  }
  // One flat triangle, wound to face `normal`.
  const triangle = (a: number[], b: number[], c: number[], normal: number[]) => {
    const ab = [0, 1, 2].map((k) => b[k] - a[k])
    const ac = [0, 1, 2].map((k) => c[k] - a[k])
    const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]]
    const facing = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2]
    for (const p of facing >= 0 ? [a, b, c] : [a, c, b]) {
      positions.push(p[0] * MM_TO_M, p[1] * MM_TO_M, p[2] * MM_TO_M)
      normals.push(normal[0], normal[1], normal[2])
    }
  }

  const cell = [0, 0, 0]
  for (cell[u] = 0; cell[u] < count[u]; cell[u]++) {
    for (cell[v] = 0; cell[v] < count[v]; cell[v]++) {
      const polygon = column(cell[u], cell[v])
      if (polygon.length < 3) continue
      for (cell[w] = 0; cell[w] < count[w]; cell[w]++) {
        if (!filled(cell)) continue
        const w0 = lines[w][cell[w]]
        const w1 = lines[w][cell[w] + 1]

        // Top and bottom, where the slab next door is air.
        for (const [step, level] of [
          [1, w1],
          [-1, w0],
        ]) {
          const next = [...cell]
          next[w] += step
          if (filled(next)) continue
          const normal = world(0, 0, step)
          for (let i = 1; i < polygon.length - 1; i++) {
            triangle(
              world(...polygon[0], level),
              world(...polygon[i], level),
              world(...polygon[i + 1], level),
              normal,
            )
            edgeClasses?.push(0)
          }
        }

        // Sides: an edge on the column's own boundary only shows if the
        // column next door is air; an edge of the outline always shows.
        polygon.forEach((p, i) => {
          const q = polygon[(i + 1) % polygon.length]
          const du = q[0] - p[0]
          const dv = q[1] - p[1]
          const length = Math.hypot(du, dv)
          if (length < EPS) return
          const next = [...cell]
          if (Math.abs(du) < EPS && Math.abs(p[0] - lines[u][cell[u]]) < EPS) next[u]--
          else if (Math.abs(du) < EPS && Math.abs(p[0] - lines[u][cell[u] + 1]) < EPS) next[u]++
          else if (Math.abs(dv) < EPS && Math.abs(p[1] - lines[v][cell[v]]) < EPS) next[v]--
          else if (Math.abs(dv) < EPS && Math.abs(p[1] - lines[v][cell[v] + 1]) < EPS) next[v]++
          if (next.some((c, k) => c !== cell[k]) && filled(next) && column(next[u], next[v]).length >= 3) return
          // Counter-clockwise, so the outside is to the right of the edge.
          const normal = world(dv / length, -du / length, 0)
          const [a, b, c, d] = [world(...p, w0), world(...q, w0), world(...q, w1), world(...p, w1)]
          triangle(a, b, c, normal)
          triangle(a, c, d, normal)
          const cls = wallOnOutline(p, q) ? classify(normal) : 0
          edgeClasses?.push(cls, cls)
        })
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  return geometry
}

/**
 * Classifies a world normal into the panel's faces: 0 when it looks along
 * the thickness (a cap — or a joint's raw wall, when the caller knows
 * better), 1..4 for the panel edge it faces, per `EDGE_DIRS`.
 */
function edgeClassifier(panel: ShapeFields): (n: number[]) => number {
  const u = axisOf(panel.normal, 'length')
  const v = axisOf(panel.normal, 'width')
  const w = axisOf(panel.normal, 'thickness')
  const dirs = EDGE_DIRS.map(([du, dv]) => {
    const d = [0, 0, 0]
    if (du !== 0) d[u] = du
    if (dv !== 0) d[v] = dv
    return d
  })
  return (n) => {
    if (Math.abs(n[w]) > 0.999) return 0
    let best = -2
    let bestEdge = 1
    for (let e = 0; e < 4; e++) {
      const score = n[u] * dirs[e][u] + n[v] * dirs[e][v]
      if (score > best) {
        best = score
        bestEdge = e + 1
      }
    }
    return bestEdge
  }
}

/** Every triangle's class, read off the first vertex's normal — the box and
 *  the extrusion carry flat per-vertex normals, so every vertex of a face
 *  agrees. */
function classifyEdges(geometry: BufferGeometry, panel: ShapeFields): number[] {
  const classify = edgeClassifier(panel)
  const normal = geometry.getAttribute('normal')
  const index = geometry.getIndex()
  const count = (index ? index.count : normal.count) / 3
  const classes: number[] = []
  for (let t = 0; t < count; t++) {
    const i = index ? index.getX(t * 3) : t * 3
    classes.push(classify([normal.getX(i), normal.getY(i), normal.getZ(i)]))
  }
  return classes
}

/**
 * Regroups a geometry's triangles into material groups — 0 the faces,
 * 1..4 the panel's edges, 5..8 a banded edge's band (edge *e*'s band takes
 * 5+*e*), replacing BoxGeometry's six groups and the extrusion's two
 * wholesale: the mesh takes a material array, the face look plus one per
 * edge and one per band.
 *
 * Banding is flush-trimmed: the stored size is the finished size, and the
 * band eats into the face. A banded edge therefore wears the band in two
 * places — its whole wall (the edge, flush over the thickness), and a ring
 * of `bandThickness` on both faces around the outline, so the face shows
 * the material's own finish inset from the edge by the band's width. The
 * ring is cut out of the face's triangles by clipping them against each
 * banded edge's inner line; the inner remainder stays the face. The same
 * planes wrap the corners: a raw edge's wall, where a banded edge runs into
 * it, gives its last `bandThickness` to the band, so the band caps the
 * corner instead of stopping at it.
 * Returns the class of every vertex, for the UV pass.
 */
/** One flat triangle by position, with the face normal its vertices share. */
interface FlatTri {
  p: Vector3[]
  n: Vector3
}

/** One banded edge's ring line on the face: the band takes the face's strip
 *  beyond this plane — outward along `dir`, `off` metres from the centre. */
interface RingPlane {
  e: number
  dir: Vector3
  off: number
}

function groupByEdge(
  geometry: BufferGeometry,
  classes: number[],
  banded?: readonly boolean[],
  rings: RingPlane[] = [],
): Uint8Array {
  const index = geometry.getIndex()
  const position = geometry.getAttribute('position')
  const normalAttr = geometry.getAttribute('normal')
  const triCount = (index ? index.count : position.count) / 3
  const at = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k)
  const vert = (vi: number) => new Vector3().fromBufferAttribute(position, vi)
  const nor = (vi: number) => new Vector3().fromBufferAttribute(normalAttr, vi)

  /** A polygon's part on one side of a plane — Sutherland–Hodgman keeping
   *  `keep` 1 (beyond it, the ring's) or −1 (inside it, the face's). */
  const clipSide = (pts: Vector3[], dir: Vector3, off: number, keep: 1 | -1): Vector3[] => {
    const d = pts.map((p) => p.dot(dir) - off)
    const out: Vector3[] = []
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length
      const dp = d[i] * keep
      const dq = d[j] * keep
      if (dp >= -1e-9) out.push(pts[i])
      if (dp > 1e-9 !== dq > 1e-9) out.push(pts[i].clone().lerp(pts[j], d[i] / (d[i] - d[j])))
    }
    return out
  }

  const flat: FlatTri[][] = Array.from({ length: 9 }, () => [])
  /** Fan a convex polygon into triangles, dropping the zero-area slivers a
   *  clip can leave behind. */
  const fan = (bucket: number, pts: Vector3[], n: Vector3) => {
    for (let i = 1; i + 1 < pts.length; i++) {
      const ab = pts[i].clone().sub(pts[0])
      const ac = pts[i + 1].clone().sub(pts[0])
      if (ab.cross(ac).length() < 1e-12) continue
      flat[bucket].push({ p: [pts[0], pts[i], pts[i + 1]], n })
    }
  }

  for (let t = 0; t < triCount; t++) {
    const cls = classes[t]
    const tri = [at(t, 0), at(t, 1), at(t, 2)]
    const n = nor(tri[0])
    if (cls === 0 && rings.length) {
      // The face: clip against each banded edge's ring line in turn — the
      // beyond part is the band's ring on the face, the rest carries on.
      let pts = tri.map(vert)
      for (const ring of rings) {
        fan(5 + ring.e, clipSide(pts, ring.dir, ring.off, 1), n)
        pts = clipSide(pts, ring.dir, ring.off, -1)
      }
      fan(0, pts, n)
      continue
    }
    // A banded edge's whole wall is the band's.
    const edge = cls - 1
    if (edge >= 0 && edge < 4 && !banded?.[edge] && rings.length) {
      // A raw wall: the banded edges' ring lines wrap its corners — the
      // strip beyond each line belongs to that edge's band, capping the
      // corner where the two meet.
      let pts = tri.map(vert)
      for (const ring of rings) {
        fan(5 + ring.e, clipSide(pts, ring.dir, ring.off, 1), n)
        pts = clipSide(pts, ring.dir, ring.off, -1)
      }
      fan(cls, pts, n)
      continue
    }
    const bucket = banded && edge >= 0 && edge < 4 && banded[edge] ? 5 + edge : cls
    flat[bucket].push({ p: tri.map(vert), n })
  }

  const total = flat.reduce((n, tris) => n + tris.length * 3, 0)
  const newPos = new Float32Array(total * 3)
  const newNor = new Float32Array(total * 3)
  const vertexClasses = new Uint8Array(total)
  geometry.clearGroups()
  let write = 0
  flat.forEach((tris, material) => {
    if (tris.length === 0) return
    const start = write
    for (const { p, n } of tris) {
      for (const pt of p) {
        newPos.set([pt.x, pt.y, pt.z], write * 3)
        newNor.set([n.x, n.y, n.z], write * 3)
        vertexClasses[write] = material
        write++
      }
    }
    geometry.addGroup(start, write - start, material)
  })
  geometry.setIndex(null)
  geometry.setAttribute('position', new BufferAttribute(newPos, 3))
  geometry.setAttribute('normal', new BufferAttribute(newNor, 3))
  return vertexClasses
}

/** How a panel's edges are to be drawn, from the caller that knows the
 *  design (see `PanelMesh`). */
export interface PanelEdgeInfo {
  /** Which of the four edges carry banding (`Panel.banding.edges`). */
  bandEdges?: readonly boolean[]
  /** The material's raw-edge look; `'plies'` / `'chip'` texture the
   *  unbanded edges' side faces. */
  edgeLook?: EdgeLook
  /** The banding material's thickness (mm), with `bandEdges`: the band is
   *  flush-trimmed, so it eats into the face — a ring of this width on both
   *  faces around each banded edge, the stored size being the finished one.
   *  It also maps the band's stripe across the ring's width. */
  bandThickness?: number
}

/**
 * The mesh geometry for any panel: the plain box, the rounded outline when it
 * has rounded corners, or the diced shape when it has cuts (`solid`, see
 * `cutPanelGeometry`) — regrouped into a face material, one per edge, and one
 * per band, with texture coordinates in metres that follow its grain (see
 * `applyPanelUVs`), so finishes lie the right way and a banded edge's stripe
 * runs along its edge.
 */
export function panelGeometry(
  panel: ShapeFields & Pick<Panel, 'id' | 'grain'>,
  solid?: Bounds[] | null,
  edges?: PanelEdgeInfo,
): BufferGeometry {
  let cutClasses: number[] | undefined
  const geometry = solid
    ? cutPanelGeometry(panel, solid, (cutClasses = []))
    : (roundedPanelGeometry(panel) ?? new BoxGeometry(...toMetres(panelBoxSize(panel as Panel))))
  const banded = edges?.bandEdges?.some(Boolean) ? edges.bandEdges : undefined
  const bandM = banded && edges?.bandThickness !== undefined ? edges.bandThickness * MM_TO_M : undefined
  // One ring line per banded edge: the face's strip beyond it is the band's.
  const rings: RingPlane[] =
    banded && bandM
      ? ([0, 1, 2, 3] as const).flatMap((e) => {
          if (!banded[e]) return []
          const [du, dv] = EDGE_DIRS[e]
          const ax = du !== 0 ? axisOf(panel.normal, 'length') : axisOf(panel.normal, 'width')
          const dir = new Vector3()
          dir.setComponent(ax, du !== 0 ? du : dv)
          const half = ((du !== 0 ? panel.length : panel.width) / 2) * MM_TO_M
          return [{ e, dir, off: half - bandM }]
        })
      : []
  const vertexClasses = groupByEdge(geometry, cutClasses ?? classifyEdges(geometry, panel), banded, rings)
  applyPanelUVs(geometry, panel, { classes: vertexClasses, ...edges })
  return geometry
}
