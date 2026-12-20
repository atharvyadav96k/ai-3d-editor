import { useEffect, useRef, useState } from 'react'
import { ExportDialog } from './export/ExportDialog.tsx'
import { AssetLibrary } from './panels/AssetLibrary.tsx'
import { ChatPanel } from './panels/ChatPanel.tsx'
import { Outliner } from './panels/Outliner.tsx'
import { Properties } from './panels/Properties.tsx'
import {
  checkForAutosave,
  clearAutosave,
  restoreAutosave,
  startAutosave,
  type AutosaveSnapshot,
} from './persist/autosave.ts'
import { downloadProjectFile, loadProjectFile } from './persist/projectFile.ts'
import { redo, undo, undoLastAiBatch, useCanRedo, useCanUndo, useUndoRedoShortcuts } from './persist/undoRedo.ts'
import { useSceneStore } from './scene/store.ts'
import { Timeline } from './timeline/Timeline.tsx'
import { Viewport } from './viewport/Viewport.tsx'

const toolbarBtn =
  'rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40'

function HistoryToolbar() {
  const canUndo = useCanUndo()
  const canRedo = useCanRedo()

  return (
    <div className="flex items-center gap-1.5">
      <button type="button" className={toolbarBtn} onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">
        Undo
      </button>
      <button type="button" className={toolbarBtn} onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
        Redo
      </button>
      <button type="button" className={toolbarBtn} onClick={undoLastAiBatch} title="Undo last AI batch">
        Undo AI
      </button>
    </div>
  )
}

function PersistToolbar() {
  const scene = useSceneStore((s) => s.scene)
  const loadScene = useSceneStore((s) => s.loadScene)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [assetWarnings, setAssetWarnings] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      // Embeds every imported asset's bytes into the one .json file (see
      // src/persist/projectFile.ts) — can take a moment for large models.
      const filename = `${scene.meta.name || 'scene'}.json`
      await downloadProjectFile(scene, scene.commandLog, filename)
    } finally {
      setSaving(false)
    }
  }

  const handleLoadClick = () => fileInputRef.current?.click()

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const { scene: loaded, assetErrors } = await loadProjectFile(file)
      loadScene(loaded)
      setLoadError(null)
      setAssetWarnings(assetErrors)
    } catch (err) {
      setLoadError((err as Error).message)
      setAssetWarnings([])
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      <button type="button" className={toolbarBtn} onClick={handleSave} disabled={saving} title="Save project (with embedded assets) to a single .json file">
        {saving ? 'Saving…' : 'Save'}
      </button>
      <button type="button" className={toolbarBtn} onClick={handleLoadClick} title="Load project from a .json file">
        Load
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleFileChosen}
      />
      {loadError && <span className="ml-1 text-xs text-red-400">{loadError}</span>}
      {assetWarnings.length > 0 && (
        <span className="ml-1 text-xs text-amber-400" title={assetWarnings.join('\n')}>
          {assetWarnings.length} asset{assetWarnings.length === 1 ? '' : 's'} failed to restore
        </span>
      )}
    </div>
  )
}

function AutosaveBanner() {
  const [pending, setPending] = useState<AutosaveSnapshot | null>(null)

  useEffect(() => {
    startAutosave()
    setPending(checkForAutosave())
  }, [])

  if (!pending) return null

  const when = new Date(pending.savedAt).toLocaleTimeString()

  return (
    <div className="flex h-8 shrink-0 items-center justify-between border-b border-amber-800 bg-amber-950 px-3 text-xs text-amber-200">
      <span>An autosaved session from {when} was found. Restore it?</span>
      <div className="flex gap-2">
        <button
          type="button"
          className="rounded border border-amber-700 bg-amber-900 px-2 py-0.5 hover:bg-amber-800"
          onClick={() => {
            restoreAutosave(pending)
            setPending(null)
          }}
        >
          Restore
        </button>
        <button
          type="button"
          className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 hover:bg-zinc-700"
          onClick={() => {
            clearAutosave()
            setPending(null)
          }}
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}

function App() {
  const [exportOpen, setExportOpen] = useState(false)
  useUndoRedoShortcuts()

  return (
    <div className="flex h-screen w-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900 px-3 text-sm font-medium">
        <span>AI 3D Movie Editor</span>
        <div className="flex items-center gap-3">
          <HistoryToolbar />
          <span className="h-4 w-px bg-zinc-700" />
          <PersistToolbar />
          <span className="h-4 w-px bg-zinc-700" />
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className={toolbarBtn}
          >
            Export…
          </button>
        </div>
      </header>

      <AutosaveBanner />

      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900">
          <div className="h-1/3 min-h-[8rem] shrink-0 border-b border-zinc-800">
            <Outliner />
          </div>
          <div className="min-h-0 flex-1">
            <ChatPanel />
          </div>
        </aside>

        <main className="relative min-w-0 flex-1 bg-zinc-950">
          <Viewport />
        </main>

        <aside className="flex w-72 shrink-0 flex-col border-l border-zinc-800 bg-zinc-900">
          <div className="h-1/2 min-h-[10rem] shrink-0 overflow-y-auto border-b border-zinc-800">
            <Properties />
          </div>
          <div className="min-h-0 flex-1">
            <AssetLibrary />
          </div>
        </aside>
      </div>

      <footer className="h-48 shrink-0 border-t border-zinc-800 bg-zinc-900">
        <Timeline />
      </footer>
    </div>
  )
}

export default App
