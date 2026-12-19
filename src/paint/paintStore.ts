/**
 * Texture-paint mode — session/UI state only (not part of the persisted
 * Scene), same reasoning as timeline/playback.ts's own separate store:
 * which object is being painted, with what brush, is a live-editing
 * concern, not scene data.
 */
import { create } from 'zustand'

interface PaintState {
  /** The object currently in paint mode, or null when painting is off. */
  objectId: string | null
  color: string
  size: number
  opacity: number
  isStroking: boolean
  start: (objectId: string) => void
  stop: () => void
  setColor: (color: string) => void
  setSize: (size: number) => void
  setOpacity: (opacity: number) => void
  setStroking: (v: boolean) => void
}

export const usePaintStore = create<PaintState>((set) => ({
  objectId: null,
  color: '#b45f06',
  size: 60,
  opacity: 1,
  isStroking: false,
  start: (objectId) => set({ objectId, isStroking: false }),
  stop: () => set({ objectId: null, isStroking: false }),
  setColor: (color) => set({ color }),
  setSize: (size) => set({ size }),
  setOpacity: (opacity) => set({ opacity }),
  setStroking: (v) => set({ isStroking: v }),
}))
