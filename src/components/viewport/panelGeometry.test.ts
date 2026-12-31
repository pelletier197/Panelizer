import { describe, expect, it } from 'vitest'
import type { BufferGeometry } from 'three'
import type { Panel } from '../../types/panel'
import { localSolid, panelSolids } from '../../lib/cuts'
import { setJoint, setThreeWay } from '../../lib/joints'
import type { PanelPatch } from '../../lib/resize'
import { EDGE_DIRS } from '../../lib/rounding'
import { cutPanelGeometry, panelGeometry, roundedPanelGeometry } from './panelGeometry'

const panel = (over: Partial<Panel>): Panel => ({
  id: 'p',
  name: 'Part',
  normal: 'z',
  length: 600,
  width: 400,
  thickness: 18,
  position: [0, 0, 0],
  materialId: 'ply',
  grain: 'length',
  ...over,
})
const apply = (panels: Panel[], patches: PanelPatch[]) =>
  panels.map((p) => ({ ...p, ...patches.find((x) => x.id === p.id)?.patch }))

/**
 * The volume a mesh encloses (mm³), by summing the signed tetrahedra each
 * triangle makes with the origin. Only a closed mesh with every face turned
 * outward gives the solid's true volume, so this checks both at once.
 */
function enclosed(geometry: BufferGeometry): number {
  const p = geometry.getAttribute('position')
  let sum = 0
  for (let i = 0; i < p.count; i += 3) {
    const [a, b, c] = [i, i + 1, i + 2].map((j) => [p.getX(j), p.getY(j), p.getZ(j)].map((x) => x * 1000))
    sum += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
  }
  return sum / 6
}

describe('cutPanelGeometry', () => {
  it('closes a grooved side, faces out', () => {
    const side = panel({ id: 'side', normal: 'x', length: 300, width: 700, position: [0, 350, 150] })
    const shelf = panel({ id: 'shelf', normal: 'y', length: 500, width: 300, position: [253, 300, 150] })
    const panels = apply([side, shelf], setJoint(shelf, side, 'aIntoB'))
    const geometry = cutPanelGeometry(panels[0], localSolid(panels[0], panelSolids(panels).get('side'))!)
    expect(enclosed(geometry)).toBeCloseTo(18 * 700 * 300 - 6 * 18 * 300, -1)
  })

  it('keeps rounded corners round on a cut panel', () => {
    const r = 50
    const top = panel({ id: 'top', normal: 'y', length: 600, width: 400, corners: [r, r, r, r], position: [0, 0, 0] })
    // A 10 × 10 rabbet along one long edge, clear of the rounded ends.
    const strip = panel({ id: 'strip', normal: 'y', length: 400, width: 10, thickness: 10, position: [0, 4, 195] })
    const panels = apply([top, strip], setJoint(strip, top, 'aIntoB'))
    const geometry = cutPanelGeometry(panels[0], localSolid(panels[0], panelSolids(panels).get('top'))!)
    // The same outline as the uncut panel, less the rabbet.
    const whole = enclosed(roundedPanelGeometry(top)!)
    expect(whole).toBeCloseTo((600 * 400 - (4 - Math.PI) * r * r) * 18, -4) // straight pieces, not true arcs
    expect(enclosed(geometry)).toBeCloseTo(whole - 400 * 10 * 10, -1)
  })

  it('builds each piece of a 3-way corner closed', () => {
    const post = panel({ id: 'post', normal: 'z', length: 40, width: 700, thickness: 40, position: [20, -310, 20] })
    const railX = panel({ id: 'railX', normal: 'y', length: 500, width: 40, thickness: 40, position: [250, 20, 20] })
    const railZ = panel({ id: 'railZ', normal: 'x', length: 500, width: 40, thickness: 40, position: [20, 20, 250] })
    const panels = apply([post, railX, railZ], setThreeWay(post, [railX, railZ]))
    const solids = panelSolids(panels)
    const total = panels.reduce((v, p) => v + enclosed(cutPanelGeometry(p, localSolid(p, solids.get(p.id))!)), 0)
    expect(total).toBeCloseTo(40 * 40 * (700 + 500 + 500) - 2 * 40 ** 3, -1)
  })

  it('classes outline walls as edges, joint walls as faces', () => {
    const side = panel({ id: 'side', normal: 'x', length: 300, width: 700, position: [0, 350, 150] })
    const shelf = panel({ id: 'shelf', normal: 'y', length: 500, width: 300, position: [253, 300, 150] })
    const panels = apply([side, shelf], setJoint(shelf, side, 'aIntoB'))
    const classes: number[] = []
    const geometry = cutPanelGeometry(panels[0], localSolid(panels[0], panelSolids(panels).get('side'))!, classes)
    // One class per emitted triangle, and both kinds present: the caps and
    // the groove's raw walls are faces; the outline is at least one edge.
    expect(classes).toHaveLength(geometry.getAttribute('position').count / 3)
    const kinds = new Set(classes)
    expect(kinds.has(0)).toBe(true)
    expect([...kinds].filter((k) => k > 0).length).toBeGreaterThan(0)
    expect(Math.max(...classes)).toBeLessThanOrEqual(4)
  })
})

/** The vertex normal of a group's first triangle, in world axes. The
 *  grouping rewrites unindexed, so a group's vertices are its range. */
const groupNormal = (geometry: BufferGeometry, material: number): number[] => {
  const group = geometry.groups.find((g) => g.materialIndex === material)!
  const n = geometry.getAttribute('normal')
  return [n.getX(group.start), n.getY(group.start), n.getZ(group.start)]
}

describe('panelGeometry — edge groups', () => {
  it('regroups the box into a face and four edges', () => {
    const geometry = panelGeometry(panel({}), null)
    expect(geometry.groups.map((g) => g.materialIndex)).toEqual([0, 1, 2, 3, 4])
    // Every triangle still drawn: the box's 12 triangles, rewritten
    // unindexed into five runs — 36 vertices.
    expect(geometry.groups.reduce((n, g) => n + g.count, 0)).toBe(36)
    expect(geometry.getIndex()).toBeNull()
  })

  it('puts each box side in its own edge group', () => {
    // normal 'z': length along x, width along y. Edge *e*'s outward
    // direction is EDGE_DIRS[e] read on (x, y).
    const geometry = panelGeometry(panel({}), null)
    for (let e = 0; e < 4; e++) {
      const [du, dv] = EDGE_DIRS[e]
      expect(groupNormal(geometry, e + 1)).toEqual([du, dv, 0])
    }
    // The face looks along the thickness.
    expect(groupNormal(geometry, 0)).toEqual([0, 0, 1])
  })

  it('keeps the rounded extrusion to five groups too', () => {
    const geometry = panelGeometry(panel({ corners: [50, 50, 50, 50] }), null)
    expect(geometry.groups.map((g) => g.materialIndex)).toEqual([0, 1, 2, 3, 4])
    // The extrusion is unindexed: regrouping rewrites the attributes, so
    // the vertex count is what stays put.
    const before = roundedPanelGeometry(panel({ corners: [50, 50, 50, 50] }))!
    expect(geometry.getAttribute('position').count).toBe(before.getAttribute('position').count)
  })

  it('strip-maps the banded edge: v across the thickness in [0, 1]', () => {
    const geometry = panelGeometry(panel({}), null, { bandEdges: [true, false, false, false] })
    const uv = geometry.getAttribute('uv')
    const inGroup = (material: number) => {
      const g = geometry.groups.find((x) => x.materialIndex === material)!
      const verts: number[] = []
      for (let i = g.start; i < g.start + g.count; i++) verts.push(i)
      return verts
    }
    // The banded edge (edge 0, EDGE_DIRS[0] = (0, −1): u runs along y) keeps
    // one group — its band, flush over the whole thickness — strip-mapped:
    // v ∈ {0, 1}.
    const band = inGroup(5).map((v) => uv.getY(v))
    expect(Math.min(...band)).toBeCloseTo(0)
    expect(Math.max(...band)).toBeCloseTo(1)
    // An unbanded edge keeps the old metre-based mapping: its v runs along
    // the thickness in metres — a 0.018 m span here, not the normalised one.
    const plain = inGroup(2).map((v) => uv.getY(v))
    expect(Math.max(...plain) - Math.min(...plain)).toBeCloseTo(0.018, 6)
  })
})

describe('panelGeometry — the band', () => {
  // An 18 mm panel with a 2 mm band on edge 0: banding is flush-trimmed, so
  // the stored size is the finished one and the band eats into the face —
  // it wears the whole wall and a 2 mm ring on both faces.
  const banded = () =>
    panelGeometry(panel({}), null, { bandEdges: [true, false, false, false], bandThickness: 2 })

  const groupVerts = (geometry: BufferGeometry, material: number) => {
    const g = geometry.groups.find((x) => x.materialIndex === material)!
    return Array.from({ length: g.count }, (_, i) => g.start + i)
  }

  it('puts the band on the wall and a ring on the face', () => {
    const geometry = banded()
    // Face, three raw edges, then edge 0's band. Edge 0's raw slot is
    // empty — the whole wall went to the band — and empty groups are
    // skipped, so the list runs 0, 2, 3, 4, 5.
    expect(geometry.groups.map((g) => g.materialIndex)).toEqual([0, 2, 3, 4, 5])
    const pos = geometry.getAttribute('position')
    const nrm = geometry.getAttribute('normal')
    const band = groupVerts(geometry, 5)
    // The wall: the full thickness, facing the edge outward.
    const wall = band.filter((i) => Math.abs(nrm.getZ(i)) < 0.999)
    const zs = wall.map((i) => pos.getZ(i))
    expect(Math.min(...zs)).toBeCloseTo(-0.009, 6)
    expect(Math.max(...zs)).toBeCloseTo(0.009, 6)
    // The ring: on both faces (n along the thickness), the outer 2 mm.
    const ring = band.filter((i) => Math.abs(nrm.getZ(i)) > 0.999)
    const ys = ring.map((i) => pos.getY(i))
    expect(Math.min(...ys)).toBeCloseTo(-0.2, 6)
    expect(Math.max(...ys)).toBeCloseTo(-0.198, 6)
    // The face's remainder stops at the ring's inner line.
    const face = groupVerts(geometry, 0).map((i) => pos.getY(i))
    expect(Math.min(...face)).toBeCloseTo(-0.198, 6)
  })

  it('maps the wall v across the thickness, u along the edge; the ring v across its width', () => {
    const geometry = banded()
    const uv = geometry.getAttribute('uv')
    const pos = geometry.getAttribute('position')
    const nrm = geometry.getAttribute('normal')
    const band = groupVerts(geometry, 5)
    const wall = band.filter((i) => Math.abs(nrm.getZ(i)) < 0.999)
    const wv = wall.map((i) => uv.getY(i))
    expect(Math.min(...wv)).toBeCloseTo(0)
    expect(Math.max(...wv)).toBeCloseTo(1)
    // u runs along the edge it faces, so the stripe's grain follows it —
    // a 600 mm wall spans 0.6 m of pattern.
    const wu = wall.map((i) => uv.getX(i))
    expect(Math.max(...wu) - Math.min(...wu)).toBeCloseTo(0.6, 6)
    // The ring's v: 1 at the outline, 0 at its inner line.
    for (const i of band.filter((v) => Math.abs(nrm.getZ(v)) > 0.999)) {
      expect(uv.getY(i)).toBeCloseTo(Math.abs(pos.getY(i) + 0.2) < 1e-6 ? 1 : 0, 6)
    }
  })

  it('wraps the corners of its neighbours\' raw walls', () => {
    const geometry = banded()
    const pos = geometry.getAttribute('position')
    const nrm = geometry.getAttribute('normal')
    // Edges 1 and 3 run into edge 0 at its corners, so their walls give the
    // last 2 mm to the band and cap the corner. Edge 2's wall is parallel
    // to edge 0's — no corner, nothing wrapped.
    const wrap = groupVerts(geometry, 5).filter((i) => Math.abs(nrm.getX(i)) > 0.999)
    const ys = wrap.map((i) => pos.getY(i))
    expect(Math.min(...ys)).toBeCloseTo(-0.2, 6)
    expect(Math.max(...ys)).toBeCloseTo(-0.198, 6)
    // The wrap runs the wall's full thickness.
    const zs = wrap.map((i) => pos.getZ(i))
    expect(Math.min(...zs)).toBeCloseTo(-0.009, 6)
    expect(Math.max(...zs)).toBeCloseTo(0.009, 6)
  })

  it('leaves an unbanded panel unsplit', () => {
    const geometry = panelGeometry(panel({}), null, { bandEdges: [false, false, false, false], bandThickness: 2 })
    expect(geometry.groups.map((g) => g.materialIndex)).toEqual([0, 1, 2, 3, 4])
  })
})
