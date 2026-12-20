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
import type { BonePose, ObjectAnimation } from '../scene/schema.ts'

/**
 * Applies staged bone-pose overrides (Animation Studio — see BonePose in
 * scene/schema.ts) on top of whatever the mixer just set, so a staged pose
 * is visible immediately in both the main viewport and the studio, and in
 * GPU export, without any separate render path. Exact-frame match if one
 * exists; otherwise linearly interpolates (slerp) between the nearest
 * staged frames before/after the current one; holds the nearest pose past
 * either end of the staged range. Bones with no override at all keep
 * whatever the mixer (or bind pose) already gave them.
 */
export function applyPoseOverrides(root: THREE.Object3D, poses: BonePose[], frame: number) {
  if (poses.length === 0) return
  let before: BonePose | undefined
  let after: BonePose | undefined
  for (const p of poses) {
    if (p.frame <= frame) before = p
    if (p.frame >= frame && !after) after = p
  }
  const boneNames = new Set<string>([...(before ? Object.keys(before.bones) : []), ...(after ? Object.keys(after.bones) : [])])
  const qa = new THREE.Quaternion()
  const qb = new THREE.Quaternion()
  for (const boneName of boneNames) {
    const bone = root.getObjectByName(boneName)
    if (!bone) continue
    const a = before?.bones[boneName]
    const b = after?.bones[boneName]
    if (a && b && before !== after && before && after && before.frame !== after.frame) {
      qa.setFromEuler(new THREE.Euler(a.x, a.y, a.z))
      qb.setFromEuler(new THREE.Euler(b.x, b.y, b.z))
      const t = (frame - before.frame) / (after.frame - before.frame)
      bone.quaternion.copy(qa).slerp(qb, Math.min(1, Math.max(0, t)))
    } else if (a) {
      bone.quaternion.setFromEuler(new THREE.Euler(a.x, a.y, a.z))
    } else if (b) {
      bone.quaternion.setFromEuler(new THREE.Euler(b.x, b.y, b.z))
    }
  }
}

export function useRigAnimation(
  root: THREE.Object3D | null,
  animation: ObjectAnimation | undefined,
  clip: THREE.AnimationClip | undefined,
  poseOverrides?: BonePose[],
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
    const { currentFrame } = useSceneStore.getState()
    const mixer = mixerRef.current
    const action = actionRef.current
    if (mixer && action && animation && clip) {
      const fps = useSceneStore.getState().scene.settings.fps || 30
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
    }
    // Runs regardless of whether a baked clip is playing — a pose staged in
    // the Animation Studio (or via set_bone_pose from chat) should be
    // visible even before anything is baked.
    if (root && poseOverrides && poseOverrides.length > 0) {
      applyPoseOverrides(root, poseOverrides, currentFrame)
    }
  })
}
