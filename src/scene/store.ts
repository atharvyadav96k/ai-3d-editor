/**
 * Zustand scene store — the single source of truth for the editor.
 * Every mutation MUST go through `applyCommand`; nothing else in the app
 * should call `set` on this store directly.
 */
import { create } from 'zustand'
import { applyCommand as interpret, genId } from '../commands/interpreter.ts'
import { lastBatch, stampCommand } from '../commands/log.ts'
import { applyLocks } from '../commands/locks.ts'
import type { CommandAction, CommandInput } from '../commands/types.ts'
import { validateCommand, type ValidationError } from '../commands/validator.ts'
import { defaultCamera, defaultMaterial, type CommandSource, type Scene } from './schema.ts'

/**
 * Undo/redo history (Phase 11). Approach: a bounded stack of full scene
 * snapshots rather than log-replay-from-seed. Reasoning: the store doesn't
 * always know the "seed" state a command log should replay from (a loaded
 * project file's `objects`/`lights`/etc already reflect the *current*
 * state, not frame zero of its log), so replay-from-start isn't reliably
 * available. Snapshots are cheap here (scenes are small, plain JSON, and
 * updates are structurally-shared via spread), so storing up to
 * `HISTORY_LIMIT` previous scenes is simpler and correct in all cases
 * (manual edits, AI batches, and after a project load/autosave restore).
 */
const HISTORY_LIMIT = 200

interface History {
  /** Scene states immediately *before* each of the last N applied commands. */
  past: Scene[]
  /** Scenes to restore on redo, most-recent last. */
  future: Scene[]
}

const emptyHistory = (): History => ({ past: [], future: [] })

function createDemoScene(): Scene {
  const now = Date.now()
  return {
    meta: {
      id: genId('scene'),
      name: 'Untitled Scene',
      createdAt: now,
      updatedAt: now,
    },
    settings: {
      fps: 30,
      totalFrames: 150,
      resolution: { width: 1920, height: 1080 },
      bounds: { x: 25, y: 25, z: 25 },
    },
    objects: [
      {
        id: 'floor',
        name: 'Floor',
        type: 'plane',
        transform: {
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: -Math.PI / 2, y: 0, z: 0 },
          scale: { x: 20, y: 20, z: 1 },
        },
        material: defaultMaterial({ color: '#4b4b55', roughness: 0.95, metalness: 0 }),
        keyframes: [],
        inferredRole: 'floor',
      },
      {
        id: 'box_demo',
        name: 'Box',
        type: 'box',
        transform: {
          position: { x: 0, y: 0.5, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
        material: defaultMaterial({ color: '#4f8df7' }),
        keyframes: [],
        inferredRole: 'prop',
      },
    ],
    lights: [
      {
        id: 'light_key',
        name: 'Key Light',
        type: 'directional',
        color: '#ffffff',
        intensity: 1.5,
        position: { x: 5, y: 8, z: 4 },
        castShadow: true,
      },
      {
        id: 'light_ambient',
        name: 'Ambient',
        type: 'ambient',
        color: '#ffffff',
        intensity: 0.4,
        position: { x: 0, y: 0, z: 0 },
        castShadow: false,
      },
    ],
    camera: defaultCamera(),
    cameraPaths: [],
    audio: [],
    commandLog: [],
    locks: [],
  }
}

export type ApplyResult = { ok: true } | { ok: false; errors: ValidationError[] }

export interface SceneStore {
  scene: Scene
  selectedObjectId: string | null
  currentFrame: number
  lastError: ValidationError[] | null
  history: History

  select: (objectId: string | null) => void
  setCurrentFrame: (frame: number) => void
  applyCommand: <A extends CommandAction>(
    input: CommandInput<A>,
    source: CommandSource,
  ) => ApplyResult
  loadScene: (scene: Scene) => void
  resetDemoScene: () => void
  /** Restores a previously-snapshotted scene verbatim (used by the AI retry
   * loop to roll back a partially-applied command batch). Unlike
   * `loadScene`, this does not reset `selectedObjectId`/`currentFrame`. */
  restoreScene: (scene: Scene) => void

  /** Undo/redo (Phase 11) — see History comment above. */
  undo: () => void
  redo: () => void
  /** Reverses every command from the most recent contiguous Claude-sourced
   * batch in a single step (one undo() call), using commands/log.ts's
   * batch grouping (a contiguous run of commands sharing the same source). */
  undoLastAiBatch: () => void
}

export const useSceneStore = create<SceneStore>((set, get) => ({
  scene: createDemoScene(),
  selectedObjectId: null,
  currentFrame: 0,
  lastError: null,
  history: emptyHistory(),

  select: (objectId) => set({ selectedObjectId: objectId }),

  setCurrentFrame: (frame) => set({ currentFrame: frame }),

  applyCommand: (input, source) => {
    const scene = get().scene
    const command = stampCommand(input, source)

    const errors = validateCommand(scene, command)
    if (errors.length > 0) {
      set({ lastError: errors })
      return { ok: false, errors }
    }

    const interpreted = interpret(scene, command)
    const next = applyLocks(interpreted, command)
    const { past } = get().history
    set({
      scene: next,
      lastError: null,
      history: { past: [...past, scene].slice(-HISTORY_LIMIT), future: [] },
    })
    return { ok: true }
  },

  loadScene: (scene) =>
    set({ scene, selectedObjectId: null, currentFrame: 0, lastError: null, history: emptyHistory() }),

  restoreScene: (scene) => {
    // Called by the AI retry loop to roll back a failed command batch.
    // Any history.past entries pushed *during* that batch have a longer
    // commandLog than the restored snapshot (each applyCommand strictly
    // appends to the log), so they're stale/unreachable now — drop them.
    // future is cleared since it could only have referenced post-batch states.
    const { past } = get().history
    const trimmedPast = past.filter((s) => s.commandLog.length < scene.commandLog.length)
    set({ scene, lastError: null, history: { past: trimmedPast, future: [] } })
  },

  resetDemoScene: () =>
    set({ scene: createDemoScene(), selectedObjectId: null, currentFrame: 0, history: emptyHistory() }),

  undo: () => {
    const { scene, history } = get()
    if (history.past.length === 0) return
    const past = [...history.past]
    const prev = past.pop() as Scene
    set({ scene: prev, history: { past, future: [...history.future, scene] } })
  },

  redo: () => {
    const { scene, history } = get()
    if (history.future.length === 0) return
    const future = [...history.future]
    const next = future.pop() as Scene
    set({ scene: next, history: { past: [...history.past, scene], future } })
  },

  undoLastAiBatch: () => {
    const { scene, history } = get()
    const batch = lastBatch(scene, 'claude')
    const n = batch.length
    if (n === 0 || history.past.length < n) return
    const splitAt = history.past.length - n
    const target = history.past[splitAt]
    const past = history.past.slice(0, splitAt)
    set({ scene: target, history: { past, future: [...history.future, scene] } })
  },
}))

export const selectCanUndo = (s: SceneStore) => s.history.past.length > 0
export const selectCanRedo = (s: SceneStore) => s.history.future.length > 0
