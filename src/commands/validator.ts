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
import type { Command, Scene, SceneObject, Vector3 } from '../scene/schema.ts'
import { isLockedForClaude } from './locks.ts'
import type { CommandPayloadMap } from './types.ts'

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
      if (p.material?.opacity !== undefined && (p.material.opacity < 0 || p.material.opacity > 1)) {
        errors.push(
          err(
            'range',
            `Opacity ${p.material.opacity} is outside the valid range [0, 1].`,
            'Use an opacity value between 0 and 1.',
            p.material.opacity,
          ),
        )
      }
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
      if (p.property === 'opacity') {
        const value = Number(p.value)
        if (Number.isNaN(value) || value < 0 || value > 1) {
          errors.push(
            err(
              'range',
              `Opacity ${p.value} is outside the valid range [0, 1].`,
              'Use an opacity value between 0 and 1.',
              p.value,
            ),
          )
        }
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

    case 'set_camera_keyframe':
    case 'move_camera': {
      const p = payload as unknown as CommandPayloadMap['move_camera']
      if (p.position) errors.push(...checkBounds(scene, p.position, 'Camera'))
      return errors
    }

    case 'add_light': {
      const p = payload as unknown as CommandPayloadMap['add_light']
      if (p.intensity !== undefined && p.intensity < 0) {
        errors.push(
          err('range', `Light intensity ${p.intensity} must be >= 0.`, 'Use a non-negative intensity.', p.intensity),
        )
      }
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

    default:
      return errors
  }
}
