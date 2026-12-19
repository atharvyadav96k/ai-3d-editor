import { AssetLibrary } from './panels/AssetLibrary.tsx'
import { ChatPanel } from './panels/ChatPanel.tsx'
import { Outliner } from './panels/Outliner.tsx'
import { Properties } from './panels/Properties.tsx'
import { Timeline } from './timeline/Timeline.tsx'
import { Viewport } from './viewport/Viewport.tsx'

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
