import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import { frameToT, isFrameOnPath, samplePath } from '../camera/paths.ts'
import type { CameraPath, Scene, Vector3 } from '../scene/schema.ts'
import { useSceneStore } from '../scene/store.ts'

/** Resolves what the camera should look at while following `path`, given its orientationMode. */
function resolveOrientationTarget(
  path: CameraPath,
  position: Vector3,
  tangent: Vector3,
  scene: Scene,
): Vector3 | null {
  switch (path.orientationMode) {
    case 'path-aligned': {
      // Degenerate tangent (e.g. a zero-length line) — don't reorient.
      if (tangent.x === 0 && tangent.y === 0 && tangent.z === 0) return null
      return { x: position.x + tangent.x, y: position.y + tangent.y, z: position.z + tangent.z }
    }
    case 'look-at': {
      if (typeof path.lookAt === 'string') {
        const obj = scene.objects.find((o) => o.id === path.lookAt)
        return obj ? obj.transform.position : scene.camera.target
      }
      return path.lookAt ?? scene.camera.target
    }
    case 'fixed':
    case 'free':
    default:
      return scene.camera.target
  }
}

/**
 * Drives the default r3f camera along the scene's active camera path during
 * playback. When `currentFrame` falls within a CameraPath's [start,end]
 * range, this takes over position/orientation every frame (bypassing the
 * command/validator pipeline — this is a per-frame render concern, not a
 * scene mutation). Outside any active path, it steps aside and leaves the
 * camera to OrbitControls / the store's free camera state, snapping back to
 * that state once when a path ends.
 *
 * Mounted once in Viewport.tsx's SceneContent, alongside the camera and
 * OrbitControls it shares.
 */
export function CameraRig({ onActiveChange }: { onActiveChange?: (active: boolean) => void }) {
  const { camera } = useThree()
  const wasActive = useRef(false)

  useFrame(() => {
    const { scene, currentFrame } = useSceneStore.getState()
    const path = scene.cameraPaths.find((cp) => isFrameOnPath(cp, currentFrame))
    const isActive = !!path

    if (isActive !== wasActive.current) {
      wasActive.current = isActive
      onActiveChange?.(isActive)
      if (!isActive) {
        // Path just ended — hand control back to the free camera state.
        camera.position.set(scene.camera.position.x, scene.camera.position.y, scene.camera.position.z)
        camera.lookAt(scene.camera.target.x, scene.camera.target.y, scene.camera.target.z)
      }
    }

    if (!path) return

    const t = frameToT(path, currentFrame)
    const sample = samplePath(path, t)
    camera.position.set(sample.position.x, sample.position.y, sample.position.z)

    const target = resolveOrientationTarget(path, sample.position, sample.tangent, scene)
    if (target) camera.lookAt(target.x, target.y, target.z)
    camera.updateMatrixWorld()
  })

  return null
}
