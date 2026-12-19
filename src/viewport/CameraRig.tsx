import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { getCameraStateAtFrame } from '../scene/selectors.ts'
import { useSceneStore } from '../scene/store.ts'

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
 * All the actual "where is the camera at this frame" math (path vs
 * keyframes vs static base) lives in scene/selectors.ts's
 * getCameraStateAtFrame — the same function the camera marker, Properties
 * panel, and export pipeline use, so this view can never show something
 * different from what those show.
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
