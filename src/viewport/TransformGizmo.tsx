import { TransformControls } from '@react-three/drei'
import { useRef } from 'react'
import * as THREE from 'three'
import { getCameraStateAtFrame, getObjectStateAtFrame } from '../scene/selectors.ts'
import { useSceneStore } from '../scene/store.ts'
import { CAMERA_PSEUDO_ID } from './cameraSelection.ts'

export type GizmoMode = 'translate' | 'rotate' | 'scale'

interface TransformGizmoProps {
  target: THREE.Object3D
  mode: GizmoMode
  onDraggingChange: (dragging: boolean) => void
}

/**
 * Wraps drei's TransformControls around the currently selected mesh — either
 * a scene object or (translate-only) the camera marker, selected via the
 * CAMERA_PSEUDO_ID.
 *
 * On every drag release it reads the mesh's live transform and commits it.
 * If the target has NO keyframes, that's a move_object/rotate_object/
 * scale_object or move_camera editing its static base pose, same as always.
 * If it DOES have keyframes, editing the base would be silently invisible —
 * getObjectStateAtFrame/getCameraStateAtFrame hold the keyframed value at
 * and beyond the last keyframe's frame (and the first keyframe's value at
 * and before it), so a drag at any already-animated frame would visually
 * snap right back on the next render. Instead, a keyframed target's drag
 * commits (or updates, preserving whichever of position/target/lens/
 * rotation/scale/color/etc it ISN'T editing) a keyframe at the current
 * frame — which is what actually sticks.
 */
export function TransformGizmo({ target, mode, onDraggingChange }: TransformGizmoProps) {
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const controlsRef = useRef<THREE.Object3D | null>(null)
  const isCamera = selectedObjectId === CAMERA_PSEUDO_ID

  const revert = () => {
    // Validation rejected the drag — snap the live Object3D back to whatever
    // is actually being displayed (which may be keyframe-interpolated, not
    // the raw base — React won't do this on its own since the store's base
    // value didn't change).
    const { scene, currentFrame } = useSceneStore.getState()
    if (isCamera) {
      const resolved = getCameraStateAtFrame(scene, currentFrame)
      target.position.set(resolved.position.x, resolved.position.y, resolved.position.z)
      return
    }
    if (!selectedObjectId) return
    const resolved = getObjectStateAtFrame(scene, selectedObjectId, currentFrame)
    if (!resolved) return
    target.position.set(resolved.transform.position.x, resolved.transform.position.y, resolved.transform.position.z)
    target.rotation.set(resolved.transform.rotation.x, resolved.transform.rotation.y, resolved.transform.rotation.z)
    target.scale.set(resolved.transform.scale.x, resolved.transform.scale.y, resolved.transform.scale.z)
  }

  const commitTransform = () => {
    if (!selectedObjectId) return
    const obj = target
    const { scene, currentFrame } = useSceneStore.getState()
    let result: ReturnType<typeof applyCommand>

    if (isCamera) {
      const position = { x: obj.position.x, y: obj.position.y, z: obj.position.z }
      const existingKf = scene.camera.keyframes.find((k) => k.frame === currentFrame)
      if (scene.camera.keyframes.length > 0) {
        result = applyCommand(
          {
            action: 'set_camera_keyframe',
            payload: {
              frame: currentFrame,
              position,
              target: existingKf?.target,
              lens: existingKf?.lens,
              interpolation: existingKf?.interpolation ?? 'linear',
            },
          },
          'user',
        )
      } else {
        result = applyCommand({ action: 'move_camera', payload: { position } }, 'user')
      }
    } else {
      const sceneObj = scene.objects.find((o) => o.id === selectedObjectId)
      const animated = (sceneObj?.keyframes.length ?? 0) > 0

      if (animated) {
        const existingKf = sceneObj!.keyframes.find((k) => k.frame === currentFrame)
        const properties = { ...existingKf?.properties }
        if (mode === 'translate') properties.position = { x: obj.position.x, y: obj.position.y, z: obj.position.z }
        else if (mode === 'rotate') properties.rotation = { x: obj.rotation.x, y: obj.rotation.y, z: obj.rotation.z }
        else properties.scale = { x: obj.scale.x, y: obj.scale.y, z: obj.scale.z }

        result = applyCommand(
          {
            action: 'set_keyframe',
            payload: { objectId: selectedObjectId, frame: currentFrame, properties, interpolation: existingKf?.interpolation },
          },
          'user',
        )
      } else if (mode === 'translate') {
        result = applyCommand(
          {
            action: 'move_object',
            payload: {
              objectId: selectedObjectId,
              position: { x: obj.position.x, y: obj.position.y, z: obj.position.z },
            },
          },
          'user',
        )
      } else if (mode === 'rotate') {
        result = applyCommand(
          {
            action: 'rotate_object',
            payload: {
              objectId: selectedObjectId,
              rotation: { x: obj.rotation.x, y: obj.rotation.y, z: obj.rotation.z },
            },
          },
          'user',
        )
      } else {
        result = applyCommand(
          {
            action: 'scale_object',
            payload: {
              objectId: selectedObjectId,
              scale: { x: obj.scale.x, y: obj.scale.y, z: obj.scale.z },
            },
          },
          'user',
        )
      }
    }

    if (!result.ok) revert()
  }

  return (
    <TransformControls
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ref={controlsRef as any}
      object={target}
      mode={isCamera ? 'translate' : mode}
      onMouseDown={() => onDraggingChange(true)}
      onMouseUp={() => {
        onDraggingChange(false)
        commitTransform()
      }}
    />
  )
}
