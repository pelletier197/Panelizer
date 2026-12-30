import { describe, expect, it } from 'vitest'
import {
  DEFAULT_KERF,
  DEFAULT_MARGIN,
  DEFAULT_NAME,
  designFilename,
  emptyDesign,
  parse,
  serialize,
  type Design,
} from './persistence'
import { DEFAULT_PRECISION } from './units'
import { defaultMaterials } from './materials'
import { DEFAULT_BANDING_MILLING, type BandingMaterial } from './banding'
import type { Panel } from '../types/panel'

/**
 * Characterization tests for the design file format: serialize, parse, and the
 * back-fill of fields older files lack. (Saving to the browser lives in
 * projects.ts and is tested there.)
 */

let seq = 0
const panel = (over: Partial<Panel> = {}): Panel => ({
  id: `p${seq++}`,
  name: 'Part',
  normal: 'z',
  length: 600,
  width: 400,
  thickness: 18,
  position: [0, 0, 0],
  materialId: 'plywood',
  grain: 'length',
  ...over,
})

const design = (over: Partial<Design> = {}): Design => ({
  name: 'Cabinet',
  panels: [panel()],
  materials: defaultMaterials(),
  stocks: [],
  bandingMaterials: [],
  unit: 'mm',
  precision: DEFAULT_PRECISION,
  kerf: DEFAULT_KERF,
  margin: DEFAULT_MARGIN,
  cutStyle: 'guillotine',
  ...over,
})

describe('serialize', () => {
  it('stamps the format tag and version', () => {
    const file = serialize(design())
    expect(file.format).toBe('panelizer')
    expect(file.version).toBe(3)
  })

  it('round-trips through parse unchanged', () => {
    const d = design({ unit: 'inch', precision: 32, kerf: 4, margin: 12 })
    const back = parse(JSON.stringify(serialize(d)))
    expect(back.unit).toBe('inch')
    expect(back.precision).toBe(32)
    expect(back.kerf).toBe(4)
    expect(back.margin).toBe(12)
    expect(back.panels).toHaveLength(1)
  })
})

describe('parse — validation', () => {
  it('throws on unreadable JSON', () => {
    expect(() => parse('not json')).toThrow()
  })

  it('throws when there is no panels array', () => {
    expect(() => parse(JSON.stringify({ format: 'panelizer' }))).toThrow(
      'This file is not a valid Panelizer design.',
    )
  })

  it('accepts a file by shape even without the format tag', () => {
    // Deliberate: files from any past version / name should still import.
    const d = parse(JSON.stringify({ panels: [panel()] }))
    expect(d.panels).toHaveLength(1)
  })

  it('accepts an empty panels array', () => {
    expect(parse(JSON.stringify({ panels: [] })).panels).toEqual([])
  })

  it('drops panels whose geometry is unusable, keeping the rest', () => {
    const raw = {
      panels: [
        panel({ name: 'ok' }),
        { ...panel(), length: 'wide' },
        { ...panel(), width: -5 },
        { ...panel(), normal: 'w' },
        { ...panel(), position: [0, 0] },
        { ...panel(), position: [0, null, 0] },
        null,
      ],
    }
    const d = parse(JSON.stringify(raw))
    expect(d.panels.map((p) => p.name)).toEqual(['ok'])
  })

  it('repairs a missing id and name rather than dropping the panel', () => {
    const raw = { panels: [{ ...panel(), id: undefined, name: 42 }] }
    const [p] = parse(JSON.stringify(raw)).panels
    expect(typeof p.id).toBe('string')
    expect(p.id).not.toBe('')
    expect(p.name).toBe('Panel')
  })

  it('falls back to defaults for unreadable settings', () => {
    const d = parse(JSON.stringify({ panels: [], unit: 'furlong', precision: 0, kerf: -1, margin: 'x' }))
    expect(d.unit).toBe('mm')
    expect(d.precision).toBe(DEFAULT_PRECISION)
    expect(d.kerf).toBe(DEFAULT_KERF)
    expect(d.margin).toBe(DEFAULT_MARGIN)
  })
})

describe('parse — back-filling older files', () => {
  it('supplies the default material list when absent', () => {
    const d = parse(JSON.stringify({ panels: [panel()] }))
    expect(d.materials).toEqual(defaultMaterials())
  })

  it('supplies the default material list when it is empty', () => {
    const d = parse(JSON.stringify({ panels: [panel()], materials: [] }))
    expect(d.materials).toEqual(defaultMaterials())
  })

  it('back-fills the later-added scalar fields', () => {
    const d = parse(JSON.stringify({ panels: [panel()] }))
    expect(d.stocks).toEqual([])
    expect(d.unit).toBe('mm')
    expect(d.precision).toBe(DEFAULT_PRECISION)
    expect(d.kerf).toBe(DEFAULT_KERF)
    expect(d.margin).toBe(DEFAULT_MARGIN)
    // Files from before the setting existed get saw-friendly layouts.
    expect(d.cutStyle).toBe('guillotine')
  })

  it('keeps a free cut style, and rejects an unknown one', () => {
    expect(parse(JSON.stringify({ panels: [], cutStyle: 'free' })).cutStyle).toBe('free')
    expect(parse(JSON.stringify({ panels: [], cutStyle: 'laser' })).cutStyle).toBe('guillotine')
  })

  it('remaps a panel pointing at a missing material onto a valid one', () => {
    const d = parse(JSON.stringify({ panels: [panel({ materialId: 'ghost' })] }))
    expect(d.panels[0].materialId).toBe(defaultMaterials()[0].id)
  })

  it('back-fills grain from the longer edge when absent', () => {
    const raw = { panels: [{ ...panel(), grain: undefined, length: 400, width: 600 }] }
    const d = parse(JSON.stringify(raw))
    expect(d.panels[0].grain).toBe('width')
  })

  it('preserves an explicit grain', () => {
    const d = parse(JSON.stringify({ panels: [panel({ grain: 'none' })] }))
    expect(d.panels[0].grain).toBe('none')
  })

  it('preserves panel thickness as-is (it is not a material property)', () => {
    const d = parse(JSON.stringify({ panels: [panel({ thickness: 6 })] }))
    expect(d.panels[0].thickness).toBe(6)
  })
})

describe('project name', () => {
  it('round-trips through a file', () => {
    expect(parse(JSON.stringify(serialize(design({ name: 'Kitchen island' })))).name).toBe('Kitchen island')
  })

  it('back-fills a default for files from before names existed, or a blank one', () => {
    expect(parse(JSON.stringify({ panels: [] })).name).toBe(DEFAULT_NAME)
    expect(parse(JSON.stringify({ panels: [], name: '   ' })).name).toBe(DEFAULT_NAME)
    expect(parse(JSON.stringify({ panels: [], name: 42 })).name).toBe(DEFAULT_NAME)
  })

  it('is part of an empty design', () => {
    expect(emptyDesign().name).toBe(DEFAULT_NAME)
    expect(emptyDesign().panels).toEqual([])
  })
})

describe('designFilename', () => {
  it('turns a name into a safe file name', () => {
    expect(designFilename('Kitchen Island')).toBe('kitchen-island.panelizer.json')
    expect(designFilename('Étagère  / v2!')).toBe('etagere-v2.panelizer.json')
  })

  it('falls back when nothing usable is left', () => {
    expect(designFilename('???')).toBe('design.panelizer.json')
  })
})

describe('corner radii', () => {
  it('round-trip through a file', () => {
    const d = parse(JSON.stringify(serialize(design({ panels: [panel({ corners: [10, 0, 25.4, 0] })] }))))
    expect(d.panels[0].corners).toEqual([10, 0, 25.4, 0])
  })

  it('are absent for older files (square corners)', () => {
    expect(parse(JSON.stringify({ panels: [panel()] })).panels[0].corners).toBeUndefined()
  })

  it('are dropped when unusable, keeping the panel', () => {
    for (const corners of [[1, 2, 3], [1, 2, 3, -4], [1, 2, 'x', 4], 'round']) {
      const d = parse(JSON.stringify({ panels: [{ ...panel(), corners }] }))
      expect(d.panels).toHaveLength(1)
      expect(d.panels[0].corners).toBeUndefined()
    }
  })
})

describe('parse — materials', () => {
  const withMaterials = (materials: unknown[]) => JSON.stringify({ panels: [], materials })

  it('loads a material without a finish as paint, as older files have it', () => {
    const [m] = parse(withMaterials([{ id: 'a', name: 'Ply', color: '#d9b380' }])).materials
    expect(m).toEqual({ id: 'a', name: 'Ply', color: '#d9b380' })
  })

  it('keeps a known finish and variant', () => {
    const [m] = parse(withMaterials([{ id: 'a', name: 'Oak', color: '#c9a46c', finish: 'wood', variant: 'oak' }])).materials
    expect(m).toMatchObject({ finish: 'wood', variant: 'oak' })
  })

  it('keeps a known edge look, and drops anything else', () => {
    const materials = parse(
      withMaterials([
        { id: 'a', name: 'Ply', color: '#d9b380', edgeLook: 'plies' },
        { id: 'b', name: 'PAL', color: '#d9b380', edgeLook: 'chip' },
        { id: 'c', name: 'Oak', color: '#d9b380', edgeLook: 'grain' },
      ]),
    ).materials
    expect(materials[0].edgeLook).toBe('plies')
    expect(materials[1].edgeLook).toBe('chip')
    expect(materials[2].edgeLook).toBeUndefined()
  })

  it('keeps a usable edge colour, and drops anything else', () => {
    const materials = parse(
      withMaterials([
        { id: 'a', name: 'PAL', color: '#5a4632', edgeLook: 'chip', edgeColor: '#c9a46c' },
        { id: 'b', name: 'Bad', color: '#d9b380', edgeColor: 'tan' },
      ]),
    ).materials
    expect(materials[0].edgeColor).toBe('#c9a46c')
    expect(materials[1].edgeColor).toBeUndefined()
  })

  it("falls back to the finish's first variant for an unknown one, and to paint for an unknown finish", () => {
    const [wood, unknown] = parse(
      withMaterials([
        { id: 'a', name: 'A', color: '#c9a46c', finish: 'wood', variant: 'teak' },
        { id: 'b', name: 'B', color: '#c9a46c', finish: 'velvet', variant: 'red' },
      ]),
    ).materials
    expect(wood).toMatchObject({ finish: 'wood', variant: 'maple' })
    expect(unknown.finish).toBeUndefined()
    expect(unknown.variant).toBeUndefined()
  })

  it('replaces a colour that is not #rrggbb, and drops materials without an id', () => {
    const materials = parse(
      withMaterials([{ id: 'a', name: 'A', color: 'red;background:url(x)' }, { name: 'no id', color: '#ffffff' }, null]),
    ).materials
    expect(materials).toHaveLength(1)
    expect(materials[0].color).toMatch(/^#[0-9a-f]{6}$/i)
  })
})

describe('parse — grain set by hand', () => {
  it('keeps a hand-set grain, and treats anything else as automatic', () => {
    const file = (grainSet: unknown) =>
      JSON.stringify({ panels: [{ id: 'a', name: 'A', normal: 'z', length: 600, width: 400, thickness: 18, position: [0, 0, 0], materialId: 'plywood', grain: 'width', grainSet }] })
    expect(parse(file(true)).panels[0].grainSet).toBe(true)
    expect(parse(file('yes')).panels[0]).not.toHaveProperty('grainSet')
    expect(parse(file(undefined)).panels[0]).not.toHaveProperty('grainSet')
  })
})

describe('cuts', () => {
  it('round-trip through a file', () => {
    const cuts: Panel['cuts'] = [{ by: 'shelf' }, { by: 'rail', half: { axis: 1, side: -1 } }]
    const d = parse(JSON.stringify(serialize(design({ panels: [panel({ cuts })] }))))
    expect(d.panels[0].cuts).toEqual(cuts)
  })

  it('are absent for older files (no joints cut)', () => {
    expect(parse(JSON.stringify({ panels: [panel()] })).panels[0].cuts).toBeUndefined()
  })

  it('keep only the readable cuts, keeping the panel', () => {
    const cuts = [
      { by: 'ok' },
      { by: '' },
      { by: 3 },
      { by: 'x', half: { axis: 4, side: 1 } },
      { by: 'y', half: { axis: 0, side: 0 } },
      'cut',
    ]
    const d = parse(JSON.stringify({ panels: [{ ...panel(), cuts }] }))
    expect(d.panels[0].cuts).toEqual([{ by: 'ok' }])
    const none = parse(JSON.stringify({ panels: [{ ...panel(), cuts: 'groove' }] }))
    expect(none.panels).toHaveLength(1)
    expect(none.panels[0].cuts).toBeUndefined()
  })
})

describe('parse — edge banding', () => {
  const BAND: BandingMaterial = { id: 'abs2', name: 'Cant ABS 2 mm', color: '#c99f63', thickness: 2 }
  const ALL: [boolean, boolean, boolean, boolean] = [true, true, true, true]

  it('round-trips through a file', () => {
    const d = parse(
      JSON.stringify(
        serialize(
          design({
            panels: [panel({ banding: { materialId: 'abs2', edges: ALL } })],
            bandingMaterials: [{ ...BAND, milling: 1 }],
          }),
        ),
      ),
    )
    expect(d.bandingMaterials).toEqual([{ ...BAND, milling: 1 }])
    expect(d.panels[0].banding).toEqual({ materialId: 'abs2', edges: ALL })
  })

  it('seeds every band with the design-level milling on a v2 file', () => {
    // The v2 shape: one design-wide pass, no per-band milling.
    const v2 = serialize(design({ bandingMaterials: [BAND] })) as unknown as Record<string, unknown>
    v2.version = 2
    v2.bandingMilling = 1
    const d = parse(JSON.stringify(v2))
    expect(d.bandingMaterials).toEqual([{ ...BAND, milling: 1 }])
    expect('bandingMilling' in (d as object)).toBe(false)
  })

  it('falls back to the default milling when a v2 file carries none', () => {
    const v2 = serialize(design({ bandingMaterials: [BAND] })) as unknown as Record<string, unknown>
    v2.version = 2
    delete v2.bandingMilling
    const d = parse(JSON.stringify(v2))
    expect(d.bandingMaterials).toEqual([{ ...BAND, milling: DEFAULT_BANDING_MILLING }])
  })

  it('back-fills an older file through the migration chain', () => {
    // A v1 file: no version, no banding fields at all.
    const v1 = serialize(design()) as unknown as Record<string, unknown>
    delete v1.version
    delete v1.bandingMaterials
    delete v1.bandingMilling
    const d = parse(JSON.stringify(v1))
    expect(d.bandingMaterials).toEqual([])
    expect(d.panels).toHaveLength(1)
  })

  it('keeps a bands own milling and drops an unusable one', () => {
    const d = parse(
      JSON.stringify({
        panels: [],
        bandingMaterials: [
          { ...BAND, id: 'hand', milling: 0 },
          { ...BAND, id: 'bad', milling: -1 },
        ],
      }),
    )
    expect(d.bandingMaterials.map((b) => b.milling)).toEqual([0, undefined])
  })

  it('drops a banding material without a usable thickness', () => {
    // Versionless means v2: the migration seeds every band with the default
    // milling, so BAND comes back carrying it.
    const d = parse(JSON.stringify({ panels: [], bandingMaterials: [{ id: 'a', color: '#123456' }, BAND] }))
    expect(d.bandingMaterials).toEqual([{ ...BAND, milling: DEFAULT_BANDING_MILLING }])
  })

  it('keeps banding whose material is in the file', () => {
    const d = parse(
      JSON.stringify({ panels: [panel({ banding: { materialId: 'abs2', edges: ALL } })], bandingMaterials: [BAND] }),
    )
    expect(d.panels[0].banding).toEqual({ materialId: 'abs2', edges: ALL })
  })

  it('drops banding pointing at a missing material, with the flag', () => {
    const d = parse(JSON.stringify({ panels: [panel({ banding: { materialId: 'ghost', edges: ALL } })] }))
    expect(d.panels[0].banding).toBeUndefined()
  })

  it('drops banding whose edges are not four booleans', () => {
    const cases: unknown[] = [[true, true, true], [true, true, true, 1], [true, true, true, 'y'], 'all']
    for (const edges of cases) {
      const d = parse(
        JSON.stringify({
          panels: [panel({ banding: { materialId: 'abs2', edges: edges as [boolean, boolean, boolean, boolean] } })],
          bandingMaterials: [BAND],
        }),
      )
      expect(d.panels[0].banding).toBeUndefined()
    }
  })
})
