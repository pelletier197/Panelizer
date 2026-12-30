import type { Material } from './materials'
import type { BandingMaterial } from './banding'
import type { Finish } from './finishes'

/** Short display labels for the materials lists and the parts table, where a
 *  full name ("Cant ABS 2mm Eucalipt Maro") never fits the column. Derived at
 *  render time, never stored: a material's code is its finish's letter plus
 *  its number among the materials sharing that finish, in list order. Panels
 *  reference materials by id, so reordering or removing simply renumbers the
 *  labels — a panel keeps riding the material it names, whatever that
 *  material's code reads that day. */

/** The series letter per finish. A material without a finish is paint. */
const LETTER: Record<Finish, string> = { paint: 'P', wood: 'W', stone: 'S', metal: 'M' }

/** id → code for the panel materials: W1, W2… through the wood finishes,
 *  P… for paint (the default), S…, M… likewise. */
export function materialCodes(materials: Material[]): Map<string, string> {
  const counts = new Map<Finish, number>()
  const codes = new Map<string, string>()
  for (const m of materials) {
    const finish = m.finish ?? 'paint'
    const n = (counts.get(finish) ?? 0) + 1
    counts.set(finish, n)
    codes.set(m.id, `${LETTER[finish]}${n}`)
  }
  return codes
}

/** id → code for the banding materials: B1, B2… in list order. Bands keep one
 *  series whatever their finish — the shop thinks of them as one list. */
export function bandingCodes(bands: BandingMaterial[]): Map<string, string> {
  const codes = new Map<string, string>()
  bands.forEach((b, i) => codes.set(b.id, `B${i + 1}`))
  return codes
}
