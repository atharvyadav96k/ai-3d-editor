import { useCallback, useRef, useState } from 'react'
import { useSceneStore } from '../scene/store.ts'
import type { Keyframe as KeyframeType } from '../scene/schema.ts'

interface KeyframeProps {
  objectId: string
  keyframe: KeyframeType
  pixelsPerFrame: number
  totalFrames: number
  isSelected: boolean
  onSelect: () => void
}

/**
 * A single draggable keyframe diamond on a track. Dragging moves it along
 * the frame axis (live preview via local state), and on release emits a
 * delete_keyframe + set_keyframe pair through the store (the vocabulary
 * has no "move" command — a move is "delete old, set new") as a 'user'
 * command. Clicking selects it so the Delete/Backspace key can remove it.
 *
 * The live drag frame is kept in a ref (not just state) so that handlers
 * firing back-to-back in the same tick — notably a browser-issued
 * `lostpointercapture` right after a `pointermove`, before React has
 * flushed the state update — always commit the latest dragged position
 * instead of a stale pre-drag value.
 */
export function Keyframe({
  objectId,
  keyframe,
  pixelsPerFrame,
  totalFrames,
  isSelected,
  onSelect,
}: KeyframeProps) {
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const [dragFrame, setDragFrame] = useState<number | null>(null)
  const dragFrameRef = useRef<number | null>(null)
  const dragState = useRef<{ startX: number; startFrame: number } | null>(null)

  const frame = dragFrame ?? keyframe.frame

  const commitMove = useCallback(
    (newFrame: number) => {
      if (newFrame === keyframe.frame) return
      applyCommand({ action: 'delete_keyframe', payload: { objectId, frame: keyframe.frame } }, 'user')
      applyCommand(
        {
          action: 'set_keyframe',
          payload: {
            objectId,
            frame: newFrame,
            properties: keyframe.properties,
            interpolation: keyframe.interpolation,
          },
        },
        'user',
      )
    },
    [applyCommand, objectId, keyframe],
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

  // Defensive reset: some browsers (and headless/automated drags) can
  // revoke pointer capture slightly ahead of — or instead of — a clean
  // pointerup. Either way, commit whatever the live drag position was
  // rather than leaving the diamond stuck mid-drag.
  const handleLostPointerCapture = useCallback(() => {
    endDrag()
  }, [endDrag])

  return (
    <div
      role="button"
      aria-label={`Keyframe at frame ${keyframe.frame}`}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onLostPointerCapture={handleLostPointerCapture}
      className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-grab border transition-colors active:cursor-grabbing ${
        isSelected
          ? 'border-amber-300 bg-amber-400'
          : 'border-sky-300 bg-sky-500 hover:bg-sky-400'
      }`}
      style={{ left: frame * pixelsPerFrame }}
      title={`Frame ${frame} (${keyframe.interpolation})`}
    />
  )
}
