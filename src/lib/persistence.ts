import { newId } from './id'
import type { Cut, Panel } from '../types/panel'
import { defaultGrain } from '../types/panel'
import type { Material } from './materials'
import type { Stock } from './stock'
import type { Unit } from './units'
import { DEFAULT_PRECISION } from './units'
import { defaultMaterials, findMaterial, sanitizeMaterial } from './materials'
import {
  DEFAULT_BANDING_MILLING,
  sanitizeBandingMaterial,
  type BandingMaterial,
} from './banding'
import { DEFAULT_CUT_STYLE, type CutStyle } from './nesting'

const FORMAT = 'panelizer'
const VERSION = 3

/** Default saw kerf and sheet trim margin (mm), used for cutlist nesting. */
export const DEFAULT_KERF = 3
export const DEFAULT_MARGIN = 10

/** What a design is called until it's given a name. */
export const DEFAULT_NAME = 'Untitled project'

/** A full design: its name, panels, the materials they use, the sheet-good
 *  stock to nest them onto, the banding materials its edges can carry,
 *  cutlist settings, and the default display unit. */
export interface Design {
  /** The project's name — shown in the toolbar and the projects list, and used
   *  for the export filename. */
  name: string
  panels: Panel[]
  materials: Material[]
  stocks: Stock[]
  /** Banding materials the panels' edges can carry, a project-wide list like
   *  materials and stocks. Removing one remaps the panels that carried it the
   *  way `removeMaterial` remaps `materialId`. */
  bandingMaterials: BandingMaterial[]
  unit: Unit
  /** Imperial working precision (fraction denominator, e.g. 16 = 1/16"). */
  precision: number
  /** Saw blade width (mm) left between adjacent parts when nesting. */
  kerf: number
  /** Trim margin (mm) kept clear around the edge of each sheet. */
  margin: number
  /** How the cutlist lays parts out: saw-friendly straight cuts, or free. */
  cutStyle: CutStyle
}

/** On-disk / on-wire shape. Kept flat and versioned so older files can be
 *  migrated if the schema changes. */
export interface DesignFile extends Design {
  format: typeof FORMAT
  version: number
}

export function serialize({
  name,
  panels,
  materials,
  stocks,
  bandingMaterials,
  unit,
  precision,
  kerf,
  margin,
  cutStyle,
}: Design): DesignFile {
  return {
    format: FORMAT,
    version: VERSION,
    name,
    unit,
    precision,
    kerf,
    margin,
    cutStyle,
    materials,
    stocks,
    bandingMaterials,
    panels,
  }
}

/** A fresh, empty design with every setting at its default. */
export function emptyDesign(): Design {
  return {
    name: DEFAULT_NAME,
    panels: [],
    materials: defaultMaterials(),
    stocks: [],
    bandingMaterials: [],
    unit: 'mm',
    precision: DEFAULT_PRECISION,
    kerf: DEFAULT_KERF,
    margin: DEFAULT_MARGIN,
    cutStyle: DEFAULT_CUT_STYLE,
  }
}

/** Schema migrations, indexed by the version they upgrade FROM: `migrations[v]`
 *  takes a version-v file to v+1. A file without a readable `version` is
 *  version 1 — the tag and the version were written but never read until
 *  banding, so every such file is a v1 file. */
const migrations: ((file: Record<string, unknown>) => Record<string, unknown>)[] = [
  // 1 → 2, edge banding: back-fill the banding material list.
  (file) => ({ ...file, bandingMaterials: Array.isArray(file.bandingMaterials) ? file.bandingMaterials : [] }),
  // 2 → 3, per-band milling: the design-level pass stops being one number and
  // becomes each band's own — a hand-glued band carries 0, the factory's 0.5
  // lives on the band it was set for. The old single value seeds every band
  // that doesn't carry one of its own.
  (file) => {
    const milling = nonNegativeOr(file.bandingMilling, DEFAULT_BANDING_MILLING)
    const bandingMaterials = Array.isArray(file.bandingMaterials)
      ? file.bandingMaterials.map((b) =>
          b && typeof b === 'object' && typeof (b as { milling?: unknown }).milling !== 'number'
            ? { ...b, milling }
            : b,
        )
      : file.bandingMaterials
    const { bandingMilling: _dropped, ...rest } = file as Record<string, unknown> & { bandingMilling?: unknown }
    return { ...rest, bandingMaterials }
  },
]

/** Parse a design file by its shape, not a format tag: as long as it has a
 *  panels array we try to load it (so files from any past version / name import
 *  fine). Missing materials fall back to the default; a panel pointing at a
 *  missing material is remapped to a valid one; later-added fields (name, grain,
 *  stocks, precision, kerf, margin, cutStyle) are back-filled. Panel thickness is
 *  preserved as-is (it's a panel property, not the material's).
 *
 *  The file's `version` selects the migrations to run before any of that (see
 *  `migrations`); a file without a readable version is version 1.
 *
 *  A file is untrusted input (a shared link especially), so fields that would
 *  break the geometry are checked: a panel whose size, position or axis isn't
 *  usable is dropped, and an unreadable setting falls back to its default.
 *  Throws only when the JSON is unreadable or has no panels array. */
export function parse(json: string): Design {
  let data = JSON.parse(json) as Partial<DesignFile> & Record<string, unknown>
  if (!Array.isArray(data.panels)) {
    throw new Error('This file is not a valid Panelizer design.')
  }

  // The file's version selects the migrations to run; a file without a
  // readable version is version 1 (the version was never read until banding).
  const version = isFiniteNumber(data.version) && data.version >= 1 ? data.version : 1
  for (let v = version; v < VERSION; v++) {
    const step = migrations[v - 1]
    if (step) data = step(data) as Partial<DesignFile> & Record<string, unknown>
  }

  // Materials come from untrusted input too: keep the usable ones, each with a
  // real colour and a finish we know (older files have none: paint).
  const read = Array.isArray(data.materials)
    ? data.materials.map(sanitizeMaterial).filter((m): m is Material => m !== null)
    : []
  const materials = read.length > 0 ? read : defaultMaterials()

  // Banding materials, like materials plus the thickness check that makes them
  // one (older files have none; a hand-edited file may carry a non-array).
  const bandingMaterials = Array.isArray(data.bandingMaterials)
    ? data.bandingMaterials.map((m, i) => sanitizeBandingMaterial(m, i)).filter((m): m is BandingMaterial => m !== null)
    : []
  const bandingIds = new Set(bandingMaterials.map((m) => m.id))

  const panels = data.panels!.filter(isUsablePanel).map((p) => {
    const panel: Panel = {
      ...p,
      id: typeof p.id === 'string' && p.id ? p.id : newId(),
      name: typeof p.name === 'string' ? p.name : 'Panel',
      materialId: findMaterial(materials, p.materialId).id,
      grain: GRAINS.includes(p.grain) ? p.grain : defaultGrain(p.length, p.width),
    }
    // Corner radii are optional: keep four usable numbers, drop anything else
    // (the panel then simply has square corners).
    if (!isCornerRadii(p.corners)) delete panel.corners
    // Only a real "set by hand" survives; anything else means automatic.
    if (p.grainSet !== true) delete panel.grainSet
    // Cuts are optional too: keep the readable ones (which panel cuts it, and
    // for a lap a real axis and side); a cut by a panel that isn't in the file
    // just does nothing.
    const cuts = (Array.isArray(p.cuts) ? p.cuts : [])
      .filter(isCut)
      .map(({ by, half }): Cut => (half ? { by, half: { axis: half.axis, side: half.side } } : { by }))
    if (cuts.length > 0) panel.cuts = cuts
    else delete panel.cuts
    // Banding, like cuts: keep it only when the edges are four booleans and
    // the material it points at is in the file — a band with no material to
    // strip with is dropped with the flag.
    const banding = p.banding
    if (isEdges(banding?.edges) && typeof banding?.materialId === 'string' && bandingIds.has(banding.materialId))
      panel.banding = { materialId: banding.materialId, edges: banding.edges }
    else delete panel.banding
    return panel
  })

  return {
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : DEFAULT_NAME,
    panels,
    materials,
    stocks: Array.isArray(data.stocks) ? data.stocks : [],
    bandingMaterials,
    unit: UNITS.includes(data.unit as Unit) ? (data.unit as Unit) : 'mm',
    precision: positiveOr(data.precision, DEFAULT_PRECISION),
    kerf: nonNegativeOr(data.kerf, DEFAULT_KERF),
    margin: nonNegativeOr(data.margin, DEFAULT_MARGIN),
    cutStyle: data.cutStyle === 'free' ? 'free' : DEFAULT_CUT_STYLE,
  }
}

const AXES: readonly unknown[] = ['x', 'y', 'z']
const GRAINS: readonly unknown[] = ['length', 'width', 'none']
const UNITS: readonly unknown[] = ['mm', 'cm', 'inch']

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const positiveOr = (v: unknown, fallback: number) => (isFiniteNumber(v) && v > 0 ? v : fallback)
const nonNegativeOr = (v: unknown, fallback: number) => (isFiniteNumber(v) && v >= 0 ? v : fallback)

const isCornerRadii = (v: unknown): v is [number, number, number, number] =>
  Array.isArray(v) && v.length === 4 && v.every((r) => isFiniteNumber(r) && r >= 0)

/** Four booleans, or the banding field is dropped. */
const isEdges = (v: unknown): v is [boolean, boolean, boolean, boolean] =>
  Array.isArray(v) && v.length === 4 && v.every((b) => typeof b === 'boolean')

const isCut = (v: unknown): v is Cut => {
  if (typeof v !== 'object' || v === null) return false
  const { by, half } = v as Partial<Cut>
  if (typeof by !== 'string' || !by) return false
  return half === undefined || ([0, 1, 2].includes(half?.axis as number) && (half?.side === 1 || half?.side === -1))
}

/** Whether a stored panel has the geometry the viewport and nesting rely on. */
function isUsablePanel(p: Partial<Panel> | null): p is Panel {
  return (
    typeof p === 'object' &&
    p !== null &&
    AXES.includes(p.normal) &&
    [p.length, p.width, p.thickness].every((v) => isFiniteNumber(v) && v > 0) &&
    Array.isArray(p.position) &&
    p.position.length === 3 &&
    p.position.every(isFiniteNumber)
  )
}

/** A filesystem-safe piece of a file name: lower-cased, with runs of anything
 *  but letters and digits turned into single dashes. Empty if nothing's left. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents: é → e
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

/** A filesystem-safe file name for a design, after its name. */
export function designFilename(name: string): string {
  return `${slugify(name) || 'design'}.panelizer.json`
}

/** Trigger a browser download of some text or bytes as a file. */
export function downloadFile(data: string | Uint8Array, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

/** Trigger a browser download of `data` as a pretty-printed JSON file. */
export function downloadJson(data: unknown, filename: string): void {
  downloadFile(JSON.stringify(data, null, 2), filename, 'application/json')
}

/** Trigger a browser download of the design as a `.panelizer.json` file named
 *  after it. */
export function downloadDesign(design: Design, filename = designFilename(design.name)): void {
  downloadJson(serialize(design), filename)
}
