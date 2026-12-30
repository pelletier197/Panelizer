import type { Panel } from '../types/panel'
import type { Material } from './materials'
import { findMaterial } from './materials'
import { bandingMeters, cutSize, edgesKey, findBandingMaterial, transposeEdges, type BandingMaterial } from './banding'
import { bandingCodes, materialCodes } from './materialCodes'
import { formatMeasurement, roundToUnitGrid, UNIT_SUFFIX, type Unit } from './units'
import { cornerKey, cornerRadii, type CornerRadii } from './rounding'

/** One line of the parts list: a group of identical parts and how many are needed. */
export interface PartRow {
  length: number
  width: number
  thickness: number
  material: string
  /** The material's short display code (see `lib/materialCodes`) — what the
   *  parts table shows; the full name rides beside it as a tooltip. */
  materialCode: string
  color: string
  quantity: number
  parts: string[]
  /** Ids of the panels in this group, so a row can select them in the scene. */
  ids: string[]
  /** Corner radii (mm) when the part is rounded, in the row's frame (length
   *  first). Absent for square-cornered parts. */
  corners?: CornerRadii
  /** Edge banding when the part carries it: the band's code, name and
   *  thickness, and how much band one part needs in metres. Absent for a raw
   *  edge. */
  banding?: { code: string; name: string; thickness: number; metres: number }
}

/** Group panels that share the same size and material into countable rows.
 *  Face dimensions are normalised (longest side first) so a 600x400 and a
 *  400x600 panel are recognised as the same part. Sizes are compared at the
 *  document's display resolution (snapped to the unit grid): if two parts *read*
 *  as the same 13 1/2", they group — no sub-fraction mismatch keeps look-alike
 *  parts apart. The row reports those grid-snapped sizes — the CUT sizes, so
 *  a banded row lists what the saw actually sees (see `lib/banding.ts`).
 *
 *  Rounded corners are part of a part's identity, compared the way a board can
 *  be handled: turned end for end or flipped over, it's the same part (see
 *  `cornerKey`). Banding is too: the banding material, the edge flags (canonically,
 *  `edgesKey`) and the cut dimensions together decide the row. */
export function buildParts(
  panels: Panel[],
  materials: Material[],
  bandingMaterials: BandingMaterial[],
  unit: Unit,
  precision: number,
  bandingMilling: number,
): PartRow[] {
  const rows = new Map<string, PartRow>()
  const mCodes = materialCodes(materials)
  const bCodes = bandingCodes(bandingMaterials)
  // Cut sizes report to a tenth of a millimetre: banding shaves fractional
  // amounts (a 2 mm band against a 0.5 mm milling leaves 98.5 in a 100), and
  // the 1 mm grid would round that to 99. Imperial keeps its fraction grid.
  const grid = (mm: number) =>
    unit === 'inch' ? roundToUnitGrid(mm, unit, precision) : Math.round(mm * 10) / 10

  for (const panel of panels) {
    const band = findBandingMaterial(bandingMaterials, panel.banding)
    // The row reports the cut order: the band's thickness comes off the edges
    // it runs along (see `cutSize`).
    const cut = cutSize(panel, band, bandingMilling)
    const [length, width] = [grid(cut.length), grid(cut.width)].sort((a, b) => b - a)
    const thickness = grid(panel.thickness)
    const material = findMaterial(materials, panel.materialId)
    // Radii in the row's frame: if the width became the length, the face is
    // transposed, which swaps corners 1 and 3.
    const [r0, r1, r2, r3] = cornerRadii(panel).map(grid)
    const radii: CornerRadii = panel.width > panel.length ? [r0, r3, r2, r1] : [r0, r1, r2, r3]
    // Edge flags transpose the same way the corners do.
    const edges = panel.banding
      ? panel.width > panel.length
        ? transposeEdges(panel.banding.edges)
        : panel.banding.edges
      : undefined
    const rounded = radii.some((r) => r > 0)
    const key =
      `${length}x${width}x${thickness}@${material.id}` +
      `#${cornerKey(radii, length === width)}` +
      `#${band?.id ?? '-'}/${edgesKey(edges, length === width)}`

    const row = rows.get(key)
    if (row) {
      row.quantity += 1
      row.parts.push(panel.name)
      row.ids.push(panel.id)
    } else {
      rows.set(key, {
        length,
        width,
        thickness,
        material: material.name,
        materialCode: mCodes.get(material.id) ?? '—',
        color: material.color,
        quantity: 1,
        parts: [panel.name],
        ids: [panel.id],
        ...(rounded && { corners: radii }),
        ...(band && {
          banding: {
            code: bCodes.get(band.id) ?? '—',
            name: band.name,
            thickness: band.thickness,
            metres: bandingMeters(panel, band, bandingMilling) / 1000,
          },
        }),
      })
    }
  }

  return [...rows.values()].sort(
    (a, b) => b.length - a.length || b.width - a.width || b.thickness - a.thickness,
  )
}

/** The distinct panel names in a row, joined for display. Usually one name
 *  ("Side"); several show when differently-named panels share a size. */
export function partNames(names: string[]): string {
  return [...new Set(names)].join(', ')
}

/** One CSV text field: always quoted, with embedded quotes doubled (RFC 4180),
 *  so commas, quotes and inch fractions in names survive. */
const csvText = (value: string): string => `"${value.replace(/"/g, '""')}"`

/** Render the parts list as CSV text (dimensions in `unit`), ready to paste
 *  into a spreadsheet. Inch fractions are quoted so the "/" survives the CSV.
 *  Corner radii go next, in corner order (see `lib/rounding`), blank for a
 *  square-cornered part; the banding columns close the row, blank for a part
 *  with no band. */
export function partsToCsv(rows: PartRow[], unit: Unit): string {
  const u = UNIT_SUFFIX[unit]
  const header = [
    'Qty',
    'Part',
    `Length (${u})`,
    `Width (${u})`,
    `Thickness (${u})`,
    'Material',
    `Corner radii (${u})`,
    'Banding',
    `Band thickness (${u})`,
    'Banding (m)',
  ]
  const lines = rows.map((r) =>
    [
      r.quantity,
      csvText(partNames(r.parts)),
      csvText(formatMeasurement(r.length, unit)),
      csvText(formatMeasurement(r.width, unit)),
      csvText(formatMeasurement(r.thickness, unit)),
      csvText(r.material),
      csvText(r.corners ? r.corners.map((c) => formatMeasurement(c, unit)).join(' / ') : ''),
      csvText(r.banding?.name ?? ''),
      csvText(r.banding ? formatMeasurement(r.banding.thickness, unit) : ''),
      csvText(r.banding ? String(Math.round(r.banding.metres * 1000) / 1000) : ''),
    ].join(','),
  )
  return [header.join(','), ...lines].join('\n')
}