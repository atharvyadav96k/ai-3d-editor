import { useFrame, useThree } from '@react-three/fiber'
import { useRef } from 'react'
import * as THREE from 'three'
import { frameToT, isFrameOnPath, samplePath } from '../camera/paths.ts'
import type { CameraPath, Scene, Vector3 } from '../scene/schema.ts'
import { getCameraKeyframeRange, getCameraStateAtFrame } from '../scene/selectors.ts'
import { useSceneStore } from '../scene/store.ts'
import { usePlaybackStore } from '../timeline/playback.ts'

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
 * Drives the default r3f camera (the free editor view from Viewport.tsx —
 * see cameraSelection.ts for why that's a separate thing from scene.camera)
 * ONLY while actually playing back, in priority order:
 *   1. an active CameraPath (continuous shape-driven curve) covering
 *      `currentFrame`, if any
 *   2. `scene.camera.keyframes` interpolation, if `currentFrame` falls
 *      within their frame range
 * Outside both — or whenever paused, regardless of frame — it steps aside
 * and leaves the camera to OrbitControls, restoring the editor view's own
 * pose from just before animation took over (not scene.camera's pose —
 * that's the marker's resting position, not necessarily where you'd been
 * freely navigating).
 *
 * Gating on playback (not just "is currentFrame inside the range") matters:
 * a path or keyframe range can cover the ENTIRE timeline (e.g. "orbit the
 * camera the whole time" — a real case Claude produced), and scrubbing is
 * normal while editing. Hijacking the viewport any time the playhead merely
 * sits inside such a range — even paused — would mean there is never a
 * frame left where you get free navigation back. Previewing a specific
 * frame's shot while paused is what the "View from camera" button is for.
 *
 * Mounted once in Viewport.tsx's SceneContent, alongside the camera and
 * OrbitControls it shares.
 */
export function CameraRig({ onActiveChange }: { onActiveChange?: (active: boolean) => void }) {
  const { camera } = useThree()
  const wasActive = useRef(false)
  const savedPose = useRef<{ position: THREE.Vector3; target: THREE.Vector3 } | null>(null)

  useFrame(() => {
    const { scene, currentFrame } = useSceneStore.getState()
    const isPlaying = usePlaybackStore.getState().isPlaying
    const path = isPlaying ? scene.cameraPaths.find((cp) => isFrameOnPath(cp, currentFrame)) : undefined
    const kfRange = getCameraKeyframeRange(scene)
    const keyframesActive =
      isPlaying && !path && !!kfRange && currentFrame >= kfRange[0] && currentFrame <= kfRange[1]
    const isActive = !!path || keyframesActive

    if (isActive !== wasActive.current) {
      wasActive.current = isActive
      onActiveChange?.(isActive)
      if (isActive) {
        // Entering animated control — remember the free view so we can
        // restore it exactly, rather than snapping to scene.camera's pose.
        const target = new THREE.Vector3()
        camera.getWorldDirection(target).multiplyScalar(5).add(camera.position)
        savedPose.current = { position: camera.position.clone(), target }
      } else if (savedPose.current) {
        camera.position.copy(savedPose.current.position)
        camera.lookAt(savedPose.current.target)
        savedPose.current = null
      }
    }

    if (path) {
      const t = frameToT(path, currentFrame)
      const sample = samplePath(path, t)
      camera.position.set(sample.position.x, sample.position.y, sample.position.z)
      const target = resolveOrientationTarget(path, sample.position, sample.tangent, scene)
      if (target) camera.lookAt(target.x, target.y, target.z)
      camera.updateMatrixWorld()
      return
    }

    if (keyframesActive) {
      const resolved = getCameraStateAtFrame(scene, currentFrame)
      camera.position.set(resolved.position.x, resolved.position.y, resolved.position.z)
      camera.lookAt(resolved.target.x, resolved.target.y, resolved.target.z)
      if ('fov' in camera && camera.fov !== resolved.lens) {
        // Imperative three.js camera mutation inside useFrame — same pattern as
        // camera.position.set() above, just via a plain property (fov has no setter).
        // eslint-disable-next-line react/immutability
        camera.fov = resolved.lens
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld()
    }
  })

  return null
}
