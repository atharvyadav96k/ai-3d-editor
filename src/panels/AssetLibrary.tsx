/**
 * Asset Library — lists imported models/images/audio (src/assets/import.ts)
 * and lets the user drop/pick files to import, or click a model asset to
 * drop another instance of it into the scene (emits add_object with
 * type: 'asset' + assetRef).
 */
import { useRef, useState } from 'react'
import { useSceneStore } from '../scene/store.ts'
import { importFiles, useAssetStore, type AssetRecord } from '../assets/import.ts'

function kindIcon(kind: AssetRecord['kind']): string {
  switch (kind) {
    case 'model':
      return '🧊'
    case 'image':
      return '🖼️'
    case 'audio':
      return '🎵'
    case 'procedural':
      return '🪨'
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AssetLibrary() {
  const assets = useAssetStore((s) => s.assets)
  const applyCommand = useSceneStore((s) => s.applyCommand)
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const selectedObjectName = useSceneStore((s) => s.scene.objects.find((o) => o.id === s.selectedObjectId)?.name)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const assetList = Object.values(assets).sort((a, b) => a.name.localeCompare(b.name))

  const handleFiles = async (files: FileList | File[]) => {
    setBusy(true)
    setErrors([])
    try {
      const { errors: importErrors } = await importFiles(files)
      if (importErrors.length > 0) setErrors(importErrors)
    } finally {
      setBusy(false)
    }
  }

  const placeModelInstance = (asset: AssetRecord) => {
    const result = applyCommand(
      {
        action: 'add_object',
        payload: {
          name: asset.name,
          type: 'asset',
          assetRef: asset.id,
          position: { x: 0, y: 0, z: 0 },
        },
      },
      'user',
    )
    if (!result.ok) {
      setErrors(result.errors.map((e) => `${e.error_type}: ${e.message}`))
    }
  }

  const applyImageAsMap = (asset: AssetRecord) => {
    if (!selectedObjectId) {
      setErrors(['Select an object first to apply this image as its material map.'])
      return
    }
    const result = applyCommand(
      {
        action: 'set_property',
        payload: { objectId: selectedObjectId, property: 'map', value: asset.id },
      },
      'user',
    )
    if (!result.ok) {
      setErrors(result.errors.map((e) => `${e.error_type}: ${e.message}`))
    }
  }

  /** Names of every object/audio track still referencing this asset — deleting it would leave them dangling. */
  const findUsages = (assetId: string): string[] => {
    const scene = useSceneStore.getState().scene
    const names: string[] = []
    for (const o of scene.objects) {
      if (o.assetRef === assetId || o.material.map === assetId || o.animation?.clipAssetRef === assetId) {
        names.push(o.name)
      }
    }
    for (const a of scene.audio) {
      if (a.assetRef === assetId) names.push(a.name)
    }
    return names
  }

  const handleDelete = (asset: AssetRecord) => {
    const usages = findUsages(asset.id)
    if (usages.length > 0) {
      const proceed = window.confirm(
        `"${asset.name}" is still used by: ${usages.join(', ')}. Deleting it will leave those showing a placeholder/missing texture instead of breaking the scene. Delete anyway?`,
      )
      if (!proceed) return
    }
    if (asset.url) URL.revokeObjectURL(asset.url)
    useAssetStore.getState().removeAsset(asset.id)
  }

  return (
    <div className="flex h-full flex-col">
      <h2 className="shrink-0 border-b border-zinc-800 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
        Asset Library
      </h2>

      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          if (e.dataTransfer.files.length > 0) void handleFiles(e.dataTransfer.files)
        }}
        className={`m-2 shrink-0 rounded-md border border-dashed p-3 text-center text-[10px] ${
          dragOver ? 'border-sky-500 bg-sky-950/30 text-sky-200' : 'border-zinc-700 text-zinc-500'
        }`}
      >
        <p>Drop GLB / GLTF / OBJ / FBX, images, or audio here</p>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy}
          className="mt-1.5 rounded bg-zinc-800 px-2 py-1 text-[10px] font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
        >
          {busy ? 'Importing…' : 'Browse files'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".glb,.gltf,.obj,.fbx,.png,.jpg,.jpeg,.webp,.gif,.bmp,.hdr,.mp3,.wav,.ogg,.m4a,.flac"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) void handleFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {errors.length > 0 && (
        <div className="mx-2 mb-2 shrink-0 space-y-0.5 rounded border border-red-800 bg-red-950/60 p-1.5 text-[10px] text-red-200">
          {errors.map((e, i) => (
            <div key={i}>{e}</div>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {assetList.length === 0 && (
          <p className="px-3 py-2 text-xs text-zinc-500">No assets imported yet.</p>
        )}
        <ul className="divide-y divide-zinc-900">
          {assetList.map((asset) => (
            <li key={asset.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
              <span className="min-w-0 truncate text-zinc-300">
                {kindIcon(asset.kind)} {asset.name}
                <span className="ml-1.5 text-[10px] text-zinc-600">{formatSize(asset.sizeBytes)}</span>
                {asset.animations && asset.animations.length > 0 && (
                  <span
                    className="ml-1.5 rounded bg-emerald-900/60 px-1 text-[9px] text-emerald-300"
                    title={`Rigged animation clips: ${asset.animations.map((c) => c.name).join(', ')}`}
                  >
                    🦴 {asset.animations.length}
                  </span>
                )}
              </span>
              {(asset.kind === 'model' || asset.kind === 'procedural') && (
                <button
                  type="button"
                  onClick={() => placeModelInstance(asset)}
                  className="shrink-0 rounded bg-sky-800/60 px-1.5 py-0.5 text-[10px] text-sky-100 hover:bg-sky-700"
                  title="Add an instance of this asset to the scene"
                >
                  + Add
                </button>
              )}
              {asset.kind === 'procedural' && (
                <span
                  className="shrink-0 rounded bg-lime-900/60 px-1 text-[9px] text-lime-300"
                  title={`Generated: ${asset.proceduralSpec?.generator}`}
                >
                  Generated
                </span>
              )}
              {asset.kind === 'image' && (
                <button
                  type="button"
                  onClick={() => applyImageAsMap(asset)}
                  className="shrink-0 rounded bg-sky-800/60 px-1.5 py-0.5 text-[10px] text-sky-100 hover:bg-sky-700"
                  title="Apply as the selected object's material map"
                >
                  Use as map
                </button>
              )}
              {asset.kind === 'audio' && (
                <span className="shrink-0 text-[10px] text-zinc-600" title="Audio track UI is built separately">
                  stub
                </span>
              )}
              <button
                type="button"
                onClick={() => handleDelete(asset)}
                className="shrink-0 rounded bg-red-900/50 px-1.5 py-0.5 text-[10px] text-red-200 hover:bg-red-800"
                title="Delete this asset from the library"
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="shrink-0 border-t border-zinc-800 px-3 py-1 text-[10px] text-zinc-600">
        {selectedObjectId ? `Selected: ${selectedObjectName ?? ''}` : 'No object selected'}
      </div>
    </div>
  )
}
