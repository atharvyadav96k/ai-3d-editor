/**
 * Phase 10 — GPU export pipeline.
 *
 * Renders a frame range of the scene with a *second, detached* three.js
 * renderer (its own `<canvas>`, never attached to the DOM and never shared
 * with the live `Viewport.tsx` renderer) sized to the export resolution,
 * encodes each frame with WebCodecs `VideoEncoder`, and muxes the result
 * into an MP4 with `mp4-muxer`.
 *
 * Why a second renderer instead of reusing the live viewport: the live
 * canvas is driven by react-three-fiber and `usePlaybackStore`/`currentFrame`
 * — hijacking it to seek frame-by-frame during export would fight whatever
 * the user is doing in the editor (scrubbing, orbiting, playing) and risks
 * visibly flashing the viewport during export. Exporting instead walks the
 * `Scene` object directly (via `getObjectStateAtFrame` / camera-path math,
 * the same selectors the viewport uses) and builds a throwaway plain
 * three.js scene graph from it, so the live store/editor state is never
 * touched — this module never calls `setCurrentFrame` or any other store
 * mutator.
 *
 * Implementation choice (documented per the task): a plain **main-thread**
 * render loop, not an OffscreenCanvas+Worker pipeline. Three.js *can* render
 * into an OffscreenCanvas inside a worker, but WebCodecs VideoEncoder,
 * mp4-muxer's ArrayBufferTarget, and the asset registry (`useAssetStore`,
 * which holds live THREE.Object3D graphs for imported models) all live on
 * the main thread already; moving the render loop into a worker would mean
 * either re-loading/cloning every asset into the worker or postMessage'ing
 * whole scene graphs per frame, which is a lot of complexity for a v1 export
 * feature under time constraints. Instead we keep the UI responsive by
 * yielding to the event loop (`await nextTick()`) after every encoded frame,
 * so progress updates and the rest of the app (including the live viewport)
 * keep painting during export. This is the "simpler synchronous/chunked
 * approach" the task explicitly allows as an acceptable v1 fallback.
 *
 * Browser support: targets Chrome only (per PLAN.md — Firefox/Safari WASM
 * fallback is explicitly deferred). `checkExportSupport()` detects missing
 * `VideoEncoder`/`VideoFrame` up front so the UI can show a clear error
 * instead of crashing mid-export.
 */
import * as THREE from 'three'
import { Muxer, ArrayBufferTarget } from 'mp4-muxer'
import { SkeletonUtils } from 'three-stdlib'
import { useAssetStore } from '../assets/import.ts'
import { getCameraStateAtFrame, getObjectStateAtFrame } from '../scene/selectors.ts'
import type { Light, Scene, SceneObject } from '../scene/schema.ts'
import { createPrimitiveGeometry } from '../paint/uvAtlas.ts'
import { applyPoseOverrides } from '../viewport/useRigAnimation.ts'

export interface ExportOptions {
  /** Inclusive frame range. Defaults to [0, scene.settings.totalFrames]. */
  startFrame: number
  endFrame: number
  fps: number
  width: number
  height: number
  /** 'mp4-h264' preferred; falls back to vp9/av1 inside an mp4 container if H.264 isn't configurable. */
  codec?: 'auto' | 'h264' | 'vp9' | 'av1'
}

export interface ExportProgress {
  frame: number
  totalFrames: number
  phase: 'rendering' | 'finalizing' | 'done'
}

export type ExportSupport =
  | { supported: true }
  | { supported: false; reason: string }

/** Feature-detects WebCodecs + a usable video codec. Call before export() to show a clear UI error. */
export function checkExportSupport(): ExportSupport {
  if (typeof window === 'undefined') return { supported: false, reason: 'Not running in a browser.' }
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return {
      supported: false,
      reason:
        'This browser does not support the WebCodecs API (VideoEncoder/VideoFrame). Export is Chrome-only for now (see PLAN.md Open/Deferred) — please retry in a recent Chrome/Chromium build.',
    }
  }
  return { supported: true }
}

interface CodecCandidate {
  codec: 'h264' | 'vp9' | 'av1'
  /** WebCodecs codec string. */
  webCodecsString: string
  /** mp4-muxer's codec id. */
  muxerCodec: 'avc' | 'vp9' | 'av1'
}

const CODEC_CANDIDATES: CodecCandidate[] = [
  { codec: 'h264', webCodecsString: 'avc1.42001f', muxerCodec: 'avc' },
  { codec: 'vp9', webCodecsString: 'vp09.00.10.08', muxerCodec: 'vp9' },
  { codec: 'av1', webCodecsString: 'av01.0.04M.08', muxerCodec: 'av1' },
]

async function pickCodec(
  width: number,
  height: number,
  bitrate: number,
  preferred: ExportOptions['codec'],
): Promise<{ config: VideoEncoderConfig; muxerCodec: CodecCandidate['muxerCodec'] }> {
  const ordered =
    preferred && preferred !== 'auto'
      ? [...CODEC_CANDIDATES.filter((c) => c.codec === preferred), ...CODEC_CANDIDATES.filter((c) => c.codec !== preferred)]
      : CODEC_CANDIDATES

  for (const candidate of ordered) {
    const config: VideoEncoderConfig = {
      codec: candidate.webCodecsString,
      width,
      height,
      bitrate,
      framerate: undefined,
    }
    try {
      const support = await VideoEncoder.isConfigSupported(config)
      if (support.supported) {
        return { config: support.config ?? config, muxerCodec: candidate.muxerCodec }
      }
    } catch {
      // Some browsers throw instead of returning unsupported — try the next candidate.
    }
  }
  throw new Error(
    'No supported video codec found for WebCodecs VideoEncoder (tried H.264, VP9, AV1). Export cannot continue in this browser.',
  )
}

function nextTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** Mirrors viewport/Lights.tsx's mapping, built with plain three.js instead of r3f JSX. */
function buildLight(light: Light): THREE.Light {
  switch (light.type) {
    case 'ambient':
      return new THREE.AmbientLight(light.color, light.intensity)
    case 'directional': {
      const l = new THREE.DirectionalLight(light.color, light.intensity)
      l.position.set(light.position.x, light.position.y, light.position.z)
      l.castShadow = light.castShadow
      return l
    }
    case 'point': {
      const l = new THREE.PointLight(light.color, light.intensity)
      l.position.set(light.position.x, light.position.y, light.position.z)
      l.castShadow = light.castShadow
      return l
    }
    case 'spot': {
      const l = new THREE.SpotLight(light.color, light.intensity)
      l.position.set(light.position.x, light.position.y, light.position.z)
      l.castShadow = light.castShadow
      return l
    }
    default:
      return new THREE.AmbientLight('#ffffff', 0)
  }
}

/** One mesh (or cloned asset group) per SceneObject, kept around across frames so we only
 * update transforms/material each frame instead of rebuilding the scene graph every time. */
interface ObjectRig {
  object: SceneObject
  node: THREE.Object3D
  mesh?: THREE.Mesh
  mixer?: THREE.AnimationMixer
  action?: THREE.AnimationAction
  clip?: THREE.AnimationClip
}

function buildObjectRig(object: SceneObject): ObjectRig {
  if (object.type === 'asset') {
    const record = object.assetRef ? useAssetStore.getState().assets[object.assetRef] : undefined
    if (record?.object3d) {
      // Plain Object3D.clone() does NOT retarget skinned meshes' bone
      // bindings onto the cloned skeleton (they'd keep pointing at the
      // ORIGINAL bones) — SkeletonUtils.clone is the version that handles
      // that correctly, same as the live viewport's AssetObject uses.
      const node = SkeletonUtils.clone(record.object3d) as THREE.Object3D
      const rig: ObjectRig = { object, node }
      if (object.animation) {
        const clipSource = object.animation.clipAssetRef
          ? useAssetStore.getState().assets[object.animation.clipAssetRef]
          : record
        const clip = clipSource?.animations?.find((c) => c.name === object.animation!.clipName)
        if (clip) {
          const mixer = new THREE.AnimationMixer(node)
          const action = mixer.clipAction(clip)
          action.play()
          rig.mixer = mixer
          rig.action = action
          rig.clip = clip
        }
      }
      return rig
    }
    // Asset missing from this session's registry — render a placeholder box
    // (matches AssetObject's fallback in viewport/SceneObjects.tsx) rather
    // than silently dropping the object from the export.
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#ff4d6d', wireframe: true }),
    )
    mesh.castShadow = true
    mesh.receiveShadow = true
    return { object, node: mesh, mesh }
  }

  const material = new THREE.MeshStandardMaterial({
    color: object.material.color,
    metalness: object.material.metalness,
    roughness: object.material.roughness,
    opacity: object.material.opacity,
    transparent: object.material.opacity < 1,
    emissive: object.material.emissive,
  })
  const mapAssetId = object.material.map
  if (mapAssetId) {
    const tex = useAssetStore.getState().assets[mapAssetId]?.texture
    if (tex) material.map = tex
  }
  const mesh = new THREE.Mesh(createPrimitiveGeometry(object.type), material)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return { object, node: mesh, mesh }
}

function applyRigState(rig: ObjectRig, scene: Scene, frame: number) {
  const resolved = getObjectStateAtFrame(scene, rig.object.id, frame) ?? {
    transform: rig.object.transform,
    color: rig.object.material.color,
    opacity: rig.object.material.opacity,
  }
  const { position, rotation, scale } = resolved.transform
  rig.node.position.set(position.x, position.y, position.z)
  rig.node.rotation.set(rotation.x, rotation.y, rotation.z)
  rig.node.scale.set(scale.x, scale.y, scale.z)

  if (rig.mesh && rig.mesh.material instanceof THREE.MeshStandardMaterial) {
    rig.mesh.material.color.set(resolved.color)
    rig.mesh.material.opacity = resolved.opacity
    rig.mesh.material.transparent = resolved.opacity < 1
  }

  // Rigged animation — mirrors viewport/useRigAnimation.ts's math exactly,
  // but driven directly by the frame being rendered (export has no r3f
  // useFrame loop) so the exported video shows the same pose the live
  // editor would at this frame, including when scrubbed/looped/clamped.
  if (rig.mixer && rig.action && rig.clip && rig.object.animation) {
    const anim = rig.object.animation
    const fps = scene.settings.fps || 30
    const elapsedSeconds = ((frame - anim.startFrame) / fps) * (anim.speed || 1)
    const duration = rig.clip.duration || 1
    let t: number
    if (elapsedSeconds < 0) t = 0
    else if (anim.loop) t = elapsedSeconds % duration
    else t = Math.min(elapsedSeconds, duration)
    rig.action.setLoop(anim.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity)
    rig.action.clampWhenFinished = !anim.loop
    rig.mixer.setTime(t)
  }

  // Staged pose overrides (Animation Studio) — mirrors viewport/
  // useRigAnimation.ts's same helper, so an unbaked staged pose shows up in
  // export identically to the live editor, not just after baking a clip.
  if (rig.object.poseOverrides && rig.object.poseOverrides.length > 0) {
    applyPoseOverrides(rig.node, rig.object.poseOverrides, frame)
  }
}

/**
 * getCameraStateAtFrame (scene/selectors.ts) already resolves path vs
 * keyframe vs static-base priority — the single source of truth also used
 * by CameraRig (live preview) and the viewport's camera marker, so export
 * can never show something different from what the editor showed.
 */
function updateCameraForFrame(camera: THREE.PerspectiveCamera, scene: Scene, frame: number) {
  const resolved = getCameraStateAtFrame(scene, frame)
  camera.position.set(resolved.position.x, resolved.position.y, resolved.position.z)
  camera.lookAt(resolved.target.x, resolved.target.y, resolved.target.z)
  if (camera.fov !== resolved.lens) {
    camera.fov = resolved.lens
    camera.updateProjectionMatrix()
  }
}

/**
 * Renders `scene` for frames [startFrame, endFrame] at `width`x`height`/`fps`
 * and returns a downloadable MP4 Blob. Never touches `useSceneStore`'s
 * `currentFrame` or any other live editor state.
 */
export async function exportVideo(
  scene: Scene,
  options: ExportOptions,
  onProgress?: (p: ExportProgress) => void,
): Promise<Blob> {
  const support = checkExportSupport()
  if (!support.supported) throw new Error(support.reason)

  const { startFrame, endFrame, fps, width, height } = options
  const totalFrames = Math.max(1, endFrame - startFrame + 1)

  // Detached canvas — never attached to the document, so it never shows up
  // in (or steals frames from) the live viewport.
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.setSize(width, height, false)
  renderer.setPixelRatio(1)

  const threeScene = new THREE.Scene()
  threeScene.background = new THREE.Color('#111318')

  const camera = new THREE.PerspectiveCamera(scene.camera.lens, width / height, scene.camera.near, scene.camera.far)

  const lightNodes = scene.lights.map(buildLight)
  for (const l of lightNodes) threeScene.add(l)

  const rigs = scene.objects.map(buildObjectRig)
  for (const rig of rigs) threeScene.add(rig.node)

  const bitrate = Math.min(20_000_000, Math.max(2_000_000, width * height * fps * 0.07))
  const { config, muxerCodec } = await pickCodec(width, height, bitrate, options.codec)

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: muxerCodec, width, height },
    fastStart: 'in-memory',
  })

  let encoderError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encoderError = e instanceof Error ? e : new Error(String(e))
    },
  })
  encoder.configure(config)

  const frameDurationUs = Math.round(1_000_000 / fps)

  try {
    for (let i = 0; i < totalFrames; i += 1) {
      if (encoderError) throw encoderError
      const frame = startFrame + i

      for (const rig of rigs) applyRigState(rig, scene, frame)
      updateCameraForFrame(camera, scene, frame)
      camera.updateMatrixWorld()

      renderer.render(threeScene, camera)

      const videoFrame = new VideoFrame(canvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      })
      // Force a keyframe periodically (every ~2s) so seeking in the output works.
      encoder.encode(videoFrame, { keyFrame: i % Math.max(1, Math.round(fps * 2)) === 0 })
      videoFrame.close()

      onProgress?.({ frame, totalFrames, phase: 'rendering' })

      // Yield to the event loop so the rest of the app (progress bar, live
      // viewport, chat panel) keeps painting during a long export.
      await nextTick()
    }

    onProgress?.({ frame: endFrame, totalFrames, phase: 'finalizing' })
    await encoder.flush()
    if (encoderError) throw encoderError
    muxer.finalize()

    const { buffer } = muxer.target as ArrayBufferTarget
    onProgress?.({ frame: endFrame, totalFrames, phase: 'done' })
    return new Blob([buffer], { type: 'video/mp4' })
  } finally {
    encoder.close()
    renderer.dispose()
    rigs.forEach((rig) => {
      if (rig.mesh) {
        rig.mesh.geometry.dispose()
        const mat = rig.mesh.material
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
        else mat.dispose()
      }
    })
  }
}
