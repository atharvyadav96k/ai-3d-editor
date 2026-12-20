/**
 * Validates a command against the current scene *before* it is applied.
 * Six checks, per PLAN.md section 3:
 *   1. reference   — referenced object/light ids exist
 *   2. range       — frame within [0, totalFrames], opacity within [0,1]
 *   3. collision   — resulting object AABB doesn't overlap another object's
 *   4. bounds      — resulting position stays within scene.settings.bounds
 *   5. physics     — scale components stay > 0
 *   6. user-lock   — a Claude command may not touch a property the user has
 *                    locked (user commands may always re-edit their own
 *                    locks; see commands/locks.ts for lock creation)
 *
 * Returns a list of structured errors. An empty list means the command may
 * proceed. Errors carry enough detail (type, message, suggestion, current
 * values) for the AI retry loop to self-correct.
 */
import { getSkeletonBoneNames, useAssetStore } from '../assets/import.ts'
import { getRegionNames } from '../paint/uvAtlas.ts'
import type { Command, Scene, SceneObject, Vector3 } from '../scene/schema.ts'
import { isLockedForClaude } from './locks.ts'
import type { CommandPayloadMap } from './types.ts'

/** Bone names on the skeleton `objectId`'s own (or clip-source) asset carries, if any. */
function boneNamesFor(obj: SceneObject): string[] {
  if (!obj.assetRef) return []
  const record = useAssetStore.getState().assets[obj.assetRef]
  return getSkeletonBoneNames(record?.object3d)
}

export type ValidationErrorType =
  | 'reference'
  | 'range'
  | 'collision'
  | 'bounds'
  | 'physics'
  | 'user-lock'

export interface ValidationError {
  error_type: ValidationErrorType
  message: string
  suggestion: string
  current?: unknown
}

function err(
  error_type: ValidationErrorType,
  message: string,
  suggestion: string,
  current?: unknown,
): ValidationError {
  return { error_type, message, suggestion, current }
}

function findObject(scene: Scene, id: string | undefined): SceneObject | undefined {
  if (!id) return undefined
  return scene.objects.find((o) => o.id === id)
}

/** Approximate half-extents of a primitive, ignoring rotation (v1 simplification). */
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

function aabb(obj: SceneObject): { min: Vector3; max: Vector3 } {
  const h = halfExtents(obj)
  const p = obj.transform.position
  return {
    min: { x: p.x - h.x, y: p.y - h.y, z: p.z - h.z },
    max: { x: p.x + h.x, y: p.y + h.y, z: p.z + h.z },
  }
}

function overlapDepth(
  a: { min: Vector3; max: Vector3 },
  b: { min: Vector3; max: Vector3 },
): { axis: 'x' | 'y' | 'z'; depth: number } | null {
  const ox = Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x)
  const oy = Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y)
  const oz = Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z)
  if (ox <= 0 || oy <= 0 || oz <= 0) return null
  const min = Math.min(ox, oy, oz)
  const axis = min === ox ? 'x' : min === oy ? 'y' : 'z'
  return { axis, depth: min }
}

function checkCollision(scene: Scene, candidate: SceneObject): ValidationError[] {
  const candidateBox = aabb(candidate)
  for (const other of scene.objects) {
    if (other.id === candidate.id) continue
    if (other.inferredRole === 'floor' || candidate.inferredRole === 'floor') continue
    const overlap = overlapDepth(candidateBox, aabb(other))
    if (overlap) {
      return [
        err(
          'collision',
          `"${candidate.name}" would overlap "${other.name}" on the ${overlap.axis}-axis by ${overlap.depth.toFixed(3)}m.`,
          `Move "${candidate.name}" further along the ${overlap.axis} axis, or adjust "${other.name}" instead.`,
          { objectId: candidate.id, collidesWith: other.id, axis: overlap.axis, depth: overlap.depth },
        ),
      ]
    }
  }
  return []
}

function checkBounds(scene: Scene, position: Vector3, label: string): ValidationError[] {
  const b = scene.settings.bounds
  const out =
    Math.abs(position.x) > b.x || Math.abs(position.y) > b.y || Math.abs(position.z) > b.z
  if (!out) return []
  return [
    err(
      'bounds',
      `${label} position (${position.x.toFixed(2)}, ${position.y.toFixed(2)}, ${position.z.toFixed(2)}) is outside the scene bounds (±${b.x}, ±${b.y}, ±${b.z}).`,
      'Choose a position within the scene bounds, or widen scene.settings.bounds with set_scene_settings.',
      position,
    ),
  ]
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

function checkColor(value: unknown, label: string): ValidationError[] {
  if (typeof value !== 'string' || !HEX_COLOR_RE.test(value)) {
    return [
      err(
        'range',
        `${label} color "${String(value)}" is not a valid hex color.`,
        'Use a hex color string like "#ff8800" or "#f80".',
        value,
      ),
    ]
  }
  return []
}

function checkUnitRange(value: number | undefined, label: string): ValidationError[] {
  if (value === undefined) return []
  if (Number.isNaN(value) || value < 0 || value > 1) {
    return [
      err(
        'range',
        `${label} ${value} is outside the valid range [0, 1].`,
        `Use a ${label.toLowerCase()} value between 0 and 1.`,
        value,
      ),
    ]
  }
  return []
}

function checkScalePhysics(scale: Vector3, label: string): ValidationError[] {
  if (scale.x > 0 && scale.y > 0 && scale.z > 0) return []
  return [
    err(
      'physics',
      `${label} scale (${scale.x}, ${scale.y}, ${scale.z}) has a non-positive component.`,
      'All scale components must be greater than 0.',
      scale,
    ),
  ]
}

export function validateCommand(scene: Scene, command: Command): ValidationError[] {
  const { action, payload, source } = command
  const errors: ValidationError[] = []

  switch (action) {
    case 'move_object': {
      const p = payload as unknown as CommandPayloadMap['move_object']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      if (isLockedForClaude(scene, source, p.objectId, 'position')) {
        errors.push(
          err(
            'user-lock',
            `Property "position" of "${obj.name}" is locked by the user.`,
            'Ask the user to confirm an override, or send release_lock first.',
            { objectId: p.objectId, property: 'position' },
          ),
        )
      }
      errors.push(...checkBounds(scene, p.position, `"${obj.name}"`))
      const candidate: SceneObject = { ...obj, transform: { ...obj.transform, position: p.position } }
      errors.push(...checkCollision(scene, candidate))
      return errors
    }

    case 'rotate_object': {
      const p = payload as unknown as CommandPayloadMap['rotate_object']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      if (isLockedForClaude(scene, source, p.objectId, 'rotation')) {
        errors.push(
          err(
            'user-lock',
            `Property "rotation" of "${obj.name}" is locked by the user.`,
            'Ask the user to confirm an override, or send release_lock first.',
            { objectId: p.objectId, property: 'rotation' },
          ),
        )
      }
      return errors
    }

    case 'scale_object': {
      const p = payload as unknown as CommandPayloadMap['scale_object']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      if (isLockedForClaude(scene, source, p.objectId, 'scale')) {
        errors.push(
          err(
            'user-lock',
            `Property "scale" of "${obj.name}" is locked by the user.`,
            'Ask the user to confirm an override, or send release_lock first.',
            { objectId: p.objectId, property: 'scale' },
          ),
        )
      }
      errors.push(...checkScalePhysics(p.scale, `"${obj.name}"`))
      const candidate: SceneObject = { ...obj, transform: { ...obj.transform, scale: p.scale } }
      errors.push(...checkCollision(scene, candidate))
      return errors
    }

    case 'add_object': {
      const p = payload as unknown as CommandPayloadMap['add_object']
      if (p.scale) errors.push(...checkScalePhysics(p.scale, `"${p.name}"`))
      if (p.position) errors.push(...checkBounds(scene, p.position, `"${p.name}"`))
      if (p.type === 'asset' && !p.assetRef) {
        errors.push(
          err(
            'reference',
            `"${p.name}" has type "asset" but no assetRef.`,
            'Provide assetRef pointing at an imported asset library entry.',
          ),
        )
      }
      errors.push(...checkUnitRange(p.material?.opacity, 'Opacity'))
      errors.push(...checkUnitRange(p.material?.metalness, 'Metalness'))
      errors.push(...checkUnitRange(p.material?.roughness, 'Roughness'))
      if (p.material?.color !== undefined) errors.push(...checkColor(p.material.color, `"${p.name}"`))
      if (p.material?.emissive !== undefined) errors.push(...checkColor(p.material.emissive, `"${p.name}" emissive`))
      // A new object can collide with an existing one just as much as a
      // moved/scaled one can — run the same AABB check against a candidate
      // built from the payload (falling back to schema defaults for any
      // transform field the payload omits, matching what the interpreter
      // will actually create).
      if (errors.every((e) => e.error_type !== 'physics')) {
        const candidate: SceneObject = {
          id: p.id ?? '__pending_add__',
          name: p.name,
          type: p.type,
          assetRef: p.assetRef,
          transform: {
            position: p.position ?? { x: 0, y: 0, z: 0 },
            rotation: p.rotation ?? { x: 0, y: 0, z: 0 },
            scale: p.scale ?? { x: 1, y: 1, z: 1 },
          },
          material: {
            color: p.material?.color ?? '#8888ff',
            metalness: p.material?.metalness ?? 0.1,
            roughness: p.material?.roughness ?? 0.7,
            opacity: p.material?.opacity ?? 1,
            emissive: p.material?.emissive ?? '#000000',
            map: p.material?.map,
          },
          keyframes: [],
          inferredRole: 'unknown',
          parent: p.parent,
        }
        errors.push(...checkCollision(scene, candidate))
      }
      return errors
    }

    case 'remove_object': {
      const p = payload as unknown as CommandPayloadMap['remove_object']
      if (!findObject(scene, p.objectId)) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      return errors
    }

    case 'set_property': {
      const p = payload as unknown as CommandPayloadMap['set_property']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      if (isLockedForClaude(scene, source, p.objectId, 'material')) {
        errors.push(
          err(
            'user-lock',
            `Material property "${p.property}" of "${obj.name}" is locked by the user.`,
            'Ask the user to confirm an override, or send release_lock first.',
            { objectId: p.objectId, property: 'material' },
          ),
        )
      }
      if (p.property === 'opacity' || p.property === 'metalness' || p.property === 'roughness') {
        errors.push(...checkUnitRange(Number(p.value), p.property[0].toUpperCase() + p.property.slice(1)))
      }
      if (p.property === 'color' || p.property === 'emissive') {
        errors.push(...checkColor(p.value, `"${obj.name}" ${p.property}`))
      }
      return errors
    }

    case 'set_keyframe': {
      const p = payload as unknown as CommandPayloadMap['set_keyframe']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      if (p.frame < 0 || p.frame > scene.settings.totalFrames) {
        errors.push(
          err(
            'range',
            `Frame ${p.frame} is outside the scene's frame range [0, ${scene.settings.totalFrames}].`,
            `Use a frame between 0 and ${scene.settings.totalFrames}, or extend totalFrames with set_scene_settings.`,
            p.frame,
          ),
        )
      }
      if (
        p.properties.opacity !== undefined &&
        (p.properties.opacity < 0 || p.properties.opacity > 1)
      ) {
        errors.push(
          err(
            'range',
            `Keyframe opacity ${p.properties.opacity} is outside the valid range [0, 1].`,
            'Use an opacity value between 0 and 1.',
            p.properties.opacity,
          ),
        )
      }
      if (isLockedForClaude(scene, source, p.objectId, `keyframe:${p.frame}`)) {
        errors.push(
          err(
            'user-lock',
            `Keyframe at frame ${p.frame} on "${obj.name}" is locked by the user.`,
            'Ask the user to confirm an override, or send release_lock first.',
            { objectId: p.objectId, property: `keyframe:${p.frame}` },
          ),
        )
      }
      return errors
    }

    case 'delete_keyframe': {
      const p = payload as unknown as CommandPayloadMap['delete_keyframe']
      if (!findObject(scene, p.objectId)) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      return errors
    }

    case 'move_camera': {
      const p = payload as unknown as CommandPayloadMap['move_camera']
      if (p.position) errors.push(...checkBounds(scene, p.position, 'Camera'))
      return errors
    }

    case 'set_camera_keyframe': {
      const p = payload as unknown as CommandPayloadMap['set_camera_keyframe']
      if (p.frame < 0 || p.frame > scene.settings.totalFrames) {
        errors.push(
          err(
            'range',
            `Frame ${p.frame} is outside the scene's frame range [0, ${scene.settings.totalFrames}].`,
            `Use a frame between 0 and ${scene.settings.totalFrames}, or extend totalFrames with set_scene_settings.`,
            p.frame,
          ),
        )
      }
      if (p.position) errors.push(...checkBounds(scene, p.position, 'Camera'))
      return errors
    }

    case 'delete_camera_keyframe': {
      const p = payload as unknown as CommandPayloadMap['delete_camera_keyframe']
      if (!scene.camera.keyframes.some((k) => k.frame === p.frame)) {
        return [
          err(
            'reference',
            `Camera has no keyframe at frame ${p.frame}.`,
            'Check the camera\'s existing keyframe frames against the scene state.',
          ),
        ]
      }
      return errors
    }

    case 'add_light': {
      const p = payload as unknown as CommandPayloadMap['add_light']
      if (p.intensity !== undefined && p.intensity < 0) {
        errors.push(
          err('range', `Light intensity ${p.intensity} must be >= 0.`, 'Use a non-negative intensity.', p.intensity),
        )
      }
      if (p.color !== undefined) errors.push(...checkColor(p.color, `"${p.name}"`))
      return errors
    }

    case 'remove_light': {
      const p = payload as unknown as CommandPayloadMap['remove_light']
      if (!scene.lights.some((l) => l.id === p.lightId)) {
        return [err('reference', `No light with id "${p.lightId}".`, 'Check the light id against the scene state.')]
      }
      return errors
    }

    case 'set_lighting': {
      const p = payload as unknown as CommandPayloadMap['set_lighting']
      if (!scene.lights.some((l) => l.id === p.lightId)) {
        return [err('reference', `No light with id "${p.lightId}".`, 'Check the light id against the scene state.')]
      }
      if (p.intensity !== undefined && p.intensity < 0) {
        errors.push(
          err('range', `Light intensity ${p.intensity} must be >= 0.`, 'Use a non-negative intensity.', p.intensity),
        )
      }
      if (p.color !== undefined) {
        const light = scene.lights.find((l) => l.id === p.lightId)
        errors.push(...checkColor(p.color, `"${light?.name ?? p.lightId}"`))
      }
      return errors
    }

    case 'set_camera_path': {
      const p = payload as unknown as CommandPayloadMap['set_camera_path']
      const frames = p.frames
      if (!Array.isArray(frames) || frames.length !== 2 || frames.some((f) => typeof f !== 'number')) {
        errors.push(
          err(
            'range',
            `Camera path frames must be a [start, end] pair of numbers.`,
            'Provide frames as e.g. [0, 90].',
            frames,
          ),
        )
      } else {
        const [start, end] = frames
        if (start < 0 || end > scene.settings.totalFrames) {
          errors.push(
            err(
              'range',
              `Camera path frame range [${start}, ${end}] is outside the scene's frame range [0, ${scene.settings.totalFrames}].`,
              `Use frames within [0, ${scene.settings.totalFrames}], or extend totalFrames with set_scene_settings.`,
              frames,
            ),
          )
        }
        if (start >= end) {
          errors.push(
            err(
              'range',
              `Camera path start frame (${start}) must be strictly before its end frame (${end}).`,
              'Use a start frame strictly less than the end frame.',
              frames,
            ),
          )
        }
      }

      const validShapes = ['line', 'circle', 'arc', 'rectangle']
      if (!validShapes.includes(p.shape)) {
        errors.push(
          err(
            'range',
            `Unknown camera path shape "${p.shape}".`,
            `Use one of: ${validShapes.join(', ')}.`,
            p.shape,
          ),
        )
      } else if (p.params) {
        if ((p.shape === 'circle' || p.shape === 'arc') && p.params.radius !== undefined && p.params.radius <= 0) {
          errors.push(
            err(
              'physics',
              `Camera path radius ${p.params.radius} must be > 0.`,
              'Use a positive radius.',
              p.params.radius,
            ),
          )
        }
        if (p.shape === 'rectangle') {
          if (p.params.width !== undefined && p.params.width <= 0) {
            errors.push(
              err('physics', `Camera path width ${p.params.width} must be > 0.`, 'Use a positive width.', p.params.width),
            )
          }
          if (p.params.depth !== undefined && p.params.depth <= 0) {
            errors.push(
              err('physics', `Camera path depth ${p.params.depth} must be > 0.`, 'Use a positive depth.', p.params.depth),
            )
          }
        }
      }

      const validOrientations = ['path-aligned', 'look-at', 'fixed', 'free']
      if (!validOrientations.includes(p.orientationMode)) {
        errors.push(
          err(
            'range',
            `Unknown orientation mode "${p.orientationMode}".`,
            `Use one of: ${validOrientations.join(', ')}.`,
            p.orientationMode,
          ),
        )
      }

      if (typeof p.lookAt === 'string' && !findObject(scene, p.lookAt)) {
        errors.push(
          err(
            'reference',
            `No object with id "${p.lookAt}" to look at.`,
            'Check the object id against the scene state, or pass a {x,y,z} literal instead.',
          ),
        )
      }

      return errors
    }

    case 'clear_camera_path': {
      const p = payload as unknown as CommandPayloadMap['clear_camera_path']
      if (!scene.cameraPaths.some((cp) => cp.id === p.pathId)) {
        return [err('reference', `No camera path with id "${p.pathId}".`, 'Check the camera path id against the scene state.')]
      }
      return errors
    }

    case 'set_scene_settings': {
      const p = payload as unknown as CommandPayloadMap['set_scene_settings']
      if (p.totalFrames !== undefined && p.totalFrames <= 0) {
        errors.push(
          err('range', `totalFrames ${p.totalFrames} must be > 0.`, 'Use a positive frame count.', p.totalFrames),
        )
      }
      if (p.fps !== undefined && p.fps <= 0) {
        errors.push(err('range', `fps ${p.fps} must be > 0.`, 'Use a positive frame rate.', p.fps))
      }
      return errors
    }

    case 'release_lock': {
      const p = payload as unknown as CommandPayloadMap['release_lock']
      if (!findObject(scene, p.objectId)) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      return errors
    }

    case 'set_animation': {
      const p = payload as unknown as CommandPayloadMap['set_animation']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      if (!p.clipName) {
        errors.push(
          err('reference', 'set_animation is missing "clipName".', 'Name the animation clip to play — see the imported assets list for available clip names.'),
        )
      }
      if (isLockedForClaude(scene, source, p.objectId, 'animation')) {
        errors.push(
          err(
            'user-lock',
            `Animation on "${obj.name}" is locked by the user.`,
            'Ask the user to confirm an override, or send release_lock first.',
            { objectId: p.objectId, property: 'animation' },
          ),
        )
      }
      if (p.startFrame !== undefined && (p.startFrame < 0 || p.startFrame > scene.settings.totalFrames)) {
        errors.push(
          err(
            'range',
            `Animation start frame ${p.startFrame} is outside the scene's frame range [0, ${scene.settings.totalFrames}].`,
            `Use a frame between 0 and ${scene.settings.totalFrames}.`,
            p.startFrame,
          ),
        )
      }
      if (p.speed !== undefined && p.speed <= 0) {
        errors.push(err('range', `Animation speed ${p.speed} must be > 0.`, 'Use a positive speed multiplier (1 = normal).', p.speed))
      }
      return errors
    }

    case 'clear_animation': {
      const p = payload as unknown as CommandPayloadMap['clear_animation']
      if (!findObject(scene, p.objectId)) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      return errors
    }

    case 'set_audio': {
      const p = payload as unknown as CommandPayloadMap['set_audio']
      if (p.id && !scene.audio.some((a) => a.id === p.id)) {
        errors.push(
          err(
            'reference',
            `No audio track with id "${p.id}" to update.`,
            'Omit "id" to add a new track, or check the id against scene.audio.',
          ),
        )
      }
      if (!p.src) {
        errors.push(err('reference', 'Audio track is missing "src".', 'Provide a decoded audio data/object URL as "src".'))
      }
      if (p.startFrame !== undefined && (p.startFrame < 0 || p.startFrame > scene.settings.totalFrames)) {
        errors.push(
          err(
            'range',
            `Audio start frame ${p.startFrame} is outside the scene's frame range [0, ${scene.settings.totalFrames}].`,
            `Use a frame between 0 and ${scene.settings.totalFrames}.`,
            p.startFrame,
          ),
        )
      }
      if (p.durationFrames !== undefined && p.durationFrames <= 0) {
        errors.push(
          err('range', `Audio durationFrames ${p.durationFrames} must be > 0.`, 'Use a positive frame count.', p.durationFrames),
        )
      }
      if (p.volume !== undefined && (p.volume < 0 || p.volume > 1)) {
        errors.push(
          err('range', `Audio volume ${p.volume} is outside the valid range [0, 1].`, 'Use a volume between 0 and 1.', p.volume),
        )
      }
      return errors
    }

    case 'remove_audio': {
      const p = payload as unknown as CommandPayloadMap['remove_audio']
      if (!scene.audio.some((a) => a.id === p.audioId)) {
        return [err('reference', `No audio track with id "${p.audioId}".`, 'Check the audio track id against the scene state.')]
      }
      return errors
    }

    case 'set_bone_pose': {
      const p = payload as unknown as CommandPayloadMap['set_bone_pose']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      const boneNames = boneNamesFor(obj)
      if (boneNames.length === 0) {
        return [
          err(
            'reference',
            `"${obj.name}" has no skeleton to pose.`,
            'Only a rigged (skinned) asset can be posed — check the environment scan asset library for boneNames.',
          ),
        ]
      }
      for (const pose of p.poses) {
        if (pose.frame < 0 || pose.frame > scene.settings.totalFrames) {
          errors.push(
            err(
              'range',
              `Pose frame ${pose.frame} is outside the scene's frame range [0, ${scene.settings.totalFrames}].`,
              `Use a frame between 0 and ${scene.settings.totalFrames}.`,
              pose.frame,
            ),
          )
        }
        for (const boneName of Object.keys(pose.bones)) {
          if (!boneNames.includes(boneName)) {
            errors.push(
              err(
                'reference',
                `"${obj.name}" has no bone named "${boneName}".`,
                `Use one of: ${boneNames.join(', ')}.`,
                boneName,
              ),
            )
          }
        }
      }
      return errors
    }

    case 'clear_bone_pose': {
      const p = payload as unknown as CommandPayloadMap['clear_bone_pose']
      if (!findObject(scene, p.objectId)) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      return errors
    }

    case 'bake_animation_clip': {
      const p = payload as unknown as CommandPayloadMap['bake_animation_clip']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      if (boneNamesFor(obj).length === 0) {
        return [
          err(
            'reference',
            `"${obj.name}" has no skeleton to bake a clip from.`,
            'Only a rigged (skinned) asset can be baked — check the environment scan asset library for boneNames.',
          ),
        ]
      }
      if (!p.clipName) {
        errors.push(err('reference', 'bake_animation_clip is missing "clipName".', 'Name the clip to create/overwrite.'))
      }
      if (p.startFrame < 0 || p.endFrame > scene.settings.totalFrames) {
        errors.push(
          err(
            'range',
            `Bake frame range [${p.startFrame}, ${p.endFrame}] is outside the scene's frame range [0, ${scene.settings.totalFrames}].`,
            `Use frames within [0, ${scene.settings.totalFrames}].`,
            [p.startFrame, p.endFrame],
          ),
        )
      }
      if (p.startFrame >= p.endFrame) {
        errors.push(
          err(
            'range',
            `Bake start frame (${p.startFrame}) must be strictly before its end frame (${p.endFrame}).`,
            'Use a start frame strictly less than the end frame.',
            [p.startFrame, p.endFrame],
          ),
        )
      }
      if (p.frameStep !== undefined && p.frameStep <= 0) {
        errors.push(err('range', `frameStep ${p.frameStep} must be > 0.`, 'Use a positive frame step (1 = every frame).', p.frameStep))
      }
      return errors
    }

    case 'paint_region': {
      const p = payload as unknown as CommandPayloadMap['paint_region']
      const obj = findObject(scene, p.objectId)
      if (!obj) {
        return [err('reference', `No object with id "${p.objectId}".`, 'Check the object id against the scene state.')]
      }
      const validRegions = getRegionNames(obj.type)
      if (!validRegions.includes(p.region)) {
        errors.push(
          err(
            'reference',
            `"${obj.name}" (type: ${obj.type}) has no paint region named "${p.region}".`,
            `Use one of: ${validRegions.join(', ')} — see this object's paintRegions in the environment scan.`,
            p.region,
          ),
        )
      }
      errors.push(...checkColor(p.color, `"${obj.name}" paint`))
      if (isLockedForClaude(scene, source, p.objectId, 'material')) {
        errors.push(
          err(
            'user-lock',
            `Material (including paint) of "${obj.name}" is locked by the user.`,
            'Ask the user to confirm an override, or send release_lock first.',
            { objectId: p.objectId, property: 'material' },
          ),
        )
      }
      return errors
    }

    case 'generate_procedural_asset': {
      const p = payload as unknown as CommandPayloadMap['generate_procedural_asset']
      const validGenerators = ['rock', 'tree', 'water']
      if (!validGenerators.includes(p.generator)) {
        errors.push(
          err(
            'range',
            `Unknown procedural generator "${p.generator}".`,
            `Use one of: ${validGenerators.join(', ')}.`,
            p.generator,
          ),
        )
      }
      if (p.params) {
        for (const [key, value] of Object.entries(p.params)) {
          if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) {
            errors.push(
              err(
                'physics',
                `Procedural param "${key}" (${value}) must be a positive number.`,
                `Use a positive number for "${key}", or omit it to use the default.`,
                value,
              ),
            )
          }
        }
      }
      if (p.scale) errors.push(...checkScalePhysics(p.scale, `"${p.objectName}"`))
      if (p.position) errors.push(...checkBounds(scene, p.position, `"${p.objectName}"`))
      // No "assetRef must already exist" check here — unlike add_object,
      // this command creates the asset itself; the collision check below
      // still runs against the resulting placement like any other new object.
      if (errors.every((e) => e.error_type !== 'physics')) {
        const candidate: SceneObject = {
          id: p.objectId ?? '__pending_add__',
          name: p.objectName,
          type: 'asset',
          assetRef: p.assetId,
          transform: {
            position: p.position ?? { x: 0, y: 0, z: 0 },
            rotation: p.rotation ?? { x: 0, y: 0, z: 0 },
            scale: p.scale ?? { x: 1, y: 1, z: 1 },
          },
          material: {
            color: '#8888ff',
            metalness: 0.1,
            roughness: 0.7,
            opacity: 1,
            emissive: '#000000',
          },
          keyframes: [],
          inferredRole: 'unknown',
          parent: p.parent,
        }
        errors.push(...checkCollision(scene, candidate))
      }
      return errors
    }

    default:
      return errors
  }
}
