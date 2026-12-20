/**
 * Project file persistence (Phase 11) — serialize the scene + command log
 * (+ every imported asset's actual bytes, see below) to a single
 * downloadable `.json` file, and parse one back.
 *
 * Imported 3D assets (GLB/GLTF/OBJ/FBX/images/audio/painted textures) are
 * base64-embedded directly in this same file via
 * src/assets/import.ts's collectEmbeddedAssets/restoreEmbeddedAssets —
 * this used to NOT be the case (assets lived only in the in-memory
 * registry for the current tab, so a reload silently lost every imported
 * model and left `assetRef`s dangling). Embedding keeps this one `.json`
 * file a complete, portable save — no second file, no browser storage
 * dependency. Format version 1 files (no `assets` field) still load; they
 * just have nothing to restore.
 */
import type { Command, Scene } from '../scene/schema.ts'
import { collectEmbeddedAssets, restoreEmbeddedAssets, type EmbeddedAssetData } from '../assets/import.ts'

export const PROJECT_FILE_FORMAT_VERSION = 2

export interface ProjectFile {
  formatVersion: number
  savedAt: number
  scene: Scene
  commandLog: Command[]
  /** Every imported asset's bytes, embedded — see module doc comment. Added in format version 2. */
  assets: EmbeddedAssetData[]
}

export interface LoadedProject {
  scene: Scene
  commandLog: Command[]
  assets: EmbeddedAssetData[]
}

/** True if the scene references any imported-asset objects. */
export function sceneHasAssetObjects(scene: Scene): boolean {
  return scene.objects.some((o) => o.type === 'asset')
}

/**
 * Serializes `{scene, commandLog}` into a JSON string — scene graph only,
 * no asset bytes. Used by autosave (src/persist/autosave.ts), which writes
 * to localStorage and must stay small; embedding a multi-megabyte model
 * there would blow the storage quota immediately. For a complete,
 * asset-including save, use `serializeProjectWithAssets` instead.
 */
export function serializeProject(scene: Scene, commandLog: Command[]): string {
  const file: Omit<ProjectFile, 'assets'> = {
    formatVersion: PROJECT_FILE_FORMAT_VERSION,
    savedAt: Date.now(),
    scene: { ...scene, commandLog },
    commandLog,
  }
  return JSON.stringify(file)
}

/**
 * Serializes `{scene, commandLog}` PLUS every imported asset's actual
 * bytes into one JSON string — this is what the user-facing "Save"
 * produces, so the resulting `.json` file is a genuinely complete project,
 * not just a reference to assets that only exist in this browser tab.
 */
export async function serializeProjectWithAssets(scene: Scene, commandLog: Command[]): Promise<string> {
  const assets = await collectEmbeddedAssets()
  const file: ProjectFile = {
    formatVersion: PROJECT_FILE_FORMAT_VERSION,
    savedAt: Date.now(),
    scene: { ...scene, commandLog },
    commandLog,
    assets,
  }
  return JSON.stringify(file)
}

/** Triggers a browser download of the serialized project (with embedded assets) as a single `.json` file. */
export async function downloadProjectFile(scene: Scene, commandLog: Command[], filename: string): Promise<void> {
  const json = await serializeProjectWithAssets(scene, commandLog)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const name = filename.endsWith('.json') ? filename : `${filename}.json`
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  // Give the browser a tick to pick up the blob before revoking the URL.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const REQUIRED_SCENE_KEYS = ['meta', 'settings', 'objects', 'lights', 'camera', 'cameraPaths', 'audio', 'commandLog', 'locks'] as const

/**
 * Validates that a parsed JSON value has the shape of a project file (or a
 * bare scene, for leniency — see below). Throws a descriptive Error if not.
 * This is a structural check, not a full schema validation: it confirms
 * the required top-level keys exist with roughly the right types, which is
 * enough to guard against loading an unrelated/corrupt JSON file without
 * pretending to fully re-validate Claude's or the user's scene invariants.
 */
function assertProjectShape(data: unknown): asserts data is ProjectFile {
  if (typeof data !== 'object' || data === null) {
    throw new Error('Project file is not a JSON object.')
  }
  const d = data as Record<string, unknown>

  // Accept either a full ProjectFile ({scene, commandLog, ...}) or a bare
  // Scene (some other tool / earlier export might save just the scene);
  // normalize by treating the object itself as the scene in that case.
  const scene = (typeof d.scene === 'object' && d.scene !== null ? d.scene : d) as Record<string, unknown>

  for (const key of REQUIRED_SCENE_KEYS) {
    if (!(key in scene)) {
      throw new Error(`Project file is missing required scene field "${key}".`)
    }
  }
  if (!Array.isArray(scene.objects)) throw new Error('Project file field "objects" is not an array.')
  if (!Array.isArray(scene.lights)) throw new Error('Project file field "lights" is not an array.')
  if (!Array.isArray(scene.commandLog)) throw new Error('Project file field "commandLog" is not an array.')
  if (!Array.isArray(scene.locks)) throw new Error('Project file field "locks" is not an array.')
  if (typeof scene.meta !== 'object' || scene.meta === null) {
    throw new Error('Project file field "meta" is not an object.')
  }
  if (typeof scene.settings !== 'object' || scene.settings === null) {
    throw new Error('Project file field "settings" is not an object.')
  }
  if (typeof scene.camera !== 'object' || scene.camera === null) {
    throw new Error('Project file field "camera" is not an object.')
  }
}

/** Parses + validates a project file's raw JSON text. Throws a clear Error on bad shape/JSON. Does not restore assets — see `loadProjectFile`. */
export function parseProjectFile(text: string): LoadedProject {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (err) {
    throw new Error(`Project file is not valid JSON: ${(err as Error).message}`)
  }

  assertProjectShape(data)

  const d = data as unknown as Record<string, unknown>
  const sceneLike = (typeof d.scene === 'object' && d.scene !== null ? d.scene : d) as Scene
  const commandLog = Array.isArray(d.commandLog) ? (d.commandLog as Command[]) : sceneLike.commandLog
  // Format version 1 files have no `assets` field — treat as "nothing embedded", not an error.
  const assets = Array.isArray(d.assets) ? (d.assets as EmbeddedAssetData[]) : []

  // Keep scene.commandLog and the returned commandLog consistent.
  const scene: Scene = { ...sceneLike, commandLog }

  return { scene, commandLog, assets }
}

export interface LoadProjectFileResult extends LoadedProject {
  /** Per-asset failures from restoring embedded assets — the scene/commandLog still load regardless. */
  assetErrors: string[]
}

/**
 * Reads a File (e.g. from an <input type="file">) and parses it as a
 * project file, AND decodes+re-registers every embedded asset into the
 * live asset store (src/assets/import.ts) under its original id, so the
 * loaded scene's `assetRef`s resolve immediately — no manual re-import
 * step needed.
 */
export async function loadProjectFile(file: File): Promise<LoadProjectFileResult> {
  const text = await file.text()
  const parsed = parseProjectFile(text)
  const { errors } = await restoreEmbeddedAssets(parsed.assets)
  return { ...parsed, assetErrors: errors }
}
