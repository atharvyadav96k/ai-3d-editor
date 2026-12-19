/**
 * Undo/redo (Phase 11) — thin companion module over the scene store's
 * history actions (see scene/store.ts for the snapshot-stack design and
 * why full command-log replay-from-seed wasn't used). This module adds:
 *   - React hooks for `canUndo`/`canRedo` so UI can disable buttons;
 *   - a keyboard-shortcut hook (Ctrl+Z / Ctrl+Shift+Z, Cmd on macOS) that
 *     is careful not to steal those keys while a text input has focus.
 */
import { useEffect } from 'react'
import { selectCanRedo, selectCanUndo, useSceneStore } from '../scene/store.ts'

export function undo(): void {
  useSceneStore.getState().undo()
}

export function redo(): void {
  useSceneStore.getState().redo()
}

export function undoLastAiBatch(): void {
  useSceneStore.getState().undoLastAiBatch()
}

export function useCanUndo(): boolean {
  return useSceneStore(selectCanUndo)
}

export function useCanRedo(): boolean {
  return useSceneStore(selectCanRedo)
}

function isTextInputFocused(): boolean {
  const el = document.activeElement
  if (!el) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return (el as HTMLElement).isContentEditable === true
}

/**
 * Wires Ctrl/Cmd+Z (undo) and Ctrl/Cmd+Shift+Z (redo, also accepts the
 * common Ctrl+Y) as global keyboard shortcuts, except when a text input,
 * textarea, select, or contenteditable element has focus — there, the
 * browser's own native undo/redo inside that field takes priority.
 * Call once near the app root.
 */
export function useUndoRedoShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod) return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      if (isTextInputFocused()) return

      if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault()
        redo()
      } else if (key === 'z') {
        e.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
