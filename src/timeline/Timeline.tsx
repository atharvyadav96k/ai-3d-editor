import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AudioTrack } from '../audio/AudioTrack.tsx'
import { getCameraStateAtFrame } from '../scene/selectors.ts'
import { useSceneStore } from '../scene/store.ts'
import { CAMERA_PSEUDO_ID } from '../viewport/cameraSelection.ts'
import { CameraKeyframeMarker } from './CameraKeyframeMarker.tsx'
import { usePlaybackStore } from './playback.ts'
import { Track, insertKeyframeAtFrame, type SelectedKeyframe } from './Track.tsx'

const PIXELS_PER_FRAME = 6
const LABEL_WIDTH = 160
const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4]

function frameToTimecode(frame: number, fps: number): string {
  const totalSeconds = frame / Math.max(1, fps)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = Math.floor(totalSeconds % 60)
  const frames = Math.floor(frame % Math.max(1, fps))
  return `${minutes}:${String(seconds).padStart(2, '0')}:${String(frames).padStart(2, '0')}`
}

/**
 * Main timeline UI: a scrubber/ruler + transport controls on top, and a
 * per-object track list (+ a camera track placeholder) below. Mounted
 * into App.tsx's bottom panel in place of the "Coming soon" placeholder.
 */
export function Timeline() {
  const scene = useSceneStore((s) => s.scene)
  const currentFrame = useSceneStore((s) => s.currentFrame)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const select = useSceneStore((s) => s.select)

  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const loop = usePlaybackStore((s) => s.loop)
  const speed = usePlaybackStore((s) => s.speed)
  const togglePlay = usePlaybackStore((s) => s.togglePlay)
  const stop = usePlaybackStore((s) => s.stop)
  const seek = usePlaybackStore((s) => s.seek)
  const setSpeed = usePlaybackStore((s) => s.setSpeed)
  const setLoop = usePlaybackStore((s) => s.setLoop)

  const [selectedKeyframe, setSelectedKeyframe] = useState<SelectedKeyframe | null>(null)
  const rulerRef = useRef<HTMLDivElement>(null)
  const scrubbing = useRef(false)

  const totalFrames = scene.settings.totalFrames
  const fps = scene.settings.fps
  const trackWidth = Math.max(1, totalFrames) * PIXELS_PER_FRAME

  const addCameraKeyframeAt = useCallback(
    (frame: number) => {
      const clamped = Math.max(0, Math.min(totalFrames, Math.round(frame)))
      const resolved = getCameraStateAtFrame(scene, clamped)
      applyCommand(
        {
          action: 'set_camera_keyframe',
          payload: {
            frame: clamped,
            position: resolved.position,
            target: resolved.target,
            lens: resolved.lens,
            interpolation: 'linear',
          },
        },
        'user',
      )
    },
    [applyCommand, scene, totalFrames],
  )

  const frameFromClientX = useCallback(
    (clientX: number) => {
      const el = rulerRef.current
      if (!el) return currentFrame
      const rect = el.getBoundingClientRect()
      const x = clientX - rect.left
      return Math.max(0, Math.min(totalFrames, Math.round(x / PIXELS_PER_FRAME)))
    },
    [currentFrame, totalFrames],
  )

  const handleRulerPointerDown = useCallback(
    (e: React.PointerEvent) => {
      scrubbing.current = true
      ;(e.target as Element).setPointerCapture(e.pointerId)
      seek(frameFromClientX(e.clientX))
    },
    [frameFromClientX, seek],
  )

  const handleRulerPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!scrubbing.current) return
      seek(frameFromClientX(e.clientX))
    },
    [frameFromClientX, seek],
  )

  const handleRulerPointerUp = useCallback((e: React.PointerEvent) => {
    scrubbing.current = false
    ;(e.target as Element).releasePointerCapture(e.pointerId)
  }, [])

  // Delete/Backspace removes the selected keyframe (unless typing in a field).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!selectedKeyframe) return
      const target = e.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (selectedKeyframe.objectId === CAMERA_PSEUDO_ID) {
          applyCommand({ action: 'delete_camera_keyframe', payload: { frame: selectedKeyframe.frame } }, 'user')
        } else {
          applyCommand(
            { action: 'delete_keyframe', payload: { objectId: selectedKeyframe.objectId, frame: selectedKeyframe.frame } },
            'user',
          )
        }
        setSelectedKeyframe(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedKeyframe, applyCommand])

  // Tick marks every ~1 second of frames, thinned out if frames are dense.
  const ticks = useMemo(() => {
    const step = Math.max(1, Math.round(fps / 2))
    const out: number[] = []
    for (let f = 0; f <= totalFrames; f += step) out.push(f)
    return out
  }, [fps, totalFrames])

  return (
    <div className="flex h-full w-full flex-col text-xs text-zinc-300">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3">
        <button
          type="button"
          onClick={togglePlay}
          className="rounded bg-zinc-800 px-2 py-1 font-medium text-zinc-100 hover:bg-zinc-700"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? '⏸' : '▶'}
        </button>
        <button
          type="button"
          onClick={stop}
          className="rounded bg-zinc-800 px-2 py-1 font-medium text-zinc-100 hover:bg-zinc-700"
          aria-label="Stop"
        >
          ⏹
        </button>
        <button
          type="button"
          onClick={() => setLoop(!loop)}
          className={`rounded px-2 py-1 font-medium ${
            loop ? 'bg-sky-700 text-white' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
          }`}
          aria-pressed={loop}
          title="Loop playback"
        >
          Loop
        </button>
        <select
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          className="rounded border border-zinc-700 bg-zinc-800 px-1 py-1 text-zinc-100"
          aria-label="Playback speed"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}x
            </option>
          ))}
        </select>

        <div className="mx-2 h-4 w-px bg-zinc-700" />

        <input
          type="number"
          min={0}
          max={totalFrames}
          value={Math.round(currentFrame)}
          onChange={(e) => seek(Number(e.target.value))}
          className="w-16 rounded border border-zinc-700 bg-zinc-800 px-1 py-1 text-zinc-100"
          aria-label="Current frame"
        />
        <span className="text-zinc-500">/ {totalFrames}f</span>
        <span className="text-zinc-500">{frameToTimecode(currentFrame, fps)}</span>

        {selectedObjectId && (
          <button
            type="button"
            onClick={() => {
              if (selectedObjectId === CAMERA_PSEUDO_ID) {
                addCameraKeyframeAt(currentFrame)
                return
              }
              const obj = scene.objects.find((o) => o.id === selectedObjectId)
              if (obj) insertKeyframeAtFrame(applyCommand, obj, currentFrame, totalFrames)
            }}
            className="rounded bg-sky-700 px-2 py-1 font-medium text-white hover:bg-sky-600"
            title="Add a keyframe for the selected object/camera at the current frame"
          >
            + Keyframe
          </button>
        )}

        <div className="ml-auto text-zinc-500">
          {selectedKeyframe
            ? `Keyframe @${selectedKeyframe.frame} selected — Del to remove`
            : selectedObjectId
              ? 'Click "+ Keyframe" or double-click its track to add one'
              : 'Select an object, then double-click its track (or "+ Keyframe") to animate it'}
        </div>
      </div>

      <div className="relative flex-1 overflow-auto">
        <div className="flex" style={{ width: LABEL_WIDTH + trackWidth, minWidth: '100%' }}>
          <div className="sticky left-0 z-20 w-40 shrink-0 border-r border-zinc-800 bg-zinc-900" />
          <div
            ref={rulerRef}
            className="sticky top-0 z-10 h-6 shrink-0 cursor-pointer border-b border-zinc-800 bg-zinc-900"
            style={{ width: trackWidth }}
            onPointerDown={handleRulerPointerDown}
            onPointerMove={handleRulerPointerMove}
            onPointerUp={handleRulerPointerUp}
          >
            {ticks.map((f) => (
              <div
                key={f}
                className="absolute top-0 flex h-full flex-col items-start border-l border-zinc-700/70 pl-0.5 text-[9px] text-zinc-500"
                style={{ left: f * PIXELS_PER_FRAME }}
              >
                {f}
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col" style={{ width: LABEL_WIDTH + trackWidth, minWidth: '100%' }}>
          {scene.objects.map((object) => (
            <div key={object.id} className="flex">
              <div className="sticky left-0 z-10 flex h-8 w-40 shrink-0 items-center justify-between gap-1 truncate border-b border-r border-zinc-800 bg-zinc-900 px-2 font-medium text-zinc-200">
                <span className="truncate">{object.name}</span>
                <button
                  type="button"
                  onClick={() => insertKeyframeAtFrame(applyCommand, object, currentFrame, totalFrames)}
                  className="shrink-0 rounded px-1 text-sky-400 hover:bg-sky-950/60"
                  title="Add a keyframe for this object at the current frame"
                >
                  +◆
                </button>
              </div>
              <Track
                object={object}
                pixelsPerFrame={PIXELS_PER_FRAME}
                totalFrames={totalFrames}
                selectedKeyframe={selectedKeyframe}
                onSelectKeyframe={setSelectedKeyframe}
              />
            </div>
          ))}

          <div className="flex">
            <div className="sticky left-0 z-10 flex h-8 w-40 shrink-0 items-center justify-between gap-1 border-b border-r border-zinc-800 bg-zinc-900 px-2 font-medium text-zinc-200">
              <span>Camera</span>
              <button
                type="button"
                onClick={() => {
                  select(CAMERA_PSEUDO_ID)
                  addCameraKeyframeAt(currentFrame)
                }}
                className="shrink-0 rounded px-1 text-emerald-400 hover:bg-emerald-950/60"
                title="Add a camera keyframe at the current frame"
              >
                +◆
              </button>
            </div>
            <div
              className="relative h-8 shrink-0 cursor-pointer border-b border-zinc-800/70"
              style={{ width: trackWidth }}
              onClick={() => select(CAMERA_PSEUDO_ID)}
              onDoubleClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                addCameraKeyframeAt((e.clientX - rect.left) / PIXELS_PER_FRAME)
              }}
              title="Double-click to add a camera keyframe here"
            >
              {scene.cameraPaths.length === 0 && scene.camera.keyframes.length === 0 && (
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-zinc-600">
                  No camera animation yet — double-click here (or "+◆") for a keyframe, or ask Claude to "orbit the
                  camera around X" for a path.
                </span>
              )}
              {scene.cameraPaths.map((path) => {
                const [start, end] = path.frames
                const left = start * PIXELS_PER_FRAME
                const width = Math.max(4, (end - start) * PIXELS_PER_FRAME)
                const active = currentFrame >= start && currentFrame <= end
                return (
                  <div
                    key={path.id}
                    className={`group absolute top-0 h-4 cursor-pointer rounded border px-1.5 text-[10px] leading-4 ${
                      active ? 'border-amber-500 bg-amber-900/50 text-amber-100' : 'border-sky-800 bg-sky-950/60 text-sky-200'
                    }`}
                    style={{ left, width }}
                    onClick={(e) => {
                      e.stopPropagation()
                      seek(start)
                    }}
                    title={`${path.shape} path, frames ${start}–${end} (${path.orientationMode}) — click to jump to start`}
                  >
                    <span className="truncate">{path.shape}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        applyCommand({ action: 'clear_camera_path', payload: { pathId: path.id } }, 'user')
                      }}
                      className="absolute right-0.5 top-0 hidden rounded px-1 text-red-300 hover:bg-red-950 group-hover:block"
                      title="Remove this camera path"
                    >
                      ✕
                    </button>
                  </div>
                )
              })}
              {scene.camera.keyframes.map((kf) => (
                <CameraKeyframeMarker
                  key={kf.frame}
                  keyframe={kf}
                  pixelsPerFrame={PIXELS_PER_FRAME}
                  totalFrames={totalFrames}
                  isSelected={selectedKeyframe?.objectId === CAMERA_PSEUDO_ID && selectedKeyframe.frame === kf.frame}
                  onSelect={() => setSelectedKeyframe({ objectId: CAMERA_PSEUDO_ID, frame: kf.frame })}
                />
              ))}
            </div>
          </div>

          <AudioTrack pixelsPerFrame={PIXELS_PER_FRAME} totalFrames={totalFrames} />
        </div>

        <div
          className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-red-500"
          style={{ left: LABEL_WIDTH + currentFrame * PIXELS_PER_FRAME }}
        />
      </div>
    </div>
  )
}
