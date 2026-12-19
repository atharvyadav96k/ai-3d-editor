/**
 * Outliner — simple flat list of scene objects. Click to select, which
 * drives the same `selectedObjectId` the viewport/TransformGizmo already
 * use. Shows type and a lock indicator (locked properties block Claude,
 * never the user — see commands/locks.ts).
 */
import { useSceneStore } from '../scene/store.ts'
import { getLocksForObject } from '../scene/selectors.ts'
import { CAMERA_PSEUDO_ID } from '../viewport/cameraSelection.ts'

export function Outliner() {
  const objects = useSceneStore((s) => s.scene.objects)
  const scene = useSceneStore((s) => s.scene)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const select = useSceneStore((s) => s.select)

  return (
    <div className="flex h-full flex-col">
      <h2 className="shrink-0 border-b border-zinc-800 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
        Outliner
      </h2>
      <div className="flex-1 overflow-y-auto">
        <button
          type="button"
          onClick={() => select(CAMERA_PSEUDO_ID)}
          className={`flex w-full items-center gap-2 border-b border-zinc-900 px-3 py-1.5 text-left text-xs ${
            selectedObjectId === CAMERA_PSEUDO_ID ? 'bg-sky-900/40 text-sky-100' : 'text-zinc-300 hover:bg-zinc-800/60'
          }`}
        >
          🎥 Camera
          <span className="ml-1.5 text-[10px] uppercase tracking-wide text-zinc-500">scene camera</span>
        </button>
        {objects.length === 0 && <p className="px-3 py-2 text-xs text-zinc-500">No objects yet.</p>}
        <ul className="divide-y divide-zinc-900">
          {objects.map((obj) => {
            const locks = getLocksForObject(scene, obj.id)
            const isSelected = selectedObjectId === obj.id
            return (
              <li key={obj.id}>
                <button
                  type="button"
                  onClick={() => select(obj.id)}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs ${
                    isSelected ? 'bg-sky-900/40 text-sky-100' : 'text-zinc-300 hover:bg-zinc-800/60'
                  }`}
                >
                  <span className="truncate">
                    {obj.name}
                    <span className="ml-1.5 text-[10px] uppercase tracking-wide text-zinc-500">
                      {obj.type}
                      {obj.inferredRole !== 'unknown' ? ` · ${obj.inferredRole}` : ''}
                    </span>
                  </span>
                  {locks.length > 0 && (
                    <span title={`Locked: ${locks.map((l) => l.property).join(', ')}`} className="shrink-0 text-amber-400">
                      🔒
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
