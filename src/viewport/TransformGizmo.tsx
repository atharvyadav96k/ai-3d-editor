import { TransformControls } from '@react-three/drei'
import { useRef } from 'react'
import * as THREE from 'three'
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
 * CAMERA_PSEUDO_ID. On every drag release it reads the mesh's live transform
 * and emits the matching move_object/rotate_object/scale_object or
 * move_camera command through the store, as a 'user' command — which is what
 * creates the property lock for objects (wired up in Phase 3).
 */
export function TransformGizmo({ target, mode, onDraggingChange }: TransformGizmoProps) {
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const controlsRef = useRef<THREE.Object3D | null>(null)
  const isCamera = selectedObjectId === CAMERA_PSEUDO_ID

  const revert = () => {
    // Validation rejected the drag — snap the live Object3D back to the
    // store's last-committed transform (React won't do this on its own
    // since the store value didn't change).
    if (isCamera) {
      const cam = useSceneStore.getState().scene.camera
      target.position.set(cam.position.x, cam.position.y, cam.position.z)
      return
    }
    const obj = useSceneStore.getState().scene.objects.find((o) => o.id === selectedObjectId)
    if (!obj) return
    target.position.set(obj.transform.position.x, obj.transform.position.y, obj.transform.position.z)
    target.rotation.set(obj.transform.rotation.x, obj.transform.rotation.y, obj.transform.rotation.z)
    target.scale.set(obj.transform.scale.x, obj.transform.scale.y, obj.transform.scale.z)
  }

  const commitTransform = () => {
    if (!selectedObjectId) return
    const obj = target
    let result: ReturnType<typeof applyCommand>

    if (isCamera) {
      // Camera marker only supports translate (rotate/scale don't apply to a camera position).
      result = applyCommand(
        { action: 'move_camera', payload: { position: { x: obj.position.x, y: obj.position.y, z: obj.position.z } } },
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
