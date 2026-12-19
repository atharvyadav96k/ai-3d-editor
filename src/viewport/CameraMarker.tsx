import { Line } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useCallback, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useSceneStore } from '../scene/store.ts'
import { CAMERA_PSEUDO_ID } from './cameraSelection.ts'

// If the active render camera (editor view, or "View from camera" having just
// snapped to this exact spot) gets this close to the marker, hide it instead
// of rendering its inside — otherwise it fills the whole frame, same failure
// as putting it at the live camera's position unconditionally.
const HIDE_DISTANCE = 1.5

/**
 * A small visible marker for the scene's camera (a body + lens cone, plus a
 * dashed line to its look-at target), clickable to select it and draggable
 * via the same TransformGizmo used for objects.
 *
 * This only works because Viewport.tsx's editor/navigation camera is a free
 * camera independent of `scene.camera` — an earlier version tied the two
 * together, so this marker sat exactly at the eye you were looking through
 * and filled the whole frame. Splitting "the view you're editing from" from
 * "the scene's actual camera" (the Blender model) is what makes it visible.
 */
export function CameraMarker({ onRef }: { onRef: (id: string, mesh: THREE.Object3D | null) => void }) {
  const camera = useSceneStore((s) => s.scene.camera)
  const select = useSceneStore((s) => s.select)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const isSelected = selectedObjectId === CAMERA_PSEUDO_ID
  const { camera: activeCamera } = useThree()
  const visualRef = useRef<THREE.Group>(null)
  const markerGroupRef = useRef<THREE.Group | null>(null)

  const groupRef = useCallback(
    (node: THREE.Group | null) => {
      markerGroupRef.current = node
      onRef(CAMERA_PSEUDO_ID, node)
    },
    [onRef],
  )

  useFrame(() => {
    if (!visualRef.current || !markerGroupRef.current) return
    const dist = activeCamera.position.distanceTo(markerGroupRef.current.position)
    visualRef.current.visible = dist > HIDE_DISTANCE
  })

  const quaternion = useMemo(() => {
    const q = new THREE.Quaternion()
    const m = new THREE.Matrix4().lookAt(
      new THREE.Vector3(camera.position.x, camera.position.y, camera.position.z),
      new THREE.Vector3(camera.target.x, camera.target.y, camera.target.z),
      new THREE.Vector3(0, 1, 0),
    )
    q.setFromRotationMatrix(m)
    return q
  }, [camera.position.x, camera.position.y, camera.position.z, camera.target.x, camera.target.y, camera.target.z])

  const targetLine = useMemo(
    () => [
      [camera.position.x, camera.position.y, camera.position.z],
      [camera.target.x, camera.target.y, camera.target.z],
    ] as [number, number, number][],
    [camera.position.x, camera.position.y, camera.position.z, camera.target.x, camera.target.y, camera.target.z],
  )

  return (
    <>
      <group
        ref={groupRef}
        position={[camera.position.x, camera.position.y, camera.position.z]}
        onClick={(e) => {
          e.stopPropagation()
          select(CAMERA_PSEUDO_ID)
        }}
      >
        <group ref={visualRef} quaternion={quaternion}>
          <mesh>
            <boxGeometry args={[0.35, 0.3, 0.45]} />
            <meshStandardMaterial color={isSelected ? '#38bdf8' : '#e5e7eb'} />
          </mesh>
          <mesh position={[0, 0, -0.4]} rotation={[Math.PI / 2, 0, 0]}>
            <coneGeometry args={[0.2, 0.3, 12]} />
            <meshStandardMaterial color={isSelected ? '#0ea5e9' : '#9ca3af'} />
          </mesh>
        </group>
        {/* Invisible, larger sphere so the marker is easy to click from a distance. */}
        <mesh>
          <sphereGeometry args={[0.4, 8, 8]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      </group>
      <Line points={targetLine} color={isSelected ? '#38bdf8' : '#52525b'} dashed dashSize={0.15} gapSize={0.1} />
    </>
  )
}
