/**
 * Playback engine — drives the scene store's `currentFrame` forward during
 * play, respecting `scene.settings.fps` / `totalFrames`, a loop toggle and
 * a speed multiplier. Kept as its own zustand store (separate from the
 * scene store) since play/pause/speed/loop are session/UI state, not part
 * of the persisted Scene document.
 *
 * The viewport and timeline both react to frame changes by reading
 * `useSceneStore((s) => s.currentFrame)` directly — this module only
 * drives that value forward via `setCurrentFrame`.
 */
import { create } from 'zustand'
import { useSceneStore } from '../scene/store.ts'

interface PlaybackState {
  isPlaying: boolean
  loop: boolean
  speed: number
  play: () => void
  pause: () => void
  togglePlay: () => void
  stop: () => void
  seek: (frame: number) => void
  setSpeed: (speed: number) => void
  setLoop: (loop: boolean) => void
}

let rafId: number | null = null
let lastTimeMs: number | null = null

function stopRaf() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  lastTimeMs = null
}

function tick(timeMs: number) {
  const playback = usePlaybackStore.getState()
  if (!playback.isPlaying) {
    lastTimeMs = null
    return
  }

  const sceneStore = useSceneStore.getState()
  const { fps, totalFrames } = sceneStore.scene.settings

  if (lastTimeMs === null) {
    lastTimeMs = timeMs
  }
  const dtSeconds = Math.max(0, (timeMs - lastTimeMs) / 1000)
  lastTimeMs = timeMs

  const framesAdvanced = dtSeconds * fps * playback.speed
  let next = sceneStore.currentFrame + framesAdvanced

  if (next >= totalFrames) {
    if (playback.loop && totalFrames > 0) {
      next = next % totalFrames
    } else {
      next = totalFrames
      sceneStore.setCurrentFrame(next)
      usePlaybackStore.getState().pause()
      return
    }
  }

  sceneStore.setCurrentFrame(next)
  rafId = requestAnimationFrame(tick)
}

export const usePlaybackStore = create<PlaybackState>((set, get) => ({
  isPlaying: false,
  loop: false,
  speed: 1,

  play: () => {
    if (get().isPlaying) return
    const sceneStore = useSceneStore.getState()
    const { totalFrames } = sceneStore.scene.settings
    // Restart from 0 if we're sitting at (or past) the end.
    if (sceneStore.currentFrame >= totalFrames) {
      sceneStore.setCurrentFrame(0)
    }
    set({ isPlaying: true })
    lastTimeMs = null
    rafId = requestAnimationFrame(tick)
  },

  pause: () => {
    set({ isPlaying: false })
    stopRaf()
  },

  togglePlay: () => {
    if (get().isPlaying) get().pause()
    else get().play()
  },

  stop: () => {
    set({ isPlaying: false })
    stopRaf()
    useSceneStore.getState().setCurrentFrame(0)
  },

  seek: (frame) => {
    const totalFrames = useSceneStore.getState().scene.settings.totalFrames
    const clamped = Math.max(0, Math.min(totalFrames, frame))
    useSceneStore.getState().setCurrentFrame(clamped)
  },

  setSpeed: (speed) => set({ speed: Math.max(0.1, speed) }),

  setLoop: (loop) => set({ loop }),
}))
