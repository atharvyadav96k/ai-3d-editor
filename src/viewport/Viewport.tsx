import { OrbitControls, PerspectiveCamera } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { useCallback, useRef, useState } from 'react'
import * as THREE from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { useSceneStore } from '../scene/store.ts'
import { CAMERA_PSEUDO_ID } from './cameraSelection.ts'
import { CameraPathGizmo } from './CameraPathGizmo.tsx'
import { CameraRig } from './CameraRig.tsx'
import { Lights } from './Lights.tsx'
import { SceneObjects } from './SceneObjects.tsx'
import { TransformGizmo, type GizmoMode } from './TransformGizmo.tsx'

function SceneContent({
  mode,
  orbitEnabled,
  setOrbitEnabled,
}: {
  mode: GizmoMode
  orbitEnabled: boolean
  setOrbitEnabled: (v: boolean) => void
}) {
  const camera = useSceneStore((s) => s.scene.camera)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const select = useSceneStore((s) => s.select)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const [meshes, setMeshes] = useState<Record<string, THREE.Object3D>>({})
  const [pathActive, setPathActive] = useState(false)
  const controlsRef = useRef<OrbitControlsImpl | null>(null)

  // OrbitControls mutates the live THREE camera directly; it never writes
  // back to the store on its own, so Properties/save/undo would never see a
  // view you just orbited to. Commit it once the drag/zoom/pan ends.
  const handleOrbitEnd = useCallback(() => {
    const controls = controlsRef.current
    if (!controls || pathActive) return
    const pos = controls.object.position
    const target = controls.target
    applyCommand(
      {
        action: 'move_camera',
        payload: {
          position: { x: pos.x, y: pos.y, z: pos.z },
          target: { x: target.x, y: target.y, z: target.z },
        },
      },
      'user',
    )
  }, [applyCommand, pathActive])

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
      <PerspectiveCamera
        makeDefault
        position={[camera.position.x, camera.position.y, camera.position.z]}
        fov={camera.lens}
        near={camera.near}
        far={camera.far}
      />
      <OrbitControls
        ref={controlsRef}
        enabled={orbitEnabled && !pathActive}
        target={[camera.target.x, camera.target.y, camera.target.z]}
        makeDefault
        onEnd={handleOrbitEnd}
      />
      <CameraRig onActiveChange={setPathActive} />
      <gridHelper args={[50, 50, '#3a3b44', '#23242c']} />
      <Lights />
      <group onPointerMissed={() => select(null)}>
        <SceneObjects onRef={handleRef} />
      </group>
      <CameraPathGizmo />
      {selectedMesh && (
        <TransformGizmo target={selectedMesh} mode={mode} onDraggingChange={(d) => setOrbitEnabled(!d)} />
      )}
    </>
  )
}

export function Viewport() {
  const [mode, setMode] = useState<GizmoMode>('translate')
  const [orbitEnabled, setOrbitEnabled] = useState(true)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const lastError = useSceneStore((s) => s.lastError)

  return (
    <div className="relative h-full w-full">
      <Canvas shadows camera={{ position: [6, 4, 8] }}>
        <SceneContent mode={mode} orbitEnabled={orbitEnabled} setOrbitEnabled={setOrbitEnabled} />
      </Canvas>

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
          Camera selected — edit Position/Target/Lens in the Properties panel, or drag in the viewport to orbit.
        </div>
      )}

      <div className="absolute bottom-3 right-3 rounded-md border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-[10px] text-zinc-400">
        Drag to orbit · Scroll to zoom · Right-drag to pan · Select "🎥 Camera" in the Outliner to edit it precisely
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
