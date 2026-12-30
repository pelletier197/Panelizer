import { useDesignStore } from '../../store/designStore'
import { Menu } from '../ui/Menu'
import { Button } from '../ui/Button'
import { CONTROL } from '../ui/Field'
import { Hint, Section } from '../ui/Panel'
import { MeasurementInput } from '../ui/MeasurementInput'
import { finishInfo, variantOf } from '../../lib/finishes'
import { MaterialPicker } from './MaterialPicker'
import { swatchStyle } from '../ui/swatchStyle'
import { usePhotos } from '../viewport/photos'
import { usePersistentState } from '../../hooks/usePersistentState'
import { isHexColor } from '../../lib/finishes'
import { bandingCodes, materialCodes } from '../../lib/materialCodes'
import { DEFAULT_BANDING_MILLING } from '../../lib/banding'
import { plural } from '../../lib/plural'
import { UNIT_SUFFIX } from '../../lib/units'
import { useState } from 'react'

/** Custom colours picked lately, offered again in the picker; a UI
 *  preference, not part of any design. */
const RECENT_KEY = 'panelizer.ui.recentColors'
const RECENT_MAX = 8
const reviveRecent = (stored: unknown): string[] | null =>
  Array.isArray(stored) ? stored.filter(isHexColor).slice(0, RECENT_MAX) : null

/** Editor for the design's material lists: the panel materials, and the
 *  banding materials a panel's edges can carry. A material is a name and a
 *  look — a finish and a colour; thickness is set per panel. A banding
 *  material is the same plus a thickness, the one field a panel material
 *  doesn't carry. Each row is compact: its swatch (opening the picker), the
 *  name, and a remove button. */
export function MaterialsPanel() {
  const materials = useDesignStore((s) => s.materials)
  const addMaterial = useDesignStore((s) => s.addMaterial)
  const updateMaterial = useDesignStore((s) => s.updateMaterial)
  const removeMaterial = useDesignStore((s) => s.removeMaterial)
  const moveMaterial = useDesignStore((s) => s.moveMaterial)
  const bandingMaterials = useDesignStore((s) => s.bandingMaterials)
  const addBandingMaterial = useDesignStore((s) => s.addBandingMaterial)
  const updateBandingMaterial = useDesignStore((s) => s.updateBandingMaterial)
  const moveBandingMaterial = useDesignStore((s) => s.moveBandingMaterial)
  const removeBandingMaterial = useDesignStore((s) => s.removeBandingMaterial)
  const panels = useDesignStore((s) => s.panels)
  const unit = useDesignStore((s) => s.unit)
  const precision = useDesignStore((s) => s.precision)
  // The short display codes (see `lib/materialCodes`) — the same labels the
  // parts table shows, so a code reads the same in both places.
  const mCodes = materialCodes(materials)
  const bCodes = bandingCodes(bandingMaterials)
  // A material or band a panel still carries can't be removed (the store
  // refuses too), nor can the last material; its ✕ explains instead.
  // `warned` is the row whose ✕ was pressed while it still had a reason to
  // stay — the message sits under that row until the reason is gone or the
  // ✕ is pressed again.
  const [warned, setWarned] = useState<string | null>(null)
  const materialUsers = (id: string) => panels.filter((p) => p.materialId === id).length
  const bandUsers = (id: string) => panels.filter((p) => p.banding?.materialId === id).length
  usePhotos() // swatches show the finish photo once it arrives
  const [recent, setRecent] = usePersistentState<string[]>(RECENT_KEY, [], reviveRecent)
  const remember = (color: string) =>
    setRecent((list) => [color, ...list.filter((c) => c !== color)].slice(0, RECENT_MAX))

  return (
    <>
      <Section
        title="Materials"
        action={
          <Button size="sm" onClick={addMaterial}>
            + Add
          </Button>
        }
      >
        <div className="flex flex-col gap-1.5">
          {materials.map((m, i) => {
            const used = materialUsers(m.id)
            // Two reasons the ✕ won't delete: panels still name it, or it's
            // the last material. Either way it explains instead — the store
            // refuses both too.
            const why =
              used > 0
                ? usedWarning('Material', used)
                : materials.length === 1
                  ? 'The last material — add another before removing this one.'
                  : null
            return (
              <div key={m.id}>
                <div className="flex items-center gap-1.5">
                  <Menu
                    ariaLabel={`${m.name} look: ${describe(m)}`}
                    label={<span className="block size-4 rounded-xs border border-black/30" style={swatchStyle(m)} />}
                  >
                    {() => (
                      <MaterialPicker
                        material={m}
                        onChange={(patch) => updateMaterial(m.id, patch)}
                        recent={recent}
                        remember={remember}
                        showEdgeLook
                      />
                    )}
                  </Menu>

                  <CodeChip code={mCodes.get(m.id)} title="Material code" />

                  <input
                    type="text"
                    className={CONTROL}
                    value={m.name}
                    onChange={(e) => updateMaterial(m.id, { name: e.target.value })}
                  />

                  <MoveButtons
                    first={i === 0}
                    last={i === materials.length - 1}
                    onMove={(dir) => moveMaterial(m.id, dir)}
                  />

                  <Button
                    variant="dangerGhost"
                    icon
                    aria-label="Remove material"
                    title={why ?? 'Remove material'}
                    onClick={() => (why ? setWarned(warned === m.id ? null : m.id) : removeMaterial(m.id))}
                  >
                    ✕
                  </Button>
                </div>
                {warned === m.id && why && <p className="text-micro mt-1 mb-0 text-ink-dim">{why}</p>}
              </div>
            )
          })}
        </div>
      </Section>

      <Section
        title="Banding"
        action={
          <Button size="sm" onClick={addBandingMaterial}>
            + Add
          </Button>
        }
      >
        {bandingMaterials.length === 0 ? (
          <Hint>
            No banding materials yet. Add the shop's lamination — a name, a look, a thickness —
            and a panel can carry it on its edges.
          </Hint>
        ) : (
          <div className="flex flex-col gap-1.5">
            {bandingMaterials.map((b, i) => {
              const used = bandUsers(b.id)
              return (
                <div key={b.id}>
                  {/* Wraps rather than collapsing the name when the sidebar
                      is too narrow for every inline field. */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Menu
                      ariaLabel={`${b.name} look: ${describe(b)}`}
                      label={<span className="block size-4 rounded-xs border border-black/30" style={swatchStyle(b)} />}
                    >
                      {() => (
                        <MaterialPicker
                          material={b}
                          onChange={(patch) => updateBandingMaterial(b.id, patch)}
                          recent={recent}
                          remember={remember}
                        />
                      )}
                    </Menu>

                    <CodeChip code={bCodes.get(b.id)} title="Banding code" />

                    <input
                      type="text"
                      className={`${CONTROL} min-w-24 flex-1`}
                      value={b.name}
                      onChange={(e) => updateBandingMaterial(b.id, { name: e.target.value })}
                    />

                    {/* Band thickness: a few tenths to a couple of mm — below the
                        working grid, so no snapping (like kerf). Inline with the
                        name like the materials rows: the label goes sr-only so
                        the field stays narrow, the tooltip carries the name. */}
                    <span className="flex shrink-0 items-center gap-1" title="Band thickness">
                      <span className="w-12">
                        <MeasurementInput
                          stacked
                          label="Thick."
                          labelClassName="sr-only"
                          value={b.thickness}
                          unit={unit}
                          precision={precision}
                          min={0.1}
                          onChange={(v) => updateBandingMaterial(b.id, { thickness: v })}
                        />
                      </span>
                      <span className="text-micro text-ink-faint">{UNIT_SUFFIX[unit]}</span>
                    </span>

                    {/* Not the saw's kerf: the factory's chip-free pass around each
                        glued edge — per band, because a band glued by hand
                        inherits none of it. Only a band thicker than this is
                        compensated for. */}
                    <span className="flex shrink-0 items-center gap-1">
                      <span className="w-12">
                        <MeasurementInput
                          stacked
                          label="Milling"
                          labelClassName="sr-only"
                          description="The chip-free glue-area pass the factory's edge-bander leaves around the perimeter. A band thicker than this stands proud and gets trimmed flush, so the cut order loses band − milling per banded edge; a thinner tape's few tenths stay on the edge and nothing is compensated. A band glued by hand carries 0."
                          value={b.milling ?? DEFAULT_BANDING_MILLING}
                          unit={unit}
                          precision={precision}
                          min={0}
                          onChange={(v) => updateBandingMaterial(b.id, { milling: v })}
                        />
                      </span>
                      <span className="text-micro text-ink-faint">{UNIT_SUFFIX[unit]}</span>
                    </span>

                    <MoveButtons
                      first={i === 0}
                      last={i === bandingMaterials.length - 1}
                      onMove={(dir) => moveBandingMaterial(b.id, dir)}
                    />

                    <Button
                      variant="dangerGhost"
                      icon
                      aria-label="Remove banding material"
                      title={used > 0 ? usedWarning('Band', used) : 'Remove banding material'}
                      onClick={() =>
                        used > 0 ? setWarned(warned === b.id ? null : b.id) : removeBandingMaterial(b.id)
                      }
                    >
                      ✕
                    </Button>
                  </div>
                  {warned === b.id && used > 0 && (
                    <p className="text-micro mt-1 mb-0 text-ink-dim">{usedWarning('Band', used)}</p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Section>
    </>
  )
}

/** Up/down arrows for a list row — the shop keeps the most-used definitions
 *  on top. Ids travel with the entry, so panels keep their material; only the
 *  codes renumber. */
function MoveButtons({ first, last, onMove }: { first: boolean; last: boolean; onMove: (dir: -1 | 1) => void }) {
  return (
    <>
      <Button variant="ghost" icon aria-label="Move up" title="Move up" disabled={first} onClick={() => onMove(-1)}>
        ↑
      </Button>
      <Button variant="ghost" icon aria-label="Move down" title="Move down" disabled={last} onClick={() => onMove(1)}>
        ↓
      </Button>
    </>
  )
}

/** A material's short display code (W1, B2…) beside its swatch, so the parts
 *  table's codes can be traced back to their definitions. */
function CodeChip({ code, title }: { code: string | undefined; title: string }) {
  return (
    <span className="w-6 shrink-0 text-right text-micro tabular-nums text-ink-dim" title={title}>
      {code ?? '—'}
    </span>
  )
}

/** Why a used material or band won't go away — the ✕'s tooltip and the
 *  message under its row. */
function usedWarning(what: string, used: number): string {
  return `${what} is used by ${plural(used, 'active panel')} — reassign ${
    used === 1 ? 'it' : 'them'
  } to a different ${what === 'Band' ? 'band' : 'material'} before deleting.`
}

/** A material's look in words: "Oak", "Marble", or "Paint". */
function describe(m: { finish?: Parameters<typeof finishInfo>[0]; variant?: string }): string {
  return variantOf(m.finish, m.variant)?.label ?? finishInfo(m.finish).label
}
