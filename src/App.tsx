import { ChatPanel } from './panels/ChatPanel.tsx'
import { Outliner } from './panels/Outliner.tsx'
import { Timeline } from './timeline/Timeline.tsx'
import { Viewport } from './viewport/Viewport.tsx'

function PanelPlaceholder({ title }: { title: string }) {
  return (
    <div className="flex h-full w-full flex-col gap-2 overflow-y-auto p-3 text-xs text-zinc-400">
      <h2 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
        {title}
      </h2>
      <p className="text-zinc-500">Coming soon.</p>
    </div>
  )
}

function App() {
  return (
    <div className="flex h-screen w-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex h-10 shrink-0 items-center border-b border-zinc-800 bg-zinc-900 px-3 text-sm font-medium">
        AI 3D Movie Editor
      </header>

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

        <aside className="w-72 shrink-0 border-l border-zinc-800 bg-zinc-900">
          <PanelPlaceholder title="Properties / Assets" />
        </aside>
      </div>

      <footer className="h-48 shrink-0 border-t border-zinc-800 bg-zinc-900">
        <Timeline />
      </footer>
    </div>
  )
}

export default App
