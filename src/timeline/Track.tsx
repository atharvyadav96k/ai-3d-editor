import { useCallback } from 'react'
import { useSceneStore, type SceneStore } from '../scene/store.ts'
import { getObjectStateAtFrame } from '../scene/selectors.ts'
import type { SceneObject } from '../scene/schema.ts'
import { Keyframe } from './Keyframe.tsx'

export interface SelectedKeyframe {
  objectId: string
  frame: number
}

/**
 * Adds a keyframe for `object` at `frame`, capturing its currently-resolved
 * transform/color/opacity so the curve doesn't jump. Shared between the
 * track's double-click handler and Timeline's explicit "+ Keyframe" button
 * (the only two ways to set a keyframe), so both stay in sync.
 */
export function insertKeyframeAtFrame(
  applyCommand: SceneStore['applyCommand'],
  object: SceneObject,
  frame: number,
  totalFrames: number,
) {
  const clamped = Math.max(0, Math.min(totalFrames, Math.round(frame)))
  const scene = useSceneStore.getState().scene
  const resolved = getObjectStateAtFrame(scene, object.id, clamped)
  applyCommand(
    {
      action: 'set_keyframe',
      payload: {
        objectId: object.id,
        frame: clamped,
        properties: {
          position: resolved?.transform.position ?? object.transform.position,
          rotation: resolved?.transform.rotation ?? object.transform.rotation,
          scale: resolved?.transform.scale ?? object.transform.scale,
          color: resolved?.color ?? object.material.color,
          opacity: resolved?.opacity ?? object.material.opacity,
        },
        interpolation: 'linear',
      },
    },
    'user',
  )
}

interface TrackProps {
  object: SceneObject
  pixelsPerFrame: number
  totalFrames: number
  selectedKeyframe: SelectedKeyframe | null
  onSelectKeyframe: (selection: SelectedKeyframe | null) => void
}

/**
 * One row in the timeline for a single scene object. Renders a diamond
 * per keyframe (via <Keyframe>) and supports double-click on empty track
 * space to drop a new keyframe at that frame, capturing the object's
 * currently-resolved transform/color/opacity so the curve doesn't jump.
 */
export function Track({ object, pixelsPerFrame, totalFrames, selectedKeyframe, onSelectKeyframe }: TrackProps) {
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const select = useSceneStore((s) => s.select)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const isActiveObject = selectedObjectId === object.id

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = e.clientX - rect.left
      insertKeyframeAtFrame(applyCommand, object, x / pixelsPerFrame, totalFrames)
    },
    [applyCommand, object, pixelsPerFrame, totalFrames],
  )

  return (
    <div
      className={`relative h-8 shrink-0 border-b border-zinc-800/70 ${
        isActiveObject ? 'bg-zinc-800/30' : ''
      }`}
      style={{ width: totalFrames * pixelsPerFrame }}
      onClick={() => select(object.id)}
      onDoubleClick={handleDoubleClick}
      title="Double-click to add a keyframe here"
    >
      {object.keyframes.map((kf) => (
        <Keyframe
          key={kf.frame}
          objectId={object.id}
          keyframe={kf}
          pixelsPerFrame={pixelsPerFrame}
          totalFrames={totalFrames}
          isSelected={selectedKeyframe?.objectId === object.id && selectedKeyframe.frame === kf.frame}
          onSelect={() => onSelectKeyframe({ objectId: object.id, frame: kf.frame })}
        />
      ))}
    </div>
  )
}
