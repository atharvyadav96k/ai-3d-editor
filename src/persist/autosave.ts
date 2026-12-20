/**
 * Autosave (Phase 11) — debounced save of the current scene + command log
 * to localStorage, and restore-on-load support.
 *
 * Save side: `startAutosave()` subscribes to the scene store and writes to
 * localStorage `DEBOUNCE_MS` after the last change (not on every change,
 * to avoid thrashing on drags/playback scrubbing).
 *
 * Restore side: `checkForAutosave()` is a pure read (no side effects) the
 * app calls once on boot to decide whether to show a "restore your last
 * session?" banner — it never silently overwrites the fresh demo scene.
 */
import { useSceneStore } from '../scene/store.ts'
import { parseProjectFile, serializeProject, type LoadedProject } from './projectFile.ts'

const STORAGE_KEY = 'movies-maker:autosave:v1'
const DEBOUNCE_MS = 2500

let debounceTimer: ReturnType<typeof setTimeout> | null = null
let unsubscribe: (() => void) | null = null

function writeAutosave() {
  try {
    const { scene } = useSceneStore.getState()
    const json = serializeProject(scene, scene.commandLog)
    window.localStorage.setItem(STORAGE_KEY, json)
  } catch {
    // Storage can fail (quota, private mode, etc). Autosave is best-effort
    // and must never throw into the store's change pipeline.
  }
}

/**
 * Subscribes to scene changes and schedules a debounced localStorage save.
 * Call once (e.g. from App's top-level effect). Returns a cleanup function.
 */
export function startAutosave(): () => void {
  if (unsubscribe) return unsubscribe // already running

  unsubscribe = useSceneStore.subscribe((state, prevState) => {
    if (state.scene === prevState.scene) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(writeAutosave, DEBOUNCE_MS)
  })

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = null
    unsubscribe?.()
    unsubscribe = null
  }
}

export interface AutosaveSnapshot extends LoadedProject {
  savedAt: number
}

/**
 * Reads localStorage for a pending autosave, without applying it. Returns
 * null if there's nothing there or it fails to parse/validate. Safe to
 * call on every app boot.
 */
export function checkForAutosave(): AutosaveSnapshot | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { savedAt?: unknown }
    const { scene, commandLog, assets } = parseProjectFile(raw)
    const savedAt = typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now()
    return { scene, commandLog, assets, savedAt }
  } catch {
    return null
  }
}

/** Applies a previously-found autosave snapshot into the live store. */
export function restoreAutosave(snapshot: AutosaveSnapshot): void {
  useSceneStore.getState().loadScene(snapshot.scene)
}

/** Discards any pending autosave (e.g. after the user declines to restore it). */
export function clearAutosave(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}
