import { useEffect, useRef } from 'react'
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import { ensurePaintTexture, stampBrush } from '../paint/paintCanvas.ts'
import { usePaintStore } from '../paint/paintStore.ts'
import { useSceneStore } from '../scene/store.ts'
import type { SceneObject } from '../scene/schema.ts'

/**
 * Pointer handlers that turn a mesh into a paintable surface — mix these
 * into any mesh/group's onPointerDown/onPointerMove, gated at event time (not
 * via React props) by whether paint mode is currently active for this exact
 * object, so a non-painted object's handlers stay effectively no-ops.
 *
 * r3f's pointer events already carry the raycast hit's UV coordinate
 * (`event.uv`) — no manual raycasting needed to know where on the surface
 * the cursor is.
 */
export function usePaintHandlers(object: SceneObject) {
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const stroke = useRef<{ canvas: HTMLCanvasElement; texture: THREE.Texture } | null>(null)

  // Safety net: if the pointer is released off the mesh (dragged past its
  // edge), the mesh's own onPointerUp never fires — without this the store
  // would stay stuck thinking a stroke is in progress.
  useEffect(() => {
    const onUp = () => {
      if (usePaintStore.getState().isStroking) usePaintStore.getState().setStroking(false)
      stroke.current = null
    }
    window.addEventListener('pointerup', onUp)
    return () => window.removeEventListener('pointerup', onUp)
  }, [])

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    const paint = usePaintStore.getState()
    if (paint.objectId !== object.id) return
    e.stopPropagation()
    const tex = ensurePaintTexture(object.id, object.material.map, object.material.color, applyCommand)
    stroke.current = tex
    paint.setStroking(true)
    if (e.uv) stampBrush(tex.canvas, tex.texture, e.uv.x, e.uv.y, paint.color, paint.size, paint.opacity)
  }

  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    const paint = usePaintStore.getState()
    if (paint.objectId !== object.id || !paint.isStroking || !stroke.current) return
    e.stopPropagation()
    if (e.uv) stampBrush(stroke.current.canvas, stroke.current.texture, e.uv.x, e.uv.y, paint.color, paint.size, paint.opacity)
  }

  const onPointerUp = (e: ThreeEvent<PointerEvent>) => {
    const paint = usePaintStore.getState()
    if (paint.objectId !== object.id) return
    e.stopPropagation()
    paint.setStroking(false)
    stroke.current = null
  }

  return { onPointerDown, onPointerMove, onPointerUp }
}
