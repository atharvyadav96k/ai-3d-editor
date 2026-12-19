import { Line, TransformControls } from '@react-three/drei'
import { useState } from 'react'
import * as THREE from 'three'
import { buildPathCurvePoints, isFrameOnPath } from '../camera/paths.ts'
import type { CameraPath, CameraPathParams, Vector3 } from '../scene/schema.ts'
import { useSceneStore } from '../scene/store.ts'

const TAU = Math.PI * 2

interface PathHandle {
  key: string
  position: Vector3
}

/** Draggable control points for a given path's shape. */
function getHandles(path: CameraPath): PathHandle[] {
  const params = path.params
  switch (path.shape) {
    case 'line': {
      const start = params.start ?? { x: 0, y: 0, z: 0 }
      const end = params.end ?? { x: 0, y: 0, z: 0 }
      return [
        { key: 'start', position: start },
        { key: 'end', position: end },
      ]
    }
    case 'circle':
    case 'arc': {
      const center = params.center ?? { x: 0, y: 0, z: 0 }
      const radius = params.radius ?? 1
      const axis = params.axis ?? 'y'
      const startAngle = params.startAngle ?? 0
      let offset: Vector3
      if (axis === 'x') offset = { x: 0, y: radius * Math.cos(startAngle), z: radius * Math.sin(startAngle) }
      else if (axis === 'z') offset = { x: radius * Math.cos(startAngle), y: radius * Math.sin(startAngle), z: 0 }
      else offset = { x: radius * Math.cos(startAngle), y: 0, z: radius * Math.sin(startAngle) }
      return [
        { key: 'center', position: center },
        {
          key: 'radiusHandle',
          position: { x: center.x + offset.x, y: center.y + offset.y, z: center.z + offset.z },
        },
      ]
    }
    case 'rectangle': {
      const center = params.center ?? { x: 0, y: 0, z: 0 }
      const width = params.width ?? 1
      const depth = params.depth ?? 1
      return [
        { key: 'center', position: center },
        {
          key: 'corner',
          position: { x: center.x + width / 2, y: center.y, z: center.z - depth / 2 },
        },
      ]
    }
    default:
      return []
  }
}

/** Given a handle drag's resulting world position, recompute that path's params. */
function applyHandleDrag(path: CameraPath, handleKey: string, newPos: Vector3): CameraPathParams {
  const params = { ...path.params }
  switch (path.shape) {
    case 'line': {
      if (handleKey === 'start') params.start = newPos
      if (handleKey === 'end') params.end = newPos
      break
    }
    case 'circle':
    case 'arc': {
      if (handleKey === 'center') {
        params.center = newPos
      } else if (handleKey === 'radiusHandle') {
        const center = params.center ?? { x: 0, y: 0, z: 0 }
        const axis = params.axis ?? 'y'
        const offset = { x: newPos.x - center.x, y: newPos.y - center.y, z: newPos.z - center.z }
        let radius: number
        let angle: number
        if (axis === 'x') {
          radius = Math.hypot(offset.y, offset.z)
          angle = Math.atan2(offset.z, offset.y)
        } else if (axis === 'z') {
          radius = Math.hypot(offset.x, offset.y)
          angle = Math.atan2(offset.y, offset.x)
        } else {
          radius = Math.hypot(offset.x, offset.z)
          angle = Math.atan2(offset.z, offset.x)
        }
        const oldStart = params.startAngle ?? 0
        const oldEnd = params.endAngle ?? (path.shape === 'circle' ? TAU : Math.PI)
        const sweep = oldEnd - oldStart
        params.radius = Math.max(0.1, radius)
        params.startAngle = angle
        params.endAngle = angle + sweep
      }
      break
    }
    case 'rectangle': {
      if (handleKey === 'center') {
        params.center = newPos
      } else if (handleKey === 'corner') {
        const center = params.center ?? { x: 0, y: 0, z: 0 }
        params.width = Math.max(0.2, Math.abs(newPos.x - center.x) * 2)
        params.depth = Math.max(0.2, Math.abs(newPos.z - center.z) * 2)
      }
      break
    }
    default:
      break
  }
  return params
}

/**
 * Draws every camera path as a curve in the viewport (highlighted while it's
 * driving the camera, per the current timeline frame) with draggable handles
 * per shape — line endpoints, circle/arc center + radius point, rectangle
 * center + corner. Dragging a handle and releasing emits a `set_camera_path`
 * command with the recomputed params, as a 'user' command (consistent with
 * TransformGizmo's object-drag pattern).
 */
export function CameraPathGizmo() {
  const cameraPaths = useSceneStore((s) => s.scene.cameraPaths)
  const currentFrame = useSceneStore((s) => s.currentFrame)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  // The selected handle carries its own live THREE.Object3D (captured
  // straight from the pointer event that selected it) rather than being
  // looked up from a ref map during render — reading `.current` while
  // rendering is itself the anti-pattern; this sidesteps it entirely.
  const [selected, setSelected] = useState<{ pathId: string; key: string; mesh: THREE.Object3D } | null>(null)

  if (cameraPaths.length === 0) return null

  const selectedPath = selected ? cameraPaths.find((p) => p.id === selected.pathId) : undefined

  return (
    <>
      {cameraPaths.map((path) => {
        const active = isFrameOnPath(path, currentFrame)
        const points = buildPathCurvePoints(path, 64).map((p) => [p.x, p.y, p.z] as [number, number, number])
        const handles = getHandles(path)
        return (
          <group key={path.id}>
            <Line points={points} color={active ? '#f4c430' : '#5b8dee'} lineWidth={active ? 2.5 : 1.5} />
            {handles.map((h) => {
              const refKey = `${path.id}:${h.key}`
              const isSelected = selected?.pathId === path.id && selected.key === h.key
              return (
                <mesh
                  key={refKey}
                  position={[h.position.x, h.position.y, h.position.z]}
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    setSelected({ pathId: path.id, key: h.key, mesh: e.object })
                  }}
                >
                  <sphereGeometry args={[0.14, 16, 16]} />
                  <meshBasicMaterial color={isSelected ? '#ffffff' : '#f4c430'} depthTest={false} />
                </mesh>
              )
            })}
          </group>
        )
      })}

      {selectedPath && selected && (
        <TransformControls
          object={selected.mesh}
          mode="translate"
          onMouseUp={() => {
            const mesh = selected.mesh
            const newPos: Vector3 = { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }
            const newParams = applyHandleDrag(selectedPath, selected.key, newPos)
            applyCommand(
              { action: 'set_camera_path', payload: { ...selectedPath, params: newParams } },
              'user',
            )
          }}
        />
      )}
    </>
  )
}
