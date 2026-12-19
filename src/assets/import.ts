/**
 * Client-side asset import pipeline (Phase 8). No backend storage — imported
 * files are kept in-memory for this session via blob URLs + an in-memory
 * registry (`useAssetStore`), keyed by a generated asset id. `SceneObject`s
 * of `type: 'asset'` reference an entry here via `assetRef`.
 *
 * Supported:
 * - Models: .glb/.gltf (via GLTFLoader + DRACOLoader for compressed meshes),
 *   .obj (via OBJLoader). Produces a THREE.Group ready to render/clone.
 * - Images: become a blob-URL texture usable as a `Material.map`.
 * - Audio: minimal stub — we register the asset (name/url/duration-less)
 *   so a later agent's audio-track UI (`src/audio/`) can build on it. We do
 *   NOT build waveform/track UI here, and we don't synthesize scene.audio
 *   entries (no command exists for that yet) — the asset library just lists
 *   it as an imported audio asset.
 */
import { create } from 'zustand'
import * as THREE from 'three'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'

export type AssetKind = 'model' | 'image' | 'audio'

export interface AssetRecord {
  id: string
  name: string
  kind: AssetKind
  /** Blob URL for the original file (kept alive for the session). */
  url: string
  /** Loaded, render-ready scene graph (models only). */
  object3d?: THREE.Object3D
  /** Loaded texture (images only) — usable directly as a Material.map source. */
  texture?: THREE.Texture
  /** Rough on-disk size, for display. */
  sizeBytes: number
}

interface AssetStore {
  assets: Record<string, AssetRecord>
  addAsset: (record: AssetRecord) => void
  removeAsset: (id: string) => void
}

export const useAssetStore = create<AssetStore>((set) => ({
  assets: {},
  addAsset: (record) => set((s) => ({ assets: { ...s.assets, [record.id]: record } })),
  removeAsset: (id) =>
    set((s) => {
      const next = { ...s.assets }
      delete next[id]
      return { assets: next }
    }),
}))

let dracoLoader: DRACOLoader | null = null
function getDracoLoader(): DRACOLoader {
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader()
    // Hosted decoder — avoids bundling the wasm binaries for a local tool.
    dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/')
  }
  return dracoLoader
}

let assetIdCounter = 0
function genAssetId(prefix: string): string {
  assetIdCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${assetIdCounter.toString(36)}`
}

function extOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name)
  return m ? m[1].toLowerCase() : ''
}

export interface ImportResult {
  asset: AssetRecord
  /** Suggested add_object payload fields for models (caller wires up the actual command). */
  suggestedObjectName?: string
}

function loadGLTF(url: string): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader()
    loader.setDRACOLoader(getDracoLoader())
    loader.load(
      url,
      (gltf) => resolve(gltf.scene),
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    )
  })
}

function loadOBJ(url: string): Promise<THREE.Object3D> {
  return new Promise((resolve, reject) => {
    const loader = new OBJLoader()
    loader.load(
      url,
      (obj) => resolve(obj),
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    )
  })
}

function loadImageTexture(url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader()
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace
        resolve(tex)
      },
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    )
  })
}

const MODEL_EXTS = new Set(['glb', 'gltf', 'obj'])
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'hdr'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac'])

/**
 * Imports a single File, registers it in the asset library, and returns the
 * record. Throws on unsupported extensions or loader failure — callers
 * should surface the error to the user (e.g. in AssetLibrary's drop zone).
 */
export async function importFile(file: File): Promise<ImportResult> {
  const ext = extOf(file.name)
  const url = URL.createObjectURL(file)
  const baseName = file.name.replace(/\.[^.]+$/, '') || file.name

  if (MODEL_EXTS.has(ext)) {
    let object3d: THREE.Object3D
    try {
      object3d = ext === 'obj' ? await loadOBJ(url) : await loadGLTF(url)
    } catch (e) {
      URL.revokeObjectURL(url)
      throw new Error(`Failed to import "${file.name}": ${e instanceof Error ? e.message : String(e)}`)
    }
    object3d.traverse((node) => {
      if ((node as THREE.Mesh).isMesh) {
        const mesh = node as THREE.Mesh
        mesh.castShadow = true
        mesh.receiveShadow = true
      }
    })
    const asset: AssetRecord = {
      id: genAssetId('asset'),
      name: baseName,
      kind: 'model',
      url,
      object3d,
      sizeBytes: file.size,
    }
    useAssetStore.getState().addAsset(asset)
    return { asset, suggestedObjectName: baseName }
  }

  if (IMAGE_EXTS.has(ext)) {
    let texture: THREE.Texture
    try {
      texture = await loadImageTexture(url)
    } catch (e) {
      URL.revokeObjectURL(url)
      throw new Error(`Failed to import image "${file.name}": ${e instanceof Error ? e.message : String(e)}`)
    }
    const asset: AssetRecord = {
      id: genAssetId('tex'),
      name: baseName,
      kind: 'image',
      url,
      texture,
      sizeBytes: file.size,
    }
    useAssetStore.getState().addAsset(asset)
    return { asset }
  }

  if (AUDIO_EXTS.has(ext)) {
    // Stub: register the asset only. The audio agent's track UI
    // (src/audio/) is responsible for turning this into a scene.audio
    // entry with real waveform/start/duration data; we deliberately don't
    // guess those here.
    const asset: AssetRecord = {
      id: genAssetId('audio'),
      name: baseName,
      kind: 'audio',
      url,
      sizeBytes: file.size,
    }
    useAssetStore.getState().addAsset(asset)
    return { asset }
  }

  URL.revokeObjectURL(url)
  throw new Error(`Unsupported file type: "${file.name}" (.${ext || '?'})`)
}

export async function importFiles(files: FileList | File[]): Promise<{ results: ImportResult[]; errors: string[] }> {
  const results: ImportResult[] = []
  const errors: string[] = []
  for (const file of Array.from(files)) {
    try {
      results.push(await importFile(file))
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  return { results, errors }
}
