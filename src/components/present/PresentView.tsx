import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { NeutralToneMapping, Object3D, PCFShadowMap, PerspectiveCamera, Vector3, type Texture } from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { AccumulativeShadows, Environment, Lightformer, OrbitControls, RandomizedLight } from '@react-three/drei'
import type { Panel } from '../../types/panel'
import type { Bounds } from '../../lib/bounds'
import { MM_TO_M, toMetres } from '../../lib/geometry'
import { frameBounds, unionBounds } from '../../lib/framing'
import { findMaterial, type Material } from '../../lib/materials'
import { findBandingMaterial } from '../../lib/banding'
import { parseSolidKey, solidKey, solidsOf } from '../../lib/cuts'
import { downloadFile, slugify } from '../../lib/persistence'
import { useDesignStore } from '../../store/designStore'
import { panelGeometry } from '../viewport/panelGeometry'
import { lookOf, panelSlotLooks } from '../viewport/finishLook'
import { photosLoading, usePhotos } from '../viewport/photos'
import { useEscapeToClose } from '../panels/cutlist/useCutlistModel'
import { Button } from '../ui/Button'
import { cx } from '../ui/cx'

type Vec3 = [number, number, number]

/** The camera directions offered, from the design's centre (+Z is its front). */
const ANGLES: { id: string; label: string; dir: Vec3 }[] = [
  { id: 'three-quarter-left', label: '¾ left', dir: [-1, 0.5, 1.1] },
  { id: 'front', label: 'Front', dir: [0, 0.18, 1] },
  { id: 'three-quarter-right', label: '¾ right', dir: [1, 0.5, 1.1] },
  { id: 'side', label: 'Side', dir: [1, 0.18, 0] },
  { id: 'top', label: 'Top', dir: [0.25, 1.6, 0.7] },
]
const START_ANGLE = 'three-quarter-right'

/** Studio backdrop. */
const BACKGROUND = '#ebe8e3'
/** Exported images are about this wide (px), whatever the screen. */
const EXPORT_WIDTH = 2400
const FOV = 35
/** Key light shadow map resolution (px per side). */
const SHADOW_MAP_PX = 4096
/** How many passes the floor shadow is built up from, one per frame. */
const FLOOR_SHADOW_FRAMES = 80
/** Total strength of the lights the floor shadow is built from. */
const FLOOR_LIGHT = 2.05
const GLIDE_MS = 600

const normalize = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v)
  return v.map((c) => c / l) as Vec3
}

/** Lets the buttons outside the canvas reach into it. */
interface Stage {
  goTo: (dir: Vec3) => void
  capture: () => Promise<Blob | null>
}

/**
 * The design shown as it would look built, to show a customer: real finishes
 * under soft studio light, with shadows that settle over a few seconds. Orbit
 * it freely (mouse or fingers), jump to a preset angle, and save the view as a
 * PNG sharper than the screen.
 */
export function PresentView() {
  const open = useDesignStore((s) => s.presentOpen)
  const setOpen = useDesignStore((s) => s.setPresentOpen)
  useEscapeToClose(open, () => setOpen(false))
  if (!open) return null
  return <Presentation onClose={() => setOpen(false)} />
}

function Presentation({ onClose }: { onClose: () => void }) {
  const name = useDesignStore((s) => s.name)
  const panels = useDesignStore(useShallow((s) => s.panels.filter((p) => !p.hidden)))
  const materials = useDesignStore((s) => s.materials)
  const stage = useRef<Stage | null>(null)
  const [angle, setAngle] = useState(START_ANGLE)
  const [saving, setSaving] = useState(false)

  // The piece as presented: moved to stand on the origin, centred over it.
  // The lights all aim there, so they light it the same wherever it was
  // drawn.
  const placed = useMemo(() => {
    const b = unionBounds(panels)
    if (!b) return null
    const offset: Vec3 = [-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2]
    const move = (v: Vec3) => v.map((c, a) => c + offset[a]) as Vec3
    return { offset, bounds: { min: move(b.min), max: move(b.max) } }
  }, [panels])
  const bounds = placed?.bounds ?? null
  usePhotos()
  // The sharp finishes arrive a moment after opening; until then the everyday
  // ones show, so say so rather than let an image be saved without noticing.
  const sharpening = photosLoading('present')

  const choose = (id: string) => {
    setAngle(id)
    stage.current?.goTo(ANGLES.find((a) => a.id === id)!.dir)
  }

  const save = async () => {
    if (!stage.current) return
    setSaving(true)
    try {
      const blob = await stage.current.capture()
      if (blob) downloadFile(new Uint8Array(await blob.arrayBuffer()), `${slugify(name) || 'panelizer'}-${angle}.png`, 'image/png')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Presentation"
      className="fixed inset-0 z-50 flex flex-col print:hidden"
      style={{ background: BACKGROUND }}
    >
      <header className="flex h-13 shrink-0 items-center gap-3 border-b border-edge bg-surface px-3 md:px-4">
        <h2 className="m-0 min-w-0 flex-1 truncate text-base font-semibold">{name}</h2>
        <Button variant="primary" disabled={saving || !bounds} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save image'}
        </Button>
        <span className="h-6 w-px bg-edge" />
        <Button variant="ghost" icon aria-label="Close" title="Close (Esc)" onClick={onClose}>
          ✕
        </Button>
      </header>

      <div className="relative min-h-0 flex-1">
        {bounds && (
          <Canvas
            // Filtered shadow maps for the piece's own shadows. (Variance
            // shadow maps striped long panels on some GPUs.)
            shadows={{ type: PCFShadowMap }}
            dpr={[1, 2]}
            // Kept so a frame can be read back for saving.
            gl={{ preserveDrawingBuffer: true, antialias: true, toneMapping: NeutralToneMapping }}
            camera={{ fov: FOV, near: 0.01, far: 100 }}
          >
            <color attach="background" args={[BACKGROUND]} />
            <Scene panels={panels} materials={materials} placed={placed!} stage={stage} />
          </Canvas>
        )}

        {sharpening && (
          <p
            role="status"
            className="text-small absolute top-3 left-3 m-0 flex items-center gap-2 rounded-md border border-edge bg-surface/90 px-3 py-1.5 text-ink-dim shadow-lg shadow-black/30"
          >
            <span className="size-2 animate-pulse rounded-full bg-accent" />
            Loading full-quality finishes…
          </p>
        )}

        {/* Preset angles, along the bottom where a thumb reaches them. */}
        <div className="absolute inset-x-0 bottom-3 flex justify-center px-3">
          <div
            className="flex max-w-full gap-1 overflow-x-auto rounded-md border border-edge bg-surface/90 p-1 shadow-lg shadow-black/30"
            role="group"
            aria-label="View angle"
          >
            {ANGLES.map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={angle === a.id}
                className={cx(
                  'shrink-0 cursor-pointer rounded border px-3 py-1.5 text-sm whitespace-nowrap transition-colors',
                  angle === a.id
                    ? 'border-accent bg-accent text-white'
                    : 'border-transparent bg-transparent text-ink-dim hover:bg-surface-2 hover:text-ink',
                )}
                onClick={() => choose(a.id)}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function Scene({
  panels,
  materials,
  placed: { bounds, offset },
  stage,
}: {
  panels: Panel[]
  materials: Material[]
  /** The piece's bounds once standing on the origin, and how far (mm) its
   *  panels move to get there. */
  placed: { bounds: Bounds; offset: Vec3 }
  stage: React.RefObject<Stage | null>
}) {
  const { gl, scene, camera, size, invalidate } = useThree()
  const controls = useThree((s) => s.controls) as { target: Vector3; update: () => void } | null

  // When a finish's photo arrives its panels get a new material; the floor
  // shadow (below) must start over to pick it up, so re-render with them.
  usePhotos()
  // Joints are cut from every panel, hidden ones too.
  const solids = solidsOf(useDesignStore((s) => s.panels))

  // Scene sizes, in metres.
  const centre = new Vector3(...toMetres(bounds.min.map((v, a) => (v + bounds.max[a]) / 2) as Vec3))
  const floor = bounds.min[1] * MM_TO_M
  const radius = (Math.hypot(...bounds.max.map((v, a) => v - bounds.min[a])) / 2) * MM_TO_M
  // What the key light aims at. Its shadows are only worked out within two
  // radii of this point, so it must be the piece's centre — aimed anywhere
  // else, the shadow comes out cut off.
  const aim = useMemo(() => new Object3D(), [])
  aim.position.copy(centre)

  // The stage's actions run from buttons outside the canvas, at any time:
  // they read the latest canvas state through this ref.
  const latest = useRef({ gl, scene, camera, size, invalidate, controls, bounds })
  useEffect(() => {
    latest.current = { gl, scene, camera, size, invalidate, controls, bounds }
  })

  const glide = useRef(0)
  useEffect(() => {
    const view = (dir: Vec3) => {
      const { size, bounds } = latest.current
      const aspect = size.width / Math.max(1, size.height)
      const goal = frameBounds(bounds, normalize(dir), FOV, aspect)
      return { target: new Vector3(...toMetres(goal.target)), position: new Vector3(...toMetres(goal.position)) }
    }

    stage.current = {
      goTo: (dir) => {
        const { controls, camera, invalidate } = latest.current
        if (!controls) return
        const to = view(dir)
        const fromTarget = controls.target.clone()
        const fromPos = camera.position.clone()
        cancelAnimationFrame(glide.current)
        const start = performance.now()
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / GLIDE_MS)
          const ease = 1 - (1 - t) ** 3
          controls.target.lerpVectors(fromTarget, to.target, ease)
          camera.position.lerpVectors(fromPos, to.position, ease)
          controls.update()
          invalidate()
          if (t < 1) glide.current = requestAnimationFrame(step)
        }
        glide.current = requestAnimationFrame(step)
      },
      // Render once at a higher pixel ratio and read it back, then put the
      // screen's own resolution back.
      capture: async () => {
        const { gl, scene, camera, size } = latest.current
        const previous = gl.getPixelRatio()
        gl.setPixelRatio(Math.min(4, Math.max(previous, EXPORT_WIDTH / size.width)))
        gl.render(scene, camera)
        const blob = await new Promise<Blob | null>((resolve) => gl.domElement.toBlob(resolve, 'image/png'))
        gl.setPixelRatio(previous)
        gl.render(scene, camera)
        return blob
      },
    }

    // Start on the default angle, already in place, once the controls exist.
    const { controls, camera } = latest.current
    if (controls && camera instanceof PerspectiveCamera) {
      const first = view(ANGLES.find((a) => a.id === START_ANGLE)!.dir)
      controls.target.copy(first.target)
      camera.position.copy(first.position)
      controls.update()
    }
    return () => cancelAnimationFrame(glide.current)
  }, [controls, stage])

  return (
    <>
      {/* Soft studio light from big light panels around the model — built in
          the scene, so nothing is downloaded — plus a key light for the model's
          own shadows. */}
      {/* Bright enough that a white finish reads white (light here is in
          physical units: a surface takes in 1/π of it). */}
      <Environment resolution={256} environmentIntensity={1.2}>
        {/* A soft surround, as in a real studio: metal shows only what it
            reflects, and against black it would render black. */}
        <color attach="background" args={['#a49f97']} />
        <Lightformer form="rect" intensity={2.2} position={[0, 4, 3]} scale={[8, 4, 1]} />
        <Lightformer form="rect" intensity={1.2} position={[-5, 2, -1]} rotation-y={Math.PI / 2} scale={[6, 3, 1]} />
        <Lightformer form="rect" intensity={1.2} position={[5, 2, -1]} rotation-y={-Math.PI / 2} scale={[6, 3, 1]} />
        <Lightformer form="rect" intensity={0.6} position={[0, 3, -5]} scale={[10, 3, 1]} />
        <Lightformer form="rect" intensity={0.8} position={[0, -2, 0]} rotation-x={-Math.PI / 2} scale={[10, 10, 1]} color="#f2ede4" />
      </Environment>
      <directionalLight
        castShadow
        // High overhead and a little in front, as in a product shot: the
        // piece shadows itself, inside under the top and behind its parts. (Its
        // shadow on the floor is the soft one built up below.)
        position={[centre.x + radius * 0.8, floor + radius * 6, centre.z + radius * 2.2]}
        intensity={2}
        shadow-mapSize={[SHADOW_MAP_PX, SHADOW_MAP_PX]}
        shadow-bias={-0.0001}
        shadow-radius={3}
        // Offset along the surface normal by about two shadow-map texels: a
        // texel covers (4 × radius) / SHADOW_MAP_PX here, so a long piece needs
        // more. Too little and flat faces shadow themselves in stripes.
        shadow-normalBias={((radius * 4) / SHADOW_MAP_PX) * 2}
        shadow-camera-left={-radius * 2}
        shadow-camera-right={radius * 2}
        shadow-camera-top={radius * 2}
        shadow-camera-bottom={-radius * 2}
        shadow-camera-near={0.01}
        shadow-camera-far={radius * 12}
        target={aim}
      />
      <primitive object={aim} />

      <group position={toMetres(offset)}>
        {/* Hidden panels aren't shown, but still cut the ones they join. */}
        {panels.map((p) => (
          <PresentPanel
            key={p.id}
            panel={p}
            solid={solidKey(p, solids.get(p.id))}
            material={findMaterial(materials, p.materialId)}
          />
        ))}
      </group>

      {/* The shadow on the floor, as a softbox casts it: built up over a second
          or so from lights spread around the key light's direction, and a few
          from all over the room, so it is crisp where the piece touches the
          floor, soft further out, and darkest underneath. */}
      <HideEnvironment />
      <AccumulativeShadows
        temporal
        frames={FLOOR_SHADOW_FRAMES}
        scale={radius * 4}
        position={[0, 0.0005, 0]}
        color="#3a332b"
        colorBlend={1.5}
        opacity={0.9}
        alphaTest={0.85}
      >
        <RandomizedLight
          amount={8}
          position={[radius * 0.8, radius * 6, radius * 2.2]}
          radius={radius * 2}
          ambient={0.35}
          // Dim enough that open floor builds up to just past the shadow's
          // cut-off (alphaTest, ~0.85 over three channels): darkness then
          // follows how much light is blocked, rather than only the
          // fully-blocked core showing.
          intensity={FLOOR_LIGHT}
          size={radius * 2}
          near={0.01}
          far={radius * 12}
          mapSize={1024}
          bias={0.0005}
        />
      </AccumulativeShadows>
      <RestoreEnvironment />

      <OrbitControls
        makeDefault
        enableDamping
        // Stay above the floor the model stands on.
        maxPolarAngle={Math.PI / 2 - 0.02}
        minDistance={radius * 0.6}
        maxDistance={radius * 12}
      />
    </>
  )
}

/**
 * The floor shadow builds up a map of the light reaching the floor from its
 * own lights, during its frame callback; the studio environment's even light
 * from all around would wash every shadow out of it. These two, placed either
 * side of it, take the environment away for that callback and put it back
 * before the frame is drawn. (Frame callbacks run in the order they were
 * registered, which for siblings is the order they're written in.)
 */
let heldEnvironment: Texture | null = null

function HideEnvironment() {
  const scene = useThree((s) => s.scene)
  useFrame(() => {
    heldEnvironment = scene.environment
    scene.environment = null
  })
  return null
}

function RestoreEnvironment() {
  const scene = useThree((s) => s.scene)
  useFrame(() => {
    scene.environment = heldEnvironment
  })
  return null
}

/** One panel, in its finish under realistic light, casting and catching shadows. */
const PresentPanel = memo(function PresentPanel({
  panel,
  solid,
  material,
}: {
  panel: Panel
  solid: string
  material: Material
}) {
  const bandingMaterials = useDesignStore((s) => s.bandingMaterials)
  const band = findBandingMaterial(bandingMaterials, panel.banding)
  const bandEdges = panel.banding?.edges
  const geometry = useMemo(
    () =>
      panelGeometry(panel, parseSolidKey(solid), {
        bandEdges,
        edgeLook: material.edgeLook,
        bandThickness: band?.thickness,
      }),
    [panel, solid, material, bandEdges, band?.thickness],
  )
  useEffect(() => () => geometry.dispose(), [geometry])
  usePhotos() // re-render when the finish's photo arrives
  const slots = panelSlotLooks(lookOf(material, true), panel, material, bandingMaterials, true)
  return (
    <mesh geometry={geometry} position={toMetres(panel.position)} castShadow receiveShadow>
      {/* The face, then one material per edge and per band — the geometry's
          groups (see panelGeometry), as in the editing viewport. */}
      {slots.map((slot, i) => {
        const l = slot ?? slots[0]!
        return (
          <meshStandardMaterial
            // A texture coming or going needs the shader rebuilt.
            key={`${i}:${l.map?.uuid ?? 'flat'}:${l.normalMap?.uuid ?? ''}:${l.roughnessMap?.uuid ?? ''}`}
            attach={`material-${i}`}
            color={l.color}
            map={l.map}
            normalMap={l.normalMap}
            normalScale={l.normalScale}
            roughnessMap={l.roughnessMap}
            roughness={l.roughness}
            metalness={l.metalness}
          />
        )
      })}
    </mesh>
  )
})

