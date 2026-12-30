import type { Material } from '../lib/materials'
import type { Stock } from '../lib/stock'
import type { Unit } from '../lib/units'
import type { CutStyle } from '../lib/nesting'
import { repairPrecision } from '../lib/repair'
import { createMaterial } from '../lib/materials'
import { createBandingMaterial } from '../lib/banding'
import type { BandingMaterial } from '../lib/banding'
import { createStock } from '../lib/stock'
import type { Slice } from './types'

/** Everything in the design but its panels: materials, banding materials,
 *  sheet stock, units and cutlist settings, and the project's name. Each
 *  change is one undo step. */
export interface DocumentSlice {
  addMaterial: () => void
  updateMaterial: (id: string, patch: Partial<Material>) => void
  /** Swap a material with its neighbour — the shop keeps the most-used
   *  definitions on top. Ids travel with the entry, so panels keep the
   *  material they name; only the display codes renumber. */
  moveMaterial: (id: string, dir: -1 | 1) => void
  removeMaterial: (id: string) => void

  addBandingMaterial: () => void
  updateBandingMaterial: (id: string, patch: Partial<BandingMaterial>) => void
  moveBandingMaterial: (id: string, dir: -1 | 1) => void
  removeBandingMaterial: (id: string) => void

  addStock: (materialId: string, thickness?: number) => void
  updateStock: (id: string, patch: Partial<Stock>) => void
  removeStock: (id: string) => void

  setUnit: (unit: Unit) => void
  /** Set the imperial working precision (fraction denominator). Snaps existing
   *  geometry to the new, coarser/finer grid too (via fixPrecision). */
  setPrecision: (precision: number) => void
  /** Switch the document unit AND convert the geometry onto the new unit's grid
   *  (snap sizes, close gaps). Lossy across systems (mm↔inch); the UI confirms
   *  first. One undo step. */
  convertUnit: (unit: Unit) => void
  /** Heal drift in the current unit: snap sizes to the exact grid and close
   *  hairline gaps at joints so parts add up exactly. One undo step. */
  fixPrecision: () => void
  setKerf: (mm: number) => void
  setMargin: (mm: number) => void
  setBandingMilling: (mm: number) => void
  setCutStyle: (style: CutStyle) => void
  /** Rename the project (one undo step, like any other edit). */
  setName: (name: string) => void
}

export const documentSlice: Slice<DocumentSlice> = (_set, get, { commit }) => ({
  addMaterial: () => {
    commit({ materials: [...get().materials, createMaterial(get().materials.length)] })
  },

  updateMaterial: (id, patch) => {
    commit({ materials: get().materials.map((m) => (m.id === id ? { ...m, ...patch } : m)) })
  },

  moveMaterial: (id, dir) => {
    const list = get().materials
    const i = list.findIndex((m) => m.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return
    const next = [...list]
    ;[next[i], next[j]] = [next[j], next[i]]
    commit({ materials: next })
  },

  // A material a panel still carries can't go away — the list says so on
  // its ✕ (reassign those panels first), and the action refuses too. Stocks
  // may still reference it (the guard is the panels'); they fall back to the
  // first remaining material, as before.
  removeMaterial: (id) => {
    if (get().panels.some((p) => p.materialId === id)) return
    const remaining = get().materials.filter((m) => m.id !== id)
    if (remaining.length === 0) return
    const fallback = remaining[0].id
    commit({
      materials: remaining,
      stocks: get().stocks.map((s) => (s.materialId === id ? { ...s, materialId: fallback } : s)),
    })
  },

  addBandingMaterial: () => {
    commit({ bandingMaterials: [...get().bandingMaterials, createBandingMaterial(get().bandingMaterials.length)] })
  },

  updateBandingMaterial: (id, patch) => {
    commit({ bandingMaterials: get().bandingMaterials.map((m) => (m.id === id ? { ...m, ...patch } : m)) })
  },

  moveBandingMaterial: (id, dir) => {
    const list = get().bandingMaterials
    const i = list.findIndex((m) => m.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return
    const next = [...list]
    ;[next[i], next[j]] = [next[j], next[i]]
    commit({ bandingMaterials: next })
  },

  // Same guard as materials: a band a panel carries stays until those panels
  // move to another band (or to none). The list may still empty out — unlike
  // materials, nothing needs one to exist.
  removeBandingMaterial: (id) => {
    if (get().panels.some((p) => p.banding?.materialId === id)) return
    commit({ bandingMaterials: get().bandingMaterials.filter((m) => m.id !== id) })
  },

  addStock: (materialId, thickness) => {
    commit({ stocks: [...get().stocks, createStock(materialId, thickness, get().unit)] })
  },

  updateStock: (id, patch) => {
    commit({ stocks: get().stocks.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
  },

  removeStock: (id) => {
    commit({ stocks: get().stocks.filter((s) => s.id !== id) })
  },

  setUnit: (unit) => commit({ unit }),

  setPrecision: (precision) => {
    // Re-snap geometry onto the new precision grid so everything stays exact.
    commit({ precision, panels: repairPrecision(get().panels, get().unit, precision) })
  },

  convertUnit: (unit) => {
    // Snap all geometry onto the new unit's grid so values stay exact fractions
    // in the unit you're now working in, and close any gaps the snap opens.
    commit({ unit, panels: repairPrecision(get().panels, unit, get().precision) })
  },

  fixPrecision: () => {
    const { panels, unit, precision } = get()
    if (panels.length > 0) commit({ panels: repairPrecision(panels, unit, precision) })
  },
  setKerf: (kerf) => commit({ kerf: Math.max(0, kerf) }),
  setMargin: (margin) => commit({ margin: Math.max(0, margin) }),
  setBandingMilling: (bandingMilling) => commit({ bandingMilling: Math.max(0, bandingMilling) }),
  setCutStyle: (cutStyle) => commit({ cutStyle }),

  setName: (name) => commit({ name }),
})
