/**
 * Zustand scene store — the single source of truth for the editor.
 * Every mutation MUST go through `applyCommand`; nothing else in the app
 * should call `set` on this store directly.
 */
import { create } from 'zustand'
import * as THREE from 'three'
import { genAssetId, registerProceduralAsset, useAssetStore } from '../assets/import.ts'
import { applyCommand as interpret, genId, findObject } from '../commands/interpreter.ts'
import { lastBatch, stampCommand } from '../commands/log.ts'
import { applyLocks } from '../commands/locks.ts'
import type {
  BakeAnimationClipPayload,
  CommandAction,
  CommandInput,
  GenerateProceduralAssetPayload,
  PaintRegionPayload,
} from '../commands/types.ts'
import { validateCommand, type ValidationError } from '../commands/validator.ts'
import { fillRegion, resolvePaintAsset, speckleRegion } from '../paint/paintCanvas.ts'
import { getRegionRect } from '../paint/uvAtlas.ts'
import { defaultCamera, defaultMaterial, type Command, type CommandSource, type Scene } from './schema.ts'

/**
 * Compiles this object's staged `poseOverrides` within [startFrame,endFrame]
 * into a real THREE.AnimationClip — one QuaternionKeyframeTrack per bone
 * actually touched — and writes it onto the asset's `animations` array,
 * overwriting any existing clip of the same name. Only the explicitly
 * staged pose frames become keyframes (not a dense per-frame resample of
 * whatever clip is currently playing) — bake is "what you posed", not a
 * blend with other motion. No-ops (bakes nothing) if nothing was staged in
 * range, same as the rest of this app's "empty batch" conventions.
 */
function bakeAnimationClip(scene: Scene, p: BakeAnimationClipPayload): void {
  const obj = findObject(scene, p.objectId)
  if (!obj?.assetRef) return
  const record = useAssetStore.getState().assets[obj.assetRef]
  if (!record?.object3d) return

  const fps = scene.settings.fps || 30
  const poses = (obj.poseOverrides ?? [])
    .filter((pose) => pose.frame >= p.startFrame && pose.frame <= p.endFrame)
    .sort((a, b) => a.frame - b.frame)
  if (poses.length === 0) return

  const times = new Map<string, number[]>()
  const values = new Map<string, number[]>()
  const quat = new THREE.Quaternion()
  for (const pose of poses) {
    const t = pose.frame / fps
    for (const [boneName, euler] of Object.entries(pose.bones)) {
      quat.setFromEuler(new THREE.Euler(euler.x, euler.y, euler.z))
      if (!times.has(boneName)) {
        times.set(boneName, [])
        values.set(boneName, [])
      }
      times.get(boneName)!.push(t)
      values.get(boneName)!.push(quat.x, quat.y, quat.z, quat.w)
    }
  }

  const tracks = [...times.keys()].map(
    (boneName) => new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times.get(boneName)!, values.get(boneName)!),
  )
  const duration = (p.endFrame - p.startFrame) / fps
  const clip = new THREE.AnimationClip(p.clipName, duration, tracks)
  const animations = [...(record.animations ?? []).filter((c) => c.name !== p.clipName), clip]
  useAssetStore.getState().addAsset({ ...record, animations })
}

/**
 * A handful of commands (generate_procedural_asset, paint_region) need an
 * imperative side effect — building a THREE.Object3D/canvas texture and
 * registering it in the client-side asset registry (src/assets/import.ts) —
 * that doesn't belong in the pure interpreter (scene JSON in, scene JSON
 * out, no THREE/asset-store dependency).
 *
 * Runs strictly *after* validation passes (applyCommand below), so a
 * rejected command never leaves an orphan asset behind in the library.
 * Returns the command with any generated ids/seed rewritten to concrete
 * values, so what actually gets interpreted and logged is reproducible
 * (e.g. on save/load or undo/redo replay) — never left undefined.
 */
function runSideEffect(scene: Scene, command: Command): Command {
  if (command.action === 'generate_procedural_asset') {
    const p = command.payload as unknown as GenerateProceduralAssetPayload
    const assetId = p.assetId ?? genAssetId('procedural')
    const seed = p.seed ?? Math.floor(Math.random() * 2 ** 31)
    registerProceduralAsset(assetId, p.assetName, p.generator, seed, p.params ?? {})
    return { ...command, payload: { ...p, assetId, seed } }
  }

  if (command.action === 'paint_region') {
    const p = command.payload as unknown as PaintRegionPayload
    const obj = findObject(scene, p.objectId)
    const { assetId, canvas, texture } = resolvePaintAsset(p.objectId, obj?.material.map, obj?.material.color ?? '#8888ff')
    const seed = p.seed ?? Math.floor(Math.random() * 2 ** 31)
    // obj.type/p.region were already checked against this same scene by
    // validateCommand before runSideEffect is ever called, so a rect exists.
    const rect = obj ? getRegionRect(obj.type, p.region) : undefined
    if (rect) {
      if (p.mode === 'speckle') {
        speckleRegion(canvas, texture, rect, p.color, seed)
      } else {
        fillRegion(canvas, texture, rect, p.color)
      }
    }
    return { ...command, payload: { ...p, mapAssetId: assetId, seed } }
  }

  if (command.action === 'bake_animation_clip') {
    bakeAnimationClip(scene, command.payload as unknown as BakeAnimationClipPayload)
    return command
  }

  return command
}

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

    const resolved = runSideEffect(scene, command)
    const interpreted = interpret(scene, resolved)
    const next = applyLocks(interpreted, resolved)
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
