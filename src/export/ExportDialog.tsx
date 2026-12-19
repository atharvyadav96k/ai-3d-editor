/**
 * Phase 10 — export dialog: resolution/fps/range/codec pickers, a Start
 * button, a progress bar driven by renderPipeline's per-frame callback, and
 * a download link once the MP4 Blob is ready. Mounted from App.tsx behind a
 * small toolbar trigger button; owns its own open/closed state so it never
 * touches the scene store.
 */
import { useMemo, useState } from 'react'
import { useSceneStore } from '../scene/store.ts'
import { checkExportSupport, exportVideo, type ExportProgress } from './renderPipeline.ts'

const RESOLUTIONS = [
  { label: '1920 × 1080 (Full HD)', width: 1920, height: 1080 },
  { label: '1280 × 720 (HD)', width: 1280, height: 720 },
  { label: '854 × 480 (SD)', width: 854, height: 480 },
  { label: '640 × 360 (Preview)', width: 640, height: 360 },
]

type ExportState =
  | { status: 'idle' }
  | { status: 'running'; progress: ExportProgress }
  | { status: 'done'; url: string; sizeBytes: number }
  | { status: 'error'; message: string }

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const scene = useSceneStore((s) => s.scene)
  const settings = scene.settings

  const [resolutionIdx, setResolutionIdx] = useState(0)
  const [fps, setFps] = useState(settings.fps)
  const [startFrame, setStartFrame] = useState(0)
  const [endFrame, setEndFrame] = useState(settings.totalFrames)
  const [codec, setCodec] = useState<'auto' | 'h264' | 'vp9' | 'av1'>('auto')
  const [state, setState] = useState<ExportState>({ status: 'idle' })

  const support = useMemo(() => checkExportSupport(), [])
  const resolution = RESOLUTIONS[resolutionIdx]

  const running = state.status === 'running'

  const handleStart = async () => {
    if (state.status === 'done') URL.revokeObjectURL(state.url)
    setState({ status: 'running', progress: { frame: startFrame, totalFrames: 1, phase: 'rendering' } })
    try {
      const blob = await exportVideo(
        scene,
        {
          startFrame: Math.max(0, Math.min(startFrame, endFrame)),
          endFrame: Math.max(startFrame, endFrame),
          fps,
          width: resolution.width,
          height: resolution.height,
          codec,
        },
        (progress) => setState({ status: 'running', progress }),
      )
      const url = URL.createObjectURL(blob)
      setState({ status: 'done', url, sizeBytes: blob.size })
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : String(err) })
    }
  }

  const progressPct =
    state.status === 'running'
      ? state.progress.phase === 'done'
        ? 100
        : Math.min(
            99,
            Math.round(((state.progress.frame - startFrame) / Math.max(1, endFrame - startFrame)) * 100),
          )
      : state.status === 'done'
        ? 100
        : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-96 rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-sm text-zinc-200 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">Export video</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            ×
          </button>
        </div>

        {!support.supported ? (
          <div className="rounded border border-red-800 bg-red-950/60 p-2 text-xs text-red-200">
            {support.reason}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-zinc-400">Resolution</span>
              <select
                disabled={running}
                value={resolutionIdx}
                onChange={(e) => setResolutionIdx(Number(e.target.value))}
                className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1"
              >
                {RESOLUTIONS.map((r, i) => (
                  <option key={r.label} value={i}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-zinc-400">FPS</span>
              <input
                disabled={running}
                type="number"
                min={1}
                max={120}
                value={fps}
                onChange={(e) => setFps(Math.max(1, Math.min(120, Number(e.target.value) || settings.fps)))}
                className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1"
              />
            </label>

            <div className="flex gap-2">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-xs text-zinc-400">Start frame</span>
                <input
                  disabled={running}
                  type="number"
                  min={0}
                  max={settings.totalFrames}
                  value={startFrame}
                  onChange={(e) => setStartFrame(Math.max(0, Number(e.target.value) || 0))}
                  className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1"
                />
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-xs text-zinc-400">End frame</span>
                <input
                  disabled={running}
                  type="number"
                  min={0}
                  max={settings.totalFrames}
                  value={endFrame}
                  onChange={(e) =>
                    setEndFrame(Math.max(0, Math.min(settings.totalFrames, Number(e.target.value) || 0)))
                  }
                  className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-zinc-400">Format / codec</span>
              <select
                disabled={running}
                value={codec}
                onChange={(e) => setCodec(e.target.value as typeof codec)}
                className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1"
              >
                <option value="auto">MP4 — auto (H.264, fallback VP9/AV1)</option>
                <option value="h264">MP4 — H.264</option>
                <option value="vp9">MP4 — VP9</option>
                <option value="av1">MP4 — AV1</option>
              </select>
            </label>

            {(state.status === 'running' || state.status === 'done') && (
              <div className="flex flex-col gap-1">
                <div className="h-2 w-full overflow-hidden rounded bg-zinc-800">
                  <div className="h-full bg-blue-500 transition-all" style={{ width: `${progressPct}%` }} />
                </div>
                <span className="text-xs text-zinc-400">
                  {state.status === 'done'
                    ? `Done — ${(state.sizeBytes / 1024 / 1024).toFixed(2)} MB`
                    : `Rendering frame ${state.progress.frame} (${progressPct}%)${
                        state.progress.phase === 'finalizing' ? ' — finalizing…' : ''
                      }`}
                </span>
              </div>
            )}

            {state.status === 'error' && (
              <div className="rounded border border-red-800 bg-red-950/60 p-2 text-xs text-red-200">
                {state.message}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {state.status === 'done' && (
                <a
                  href={state.url}
                  download={`${scene.meta.name.replace(/\s+/g, '_') || 'export'}.mp4`}
                  className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500"
                >
                  Download MP4
                </a>
              )}
              <button
                type="button"
                disabled={running || endFrame <= startFrame}
                onClick={handleStart}
                className="rounded bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {running ? 'Rendering…' : state.status === 'done' ? 'Re-render' : 'Start export'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
