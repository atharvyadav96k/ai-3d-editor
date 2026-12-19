import { OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { useCallback, useState } from 'react'
import * as THREE from 'three'
import { usePaintStore } from '../paint/paintStore.ts'
import { useSceneStore } from '../scene/store.ts'
import { CameraMarker } from './CameraMarker.tsx'
import { CAMERA_PSEUDO_ID } from './cameraSelection.ts'
import { CameraPathGizmo } from './CameraPathGizmo.tsx'
import { CameraRig } from './CameraRig.tsx'
import { Lights } from './Lights.tsx'
import { SceneObjects } from './SceneObjects.tsx'
import { TransformGizmo, type GizmoMode } from './TransformGizmo.tsx'

/**
 * This is a FREE editor/navigation viewpoint, independent of `scene.camera`
 * (the actual output camera, visualized by <CameraMarker>). It starts offset
 * from the scene camera's default pose on purpose, so the marker is visible
 * on first load instead of sitting exactly where you're looking from.
 */
const EDITOR_START_POSITION: [number, number, number] = [11, 7, 14]
const EDITOR_START_TARGET: [number, number, number] = [0, 0, 0]

function SceneContent({
  mode,
  orbitEnabled,
  setOrbitEnabled,
  followCamera,
}: {
  mode: GizmoMode
  orbitEnabled: boolean
  setOrbitEnabled: (v: boolean) => void
  followCamera: boolean
}) {
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const select = useSceneStore((s) => s.select)
  const paintObjectId = usePaintStore((s) => s.objectId)
  const isPaintingAnything = paintObjectId !== null
  const [meshes, setMeshes] = useState<Record<string, THREE.Object3D>>({})

  const handleRef = useCallback((id: string, mesh: THREE.Object3D | null) => {
    setMeshes((prev) => {
      if (mesh) {
        if (prev[id] === mesh) return prev
        return { ...prev, [id]: mesh }
      }
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  const selectedMesh = selectedObjectId ? meshes[selectedObjectId] : undefined

  return (
    <>
      <color attach="background" args={['#111318']} />
      <PerspectiveCamera makeDefault position={EDITOR_START_POSITION} fov={50} near={0.1} far={1000} />
      <OrbitControls
        enabled={orbitEnabled && !followCamera && !isPaintingAnything}
        target={EDITOR_START_TARGET}
        makeDefault
      />
      <CameraRig following={followCamera} />
      <gridHelper args={[50, 50, '#3a3b44', '#23242c']} />
      <Lights />
      <group onPointerMissed={() => select(null)}>
        <SceneObjects onRef={handleRef} />
      </group>
      <CameraMarker onRef={handleRef} />
      <CameraPathGizmo />
      {selectedMesh && selectedObjectId !== paintObjectId && (
        <TransformGizmo target={selectedMesh} mode={mode} onDraggingChange={(d) => setOrbitEnabled(!d)} />
      )}
    </>
  )
}

export function Viewport() {
  const [mode, setMode] = useState<GizmoMode>('translate')
  const [orbitEnabled, setOrbitEnabled] = useState(true)
  const [followCamera, setFollowCamera] = useState(false)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const lastError = useSceneStore((s) => s.lastError)
  const isPainting = usePaintStore((s) => s.objectId !== null)

  return (
    <div className="relative h-full w-full">
      <Canvas shadows>
        <SceneContent mode={mode} orbitEnabled={orbitEnabled} setOrbitEnabled={setOrbitEnabled} followCamera={followCamera} />
      </Canvas>

      <div className="absolute right-3 top-3 flex gap-1">
        <button
          type="button"
          onClick={() => setFollowCamera((v) => !v)}
          aria-pressed={followCamera}
          className={`rounded-md border px-2 py-1 text-xs ${
            followCamera
              ? 'border-sky-600 bg-sky-700 text-white'
              : 'border-zinc-700 bg-zinc-900/90 text-zinc-300 hover:bg-zinc-800'
          }`}
          title="Lock this view to the scene camera's perspective (during playback or paused) until toggled off"
        >
          🎥 {followCamera ? 'Following camera' : 'View from camera'}
        </button>
      </div>

      {selectedObjectId && selectedObjectId !== CAMERA_PSEUDO_ID && (
        <div className="absolute left-3 top-3 flex gap-1 rounded-md border border-zinc-700 bg-zinc-900/90 p-1 text-xs">
          {(['translate', 'rotate', 'scale'] as GizmoMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded px-2 py-1 capitalize ${
                mode === m ? 'bg-zinc-100 text-zinc-900' : 'text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      )}

      {selectedObjectId === CAMERA_PSEUDO_ID && (
        <div className="absolute left-3 top-3 rounded-md border border-sky-800 bg-sky-950/90 p-2 text-xs text-sky-200">
          Camera selected — drag it like any object, or edit Position/Target/Lens precisely in Properties.
        </div>
      )}

      {isPainting && (
        <div className="absolute left-3 top-3 rounded-md border border-sky-800 bg-sky-950/90 p-2 text-xs text-sky-200">
          🖌 Paint mode — click and drag on the model to paint. Orbit is disabled; click "Done" in Properties to exit.
        </div>
      )}

      <div className="absolute bottom-3 right-3 rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-[10px] text-zinc-400">
        Drag to orbit · Scroll to zoom · Right-drag to pan — the gray camera icon is the scene's actual camera, click
        it to select and move it
      </div>

      {lastError && lastError.length > 0 && (
        <div className="absolute bottom-3 left-3 max-w-sm rounded-md border border-red-800 bg-red-950/90 p-2 text-xs text-red-200">
          {lastError.map((e, i) => (
            <div key={i}>
              <span className="font-semibold uppercase">{e.error_type}</span>: {e.message}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
