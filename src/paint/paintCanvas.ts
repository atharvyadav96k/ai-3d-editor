/**
 * The actual "paint directly on the model" mechanics: a single shared
 * canvas-backed texture per painted object, stamped at the raycast hit's UV
 * coordinate (r3f's pointer events already give this as `event.uv` — no
 * manual raycasting needed) and re-uploaded to the GPU via
 * `texture.needsUpdate` every stroke, so brushstrokes appear live in the
 * viewport exactly where the cursor is on the model's surface.
 *
 * The canvas becomes a normal asset-library entry (kind: 'image') the first
 * time an object is painted, wired up through the exact same
 * `material.map` + 'material' lock machinery "Use as map" already uses
 * (src/panels/AssetLibrary.tsx, src/viewport/SceneObjects.tsx) — painting
 * doesn't need its own rendering path, just its own way of producing/
 * updating a texture.
 */
import * as THREE from 'three'
import { useAssetStore, type AssetRecord } from '../assets/import.ts'
import type { CommandSource } from '../scene/schema.ts'
import type { ApplyResult } from '../scene/store.ts'
import type { NormalizedRect } from './uvAtlas.ts'

export const PAINT_CANVAS_SIZE = 1024

let paintAssetCounter = 0

function makeBaseCanvas(fillColor: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = PAINT_CANVAS_SIZE
  canvas.height = PAINT_CANVAS_SIZE
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = fillColor
    ctx.fillRect(0, 0, PAINT_CANVAS_SIZE, PAINT_CANVAS_SIZE)
  }
  return canvas
}

/**
 * Returns the canvas backing `objectId`'s current paint texture, if its
 * `material.map` already points at a paint-canvas asset (recognized by the
 * texture's `.image` actually being the canvas we created it from — not a
 * separate "is this a paint asset" registry to keep in sync).
 */
export function getPaintCanvas(mapAssetId: string | undefined): { canvas: HTMLCanvasElement; texture: THREE.Texture } | null {
  if (!mapAssetId) return null
  const record = useAssetStore.getState().assets[mapAssetId]
  if (!record?.texture || !(record.texture.image instanceof HTMLCanvasElement)) return null
  return { canvas: record.texture.image, texture: record.texture }
}

/**
 * Creates (or reuses) `objectId`'s paintable canvas/texture and registers it
 * in the asset library, WITHOUT wiring it up as `material.map` — the caller
 * is responsible for that, through whatever command-application path fits
 * (see `ensurePaintTexture` below for the manual-paint path, and
 * src/scene/store.ts's paint_region side effect for the AI path, which folds
 * the asset id into the same atomic command instead of issuing a second,
 * separate set_property). Idempotent: reuses the existing canvas if this
 * object is already painting onto its own.
 */
function ensurePaintAsset(
  objectId: string,
  currentMapAssetId: string | undefined,
  baseColorHint: string,
): { assetId: string; canvas: HTMLCanvasElement; texture: THREE.Texture } {
  const existing = getPaintCanvas(currentMapAssetId)
  if (existing && currentMapAssetId) return { assetId: currentMapAssetId, ...existing }

  const canvas = makeBaseCanvas(baseColorHint)
  // If the object already has a texture (imported, or "Use as map"'d) that
  // isn't itself a paint canvas, seed the new paintable canvas from it
  // instead of wiping to a flat color — painting should start from however
  // the model already looks, same as Blender painting onto an existing map.
  const priorImage = currentMapAssetId
    ? (useAssetStore.getState().assets[currentMapAssetId]?.texture?.image as CanvasImageSource | undefined)
    : undefined
  if (priorImage) {
    const ctx = canvas.getContext('2d')
    try {
      ctx?.drawImage(priorImage, 0, 0, canvas.width, canvas.height)
    } catch {
      // Cross-origin or not-yet-decoded source — keep the flat-color fallback already drawn.
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true

  paintAssetCounter += 1
  const id = `paint_${objectId}_${paintAssetCounter}`
  const asset: AssetRecord = {
    id,
    name: 'Painted texture',
    kind: 'image',
    url: '',
    texture,
    sizeBytes: 0,
  }
  useAssetStore.getState().addAsset(asset)

  return { assetId: id, canvas, texture }
}

/**
 * Ensures `objectId` has a paintable texture and that `applyCommand` has
 * wired it up as the object's `material.map` (creating the 'material' lock,
 * same as "Use as map" — painting is a user edit like any other). Returns
 * the canvas/texture to stamp onto. Idempotent: if the object is already
 * painting onto its own canvas, reuses it instead of starting over.
 */
export function ensurePaintTexture(
  objectId: string,
  currentMapAssetId: string | undefined,
  baseColorHint: string,
  applyCommand: (
    input: { action: 'set_property'; payload: { objectId: string; property: 'map'; value: string } },
    source: CommandSource,
  ) => ApplyResult,
): { canvas: HTMLCanvasElement; texture: THREE.Texture } {
  const { assetId, canvas, texture } = ensurePaintAsset(objectId, currentMapAssetId, baseColorHint)
  if (assetId !== currentMapAssetId) {
    applyCommand({ action: 'set_property', payload: { objectId, property: 'map', value: assetId } }, 'user')
  }
  return { canvas, texture }
}

/**
 * AI-path equivalent of `ensurePaintTexture` — used by `paint_region`'s side
 * effect (src/scene/store.ts). Returns the resolved asset id too, so the
 * caller can fold it into the SAME command (setting `material.map` through
 * the normal interpreter path) instead of issuing a second, separate command.
 */
export function resolvePaintAsset(
  objectId: string,
  currentMapAssetId: string | undefined,
  baseColorHint: string,
): { assetId: string; canvas: HTMLCanvasElement; texture: THREE.Texture } {
  return ensurePaintAsset(objectId, currentMapAssetId, baseColorHint)
}

/** Resets a paint canvas back to a flat color (the "Clear" button). */
export function clearPaintCanvas(canvas: HTMLCanvasElement, texture: THREE.Texture, color: string) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = color
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  texture.needsUpdate = true
}

/** Converts a normalized UV-space rect (v=0 at bottom, matching uvAtlas.ts's PAINT_REGIONS) to canvas pixel space. */
function rectToPixels(canvas: HTMLCanvasElement, rect: NormalizedRect) {
  return {
    x: rect.x * canvas.width,
    y: (1 - (rect.y + rect.h)) * canvas.height,
    w: rect.w * canvas.width,
    h: rect.h * canvas.height,
  }
}

/**
 * Fills a named paint region (src/paint/uvAtlas.ts's PAINT_REGIONS) with a
 * flat, exact color — used by the AI's `paint_region` command instead of a
 * soft brush dab, since Claude specifies a region by name, not a stroke
 * path; the result should be literal and reproducible, not textured.
 */
export function fillRegion(canvas: HTMLCanvasElement, texture: THREE.Texture, rect: NormalizedRect, color: string) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const px = rectToPixels(canvas, rect)
  ctx.fillStyle = color
  ctx.fillRect(px.x, px.y, px.w, px.h)
  texture.needsUpdate = true
}

/**
 * Scatters a seeded set of small brush dabs of `color` within a named
 * region's bounds — e.g. moss speckles on a generated rock. Seeded (not
 * Math.random) so the result is reproducible, matching src/assets/
 * procedural.ts's determinism rather than a different random mess each call.
 */
export function speckleRegion(
  canvas: HTMLCanvasElement,
  texture: THREE.Texture,
  rect: NormalizedRect,
  color: string,
  seed: number,
  density = 24,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const px = rectToPixels(canvas, rect)
  let t = seed >>> 0
  const rng = () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
  const dabSize = Math.max(4, Math.min(px.w, px.h) * 0.08)
  for (let i = 0; i < density; i += 1) {
    const x = px.x + rng() * px.w
    const y = px.y + rng() * px.h
    const radius = dabSize * (0.5 + rng() * 0.5)
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
    gradient.addColorStop(0, hexToRgba(color, 0.85))
    gradient.addColorStop(1, hexToRgba(color, 0))
    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  texture.needsUpdate = true
}

/**
 * Stamps one soft-edged circular brush dab centered at UV coordinate
 * (u, v) — three.js UV convention (v=0 at the bottom) needs flipping to
 * canvas pixel space (y=0 at the top).
 */
export function stampBrush(
  canvas: HTMLCanvasElement,
  texture: THREE.Texture,
  u: number,
  v: number,
  color: string,
  sizePx: number,
  opacity: number,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const x = u * canvas.width
  const y = (1 - v) * canvas.height
  const radius = Math.max(1, sizePx / 2)

  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius)
  gradient.addColorStop(0, hexToRgba(color, opacity))
  gradient.addColorStop(0.7, hexToRgba(color, opacity * 0.85))
  gradient.addColorStop(1, hexToRgba(color, 0))

  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fill()
  texture.needsUpdate = true
}

function hexToRgba(hex: string, alpha: number): string {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  if (!m) return `rgba(0,0,0,${alpha})`
  const r = parseInt(m[1], 16)
  const g = parseInt(m[2], 16)
  const b = parseInt(m[3], 16)
  return `rgba(${r},${g},${b},${alpha})`
}
