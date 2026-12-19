/**
 * Client-side asset import pipeline (Phase 8). No backend storage — imported
 * files are kept in-memory for this session via blob URLs + an in-memory
 * registry (`useAssetStore`), keyed by a generated asset id. `SceneObject`s
 * of `type: 'asset'` reference an entry here via `assetRef`.
 *
 * Supported:
 * - Models: .glb/.gltf (via GLTFLoader + DRACOLoader for compressed meshes),
 *   .obj (via OBJLoader), .fbx (via FBXLoader — the format Mixamo exports;
 *   both rigged characters and skeleton-only animation files use it).
 *   Produces a THREE.Group ready to render/clone.
 * - Rigged animation: .glb/.gltf/.fbx files that carry `AnimationClip`s
 *   (a skinned character, or a Mixamo "without skin" animation-only
 *   download) have them captured on the asset record's `animations` field
 *   — see src/viewport/useRigAnimation.ts for how a SceneObject plays one.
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
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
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
  /**
   * Rigged animation clips carried by this file (models only), if any —
   * from the model's own skeleton (a rigged character export) or a
   * skeleton-only Mixamo "without skin" animation download. Track names
   * are bone paths, so a clip here plays correctly on any object whose
   * skeleton uses the same bone names, not just this asset's own object3d.
   */
  animations?: THREE.AnimationClip[]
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

interface LoadedModel {
  object3d: THREE.Object3D
  animations: THREE.AnimationClip[]
}

function loadGLTF(url: string): Promise<LoadedModel> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader()
    loader.setDRACOLoader(getDracoLoader())
    loader.load(
      url,
      (gltf) => resolve({ object3d: gltf.scene, animations: gltf.animations ?? [] }),
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    )
  })
}

function loadOBJ(url: string): Promise<LoadedModel> {
  return new Promise((resolve, reject) => {
    const loader = new OBJLoader()
    loader.load(
      url,
      (obj) => resolve({ object3d: obj, animations: [] }),
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    )
  })
}

/**
 * FBXLoader parses the whole file synchronously once its ArrayBuffer is
 * fetched — unlike GLTFLoader/OBJLoader there's no streaming parse step, so
 * wrapping `.load` (which still goes through its own fetch) is enough.
 */
function loadFBX(url: string): Promise<LoadedModel> {
  return new Promise((resolve, reject) => {
    const loader = new FBXLoader()
    loader.load(
      url,
      (obj) => resolve({ object3d: obj, animations: obj.animations ?? [] }),
      undefined,
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    )
  })
}

/**
 * A LoadingManager whose URL modifier redirects any requested path to a
 * blob URL for the uploaded File matching that path's basename — the .mtl's
 * `map_Kd textures/Foo.jpg`-style references are relative to wherever the
 * exporter's folder structure was, which means nothing once the files are
 * picked individually in a browser file input; matching by basename only
 * (ignoring the folder prefix) is what actually lets them resolve.
 */
function buildCompanionFileManager(companions: Map<string, File>): { manager: THREE.LoadingManager; revoke: () => void } {
  const manager = new THREE.LoadingManager()
  const blobUrls = new Map<string, string>()
  manager.setURLModifier((url) => {
    const base = url.split('/').pop()?.toLowerCase()
    if (!base) return url
    for (const [name, file] of companions) {
      if (name.toLowerCase() === base) {
        let blobUrl = blobUrls.get(name)
        if (!blobUrl) {
          blobUrl = URL.createObjectURL(file)
          blobUrls.set(name, blobUrl)
        }
        return blobUrl
      }
    }
    return url
  })
  return { manager, revoke: () => blobUrls.forEach((u) => URL.revokeObjectURL(u)) }
}

/**
 * Loads an .obj alongside its .mtl (and whichever texture images from the
 * same import batch the .mtl references) — plain loadOBJ() above ignores
 * materials/textures entirely, which is fine for untextured geometry but
 * silently drops color/texture data for any model that has it.
 */
async function loadOBJWithMaterial(
  objFile: File,
  mtlFile: File,
  textureFiles: Map<string, File>,
): Promise<THREE.Object3D> {
  const mtlText = await mtlFile.text()
  const { manager, revoke } = buildCompanionFileManager(textureFiles)
  const objUrl = URL.createObjectURL(objFile)
  try {
    const mtlLoader = new MTLLoader(manager)
    const materials = mtlLoader.parse(mtlText, '')
    materials.preload()
    // A map and a base color (Kd) multiply together — some exporters set
    // Kd to black specifically because they intend map_Kd to be the sole
    // color source, not a tint on top of it. A near-black Kd alongside a
    // real texture is essentially always that case, not a deliberate "tint
    // this texture black" — treating it literally would hide the texture
    // entirely, which is never what adding a textured model means.
    for (const material of Object.values(materials.materials)) {
      const m = material as THREE.MeshPhongMaterial
      if (m.map && m.color && m.color.r + m.color.g + m.color.b < 0.05) {
        m.color.set(0xffffff)
      }
    }
    const objLoader = new OBJLoader(manager)
    objLoader.setMaterials(materials)
    return await new Promise<THREE.Object3D>((resolve, reject) => {
      objLoader.load(
        objUrl,
        (obj) => resolve(obj),
        undefined,
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
      )
    })
  } finally {
    URL.revokeObjectURL(objUrl)
    revoke()
  }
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

const MODEL_EXTS = new Set(['glb', 'gltf', 'obj', 'fbx'])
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
    let loaded: LoadedModel
    try {
      loaded = ext === 'obj' ? await loadOBJ(url) : ext === 'fbx' ? await loadFBX(url) : await loadGLTF(url)
    } catch (e) {
      URL.revokeObjectURL(url)
      throw new Error(`Failed to import "${file.name}": ${e instanceof Error ? e.message : String(e)}`)
    }
    const { object3d, animations } = loaded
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
      animations: animations.length > 0 ? animations : undefined,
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

function baseNameNoExt(name: string): string {
  return name.replace(/\.[^.]+$/, '').toLowerCase()
}

export async function importFiles(files: FileList | File[]): Promise<{ results: ImportResult[]; errors: string[] }> {
  const results: ImportResult[] = []
  const errors: string[] = []
  const all = Array.from(files)

  // Group a .obj with a same-named .mtl in the same batch (and make every
  // image file in the batch available to it as a potential texture — a
  // dropped model folder is typically "model.obj + model.mtl + texture.jpg",
  // all picked/dropped together) so material/texture data isn't silently
  // dropped the way a plain per-file OBJLoader load would drop it.
  const objFiles = all.filter((f) => extOf(f.name) === 'obj')
  const mtlFiles = all.filter((f) => extOf(f.name) === 'mtl')
  const imageFiles = all.filter((f) => IMAGE_EXTS.has(extOf(f.name)))
  const consumed = new Set<File>()

  for (const objFile of objFiles) {
    const mtlFile = mtlFiles.find((m) => baseNameNoExt(m.name) === baseNameNoExt(objFile.name)) ?? mtlFiles[0]
    if (!mtlFile) continue // no companion .mtl in this batch — falls through to the plain per-file loadOBJ path below
    consumed.add(objFile)
    consumed.add(mtlFile)
    // Only consume images the .mtl actually references (by basename, map_*
    // lines) — an earlier version grabbed every image in the batch
    // unconditionally, so an unrelated image dropped alongside the model
    // (e.g. a texture meant for "Use as map" on a different/existing
    // object) silently vanished into this import instead of becoming its
    // own library entry.
    const mtlText = await mtlFile.text()
    const referencedNames = new Set(
      Array.from(mtlText.matchAll(/^\s*map_\w+\s+(.+?)\s*$/gim), (m) => m[1].split(/[/\\]/).pop()!.toLowerCase()),
    )
    const matchedImages = imageFiles.filter((f) => referencedNames.has(f.name.toLowerCase()))
    const textureMap = new Map(matchedImages.map((f) => [f.name, f] as const))
    matchedImages.forEach((f) => consumed.add(f))
    try {
      const object3d = await loadOBJWithMaterial(objFile, mtlFile, textureMap)
      object3d.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) {
          const mesh = node as THREE.Mesh
          mesh.castShadow = true
          mesh.receiveShadow = true
        }
      })
      const baseName = objFile.name.replace(/\.[^.]+$/, '') || objFile.name
      const asset: AssetRecord = {
        id: genAssetId('asset'),
        name: baseName,
        kind: 'model',
        url: URL.createObjectURL(objFile),
        object3d,
        sizeBytes: objFile.size + mtlFile.size + imageFiles.reduce((s, f) => s + f.size, 0),
      }
      useAssetStore.getState().addAsset(asset)
      results.push({ asset, suggestedObjectName: baseName })
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }

  for (const file of all) {
    if (consumed.has(file)) continue
    try {
      results.push(await importFile(file))
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }

  return { results, errors }
}
