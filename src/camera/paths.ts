/**
 * Pure math for camera paths. No React, no three.js, no store access — just
 * `(CameraPath, t | frame) -> position/tangent` so it can be unit-tested and
 * reused by both the viewport gizmo (drawing the curve) and the camera rig
 * (driving the camera during playback).
 *
 * Shapes (see src/scene/schema.ts CameraPathParams):
 *  - line:      params.start, params.end
 *  - circle:    params.center, params.radius, params.axis ('x'|'y'|'z', default 'y'),
 *               params.startAngle (default 0), params.endAngle (default 2*PI — a full loop)
 *  - arc:       same params as circle, but callers are expected to pass a
 *               partial sweep (e.g. startAngle 0, endAngle PI for a half circle)
 *  - rectangle: params.center, params.width, params.depth — perimeter in the
 *               horizontal plane at center.y, traversed at constant speed
 *               (arc-length parameterized, not just angle/corner-index).
 */
import type { CameraPath, CameraPathParams, CameraPathShape, Vector3 } from '../scene/schema.ts'

export interface CameraPathSample {
  position: Vector3
  /** Unit tangent (direction of travel) at this point; zero vector if undefined (e.g. degenerate line). */
  tangent: Vector3
}

const TAU = Math.PI * 2

function v3(x = 0, y = 0, z = 0): Vector3 {
  return { x, y, z }
}

function sub(a: Vector3, b: Vector3): Vector3 {
  return v3(a.x - b.x, a.y - b.y, a.z - b.z)
}

function lerpV3(a: Vector3, b: Vector3, t: number): Vector3 {
  return v3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t)
}

function normalize(v: Vector3): Vector3 {
  const len = Math.hypot(v.x, v.y, v.z)
  if (len < 1e-9) return v3(0, 0, 0)
  return v3(v.x / len, v.y / len, v.z / len)
}

/** Clamp a frame into the path's [start,end] range and normalize to t in [0,1]. */
export function frameToT(path: CameraPath, frame: number): number {
  const [start, end] = path.frames
  if (end <= start) return 0
  const clamped = Math.max(start, Math.min(end, frame))
  return (clamped - start) / (end - start)
}

export function isFrameOnPath(path: CameraPath, frame: number): boolean {
  const [start, end] = path.frames
  return frame >= start && frame <= end
}

function sampleLine(params: CameraPathParams, t: number): CameraPathSample {
  const start = params.start ?? v3()
  const end = params.end ?? v3()
  return { position: lerpV3(start, end, t), tangent: normalize(sub(end, start)) }
}

/** Shared by 'circle' and 'arc' — only the default angle sweep differs. */
function sampleCircular(params: CameraPathParams, t: number, defaultEnd: number): CameraPathSample {
  const center = params.center ?? v3()
  const radius = params.radius ?? 1
  const axis = params.axis ?? 'y'
  const startAngle = params.startAngle ?? 0
  const endAngle = params.endAngle ?? defaultEnd
  const angle = startAngle + (endAngle - startAngle) * t
  const dAngle = Math.sign(endAngle - startAngle) || 1

  let offset: Vector3
  let tangentDir: Vector3
  switch (axis) {
    case 'x':
      // Orbit in the Y/Z plane.
      offset = v3(0, radius * Math.cos(angle), radius * Math.sin(angle))
      tangentDir = v3(0, -Math.sin(angle), Math.cos(angle))
      break
    case 'z':
      // Orbit in the X/Y plane.
      offset = v3(radius * Math.cos(angle), radius * Math.sin(angle), 0)
      tangentDir = v3(-Math.sin(angle), Math.cos(angle), 0)
      break
    case 'y':
    default:
      // Orbit in the X/Z plane (horizontal orbit — the common case).
      offset = v3(radius * Math.cos(angle), 0, radius * Math.sin(angle))
      tangentDir = v3(-Math.sin(angle), 0, Math.cos(angle))
      break
  }

  return {
    position: v3(center.x + offset.x, center.y + offset.y, center.z + offset.z),
    tangent: normalize(v3(tangentDir.x * dAngle, tangentDir.y * dAngle, tangentDir.z * dAngle)),
  }
}

function rectangleCorners(params: CameraPathParams): [Vector3, Vector3, Vector3, Vector3] {
  const center = params.center ?? v3()
  const width = params.width ?? 1
  const depth = params.depth ?? 1
  const hw = width / 2
  const hd = depth / 2
  return [
    v3(center.x - hw, center.y, center.z - hd),
    v3(center.x + hw, center.y, center.z - hd),
    v3(center.x + hw, center.y, center.z + hd),
    v3(center.x - hw, center.y, center.z + hd),
  ]
}

function sampleRectangle(params: CameraPathParams, t: number): CameraPathSample {
  const [c0, c1, c2, c3] = rectangleCorners(params)
  const edges: [Vector3, Vector3][] = [
    [c0, c1],
    [c1, c2],
    [c2, c3],
    [c3, c0],
  ]
  const lengths = edges.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z))
  const total = lengths.reduce((s, l) => s + l, 0)
  if (total < 1e-9) return { position: c0, tangent: v3(0, 0, 0) }

  let dist = ((t % 1) + 1) % 1 * total
  for (let i = 0; i < edges.length; i += 1) {
    const len = lengths[i]
    if (dist <= len || i === edges.length - 1) {
      const [a, b] = edges[i]
      const localT = len < 1e-9 ? 0 : dist / len
      return { position: lerpV3(a, b, localT), tangent: normalize(sub(b, a)) }
    }
    dist -= len
  }
  return { position: c0, tangent: v3(0, 0, 0) }
}

/** Sample a camera path's shape at normalized position t in [0,1]. */
export function samplePath(path: CameraPath, t: number): CameraPathSample {
  const clampedT = Math.max(0, Math.min(1, t))
  switch (path.shape) {
    case 'line':
      return sampleLine(path.params, clampedT)
    case 'circle':
      return sampleCircular(path.params, clampedT, TAU)
    case 'arc':
      return sampleCircular(path.params, clampedT, Math.PI)
    case 'rectangle':
      return sampleRectangle(path.params, clampedT)
    default:
      return { position: v3(), tangent: v3(0, 0, 0) }
  }
}

/** Convenience: sample directly from a timeline frame. */
export function samplePathAtFrame(path: CameraPath, frame: number): CameraPathSample {
  return samplePath(path, frameToT(path, frame))
}

/** Dense point list for drawing the path's curve in the viewport (not frame-locked). */
export function buildPathCurvePoints(path: CameraPath, segments = 64): Vector3[] {
  const n = Math.max(2, segments)
  const points: Vector3[] = []
  for (let i = 0; i <= n; i += 1) {
    points.push(samplePath(path, i / n).position)
  }
  return points
}

export function isValidShape(shape: string): shape is CameraPathShape {
  return shape === 'line' || shape === 'circle' || shape === 'arc' || shape === 'rectangle'
}
