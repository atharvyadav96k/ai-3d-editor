import { useCallback, useEffect, useRef, useState } from 'react'
import { useSceneStore } from '../scene/store.ts'
import { usePlaybackStore } from '../timeline/playback.ts'
import {
  computeWaveformPeaks,
  decodeAudioFile,
  decodeDataUrl,
  drawWaveform,
  fileToDataUrl,
  type WaveformPeaks,
} from './waveform.ts'

interface AudioTrackProps {
  pixelsPerFrame: number
  totalFrames: number
}

/** Decoded peaks are keyed by the track's `src` so re-renders (and reloading
 * a saved project with the same audio) don't re-decode the whole file. */
const waveformCache = new Map<string, WaveformPeaks>()

/**
 * Timeline row for the scene's single v1 audio track: shows its waveform
 * (decoded once, cached, drawn to a canvas sized/positioned by the same
 * frame->pixel scale the object tracks use), lets the user drop/pick an
 * MP3/WAV to import, and keeps a hidden <audio> element in sync with
 * `usePlaybackStore`/`currentFrame` for play, pause and scrubbing.
 */
export function AudioTrack({ pixelsPerFrame, totalFrames }: AudioTrackProps) {
  const scene = useSceneStore((s) => s.scene)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const currentFrame = useSceneStore((s) => s.currentFrame)
  const fps = scene.settings.fps
  const track = scene.audio[0]

  const isPlaying = usePlaybackStore((s) => s.isPlaying)
  const speed = usePlaybackStore((s) => s.speed)

  const audioElRef = useRef<HTMLAudioElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [peaks, setPeaks] = useState<WaveformPeaks | null>(null)
  const [importing, setImporting] = useState(false)

  const trackWidth = Math.max(1, totalFrames) * pixelsPerFrame

  // Decode (or reuse cached) waveform peaks whenever the track's audio changes.
  useEffect(() => {
    if (!track) {
      setPeaks(null)
      return
    }
    const cached = waveformCache.get(track.src)
    if (cached) {
      setPeaks(cached)
      return
    }
    let cancelled = false
    decodeDataUrl(track.src)
      .then((buffer) => {
        if (cancelled) return
        const numPoints = Math.max(50, Math.round(track.durationFrames * pixelsPerFrame * 0.5))
        const computed = computeWaveformPeaks(buffer, numPoints)
        waveformCache.set(track.src, computed)
        setPeaks(computed)
      })
      .catch(() => {
        if (!cancelled) setPeaks(null)
      })
    return () => {
      cancelled = true
    }
  }, [track, pixelsPerFrame])

  // Redraw the canvas whenever peaks or the frame->pixel geometry change.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !track) return
    canvas.width = Math.max(1, track.durationFrames * pixelsPerFrame)
    canvas.height = 32
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (peaks) drawWaveform(ctx, peaks, { x: 0, y: 0, width: canvas.width, height: canvas.height })
  }, [peaks, track, pixelsPerFrame])

  // Keep the <audio> element's source/volume/mute matched to the track.
  useEffect(() => {
    const el = audioElRef.current
    if (!el || !track) return
    if (el.src !== track.src) el.src = track.src
    el.volume = Math.max(0, Math.min(1, track.volume))
    el.muted = track.muted
  }, [track])

  // Drive play/pause and scrub sync off the playback store + current frame.
  // Best-effort sync (personal tool, not broadcast-grade): we don't let the
  // <audio> element's own clock drive the timeline — the rAF-driven
  // currentFrame stays authoritative, and we nudge audio.currentTime back in
  // line whenever it drifts past ~200ms during playback, or snap it exactly
  // while paused/scrubbing.
  useEffect(() => {
    const el = audioElRef.current
    if (!el || !track) return

    const inRange = currentFrame >= track.startFrame && currentFrame <= track.startFrame + track.durationFrames
    const expectedTime = Math.max(0, (currentFrame - track.startFrame) / Math.max(1, fps))

    if (!inRange) {
      if (!el.paused) el.pause()
      return
    }

    el.playbackRate = speed

    if (isPlaying) {
      if (Math.abs(el.currentTime - expectedTime) > 0.2) {
        el.currentTime = expectedTime
      }
      if (el.paused) {
        el.play().catch(() => {
          // Autoplay can be blocked until a user gesture has occurred on the
          // page; playback resumes on the next play() after that gesture.
        })
      }
    } else {
      if (!el.paused) el.pause()
      if (Math.abs(el.currentTime - expectedTime) > 0.01) {
        el.currentTime = expectedTime
      }
    }
  }, [currentFrame, isPlaying, speed, track, fps])

  const handleFile = useCallback(
    async (file: File) => {
      setImporting(true)
      try {
        const [buffer, dataUrl] = await Promise.all([decodeAudioFile(file), fileToDataUrl(file)])
        const durationFrames = Math.max(1, Math.round(buffer.duration * fps))
        applyCommand(
          {
            action: 'set_audio',
            payload: {
              id: track?.id,
              name: file.name,
              src: dataUrl,
              startFrame: track?.startFrame ?? 0,
              durationFrames,
              volume: track?.volume ?? 1,
              muted: track?.muted ?? false,
            },
          },
          'user',
        )
      } catch {
        // Best-effort import: decoding failures (unsupported codec, corrupt
        // file) leave any existing track untouched instead of throwing.
      } finally {
        setImporting(false)
      }
    },
    [applyCommand, fps, track],
  )

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      if (file) handleFile(file)
      e.target.value = ''
    },
    [handleFile],
  )

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault()
      const file = e.dataTransfer.files?.[0]
      if (file) handleFile(file)
    },
    [handleFile],
  )

  const handleRemove = useCallback(() => {
    if (!track) return
    applyCommand({ action: 'remove_audio', payload: { audioId: track.id } }, 'user')
  }, [applyCommand, track])

  return (
    <div className="flex">
      <div className="sticky left-0 z-10 flex h-8 w-40 shrink-0 items-center justify-between gap-1 border-b border-r border-zinc-800 bg-zinc-900 px-2 font-medium text-zinc-200">
        <span className="truncate" title={track?.name}>
          {track ? track.name : 'Audio'}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-300 hover:bg-zinc-700"
            title="Import audio (MP3/WAV)"
          >
            {importing ? '…' : track ? '↺' : '+'}
          </button>
          {track && (
            <button
              type="button"
              onClick={handleRemove}
              className="rounded bg-zinc-800 px-1 text-[10px] text-zinc-300 hover:bg-zinc-700"
              title="Remove audio track"
            >
              ×
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav"
            className="hidden"
            onChange={handleInputChange}
          />
        </div>
      </div>
      <div
        className="relative h-8 shrink-0 border-b border-zinc-800/70 bg-zinc-950/40"
        style={{ width: trackWidth }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        title={track ? undefined : 'Drop an MP3/WAV here, or use + to import'}
      >
        {track ? (
          <canvas
            ref={canvasRef}
            className="absolute top-0 h-8"
            style={{ left: track.startFrame * pixelsPerFrame, width: track.durationFrames * pixelsPerFrame }}
          />
        ) : (
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-zinc-600">
            Drop an MP3/WAV here or click + to import
          </span>
        )}
        <audio ref={audioElRef} preload="auto" className="hidden" />
      </div>
    </div>
  )
}
