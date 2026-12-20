/**
 * Environment scanner — builds a compact description of the current scene
 * for Claude to reason about spatially without guessing. Produces both a
 * structured JSON object (`EnvironmentScan`) and a short natural-language
 * "director's briefing" string. See PLAN.md section 4.
 *
 * Role inference is heuristic (the schema has no explicit role tags beyond
 * the `inferredRole` field, which the interpreter currently leaves as
 * 'unknown' for anything Claude/the user adds) — judged from geometry,
 * position and size relative to the rest of the scene.
 */
import { getLocksForObject } from '../scene/selectors.ts'
import { getSkeletonBoneNames, useAssetStore } from '../assets/import.ts'
import { getRegionNames } from '../paint/uvAtlas.ts'
import type { InferredRole, Scene, SceneObject, Vector3 } from '../scene/schema.ts'

export interface AabbBounds {
  min: Vector3
  max: Vector3
}

export interface ObjectScan {
  id: string
  name: string
  type: SceneObject['type']
  inferred_role: InferredRole
  bounds: AabbBounds
  nearest_objects: { id: string; name: string; distance: number }[]
  is_animated: boolean
  is_locked: boolean
  /** The rigged animation clip currently playing on this object, if any. */
  rig_animation: { clipName: string; startFrame: number; speed: number; loop: boolean } | null
  /** Valid `region` values for this object's type — pass one as paint_region's region, never invent one. */
  paintRegions: string[]
  /** True once this object has a paint_region/manual-painted texture applied as its material.map. */
  isPainted: boolean
  /** Frames with a staged bone-pose override (Animation Studio) on this object, if any — see set_bone_pose/bake_animation_clip. */
  stagedPoseFrames: number[]
}

export interface FreeZone {
  center: Vector3
  halfExtent: Vector3
}

export interface AnimationSummary {
  totalFrames: number
  usedFrameRanges: [number, number][]
  freeFrameRanges: [number, number][]
}

export interface AssetScan {
  id: string
  name: string
  kind: 'model' | 'image' | 'audio' | 'procedural'
  /** Rigged animation clip names this asset carries, if any — pass one as set_animation's clipName. */
  animationClips: string[]
  generator?: string
  /** This asset's skeleton bone names, if rigged — pass one as set_bone_pose's bone key, never invent one. */
  boneNames: string[]
}

export interface EnvironmentScan {
  sceneBounds: AabbBounds
  sizeDescription: string
  scaleAnchor: string
  cameraVisibleVolume: string
  objects: ObjectScan[]
  freeZones: FreeZone[]
  animationSummary: AnimationSummary
  objectCount: number
  /** Everything currently in the client-side asset library (src/assets/import.ts) — the only
   *  valid source of assetRef/clipAssetRef ids; never invent one not listed here. */
  assetLibrary: AssetScan[]
  briefing: string
}

/** Approximate half-extents of a primitive, ignoring rotation — mirrors commands/validator.ts. */
function halfExtents(obj: SceneObject): Vector3 {
  const s = obj.transform.scale
  switch (obj.type) {
    case 'sphere':
      return { x: s.x / 2, y: s.x / 2, z: s.x / 2 }
    case 'cylinder':
      return { x: s.x / 2, y: s.y / 2, z: s.x / 2 }
    case 'plane':
      return { x: s.x / 2, y: 0.01, z: s.y / 2 }
    case 'box':
    case 'asset':
    default:
      return { x: s.x / 2, y: s.y / 2, z: s.z / 2 }
  }
}

function aabb(obj: SceneObject): AabbBounds {
  const h = halfExtents(obj)
  const p = obj.transform.position
  return {
    min: { x: p.x - h.x, y: p.y - h.y, z: p.z - h.z },
    max: { x: p.x + h.x, y: p.y + h.y, z: p.z + h.z },
  }
}

function distance(a: Vector3, b: Vector3): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2)
}

/**
 * Heuristic role classification:
 * - floor: a 'plane' (or very flat box) near y≈0 that's large relative to
 *   the scene footprint.
 * - wall: a flat plane/box that's tall relative to its thickness and not
 *   near y≈0 on its own "up" axis — i.e. big vertical extent, thin depth.
 * - group: has children (other objects reference it as parent).
 * - character: roughly upright, taller than wide, not flat, not huge.
 * - prop: default for everything else.
 */
function classifyRole(obj: SceneObject, scene: Scene, footprint: number): InferredRole {
  if (obj.inferredRole !== 'unknown') return obj.inferredRole
  const hasChildren = scene.objects.some((o) => o.parent === obj.id)
  if (hasChildren) return 'group'

  const h = halfExtents(obj)
  const flatness = h.y // half-height
  const area = h.x * h.z * 4

  const nearGroundY = Math.abs(obj.transform.position.y - flatness) < 0.25 || Math.abs(obj.transform.position.y) < 0.25
  const isLargeFlat = (obj.type === 'plane' || flatness < 0.15) && area > footprint * 0.15

  if (isLargeFlat && nearGroundY) return 'floor'
  if ((obj.type === 'plane' || flatness > h.x * 2) && !nearGroundY && h.y > 1) return 'wall'

  const aspect = h.y / Math.max(h.x, h.z, 0.001)
  if (aspect > 1.3 && h.y < 3 && h.y > 0.3) return 'character'

  return 'prop'
}

function describeSize(bounds: AabbBounds): string {
  const w = bounds.max.x - bounds.min.x
  const d = bounds.max.z - bounds.min.z
  const h = bounds.max.y - bounds.min.y
  return `${w.toFixed(1)}m (X) × ${h.toFixed(1)}m (Y, up) × ${d.toFixed(1)}m (Z)`
}

function buildFreeZones(scene: Scene): FreeZone[] {
  const b = scene.settings.bounds
  const grid = 3 // 3x3x2 coarse grid across the scene volume
  const cellsY = 2
  const halfExtent: Vector3 = { x: (2 * b.x) / grid / 2, y: (2 * b.y) / cellsY / 2, z: (2 * b.z) / grid / 2 }
  const objBoxes = scene.objects.map(aabb)
  const zones: FreeZone[] = []

  for (let ix = 0; ix < grid; ix += 1) {
    for (let iy = 0; iy < cellsY; iy += 1) {
      for (let iz = 0; iz < grid; iz += 1) {
        const center: Vector3 = {
          x: -b.x + halfExtent.x * (2 * ix + 1),
          y: -b.y + halfExtent.y * (2 * iy + 1),
          z: -b.z + halfExtent.z * (2 * iz + 1),
        }
        const cellBox: AabbBounds = {
          min: { x: center.x - halfExtent.x, y: center.y - halfExtent.y, z: center.z - halfExtent.z },
          max: { x: center.x + halfExtent.x, y: center.y + halfExtent.y, z: center.z + halfExtent.z },
        }
        const occupied = objBoxes.some(
          (ob) =>
            ob.min.x < cellBox.max.x &&
            ob.max.x > cellBox.min.x &&
            ob.min.y < cellBox.max.y &&
            ob.max.y > cellBox.min.y &&
            ob.min.z < cellBox.max.z &&
            ob.max.z > cellBox.min.z,
        )
        if (!occupied) zones.push({ center, halfExtent })
      }
    }
  }
  return zones
}

function buildAnimationSummary(scene: Scene): AnimationSummary {
  const total = scene.settings.totalFrames
  const frames = new Set<number>()
  for (const obj of scene.objects) {
    for (const kf of obj.keyframes) frames.add(kf.frame)
  }
  if (frames.size === 0) {
    return { totalFrames: total, usedFrameRanges: [], freeFrameRanges: [[0, total]] }
  }
  const sorted = [...frames].sort((a, b) => a - b)
  const used: [number, number][] = [[sorted[0], sorted[0]]]
  for (const f of sorted.slice(1)) {
    const last = used[used.length - 1]
    if (f <= last[1] + 1) {
      last[1] = f
    } else {
      used.push([f, f])
    }
  }
  const free: [number, number][] = []
  let cursor = 0
  for (const [start, end] of used) {
    if (start > cursor) free.push([cursor, start - 1])
    cursor = end + 1
  }
  if (cursor <= total) free.push([cursor, total])
  return { totalFrames: total, usedFrameRanges: used, freeFrameRanges: free }
}

function describeCameraVolume(scene: Scene): string {
  const cam = scene.camera
  const dir = distance(cam.position, cam.target)
  return (
    `Camera at (${cam.position.x.toFixed(1)}, ${cam.position.y.toFixed(1)}, ${cam.position.z.toFixed(1)}), ` +
    `looking at (${cam.target.x.toFixed(1)}, ${cam.target.y.toFixed(1)}, ${cam.target.z.toFixed(1)}), ` +
    `${dir.toFixed(1)}m away, ${cam.lens}° vertical FOV. Treat objects within roughly this cone and distance as "on camera"; ` +
    `anything far outside it is off-screen and safe to use as staging space.`
  )
}

export function buildEnvironmentScan(scene: Scene): EnvironmentScan {
  const b = scene.settings.bounds
  const sceneBounds: AabbBounds = { min: { x: -b.x, y: -b.y, z: -b.z }, max: { x: b.x, y: b.y, z: b.z } }
  const footprint = 4 * b.x * b.z

  const objectScans: ObjectScan[] = scene.objects.map((obj) => {
    const bounds = aabb(obj)
    const role = classifyRole(obj, scene, footprint)
    const others = scene.objects
      .filter((o) => o.id !== obj.id)
      .map((o) => ({ id: o.id, name: o.name, distance: distance(obj.transform.position, o.transform.position) }))
      .sort((a, c) => a.distance - c.distance)
      .slice(0, 3)
    return {
      id: obj.id,
      name: obj.name,
      type: obj.type,
      inferred_role: role,
      bounds,
      nearest_objects: others,
      is_animated: obj.keyframes.length > 0,
      is_locked: getLocksForObject(scene, obj.id).length > 0,
      rig_animation: obj.animation
        ? {
            clipName: obj.animation.clipName,
            startFrame: obj.animation.startFrame,
            speed: obj.animation.speed,
            loop: obj.animation.loop,
          }
        : null,
      paintRegions: getRegionNames(obj.type),
      isPainted: Boolean(
        obj.material.map && useAssetStore.getState().assets[obj.material.map]?.texture?.image instanceof HTMLCanvasElement,
      ),
      stagedPoseFrames: obj.poseOverrides?.map((p) => p.frame) ?? [],
    }
  })

  const assetLibrary: AssetScan[] = Object.values(useAssetStore.getState().assets).map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    animationClips: a.animations?.map((c) => c.name) ?? [],
    generator: a.proceduralSpec?.generator,
    boneNames: getSkeletonBoneNames(a.object3d),
  }))

  const freeZones = buildFreeZones(scene)
  const animationSummary = buildAnimationSummary(scene)

  const floor = objectScans.find((o) => o.inferred_role === 'floor')
  const roles = objectScans.reduce<Record<string, number>>((acc, o) => {
    acc[o.inferred_role] = (acc[o.inferred_role] ?? 0) + 1
    return acc
  }, {})
  const roleSummary = Object.entries(roles)
    .map(([role, count]) => `${count} ${role}${count === 1 ? '' : 's'}`)
    .join(', ')

  const biggestFreeZone = freeZones[0]
  const briefingLines = [
    `Scene "${scene.meta.name}" is ${describeSize(sceneBounds)}, centered at the origin (scale anchor: 1 unit = 1 meter, Y up).`,
    `${objectScans.length} object(s): ${roleSummary || 'none'}.${floor ? ` The floor ("${floor.name}") sits at y≈${floor.bounds.min.y.toFixed(2)}.` : ''}`,
    describeCameraVolume(scene),
    animationSummary.usedFrameRanges.length > 0
      ? `Animation uses frames ${animationSummary.usedFrameRanges.map(([s, e]) => `${s}-${e}`).join(', ')} of ${animationSummary.totalFrames} total; free ranges: ${animationSummary.freeFrameRanges.map(([s, e]) => `${s}-${e}`).join(', ') || 'none'}.`
      : `No animation yet — all ${animationSummary.totalFrames} frames are free.`,
    biggestFreeZone
      ? `An open staging area exists near (${biggestFreeZone.center.x.toFixed(1)}, ${biggestFreeZone.center.y.toFixed(1)}, ${biggestFreeZone.center.z.toFixed(1)}).`
      : 'The scene is densely packed — check nearest_objects before placing anything new.',
    objectScans.some((o) => o.is_locked)
      ? `Locked objects (user-edited, do not move without approval): ${objectScans.filter((o) => o.is_locked).map((o) => o.name).join(', ')}.`
      : 'No user locks are currently active.',
    assetLibrary.length > 0
      ? `Asset library: ${assetLibrary.map((a) => `${a.name} (id: ${a.id}, kind: ${a.kind}${a.generator ? `, generator: ${a.generator}` : ''}${a.animationClips.length > 0 ? `, clips: ${a.animationClips.join('/')}` : ''}${a.boneNames.length > 0 ? `, bones: ${a.boneNames.join('/')}` : ''})`).join('; ')}.`
      : 'Asset library is empty — no imported models/images/audio, and nothing generated yet.',
  ]

  return {
    sceneBounds,
    sizeDescription: describeSize(sceneBounds),
    scaleAnchor: '1 unit = 1 meter, +Y up, right-handed (three.js convention).',
    cameraVisibleVolume: describeCameraVolume(scene),
    objects: objectScans,
    freeZones,
    animationSummary,
    objectCount: objectScans.length,
    assetLibrary,
    briefing: briefingLines.join(' '),
  }
}
