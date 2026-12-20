/**
 * Procedural environment assets — rocks, trees, water — generated locally
 * with plain three.js geometry + a seeded PRNG, no external model-generation
 * API (the user explicitly doesn't want to pay for one, and this project's
 * AI layer already runs with no API key at all — see server/claude.ts).
 *
 * Every generator is a pure function of (seed, params): the same inputs
 * always produce the identical mesh. That determinism is what lets a
 * generated asset persist as a few bytes of JSON (`AssetRecord.proceduralSpec`
 * in src/assets/import.ts) instead of embedded binary geometry — reloading a
 * saved project just re-runs the generator instead of decoding bytes.
 *
 * Each generator returns a THREE.Group, matching what the asset pipeline
 * already expects for `type: 'asset'` objects (src/viewport/SceneObjects.tsx
 * and src/export/renderPipeline.ts both clone `AssetRecord.object3d` via
 * SkeletonUtils.clone — no changes needed there for these to render/export).
 */
import * as THREE from 'three'

export type ProceduralGeneratorKind = 'rock' | 'tree' | 'water'
export type ProceduralParams = Record<string, number>

/** Deterministic PRNG — mulberry32. Same seed always produces the same sequence. */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Cheap deterministic 3D "noise" — a sum of seeded sine waves, not a true
 * gradient/Perlin noise. Good enough for organic-looking displacement
 * (rock bumps, water ripples) without pulling in a noise library; continuous
 * in space so neighboring/shared vertices (icosahedron faces share verts)
 * displace coherently rather than looking like static.
 */
function noise3D(x: number, y: number, z: number, seed: number): number {
  const phase = seed * 0.0137 + 1.7
  const a = Math.sin(x * 1.3 + phase) * Math.cos(y * 2.7 + phase * 1.3) * Math.sin(z * 4.1 + phase * 0.7)
  const b = Math.sin((x + y + z) * 2.1 + seed * 0.021)
  return a * 0.7 + b * 0.3 // roughly in [-1, 1]
}

function makeGroup(mesh: THREE.Mesh): THREE.Group {
  mesh.castShadow = true
  mesh.receiveShadow = true
  const group = new THREE.Group()
  group.add(mesh)
  return group
}

function generateRock(seed: number, params: ProceduralParams = {}): THREE.Object3D {
  const radius = params.radius ?? 0.5
  const detail = Math.max(0, Math.round(params.detail ?? 1))
  const roughnessAmount = params.roughnessAmount ?? 0.25

  const geometry = new THREE.IcosahedronGeometry(radius, detail)
  const pos = geometry.attributes.position as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i)
    const n = noise3D(v.x * 2, v.y * 2, v.z * 2, seed)
    const dir = v.clone().normalize()
    v.addScaledVector(dir, n * roughnessAmount)
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  pos.needsUpdate = true
  geometry.computeVertexNormals()

  const material = new THREE.MeshStandardMaterial({ color: '#7d7468', roughness: 0.95, metalness: 0.05 })
  return makeGroup(new THREE.Mesh(geometry, material))
}

function generateTree(seed: number, params: ProceduralParams = {}): THREE.Object3D {
  const height = params.height ?? 2.5
  const trunkRadius = params.trunkRadius ?? 0.12
  const foliageRadius = params.foliageRadius ?? 0.7
  const foliageCount = Math.max(1, Math.round(params.foliageCount ?? 3))

  const rng = mulberry32(seed)
  const group = new THREE.Group()

  const trunkHeight = height * 0.6
  const trunkGeo = new THREE.CylinderGeometry(trunkRadius * 0.6, trunkRadius, trunkHeight, 8)
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5a3d26', roughness: 0.9, metalness: 0 })
  const trunk = new THREE.Mesh(trunkGeo, trunkMat)
  trunk.position.y = trunkHeight / 2
  trunk.castShadow = true
  trunk.receiveShadow = true
  group.add(trunk)

  const foliageMat = new THREE.MeshStandardMaterial({ color: '#2f6b35', roughness: 0.85, metalness: 0 })
  for (let i = 0; i < foliageCount; i += 1) {
    const blobGeo = new THREE.IcosahedronGeometry(foliageRadius * (0.7 + rng() * 0.5), 1)
    const blob = new THREE.Mesh(blobGeo, foliageMat)
    const angle = rng() * Math.PI * 2
    const r = rng() * foliageRadius * 0.4
    blob.position.set(
      Math.cos(angle) * r,
      trunkHeight + foliageRadius * 0.5 + rng() * foliageRadius * 0.3,
      Math.sin(angle) * r,
    )
    blob.castShadow = true
    blob.receiveShadow = true
    group.add(blob)
  }
  return group
}

/**
 * Static rippled water surface — the ripple pattern is baked once from the
 * seed, not animated per-frame. Animated/flowing water is a natural
 * fast-follow (a per-frame shader uniform, or cycling a few baked ripple
 * states through the existing keyframe system) but is out of scope here.
 */
function generateWater(seed: number, params: ProceduralParams = {}): THREE.Object3D {
  const width = params.width ?? 4
  const depth = params.depth ?? 4
  const segments = Math.max(1, Math.round(params.segments ?? 24))
  const rippleHeight = params.rippleHeight ?? 0.05

  const geometry = new THREE.PlaneGeometry(width, depth, segments, segments)
  geometry.rotateX(-Math.PI / 2) // lie flat on XZ, facing +Y, like the demo floor
  const pos = geometry.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    const n = noise3D(x * 0.8, 0, z * 0.8, seed)
    pos.setY(i, n * rippleHeight)
  }
  pos.needsUpdate = true
  geometry.computeVertexNormals()

  const material = new THREE.MeshStandardMaterial({
    color: '#2b6ea8',
    transparent: true,
    opacity: 0.75,
    roughness: 0.25,
    metalness: 0.1,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.receiveShadow = true
  const group = new THREE.Group()
  group.add(mesh)
  return group
}

export const PROCEDURAL_GENERATORS: Record<
  ProceduralGeneratorKind,
  (seed: number, params?: ProceduralParams) => THREE.Object3D
> = {
  rock: generateRock,
  tree: generateTree,
  water: generateWater,
}

export const PROCEDURAL_GENERATOR_KINDS = Object.keys(PROCEDURAL_GENERATORS) as ProceduralGeneratorKind[]

export function isProceduralGeneratorKind(value: unknown): value is ProceduralGeneratorKind {
  return typeof value === 'string' && (PROCEDURAL_GENERATOR_KINDS as string[]).includes(value)
}
