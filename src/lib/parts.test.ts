import { describe, expect, it } from 'vitest'
import { buildParts, partNames, partsToCsv } from './parts'
import { DEFAULT_BANDING_MILLING, type BandingMaterial } from './banding'
import type { Panel } from '../types/panel'
import type { Material } from './materials'

/**
 * Characterization tests for the parts-list roll-up and its CSV export.
 */

const PLY: Material = { id: 'ply', name: 'Plywood', color: '#d9b380' }
const MDF: Material = { id: 'mdf', name: 'MDF', color: '#9aa0ab' }
const MATERIALS = [PLY, MDF]

let seq = 0
const panel = (over: Partial<Panel> = {}): Panel => ({
  id: `p${seq++}`,
  name: 'Part',
  normal: 'z',
  length: 600,
  width: 400,
  thickness: 18,
  position: [0, 0, 0],
  materialId: PLY.id,
  grain: 'length',
  ...over,
})

describe('buildParts', () => {
  it('counts identical parts into one row', () => {
    const rows = buildParts([panel(), panel(), panel()], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows).toHaveLength(1)
    expect(rows[0].quantity).toBe(3)
    expect(rows[0].ids).toHaveLength(3)
  })

  it('normalises orientation so 600x400 and 400x600 are the same part', () => {
    const rows = buildParts(
      [panel({ length: 600, width: 400 }), panel({ length: 400, width: 600 })],
      MATERIALS,
      [],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].quantity).toBe(2)
    expect(rows[0].length).toBe(600)
    expect(rows[0].width).toBe(400)
  })

  it('separates parts of different materials', () => {
    const rows = buildParts([panel(), panel({ materialId: MDF.id })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows).toHaveLength(2)
  })

  it('separates parts of different thickness', () => {
    const rows = buildParts([panel({ thickness: 18 }), panel({ thickness: 12 })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows).toHaveLength(2)
  })

  it('groups look-alike sizes that read the same at a tenth', () => {
    // 600 and 600.04 both read as 600mm, so they must group.
    const rows = buildParts([panel({ length: 600 }), panel({ length: 600.04 })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows).toHaveLength(1)
    expect(rows[0].quantity).toBe(2)
    expect(rows[0].length).toBe(600)
  })

  it('reports the tenth-snapped size, not the raw float', () => {
    const rows = buildParts([panel({ length: 600.44, width: 399.64 })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows[0].length).toBe(600.4)
    expect(rows[0].width).toBe(399.6)
  })

  it('carries material name and colour onto the row', () => {
    const rows = buildParts([panel()], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows[0].material).toBe('Plywood')
    expect(rows[0].color).toBe('#d9b380')
  })

  it('collects the distinct panel names in the group', () => {
    const rows = buildParts([panel({ name: 'Side' }), panel({ name: 'Side' })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows[0].parts).toEqual(['Side', 'Side'])
  })

  it('sorts biggest first, by length then width then thickness', () => {
    const rows = buildParts(
      [
        panel({ length: 300, width: 200 }),
        panel({ length: 900, width: 200 }),
        panel({ length: 600, width: 200 }),
      ],
      MATERIALS,
      [],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows.map((r) => r.length)).toEqual([900, 600, 300])
  })

  it('falls back to the first material for an unknown id', () => {
    const rows = buildParts([panel({ materialId: 'ghost' })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows[0].material).toBe('Plywood')
  })

  it('returns nothing for no panels', () => {
    expect(buildParts([], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)).toEqual([])
  })
})

describe('partNames', () => {
  it('dedupes and joins', () => {
    expect(partNames(['Side', 'Side', 'Top'])).toBe('Side, Top')
    expect(partNames(['Side'])).toBe('Side')
    expect(partNames([])).toBe('')
  })
})

describe('partsToCsv', () => {
  it('emits a unit-aware header', () => {
    const rows = buildParts([panel()], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    const csv = partsToCsv(rows, 'mm')
    expect(csv.split('\n')[0]).toBe(
      'Qty,Part,Length (mm),Width (mm),Thickness (mm),Material,Corner radii (mm),Banding,Band thickness (mm),Banding (m)',
    )
  })

  it('emits the imperial header when the document is in inches', () => {
    const rows = buildParts([panel()], MATERIALS, [], 'inch', 16, DEFAULT_BANDING_MILLING)
    expect(partsToCsv(rows, 'inch').split('\n')[0]).toContain('Length (in)')
  })

  it('writes one line per row with quoted measurements', () => {
    const rows = buildParts([panel(), panel()], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    const lines = partsToCsv(rows, 'mm').split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toBe('2,"Part","600","400","18","Plywood","","","",""')
  })

  it('quotes inch fractions so the slash survives the CSV', () => {
    const rows = buildParts([panel({ length: 0.75 * 25.4 })], MATERIALS, [], 'inch', 16, DEFAULT_BANDING_MILLING)
    const line = partsToCsv(rows, 'inch').split('\n')[1]
    expect(line).toContain('"³⁄₄"')
  })

  it('handles an empty parts list (header only)', () => {
    expect(partsToCsv([], 'mm').split('\n')).toHaveLength(1)
  })

  it('doubles an embedded quote in a name', () => {
    const rows = buildParts([panel({ name: 'The "Big" Side' })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    const line = partsToCsv(rows, 'mm').split('\n')[1]
    expect(line).toContain('"The ""Big"" Side"')
  })

  it('quotes the material so a comma or inch mark in its name survives', () => {
    const odd: Material = { id: 'odd', name: 'Ply, 3/4"', color: '#fff' }
    const rows = buildParts([panel({ materialId: 'odd' })], [odd], [], 'mm', 16, DEFAULT_BANDING_MILLING)
    const line = partsToCsv(rows, 'mm').split('\n')[1]
    expect(line.endsWith(',"Ply, 3/4""","","","",""')).toBe(true)
  })
})

describe('buildParts — rounded corners', () => {
  it('keeps a rounded part apart from the same size with square corners', () => {
    const rows = buildParts([panel(), panel({ corners: [20, 0, 0, 0] })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r.corners)?.corners).toEqual([20, 0, 0, 0])
  })

  it('groups mirror images and end-for-end turns as one part', () => {
    const rows = buildParts(
      [panel({ corners: [20, 20, 0, 0] }), panel({ corners: [0, 0, 20, 20] })],
      MATERIALS,
      [],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].quantity).toBe(2)
  })

  it('groups a part drawn width-first with its length-first twin', () => {
    // 400 x 600 with corner 1 rounded is 600 x 400 with corner 3 rounded.
    const rows = buildParts(
      [
        panel({ length: 600, width: 400, corners: [0, 0, 0, 20] }),
        panel({ length: 400, width: 600, corners: [0, 20, 0, 0] }),
      ],
      MATERIALS,
      [],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows).toHaveLength(1)
  })

  it('writes the radii into the CSV in the row unit', () => {
    const rows = buildParts([panel({ corners: [20, 0, 10, 0] })], MATERIALS, [], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(partsToCsv(rows, 'mm').split('\n')[1].endsWith(',"20 / 0 / 10 / 0","","",""')).toBe(true)
  })
})

describe('buildParts — edge banding', () => {
  const BAND: BandingMaterial = { id: 'abs2', name: 'Cant ABS 2 mm', color: '#c99f63', thickness: 2 }
  const VENEER: BandingMaterial = { id: 'wood04', name: 'Veneer 0.4 mm', color: '#b0805a', thickness: 0.4 }
  const ALL: [boolean, boolean, boolean, boolean] = [true, true, true, true]

  it('reports the cut dimensions, not the finished ones', () => {
    // 100×50 finished, 2 mm all round → cut 97×47, 288 mm of band.
    const rows = buildParts(
      [panel({ length: 100, width: 50, banding: { materialId: 'abs2', edges: ALL } })],
      MATERIALS,
      [BAND],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows[0].length).toBe(97)
    expect(rows[0].width).toBe(47)
    expect(rows[0].banding).toEqual({ code: 'B1', name: 'Cant ABS 2 mm', thickness: 2, metres: 0.288 })
    expect(rows[0].materialCode).toBe('P1')
  })

  it("shaves with the panel's own band, not the first one defined", () => {
    // Two banding materials in the design — a 0.4 mm tape and the 2 mm ABS
    // the panel actually carries. The row must shave with the panel's own
    // band (1.5 per banded edge: width loses two, length one), not with a
    // thin one picked up by position: 0.4 against a 0.5 milling compensates
    // nothing and would read the finished size back.
    const thin: BandingMaterial = { id: 'abs04', name: 'Cant 0.4', color: '#8a6a4f', thickness: 0.4 }
    const thick: BandingMaterial = { id: 'abs2b', name: 'Cant 2', color: '#c9b48a', thickness: 2 }
    const rows = buildParts(
      [panel({ length: 600, width: 720, banding: { materialId: 'abs2b', edges: [true, true, true, false] } })],
      MATERIALS,
      [thin, thick],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows[0].length).toBe(717)
    expect(rows[0].width).toBe(598.5)
    expect(rows[0].banding?.thickness).toBe(2)
  })

  it('keeps a tenth that banding shaves off', () => {
    // 500×100 finished, a 2 mm band on one long edge: the width loses
    // band − milling (1.5 mm) → 98.5; the old 1 mm grid rounded it to 99.
    const rows = buildParts(
      [panel({ length: 500, width: 100, banding: { materialId: 'abs2', edges: [true, false, false, false] } })],
      MATERIALS,
      [BAND],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows[0].length).toBe(500)
    expect(rows[0].width).toBe(98.5)
  })

  it('keeps an unbanded and a banded part of the same size apart', () => {
    const rows = buildParts(
      [panel({ banding: { materialId: 'abs2', edges: ALL } }), panel()],
      MATERIALS,
      [BAND],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows).toHaveLength(2)
  })

  it('splits rows by banding material', () => {
    const rows = buildParts(
      [
        panel({ banding: { materialId: 'abs2', edges: ALL } }),
        panel({ banding: { materialId: 'wood04', edges: ALL } }),
      ],
      MATERIALS,
      [BAND, VENEER],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.banding?.name).sort()).toEqual(['Cant ABS 2 mm', 'Veneer 0.4 mm'])
  })

  it('splits rows by which edges are banded', () => {
    const rows = buildParts(
      [
        panel({ banding: { materialId: 'abs2', edges: ALL } }),
        panel({ banding: { materialId: 'abs2', edges: [true, false, true, false] } }),
      ],
      MATERIALS,
      [BAND],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows).toHaveLength(2)
  })

  it('groups a pattern drawn width-first with its length-first twin', () => {
    // A bands a 600-long edge; B is drawn width-first and bands the edge that
    // lands on the same physical edge after the row's transposition.
    const rows = buildParts(
      [
        panel({ length: 600, width: 400, banding: { materialId: 'abs2', edges: [true, false, false, false] } }),
        panel({ length: 400, width: 600, banding: { materialId: 'abs2', edges: [false, false, false, true] } }),
      ],
      MATERIALS,
      [BAND],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows).toHaveLength(1)
  })

  it('keeps a band no thicker than the milling uncompensated', () => {
    const rows = buildParts(
      [panel({ banding: { materialId: 'wood04', edges: ALL } })],
      MATERIALS,
      [VENEER],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    expect(rows[0].length).toBe(600)
    expect(rows[0].width).toBe(400)
    expect(rows[0].banding?.metres).toBeCloseTo(2, 10)
  })

  it('writes the banding columns into the CSV', () => {
    const rows = buildParts(
      [panel({ banding: { materialId: 'abs2', edges: ALL } })],
      MATERIALS,
      [BAND],
      'mm',
      16,
      DEFAULT_BANDING_MILLING,
    )
    const lines = partsToCsv(rows, 'mm').split('\n')
    expect(lines[0].endsWith(',Banding,Band thickness (mm),Banding (m)')).toBe(true)
    expect(lines[1]).toBe('1,"Part","597","397","18","Plywood","","Cant ABS 2 mm","2","1.988"')
  })

  it('leaves the banding columns blank for a raw edge', () => {
    const rows = buildParts([panel()], MATERIALS, [BAND], 'mm', 16, DEFAULT_BANDING_MILLING)
    expect(partsToCsv(rows, 'mm').split('\n')[1]).toBe('1,"Part","600","400","18","Plywood","","","",""')
  })
})
