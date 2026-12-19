/**
 * Project file persistence (Phase 11) — serialize the scene + command log
 * to a downloadable `.json` file, and parse one back.
 *
 * IMPORTANT LIMITATION (carried over from Phase 8): imported 3D assets
 * (GLB/GLTF/OBJ) are held in-memory only for the current session (see
 * src/assets/import.ts) — the scene only stores an `assetRef` id pointing
 * at that in-memory entry, never the binary/geometry itself. Saving and
 * reloading a project does NOT persist those assets: after a reload, any
 * `SceneObject` with `type === 'asset'` will reference an asset id that no
 * longer resolves to anything, and will not render until the user
 * re-imports the original file and the app re-links it (not yet
 * automated). Callers of `downloadProjectFile` / the Save UI should warn
 * the user about this — see `sceneHasAssetObjects` below.
 */
import type { Command, Scene } from '../scene/schema.ts'

export const PROJECT_FILE_FORMAT_VERSION = 1

export interface ProjectFile {
  formatVersion: number
  savedAt: number
  scene: Scene
  commandLog: Command[]
}

export interface LoadedProject {
  scene: Scene
  commandLog: Command[]
}

/** True if the scene references any imported-asset objects, which will not survive a reload. */
export function sceneHasAssetObjects(scene: Scene): boolean {
  return scene.objects.some((o) => o.type === 'asset')
}

/**
 * Serializes `{scene, commandLog}` into a JSON string suitable for a
 * `.json` project file. `commandLog` is usually `scene.commandLog`, but is
 * accepted separately so callers can save an out-of-band log (e.g. before
 * it's folded back into the scene) without this module assuming which.
 * The two are reconciled into the saved scene for consistency.
 */
export function serializeProject(scene: Scene, commandLog: Command[]): string {
  const file: ProjectFile = {
    formatVersion: PROJECT_FILE_FORMAT_VERSION,
    savedAt: Date.now(),
    scene: { ...scene, commandLog },
    commandLog,
  }
  return JSON.stringify(file, null, 2)
}

/** Triggers a browser download of the serialized project as a `.json` file. */
export function downloadProjectFile(scene: Scene, commandLog: Command[], filename: string): void {
  const json = serializeProject(scene, commandLog)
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

/** Parses + validates a project file's raw JSON text. Throws a clear Error on bad shape/JSON. */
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

  // Keep scene.commandLog and the returned commandLog consistent.
  const scene: Scene = { ...sceneLike, commandLog }

  return { scene, commandLog }
}

/** Reads a File (e.g. from an <input type="file">) and parses it as a project file. */
export async function loadProjectFile(file: File): Promise<LoadedProject> {
  const text = await file.text()
  return parseProjectFile(text)
}
