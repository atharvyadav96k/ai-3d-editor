/**
 * Default three.js primitive UVs: BoxGeometry gives every one of its 6
 * faces the full [0,1]x[0,1] UV range (by design, so a texture tiles
 * identically on every side), and CylinderGeometry's top/bottom caps share
 * that same full-range formula. Fine for tiling, but it means a single
 * shared paint texture (src/paint/paintCanvas.ts) samples the same canvas
 * region on every face — painting one side visibly marks all of them.
 *
 * These helpers rewrite the UV attribute in place so each discrete flat
 * face gets its own non-overlapping cell of the object's paint canvas,
 * before the geometry is ever rendered or painted on. Sphere and plane are
 * untouched: a sphere is one continuous UV island (unique per point) and a
 * plane has only one face, so neither has this problem.
 *
 * Shared by the live viewport (src/viewport/SceneObjects.tsx) and the
 * export render pipeline (src/export/renderPipeline.ts) — both must build
 * primitives with identical UVs, or a painted object would look different
 * in an exported video than it does live.
 */
import * as THREE from 'three'
import type { SceneObject } from '../scene/schema.ts'

function remapBoxUVsToAtlas(geometry: THREE.BoxGeometry) {
  const uv = geometry.attributes.uv as THREE.BufferAttribute
  const cols = 3
  const rows = 2
  const verticesPerFace = 4
  const faceCount = uv.count / verticesPerFace // 6, one per box face
  for (let face = 0; face < faceCount; face++) {
    const col = face % cols
    const row = Math.floor(face / cols)
    for (let v = 0; v < verticesPerFace; v++) {
      const i = face * verticesPerFace + v
      const u = uv.getX(i)
      const vCoord = uv.getY(i)
      uv.setXY(i, (col + u) / cols, (row + vCoord) / rows)
    }
  }
  uv.needsUpdate = true
}

/**
 * The side keeps its own already-unique wrap (u = angle, v = height) but
 * moves into the top half of the canvas for more paintable resolution; the
 * two caps — which otherwise alias onto each other — each get a quarter of
 * the bottom half. Classified by normal direction rather than vertex index
 * or segment count, so this doesn't depend on CylinderGeometry's internal
 * vertex layout.
 */
function remapCylinderUVsToAtlas(geometry: THREE.CylinderGeometry) {
  const uv = geometry.attributes.uv as THREE.BufferAttribute
  const normal = geometry.attributes.normal as THREE.BufferAttribute
  for (let i = 0; i < uv.count; i++) {
    const ny = normal.getY(i)
    const u = uv.getX(i)
    const v = uv.getY(i)
    if (ny > 0.99) {
      uv.setXY(i, u * 0.5, v * 0.5) // top cap -> bottom-left quarter
    } else if (ny < -0.99) {
      uv.setXY(i, 0.5 + u * 0.5, v * 0.5) // bottom cap -> bottom-right quarter
    } else {
      uv.setXY(i, u, 0.5 + v * 0.5) // side -> top half, full width
    }
  }
  uv.needsUpdate = true
}

export interface NormalizedRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Named paint regions, one normalized (0-1) rect per region, matching
 * exactly what `remapBoxUVsToAtlas`/`remapCylinderUVsToAtlas` above produce —
 * this is the single source of truth both `paint_region` (src/commands/) and
 * the AI environment scan read from, so the atlas layout and the names
 * Claude is told about can never drift apart.
 *
 * Lets Claude paint by exact face name ("paint the top green") instead of
 * guessing raw UV coordinates for a brush stroke, which it has no way to do
 * accurately since it can't see pixel-space UV layout.
 */
export const PAINT_REGIONS: Record<SceneObject['type'], Record<string, NormalizedRect>> = {
  box: {
    right: { x: 0, y: 0, w: 1 / 3, h: 0.5 },
    left: { x: 1 / 3, y: 0, w: 1 / 3, h: 0.5 },
    top: { x: 2 / 3, y: 0, w: 1 / 3, h: 0.5 },
    bottom: { x: 0, y: 0.5, w: 1 / 3, h: 0.5 },
    front: { x: 1 / 3, y: 0.5, w: 1 / 3, h: 0.5 },
    back: { x: 2 / 3, y: 0.5, w: 1 / 3, h: 0.5 },
  },
  cylinder: {
    side: { x: 0, y: 0.5, w: 1, h: 0.5 },
    topCap: { x: 0, y: 0, w: 0.5, h: 0.5 },
    bottomCap: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
  },
  sphere: { all: { x: 0, y: 0, w: 1, h: 1 } },
  plane: { all: { x: 0, y: 0, w: 1, h: 1 } },
  asset: { all: { x: 0, y: 0, w: 1, h: 1 } },
}

export function getRegionNames(type: SceneObject['type']): string[] {
  return Object.keys(PAINT_REGIONS[type])
}

export function getRegionRect(type: SceneObject['type'], region: string): NormalizedRect | undefined {
  return PAINT_REGIONS[type][region]
}

/** Builds a primitive geometry for `type` with paint-safe, non-aliasing UVs. */
export function createPrimitiveGeometry(type: SceneObject['type']): THREE.BufferGeometry {
  switch (type) {
    case 'box': {
      const geometry = new THREE.BoxGeometry(1, 1, 1)
      remapBoxUVsToAtlas(geometry)
      return geometry
    }
    case 'cylinder': {
      const geometry = new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
      remapCylinderUVsToAtlas(geometry)
      return geometry
    }
    case 'sphere':
      return new THREE.SphereGeometry(0.5, 32, 32)
    case 'plane':
    case 'asset':
    default:
      // 'asset' is never actually rendered via this path (AssetObject
      // handles it separately) — plane is a harmless, unused fallback.
      return new THREE.PlaneGeometry(1, 1)
  }
}
