/**
 * Properties panel — editor for the selected object's transform + material,
 * plus a scene-wide lighting section. Every edit here is a `user`-sourced
 * command through the same `applyCommand` pipeline the gizmo uses, so it
 * creates/refreshes the same property locks and runs through the validator.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useSceneStore } from '../scene/store.ts'
import type { Transform, Vector3 } from '../scene/schema.ts'
import type { LightType } from '../scene/schema.ts'
import { getCameraStateAtFrame, getObjectStateAtFrame } from '../scene/selectors.ts'
import { CAMERA_PSEUDO_ID } from '../viewport/cameraSelection.ts'
import { clearPaintCanvas, ensurePaintTexture, getPaintCanvas } from '../paint/paintCanvas.ts'
import { usePaintStore } from '../paint/paintStore.ts'
import { useAssetStore } from '../assets/import.ts'

function NumberField({
  label,
  value,
  onCommit,
  step = 0.1,
}: {
  label: string
  value: number
  onCommit: (v: number) => void
  step?: number
}) {
  const [text, setText] = useState(value.toFixed(3))
  // Keep the field in sync with external updates (e.g. gizmo drags) while
  // the user isn't actively typing in it.
  const [focused, setFocused] = useState(false)
  if (!focused && text !== value.toFixed(3)) {
    setText(value.toFixed(3))
  }
  return (
    <label className="flex items-center gap-1 text-[10px] text-zinc-400">
      <span className="w-3 shrink-0 uppercase text-zinc-500">{label}</span>
      <input
        type="number"
        step={step}
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setFocused(false)
          const n = Number(text)
          if (!Number.isNaN(n)) onCommit(n)
          else setText(value.toFixed(3))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-right text-xs text-zinc-100 focus:outline-none focus:ring-1 focus:ring-sky-700"
      />
    </label>
  )
}

function Vector3Row({
  label,
  value,
  onChange,
  step = 0.1,
}: {
  label: string
  value: Vector3
  onChange: (v: Vector3) => void
  step?: number
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-14 shrink-0 text-[10px] uppercase tracking-wide text-zinc-500">{label}</span>
      <div className="grid flex-1 grid-cols-3 gap-1">
        <NumberField label="x" value={value.x} step={step} onCommit={(x) => onChange({ ...value, x })} />
        <NumberField label="y" value={value.y} step={step} onCommit={(y) => onChange({ ...value, y })} />
        <NumberField label="z" value={value.z} step={step} onCommit={(z) => onChange({ ...value, z })} />
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-zinc-800 px-3 py-2">
      <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{title}</h3>
      <div className="space-y-1.5">{children}</div>
    </section>
  )
}

/**
 * "Draw directly on the model" — toggles paint mode for this object (see
 * src/viewport/usePaintHandlers.ts for the actual stamping, done via r3f
 * pointer events' UV coordinates) and exposes brush controls while it's on.
 * Painting is just another material.map edit under the hood, so it reuses
 * the exact same asset/lock machinery "Use as map" already does.
 */
function TexturePaintSection({ objectId, baseColor }: { objectId: string; baseColor: string }) {
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const mapAssetId = useSceneStore((s) => s.scene.objects.find((o) => o.id === objectId)?.material.map)
  const paintObjectId = usePaintStore((s) => s.objectId)
  const color = usePaintStore((s) => s.color)
  const size = usePaintStore((s) => s.size)
  const opacity = usePaintStore((s) => s.opacity)
  const start = usePaintStore((s) => s.start)
  const stop = usePaintStore((s) => s.stop)
  const setColor = usePaintStore((s) => s.setColor)
  const setSize = usePaintStore((s) => s.setSize)
  const setOpacity = usePaintStore((s) => s.setOpacity)
  const isPainting = paintObjectId === objectId

  // Selecting a different object (or deselecting) should end painting on
  // this one — otherwise it'd stay active, invisibly, for an object no
  // longer shown in Properties, and keep the viewport's orbit disabled.
  useEffect(() => {
    return () => {
      if (usePaintStore.getState().objectId === objectId) usePaintStore.getState().stop()
    }
  }, [objectId])

  return (
    <Section title="Texture Paint">
      {!isPainting ? (
        <button
          type="button"
          onClick={() => {
            // Create (or reuse) the paintable canvas right away so the first
            // visible thing after clicking is a texture already applied —
            // not an empty toggle that only does something once you drag.
            ensurePaintTexture(objectId, mapAssetId, baseColor, applyCommand)
            start(objectId)
          }}
          className="w-full rounded bg-sky-700 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-sky-600"
        >
          🖌 Paint on model
        </button>
      ) : (
        <>
          <p className="text-[10px] text-sky-400">Click and drag on the model in the viewport to paint.</p>
          <label className="flex items-center justify-between text-[10px] text-zinc-400">
            <span className="uppercase">Brush color</span>
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-5 w-10 cursor-pointer rounded border border-zinc-700 bg-transparent"
            />
          </label>
          <label className="flex items-center gap-2 text-[10px] text-zinc-400">
            <span className="w-16 shrink-0 uppercase">Size</span>
            <input
              type="range"
              min={4}
              max={300}
              step={1}
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
              className="flex-1"
            />
            <span className="w-8 shrink-0 text-right font-mono">{size}</span>
          </label>
          <label className="flex items-center gap-2 text-[10px] text-zinc-400">
            <span className="w-16 shrink-0 uppercase">Opacity</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              className="flex-1"
            />
            <span className="w-8 shrink-0 text-right font-mono">{opacity.toFixed(2)}</span>
          </label>
          <div className="flex gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => {
                const canvas = getPaintCanvas(mapAssetId)
                if (canvas) clearPaintCanvas(canvas.canvas, canvas.texture, baseColor)
              }}
              className="flex-1 rounded border border-zinc-700 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => stop()}
              className="flex-1 rounded bg-sky-700 px-2 py-1 text-[10px] font-medium text-white hover:bg-sky-600"
            >
              Done
            </button>
          </div>
        </>
      )}
    </Section>
  )
}

/**
 * Rigged/skinned animation — Blender/game-engine style bone animation,
 * distinct from the position/rotation/scale Keyframe system the rest of
 * Properties edits. Only meaningful for `type: 'asset'` objects (a
 * primitive has no skeleton). Lets the user pick a clip baked into the
 * object's own model, or one from a different imported asset entirely
 * (e.g. a Mixamo "without skin" animation file) — the latter only looks
 * right when both share bone names, which is the case when both came from
 * Mixamo for the same character.
 */
function RigAnimationSection({ objectId }: { objectId: string }) {
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const object = useSceneStore((s) => s.scene.objects.find((o) => o.id === objectId))
  const assets = useAssetStore((s) => s.assets)

  if (!object) return null
  const animatableAssets = Object.values(assets).filter((a) => a.kind === 'model' && a.animations && a.animations.length > 0)
  if (animatableAssets.length === 0) return null

  const animation = object.animation
  const clipSourceId = animation?.clipAssetRef ?? object.assetRef ?? ''
  const clipSourceAsset = assets[clipSourceId]
  const clipsForSource = clipSourceAsset?.animations ?? []

  const commit = (fields: Partial<{ clipAssetRef: string; clipName: string; startFrame: number; speed: number; loop: boolean }>) => {
    const nextClipAssetRef = fields.clipAssetRef ?? animation?.clipAssetRef
    const nextClipName = fields.clipName ?? animation?.clipName ?? clipsForSource[0]?.name
    if (!nextClipName) return
    applyCommand(
      {
        action: 'set_animation',
        payload: {
          objectId,
          clipAssetRef: nextClipAssetRef === object.assetRef ? undefined : nextClipAssetRef,
          clipName: nextClipName,
          startFrame: fields.startFrame ?? animation?.startFrame ?? 0,
          speed: fields.speed ?? animation?.speed ?? 1,
          loop: fields.loop ?? animation?.loop ?? true,
        },
      },
      'user',
    )
  }

  return (
    <Section title="Rigged Animation">
      <label className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
        <span className="uppercase">Source</span>
        <select
          value={clipSourceId}
          onChange={(e) => {
            const src = assets[e.target.value]
            commit({ clipAssetRef: e.target.value, clipName: src?.animations?.[0]?.name })
          }}
          className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-right text-[10px] text-zinc-100"
        >
          {object.assetRef && assets[object.assetRef]?.animations && assets[object.assetRef]!.animations!.length > 0 && (
            <option value={object.assetRef}>{assets[object.assetRef]?.name} (own model)</option>
          )}
          {animatableAssets
            .filter((a) => a.id !== object.assetRef)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </select>
      </label>
      <label className="flex items-center justify-between gap-2 text-[10px] text-zinc-400">
        <span className="uppercase">Clip</span>
        <select
          value={animation?.clipName ?? ''}
          onChange={(e) => commit({ clipName: e.target.value })}
          className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-right text-[10px] text-zinc-100"
        >
          {!animation && <option value="">— none —</option>}
          {clipsForSource.map((c) => (
            <option key={c.name} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {animation && (
        <>
          <NumberField label="start" value={animation.startFrame} step={1} onCommit={(v) => commit({ startFrame: v })} />
          <label className="flex items-center gap-2 text-[10px] text-zinc-400">
            <span className="w-16 shrink-0 uppercase">Speed</span>
            <input
              type="range"
              min={0.1}
              max={3}
              step={0.1}
              value={animation.speed}
              onChange={(e) => commit({ speed: Number(e.target.value) })}
              className="flex-1"
            />
            <span className="w-8 shrink-0 text-right font-mono">{animation.speed.toFixed(1)}</span>
          </label>
          <label className="flex items-center gap-1.5 text-[10px] text-zinc-400">
            <input
              type="checkbox"
              checked={animation.loop}
              onChange={(e) => commit({ loop: e.target.checked })}
              className="cursor-pointer"
            />
            <span className="uppercase">Loop</span>
          </label>
          <button
            type="button"
            onClick={() => applyCommand({ action: 'clear_animation', payload: { objectId } }, 'user')}
            className="w-full rounded border border-zinc-700 px-2 py-1 text-[10px] text-zinc-300 hover:bg-zinc-800"
          >
            Stop animation
          </button>
        </>
      )}
      {!animation && (
        <button
          type="button"
          onClick={() => commit({})}
          className="w-full rounded bg-sky-700 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-sky-600"
        >
          ▶ Play "{clipsForSource[0]?.name}"
        </button>
      )}
    </Section>
  )
}

function ObjectProperties({ objectId }: { objectId: string }) {
  const object = useSceneStore((s) => s.scene.objects.find((o) => o.id === objectId))
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const lastError = useSceneStore((s) => s.lastError)
  const scene = useSceneStore((s) => s.scene)
  const currentFrame = useSceneStore((s) => s.currentFrame)

  if (!object) return null
  const { material } = object
  const isAnimated = object.keyframes.length > 0
  // Show what's actually displayed (interpolated, if animated) — editing the
  // static base transform would otherwise be invisible at a keyframed frame.
  const transform: Transform = isAnimated
    ? (getObjectStateAtFrame(scene, objectId, currentFrame)?.transform ?? object.transform)
    : object.transform

  const commitTransformField = (field: 'position' | 'rotation' | 'scale', value: Vector3) => {
    if (isAnimated) {
      const existingKf = object.keyframes.find((k) => k.frame === currentFrame)
      applyCommand(
        {
          action: 'set_keyframe',
          payload: {
            objectId,
            frame: currentFrame,
            properties: { ...existingKf?.properties, [field]: value },
            interpolation: existingKf?.interpolation,
          },
        },
        'user',
      )
      return
    }
    if (field === 'position') applyCommand({ action: 'move_object', payload: { objectId, position: value } }, 'user')
    else if (field === 'rotation')
      applyCommand({ action: 'rotate_object', payload: { objectId, rotation: value } }, 'user')
    else applyCommand({ action: 'scale_object', payload: { objectId, scale: value } }, 'user')
  }

  return (
    <>
      <Section title={`${object.name} (${object.type})`}>
        {isAnimated && (
          <p className="text-[10px] text-amber-400">
            Animated — editing at frame {currentFrame} sets/updates a keyframe there.
          </p>
        )}
        <Vector3Row label="Position" value={transform.position} onChange={(v) => commitTransformField('position', v)} />
        <Vector3Row
          label="Rotation"
          value={transform.rotation}
          step={0.05}
          onChange={(v) => commitTransformField('rotation', v)}
        />
        <Vector3Row label="Scale" value={transform.scale} onChange={(v) => commitTransformField('scale', v)} />
      </Section>

      <Section title="Material">
        <label className="flex items-center justify-between text-[10px] text-zinc-400">
          <span className="uppercase">Color</span>
          <input
            type="color"
            value={material.color}
            onChange={(e) =>
              applyCommand(
                { action: 'set_property', payload: { objectId, property: 'color', value: e.target.value } },
                'user',
              )
            }
            className="h-5 w-10 cursor-pointer rounded border border-zinc-700 bg-transparent"
          />
        </label>
        <label className="flex items-center justify-between text-[10px] text-zinc-400">
          <span className="uppercase">Emissive</span>
          <input
            type="color"
            value={material.emissive}
            onChange={(e) =>
              applyCommand(
                { action: 'set_property', payload: { objectId, property: 'emissive', value: e.target.value } },
                'user',
              )
            }
            className="h-5 w-10 cursor-pointer rounded border border-zinc-700 bg-transparent"
          />
        </label>
        {(
          [
            ['metalness', material.metalness],
            ['roughness', material.roughness],
            ['opacity', material.opacity],
          ] as const
        ).map(([prop, val]) => (
          <label key={prop} className="flex items-center gap-2 text-[10px] text-zinc-400">
            <span className="w-16 shrink-0 uppercase">{prop}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={val}
              onChange={(e) =>
                applyCommand(
                  { action: 'set_property', payload: { objectId, property: prop, value: Number(e.target.value) } },
                  'user',
                )
              }
              className="flex-1"
            />
            <span className="w-8 shrink-0 text-right font-mono">{val.toFixed(2)}</span>
          </label>
        ))}
      </Section>

      <TexturePaintSection objectId={objectId} baseColor={material.color} />

      {object.type === 'asset' && <RigAnimationSection objectId={objectId} />}

      {lastError && lastError.length > 0 && (
        <div className="mx-3 mt-2 rounded border border-red-800 bg-red-950/60 p-1.5 text-[10px] text-red-200">
          {lastError.map((e, i) => (
            <div key={i}>
              {e.error_type}: {e.message}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function CameraProperties() {
  const scene = useSceneStore((s) => s.scene)
  const currentFrame = useSceneStore((s) => s.currentFrame)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const isAnimated = scene.camera.keyframes.length > 0
  const resolved = isAnimated ? getCameraStateAtFrame(scene, currentFrame) : scene.camera

  const commitCameraField = (field: 'position' | 'target' | 'lens', value: Vector3 | number) => {
    if (isAnimated) {
      const existingKf = scene.camera.keyframes.find((k) => k.frame === currentFrame)
      applyCommand(
        {
          action: 'set_camera_keyframe',
          payload: {
            frame: currentFrame,
            position: field === 'position' ? (value as Vector3) : existingKf?.position,
            target: field === 'target' ? (value as Vector3) : existingKf?.target,
            lens: field === 'lens' ? (value as number) : existingKf?.lens,
            interpolation: existingKf?.interpolation ?? 'linear',
          },
        },
        'user',
      )
      return
    }
    applyCommand({ action: 'move_camera', payload: { [field]: value } } as never, 'user')
  }

  return (
    <Section title="Camera">
      {isAnimated && (
        <p className="text-[10px] text-amber-400">
          Animated — editing at frame {currentFrame} sets/updates a keyframe there.
        </p>
      )}
      <Vector3Row label="Position" value={resolved.position} onChange={(v) => commitCameraField('position', v)} />
      <Vector3Row label="Target" value={resolved.target} onChange={(v) => commitCameraField('target', v)} />
      <NumberField label="lens" value={resolved.lens} step={1} onCommit={(v) => commitCameraField('lens', v)} />
      <p className="pt-1 text-[10px] text-zinc-500">
        Field of view in degrees. Drag the camera icon in the viewport to move it, or use "View from camera" to
        preview its shot.
      </p>
    </Section>
  )
}

const LIGHT_TYPES: LightType[] = ['ambient', 'directional', 'point', 'spot']

function LightingSection() {
  const lights = useSceneStore((s) => s.scene.lights)
  const applyCommand = useSceneStore((s) => s.applyCommand)

  return (
    <Section title="Lighting">
      {lights.length === 0 && <p className="text-[10px] text-zinc-500">No lights.</p>}
      {lights.map((light) => (
        <div key={light.id} className="space-y-1 rounded border border-zinc-800 p-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-zinc-200">{light.name}</span>
            <select
              value={light.type}
              disabled
              className="rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-[10px] text-zinc-400"
              title="Light type is fixed after creation; remove and re-add to change it."
            >
              {LIGHT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => applyCommand({ action: 'remove_light', payload: { lightId: light.id } }, 'user')}
              className="rounded px-1.5 py-0.5 text-[10px] text-red-400 hover:bg-red-950/60"
            >
              ✕
            </button>
          </div>
          <label className="flex items-center justify-between text-[10px] text-zinc-400">
            <span className="uppercase">Color</span>
            <input
              type="color"
              value={light.color}
              onChange={(e) =>
                applyCommand(
                  { action: 'set_lighting', payload: { lightId: light.id, color: e.target.value } },
                  'user',
                )
              }
              className="h-5 w-10 cursor-pointer rounded border border-zinc-700 bg-transparent"
            />
          </label>
          <label className="flex items-center gap-2 text-[10px] text-zinc-400">
            <span className="w-16 shrink-0 uppercase">Intensity</span>
            <input
              type="range"
              min={0}
              max={10}
              step={0.1}
              value={light.intensity}
              onChange={(e) =>
                applyCommand(
                  { action: 'set_lighting', payload: { lightId: light.id, intensity: Number(e.target.value) } },
                  'user',
                )
              }
              className="flex-1"
            />
            <span className="w-8 shrink-0 text-right font-mono">{light.intensity.toFixed(1)}</span>
          </label>
          <label className="flex items-center gap-1.5 text-[10px] text-zinc-400">
            <input
              type="checkbox"
              checked={light.castShadow}
              onChange={(e) =>
                applyCommand(
                  { action: 'set_lighting', payload: { lightId: light.id, castShadow: e.target.checked } },
                  'user',
                )
              }
            />
            <span className="uppercase">Cast shadow</span>
          </label>
        </div>
      ))}

      <div className="flex flex-wrap gap-1 pt-1">
        {LIGHT_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            onClick={() =>
              applyCommand(
                {
                  action: 'add_light',
                  payload: {
                    name: `${type[0].toUpperCase()}${type.slice(1)} Light`,
                    type,
                    position: { x: 2, y: 4, z: 2 },
                  },
                },
                'user',
              )
            }
            className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800"
          >
            + {type}
          </button>
        ))}
      </div>
    </Section>
  )
}

export function Properties() {
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <h2 className="shrink-0 border-b border-zinc-800 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
        Properties
      </h2>
      {selectedObjectId === CAMERA_PSEUDO_ID ? (
        <CameraProperties />
      ) : selectedObjectId ? (
        <ObjectProperties objectId={selectedObjectId} />
      ) : (
        <p className="px-3 py-2 text-xs text-zinc-500">Select an object to edit its properties.</p>
      )}
      <LightingSection />
    </div>
  )
}
