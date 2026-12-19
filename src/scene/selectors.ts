/**
 * Derived, read-only views over a Scene. Selectors never mutate state —
 * they're pure functions of (scene, ...args), kept separate from the store
 * so they can be unit-tested and reused by the environment scanner / AI
 * layer later.
 */
import { cubicBezierEase } from '../timeline/interpolation.ts'
import type {
  BezierHandles,
  InterpolationMode,
  Keyframe,
  Scene,
  SceneObject,
  Transform,
  Vector3,
} from './schema.ts'

export function getObjectById(scene: Scene, objectId: string): SceneObject | undefined {
  return scene.objects.find((o) => o.id === objectId)
}

export function getLightById(scene: Scene, lightId: string) {
  return scene.lights.find((l) => l.id === lightId)
}

export function getChildren(scene: Scene, parentId: string): SceneObject[] {
  return scene.objects.filter((o) => o.parent === parentId)
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function lerpVec3(a: Vector3, b: Vector3, t: number): Vector3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) }
}

function ease(
  t: number,
  mode: InterpolationMode,
  outHandle?: BezierHandles['out'],
  inHandle?: BezierHandles['in'],
): number {
  switch (mode) {
    case 'easeIn':
      return t * t
    case 'easeOut':
      return 1 - (1 - t) * (1 - t)
    case 'easeInOut':
      return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
    case 'bezier':
      return cubicBezierEase(t, outHandle, inHandle)
    case 'linear':
    default:
      return t
  }
}

/**
 * World transform (+ a few material fields) of an object at a given frame,
 * interpolated between surrounding keyframes. Falls back to the object's
 * base transform/material when it has no keyframes, or when `frame` is
 * outside the keyframed range (clamped to nearest).
 */
export function getObjectStateAtFrame(
  scene: Scene,
  objectId: string,
  frame: number,
): { transform: Transform; color: string; opacity: number } | undefined {
  const obj = getObjectById(scene, objectId)
  if (!obj) return undefined

  const base = {
    transform: obj.transform,
    color: obj.material.color,
    opacity: obj.material.opacity,
  }
  if (obj.keyframes.length === 0) return base

  const sorted = [...obj.keyframes].sort((a, b) => a.frame - b.frame)
  const applyProps = (
    acc: { transform: Transform; color: string; opacity: number },
    k: Keyframe,
  ) => ({
    transform: {
      position: k.properties.position ?? acc.transform.position,
      rotation: k.properties.rotation ?? acc.transform.rotation,
      scale: k.properties.scale ?? acc.transform.scale,
    },
    color: k.properties.color ?? acc.color,
    opacity: k.properties.opacity ?? acc.opacity,
  })

  if (frame <= sorted[0].frame) return applyProps(base, sorted[0])
  const lastKf = sorted[sorted.length - 1]
  if (frame >= lastKf.frame) {
    return sorted.reduce(applyProps, base)
  }

  let prevIdx = 0
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i].frame <= frame) prevIdx = i
  }
  const prev = sorted[prevIdx]
  const next = sorted[prevIdx + 1] ?? prev
  const span = next.frame - prev.frame
  const t = span === 0 ? 1 : (frame - prev.frame) / span
  const eased = ease(t, next.interpolation, prev.handles?.out, next.handles?.in)

  // Fold all keyframes up to `prev` to get the resolved base state, then
  // blend toward `next`.
  const resolvedPrev = sorted.slice(0, prevIdx + 1).reduce(applyProps, base)
  const resolvedNext = applyProps(resolvedPrev, next)

  return {
    transform: {
      position: lerpVec3(resolvedPrev.transform.position, resolvedNext.transform.position, eased),
      rotation: lerpVec3(resolvedPrev.transform.rotation, resolvedNext.transform.rotation, eased),
      scale: lerpVec3(resolvedPrev.transform.scale, resolvedNext.transform.scale, eased),
    },
    color: resolvedNext.color,
    opacity: lerp(resolvedPrev.opacity, resolvedNext.opacity, eased),
  }
}

export function getSceneBounds(scene: Scene): { min: Vector3; max: Vector3 } {
  const b = scene.settings.bounds
  return { min: { x: -b.x, y: -b.y, z: -b.z }, max: { x: b.x, y: b.y, z: b.z } }
}

export function isObjectLocked(scene: Scene, objectId: string, property: string): boolean {
  return scene.locks.some(
    (l) => l.objectId === objectId && (l.property === property || l.property === 'keyframes'),
  )
}

export function getLocksForObject(scene: Scene, objectId: string) {
  return scene.locks.filter((l) => l.objectId === objectId)
}
