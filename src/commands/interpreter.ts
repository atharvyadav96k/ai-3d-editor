/**
 * Pure interpreter: (scene, command) -> new scene.
 * Never mutates its input. Contains no validation logic — that lives in
 * validator.ts and runs *before* a command reaches here.
 */
import {
  defaultMaterial,
  defaultTransform,
  type Camera,
  type CameraKeyframe,
  type CameraPath,
  type Command,
  type Light,
  type Scene,
  type SceneObject,
} from '../scene/schema.ts'
import type { CommandAction, CommandPayloadMap } from './types.ts'

function findObject(scene: Scene, objectId: string): SceneObject | undefined {
  return scene.objects.find((o) => o.id === objectId)
}

function updateObject(
  scene: Scene,
  objectId: string,
  update: (obj: SceneObject) => SceneObject,
): Scene {
  return {
    ...scene,
    objects: scene.objects.map((o) => (o.id === objectId ? update(o) : o)),
  }
}

let idCounter = 0
export function genId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`
}

function applyAction(scene: Scene, action: CommandAction, payload: unknown): Scene {
  switch (action) {
    case 'add_object': {
      const p = payload as CommandPayloadMap['add_object']
      const base = defaultTransform()
      const obj: SceneObject = {
        id: p.id ?? genId('obj'),
        name: p.name,
        type: p.type,
        assetRef: p.assetRef,
        transform: {
          position: p.position ?? base.position,
          rotation: p.rotation ?? base.rotation,
          scale: p.scale ?? base.scale,
        },
        material: defaultMaterial(p.material),
        keyframes: [],
        inferredRole: 'unknown',
        parent: p.parent,
      }
      return { ...scene, objects: [...scene.objects, obj] }
    }

    case 'remove_object': {
      const p = payload as CommandPayloadMap['remove_object']
      return {
        ...scene,
        objects: scene.objects.filter((o) => o.id !== p.objectId),
        locks: scene.locks.filter((l) => l.objectId !== p.objectId),
      }
    }

    case 'move_object': {
      const p = payload as CommandPayloadMap['move_object']
      return updateObject(scene, p.objectId, (o) => ({
        ...o,
        transform: { ...o.transform, position: p.position },
      }))
    }

    case 'rotate_object': {
      const p = payload as CommandPayloadMap['rotate_object']
      return updateObject(scene, p.objectId, (o) => ({
        ...o,
        transform: { ...o.transform, rotation: p.rotation },
      }))
    }

    case 'scale_object': {
      const p = payload as CommandPayloadMap['scale_object']
      return updateObject(scene, p.objectId, (o) => ({
        ...o,
        transform: { ...o.transform, scale: p.scale },
      }))
    }

    case 'set_property': {
      const p = payload as CommandPayloadMap['set_property']
      return updateObject(scene, p.objectId, (o) => {
        if (p.property === 'name') {
          return { ...o, name: String(p.value) }
        }
        return { ...o, material: { ...o.material, [p.property]: p.value } }
      })
    }

    case 'set_keyframe': {
      const p = payload as CommandPayloadMap['set_keyframe']
      return updateObject(scene, p.objectId, (o) => {
        const without = o.keyframes.filter((k) => k.frame !== p.frame)
        const kf = {
          frame: p.frame,
          properties: p.properties,
          interpolation: p.interpolation ?? ('linear' as const),
        }
        return { ...o, keyframes: [...without, kf].sort((a, b) => a.frame - b.frame) }
      })
    }

    case 'delete_keyframe': {
      const p = payload as CommandPayloadMap['delete_keyframe']
      return updateObject(scene, p.objectId, (o) => ({
        ...o,
        keyframes: o.keyframes.filter((k) => k.frame !== p.frame),
      }))
    }

    case 'move_camera': {
      const p = payload as CommandPayloadMap['move_camera']
      const cam: Camera = {
        ...scene.camera,
        position: p.position ?? scene.camera.position,
        target: p.target ?? scene.camera.target,
        lens: p.lens ?? scene.camera.lens,
      }
      return { ...scene, camera: cam }
    }

    case 'set_camera_keyframe': {
      const p = payload as CommandPayloadMap['set_camera_keyframe']
      const kf: CameraKeyframe = {
        frame: p.frame,
        position: p.position,
        target: p.target,
        lens: p.lens,
        interpolation: p.interpolation ?? 'linear',
      }
      const existing = scene.camera.keyframes.filter((k) => k.frame !== p.frame)
      const keyframes = [...existing, kf].sort((a, b) => a.frame - b.frame)
      return { ...scene, camera: { ...scene.camera, keyframes } }
    }

    case 'delete_camera_keyframe': {
      const p = payload as CommandPayloadMap['delete_camera_keyframe']
      return {
        ...scene,
        camera: { ...scene.camera, keyframes: scene.camera.keyframes.filter((k) => k.frame !== p.frame) },
      }
    }

    case 'set_camera_path': {
      const p = payload as CommandPayloadMap['set_camera_path']
      const path: CameraPath = { ...p, id: p.id ?? genId('path') }
      const without = scene.cameraPaths.filter((cp) => cp.id !== path.id)
      return { ...scene, cameraPaths: [...without, path] }
    }

    case 'clear_camera_path': {
      const p = payload as CommandPayloadMap['clear_camera_path']
      return { ...scene, cameraPaths: scene.cameraPaths.filter((cp) => cp.id !== p.pathId) }
    }

    case 'add_light': {
      const p = payload as CommandPayloadMap['add_light']
      const light: Light = {
        id: p.id ?? genId('light'),
        name: p.name,
        type: p.type,
        color: p.color ?? '#ffffff',
        intensity: p.intensity ?? 1,
        position: p.position ?? { x: 0, y: 5, z: 0 },
        target: p.target,
        castShadow: p.castShadow ?? false,
      }
      return { ...scene, lights: [...scene.lights, light] }
    }

    case 'remove_light': {
      const p = payload as CommandPayloadMap['remove_light']
      return { ...scene, lights: scene.lights.filter((l) => l.id !== p.lightId) }
    }

    case 'set_lighting': {
      const p = payload as CommandPayloadMap['set_lighting']
      return {
        ...scene,
        lights: scene.lights.map((l) =>
          l.id === p.lightId
            ? {
                ...l,
                color: p.color ?? l.color,
                intensity: p.intensity ?? l.intensity,
                position: p.position ?? l.position,
                target: p.target ?? l.target,
                castShadow: p.castShadow ?? l.castShadow,
              }
            : l,
        ),
      }
    }

    case 'set_backdrop': {
      // Backdrop isn't modeled as its own schema field yet (v1 keeps the
      // viewport background simple); stash it on scene meta for later use.
      return scene
    }

    case 'add_animation_preset': {
      // v1: no preset library yet. No-op placeholder kept in the
      // vocabulary so Claude's command surface is stable; future phases
      // expand a preset into a sequence of set_keyframe commands upstream
      // of the interpreter instead of handling it here.
      return scene
    }

    case 'set_scene_settings': {
      const p = payload as CommandPayloadMap['set_scene_settings']
      return {
        ...scene,
        settings: {
          ...scene.settings,
          fps: p.fps ?? scene.settings.fps,
          totalFrames: p.totalFrames ?? scene.settings.totalFrames,
          resolution: p.resolution ?? scene.settings.resolution,
          bounds: p.bounds ?? scene.settings.bounds,
        },
      }
    }

    case 'set_audio': {
      const p = payload as CommandPayloadMap['set_audio']
      const existing = p.id ? scene.audio.find((a) => a.id === p.id) : undefined
      const track = {
        id: existing?.id ?? p.id ?? genId('audio'),
        name: p.name,
        assetRef: p.assetRef ?? existing?.assetRef,
        src: p.src,
        startFrame: p.startFrame ?? existing?.startFrame ?? 0,
        durationFrames: p.durationFrames,
        volume: p.volume ?? existing?.volume ?? 1,
        muted: p.muted ?? existing?.muted ?? false,
      }
      const without = scene.audio.filter((a) => a.id !== track.id)
      return { ...scene, audio: [...without, track] }
    }

    case 'remove_audio': {
      const p = payload as CommandPayloadMap['remove_audio']
      return { ...scene, audio: scene.audio.filter((a) => a.id !== p.audioId) }
    }

    case 'set_animation': {
      const p = payload as CommandPayloadMap['set_animation']
      return updateObject(scene, p.objectId, (o) => ({
        ...o,
        animation: {
          clipAssetRef: p.clipAssetRef,
          clipName: p.clipName,
          startFrame: p.startFrame ?? o.animation?.startFrame ?? 0,
          speed: p.speed ?? o.animation?.speed ?? 1,
          loop: p.loop ?? o.animation?.loop ?? true,
        },
      }))
    }

    case 'clear_animation': {
      const p = payload as CommandPayloadMap['clear_animation']
      return updateObject(scene, p.objectId, (o) => {
        const { animation: _animation, ...rest } = o
        return rest as SceneObject
      })
    }

    case 'set_bone_pose': {
      const p = payload as CommandPayloadMap['set_bone_pose']
      return updateObject(scene, p.objectId, (o) => {
        const existing = o.poseOverrides ?? []
        let next = existing
        for (const pose of p.poses) {
          const without = next.filter((e) => e.frame !== pose.frame)
          next = [...without, pose].sort((a, b) => a.frame - b.frame)
        }
        return { ...o, poseOverrides: next }
      })
    }

    case 'clear_bone_pose': {
      const p = payload as CommandPayloadMap['clear_bone_pose']
      return updateObject(scene, p.objectId, (o) => ({
        ...o,
        poseOverrides: p.frames ? (o.poseOverrides ?? []).filter((e) => !p.frames!.includes(e.frame)) : [],
      }))
    }

    case 'bake_animation_clip': {
      // The actual THREE.AnimationClip is sampled and written onto the
      // asset's `animations` array as a side effect in scene/store.ts, since
      // it depends on THREE/the asset registry, not scene JSON — this
      // command doesn't change the SceneObject itself (set_animation is a
      // separate, already-existing command for actually playing a clip).
      return scene
    }

    case 'paint_region': {
      // The actual canvas pixels are painted as a side effect in
      // scene/store.ts (before this runs, payload.mapAssetId is already
      // resolved) — this case only wires the resulting texture asset onto
      // the object's material, same as set_property's 'map' case.
      const p = payload as CommandPayloadMap['paint_region']
      return updateObject(scene, p.objectId, (o) => ({
        ...o,
        material: { ...o.material, map: p.mapAssetId },
      }))
    }

    case 'generate_procedural_asset': {
      // The asset itself (THREE.Object3D + registry entry) is built as a
      // side effect in scene/store.ts before this runs — by the time the
      // interpreter sees this command, payload.assetId/seed are already
      // resolved to concrete values. This case only creates the SceneObject
      // that places it, exactly like add_object's type:'asset' case.
      const p = payload as CommandPayloadMap['generate_procedural_asset']
      const base = defaultTransform()
      const obj: SceneObject = {
        id: p.objectId ?? genId('obj'),
        name: p.objectName,
        type: 'asset',
        assetRef: p.assetId,
        transform: {
          position: p.position ?? base.position,
          rotation: p.rotation ?? base.rotation,
          scale: p.scale ?? base.scale,
        },
        material: defaultMaterial(),
        keyframes: [],
        inferredRole: 'unknown',
        parent: p.parent,
      }
      return { ...scene, objects: [...scene.objects, obj] }
    }

    case 'release_lock': {
      const p = payload as CommandPayloadMap['release_lock']
      return {
        ...scene,
        locks: scene.locks.filter(
          (l) => !(l.objectId === p.objectId && l.property === p.property),
        ),
      }
    }

    default:
      return scene
  }
}

/**
 * Apply a single command to a scene, returning a new scene with the command
 * appended to the log. Does not validate or manage locks — callers (the
 * store) are responsible for running the validator and lock logic first.
 */
export function applyCommand(scene: Scene, command: Command): Scene {
  const next = applyAction(scene, command.action as CommandAction, command.payload)
  return {
    ...next,
    meta: { ...next.meta, updatedAt: command.timestamp },
    commandLog: [...next.commandLog, command],
  }
}

export { findObject }
