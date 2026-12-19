import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { frameToT, isFrameOnPath, samplePath } from '../camera/paths.ts'
import type { CameraPath, Scene, Vector3 } from '../scene/schema.ts'
import { getCameraStateAtFrame } from '../scene/selectors.ts'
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
 * Drives the default r3f camera (the free editor view from Viewport.tsx —
 * see cameraSelection.ts for why that's a separate thing from scene.camera)
 * ONLY while `following` is true (the "🎥 View from camera" toggle in
 * Viewport.tsx) — never automatically, whether paused or playing.
 *
 * Earlier versions tied this to "is the playhead inside an active path/
 * keyframe range" instead of an explicit toggle. That broke as soon as
 * Claude (reasonably) produced a path covering the ENTIRE timeline ("orbit
 * the whole time"): every frame was "inside," so pressing Play — or even
 * just scrubbing — permanently hijacked the viewport with no frame left to
 * get free navigation back from. An explicit, user-controlled toggle means
 * Play always just plays the animation in whatever view you're already in;
 * only turning the toggle on shows the camera's own perspective, during
 * playback or paused alike.
 *
 * While following: an active CameraPath (continuous shape-driven curve)
 * covering `currentFrame` takes priority; otherwise scene.camera.keyframes
 * interpolation (or its static base pose, if it has none) is used. Turning
 * `following` off restores the editor view's own pose from just before it
 * was turned on (not scene.camera's pose — that's the marker's resting
 * position, not necessarily where you'd been freely navigating).
 *
 * Mounted once in Viewport.tsx's SceneContent, alongside the camera and
 * OrbitControls it shares.
 */
export function CameraRig({ following }: { following: boolean }) {
  const { camera } = useThree()
  const savedPose = useRef<{ position: THREE.Vector3; target: THREE.Vector3 } | null>(null)

  useEffect(() => {
    if (following) {
      const target = new THREE.Vector3()
      camera.getWorldDirection(target).multiplyScalar(5).add(camera.position)
      savedPose.current = { position: camera.position.clone(), target }
    } else if (savedPose.current) {
      camera.position.copy(savedPose.current.position)
      camera.lookAt(savedPose.current.target)
      savedPose.current = null
    }
  }, [following, camera])

  useFrame(() => {
    if (!following) return
    const { scene, currentFrame } = useSceneStore.getState()
    const path = scene.cameraPaths.find((cp) => isFrameOnPath(cp, currentFrame))

    if (path) {
      const t = frameToT(path, currentFrame)
      const sample = samplePath(path, t)
      camera.position.set(sample.position.x, sample.position.y, sample.position.z)
      const target = resolveOrientationTarget(path, sample.position, sample.tangent, scene)
      if (target) camera.lookAt(target.x, target.y, target.z)
      camera.updateMatrixWorld()
      return
    }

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
  })

  return null
}
