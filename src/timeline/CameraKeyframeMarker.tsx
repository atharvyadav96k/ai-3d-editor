import { useCallback, useRef, useState } from 'react'
import { useSceneStore } from '../scene/store.ts'
import type { CameraKeyframe } from '../scene/schema.ts'

interface CameraKeyframeMarkerProps {
  keyframe: CameraKeyframe
  pixelsPerFrame: number
  totalFrames: number
  isSelected: boolean
  onSelect: () => void
}

/**
 * Same draggable-diamond UX as timeline/Keyframe.tsx, adapted for the
 * camera's own keyframe list (scene.camera.keyframes) instead of an
 * object's — dispatches delete_camera_keyframe/set_camera_keyframe instead
 * of the object-keyframe actions.
 */
export function CameraKeyframeMarker({
  keyframe,
  pixelsPerFrame,
  totalFrames,
  isSelected,
  onSelect,
}: CameraKeyframeMarkerProps) {
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const [dragFrame, setDragFrame] = useState<number | null>(null)
  const dragFrameRef = useRef<number | null>(null)
  const dragState = useRef<{ startX: number; startFrame: number } | null>(null)

  const frame = dragFrame ?? keyframe.frame

  const commitMove = useCallback(
    (newFrame: number) => {
      if (newFrame === keyframe.frame) return
      applyCommand({ action: 'delete_camera_keyframe', payload: { frame: keyframe.frame } }, 'user')
      applyCommand(
        {
          action: 'set_camera_keyframe',
          payload: {
            frame: newFrame,
            position: keyframe.position,
            target: keyframe.target,
            lens: keyframe.lens,
            interpolation: keyframe.interpolation,
          },
        },
        'user',
      )
    },
    [applyCommand, keyframe],
  )

  const endDrag = useCallback(() => {
    if (!dragState.current) return
    const finalFrame = dragFrameRef.current ?? dragState.current.startFrame
    dragState.current = null
    dragFrameRef.current = null
    setDragFrame(null)
    commitMove(finalFrame)
  }, [commitMove])

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation()
      onSelect()
      ;(e.target as Element).setPointerCapture(e.pointerId)
      dragState.current = { startX: e.clientX, startFrame: keyframe.frame }
      dragFrameRef.current = null
    },
    [keyframe.frame, onSelect],
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!dragState.current) return
      const deltaX = e.clientX - dragState.current.startX
      const deltaFrames = Math.round(deltaX / pixelsPerFrame)
      const next = Math.max(0, Math.min(totalFrames, dragState.current.startFrame + deltaFrames))
      dragFrameRef.current = next
      setDragFrame(next)
    },
    [pixelsPerFrame, totalFrames],
  )

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (!dragState.current) return
      ;(e.target as Element).releasePointerCapture(e.pointerId)
      endDrag()
    },
    [endDrag],
  )

  const handleLostPointerCapture = useCallback(() => {
    endDrag()
  }, [endDrag])

  return (
    <div
      role="button"
      aria-label={`Camera keyframe at frame ${keyframe.frame}`}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onLostPointerCapture={handleLostPointerCapture}
      className={`absolute top-1/2 z-10 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-grab border transition-colors active:cursor-grabbing ${
        isSelected ? 'border-amber-300 bg-amber-400' : 'border-emerald-300 bg-emerald-500 hover:bg-emerald-400'
      }`}
      style={{ left: frame * pixelsPerFrame }}
      title={`Frame ${frame} (${keyframe.interpolation})`}
    />
  )
}
