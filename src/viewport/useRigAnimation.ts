/**
 * Drives a rigged/skinned animation clip (Blender/game-engine style bone
 * animation — see `ObjectAnimation` in scene/schema.ts) on an already-cloned
 * object3d, in lockstep with the timeline's playhead frame rather than
 * real wall-clock time — exactly like CameraRig.tsx does for the camera —
 * so scrubbing the timeline scrubs the animation too, and export (which
 * renders frame-by-frame, not in real time) gets the correct pose.
 *
 * `clip` must be looked up by the caller (it can live on the object's own
 * asset, or on a different asset entirely for a retargeted Mixamo
 * animation — see SetAnimationPayload.clipAssetRef) since this hook only
 * deals with playback, not clip resolution.
 */
import { useEffect, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { useSceneStore } from '../scene/store.ts'
import type { ObjectAnimation } from '../scene/schema.ts'

export function useRigAnimation(
  root: THREE.Object3D | null,
  animation: ObjectAnimation | undefined,
  clip: THREE.AnimationClip | undefined,
) {
  const mixerRef = useRef<THREE.AnimationMixer | null>(null)
  const actionRef = useRef<THREE.AnimationAction | null>(null)
  const lastTimeRef = useRef(0)

  useEffect(() => {
    if (!root || !clip) {
      mixerRef.current = null
      actionRef.current = null
      return
    }
    const mixer = new THREE.AnimationMixer(root)
    const action = mixer.clipAction(clip)
    action.play()
    mixerRef.current = mixer
    actionRef.current = action
    lastTimeRef.current = -1
    return () => {
      mixer.stopAllAction()
      mixer.uncacheRoot(root)
    }
  }, [root, clip])

  useFrame(() => {
    const mixer = mixerRef.current
    const action = actionRef.current
    if (!mixer || !action || !animation || !clip) return
    const { scene, currentFrame } = useSceneStore.getState()
    const fps = scene.settings.fps || 30
    const elapsedSeconds = ((currentFrame - animation.startFrame) / fps) * (animation.speed || 1)
    const duration = clip.duration || 1
    let t: number
    if (elapsedSeconds < 0) {
      t = 0
    } else if (animation.loop) {
      t = elapsedSeconds % duration
    } else {
      t = Math.min(elapsedSeconds, duration)
    }
    action.setLoop(animation.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity)
    action.clampWhenFinished = !animation.loop
    // Skip redundant calls (most frames the playhead hasn't moved), but
    // always run the very first time (lastTimeRef starts at -1) so the clip
    // shows its frame-0 pose immediately rather than the bind pose.
    if (t !== lastTimeRef.current) {
      mixer.setTime(t)
      lastTimeRef.current = t
    }
  })
}
