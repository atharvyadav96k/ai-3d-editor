/**
 * Cubic-bezier easing for keyframe interpolation.
 *
 * A keyframe's `handles` (see scene/schema.ts BezierHandles) carry two
 * tangent offsets, `out` (belongs to the earlier keyframe in a segment)
 * and `in` (belongs to the later keyframe). We treat the segment's
 * eased-time curve the same way CSS `cubic-bezier()` does: a unit square
 * [0,1]x[0,1] with fixed anchors P0=(0,0) and P3=(1,1), and two control
 * points P1/P2 derived from the handle offsets (dx = offset along the
 * time axis, dy = offset along the value axis, both relative to the
 * anchor they're attached to).
 *
 * `getObjectStateAtFrame` in scene/selectors.ts calls `cubicBezierEase`
 * for keyframes whose interpolation mode is 'bezier'; segments with no
 * handles fall back to a gentle default curve (1/3, 0) / (-1/3, 0),
 * matching a standard "ease" shape.
 */

export interface HandleOffset {
  dx: number
  dy: number
}

const DEFAULT_OUT: HandleOffset = { dx: 1 / 3, dy: 0 }
const DEFAULT_IN: HandleOffset = { dx: -1 / 3, dy: 0 }

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}

/** Resolve the segment's two bezier control points from raw handle offsets. */
export function resolveControlPoints(
  outHandle: HandleOffset | undefined,
  inHandle: HandleOffset | undefined,
): [p1x: number, p1y: number, p2x: number, p2y: number] {
  const out = outHandle ?? DEFAULT_OUT
  const inH = inHandle ?? DEFAULT_IN
  const p1x = clamp01(0 + out.dx)
  const p1y = out.dy // value axis isn't bounded to [0,1] in general; leave as-is
  const p2x = clamp01(1 + inH.dx)
  const p2y = 1 + inH.dy
  return [p1x, p1y, p2x, p2y]
}

function bezierComponent(t: number, a: number, b: number): number {
  const c = 3 * a
  const bb = 3 * (b - a) - c
  const aa = 1 - c - bb
  return ((aa * t + bb) * t + c) * t
}

function bezierSlope(t: number, a: number, b: number): number {
  const c = 3 * a
  const bb = 3 * (b - a) - c
  const aa = 1 - c - bb
  return 3 * aa * t * t + 2 * bb * t + c
}

/**
 * Solve a cubic-bezier easing curve for y given x (both the standard
 * CSS cubic-bezier semantics), where (p1x,p1y) and (p2x,p2y) are the
 * curve's two control points between fixed anchors (0,0) and (1,1).
 */
export function cubicBezier(x: number, p1x: number, p1y: number, p2x: number, p2y: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  if (p1x === p1y && p2x === p2y) return x // linear special-case

  // Newton-Raphson to find t such that bezierComponent(t, p1x, p2x) == x.
  let t = x
  for (let i = 0; i < 8; i += 1) {
    const slope = bezierSlope(t, p1x, p2x)
    if (Math.abs(slope) < 1e-6) break
    const dx = bezierComponent(t, p1x, p2x) - x
    t -= dx / slope
    t = clamp01(t)
  }

  // Fall back to a few bisection steps if Newton-Raphson didn't converge
  // (can happen for extreme handle offsets).
  if (Math.abs(bezierComponent(t, p1x, p2x) - x) > 1e-4) {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 20; i += 1) {
      t = (lo + hi) / 2
      const cx = bezierComponent(t, p1x, p2x)
      if (cx < x) lo = t
      else hi = t
    }
  }

  return bezierComponent(t, p1y, p2y)
}

/**
 * Convenience entry point used by the scene selector: given a segment
 * progress `t` in [0,1] and the two keyframes' handle offsets, returns
 * the eased progress.
 */
export function cubicBezierEase(
  t: number,
  outHandle: HandleOffset | undefined,
  inHandle: HandleOffset | undefined,
): number {
  const [p1x, p1y, p2x, p2y] = resolveControlPoints(outHandle, inHandle)
  return cubicBezier(t, p1x, p1y, p2x, p2y)
}
