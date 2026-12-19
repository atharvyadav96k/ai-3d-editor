/**
 * Zustand scene store — the single source of truth for the editor.
 * Every mutation MUST go through `applyCommand`; nothing else in the app
 * should call `set` on this store directly.
 */
import { create } from 'zustand'
import { applyCommand as interpret, genId } from '../commands/interpreter.ts'
import { stampCommand } from '../commands/log.ts'
import type { CommandAction, CommandInput } from '../commands/types.ts'
import {
  defaultCamera,
  defaultMaterial,
  type Command,
  type CommandSource,
  type Scene,
} from './schema.ts'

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

export type ApplyResult = { ok: true } | { ok: false; errors: string[] }

/** Hook points filled in by commands/validator.ts and commands/locks.ts (Phase 3). */
export interface CommandPipeline {
  validate?: (scene: Scene, command: Command) => string[]
  onApplied?: (scene: Scene, command: Command) => Scene
}

let pipeline: CommandPipeline = {}

/** Registers the validation/lock pipeline. Called once from app bootstrap. */
export function setCommandPipeline(next: CommandPipeline): void {
  pipeline = next
}

interface SceneStore {
  scene: Scene
  selectedObjectId: string | null
  currentFrame: number
  lastError: string[] | null

  select: (objectId: string | null) => void
  setCurrentFrame: (frame: number) => void
  applyCommand: <A extends CommandAction>(
    input: CommandInput<A>,
    source: CommandSource,
  ) => ApplyResult
  loadScene: (scene: Scene) => void
  resetDemoScene: () => void
}

export const useSceneStore = create<SceneStore>((set, get) => ({
  scene: createDemoScene(),
  selectedObjectId: null,
  currentFrame: 0,
  lastError: null,

  select: (objectId) => set({ selectedObjectId: objectId }),

  setCurrentFrame: (frame) => set({ currentFrame: frame }),

  applyCommand: (input, source) => {
    const scene = get().scene
    const command = stampCommand(input, source)

    const errors = pipeline.validate?.(scene, command) ?? []
    if (errors.length > 0) {
      set({ lastError: errors })
      return { ok: false, errors }
    }

    let next = interpret(scene, command)
    next = pipeline.onApplied?.(next, command) ?? next
    set({ scene: next, lastError: null })
    return { ok: true }
  },

  loadScene: (scene) => set({ scene, selectedObjectId: null, currentFrame: 0, lastError: null }),

  resetDemoScene: () => set({ scene: createDemoScene(), selectedObjectId: null, currentFrame: 0 }),
}))
