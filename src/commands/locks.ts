/**
 * Property-level locks. Whenever the user directly edits a property
 * (dragging the gizmo, editing a field, setting a keyframe), a lock is
 * created on that object+property. While a lock exists, Claude may not
 * silently overwrite it — the validator's user-lock check blocks the
 * command. Locks are released either by an explicit `release_lock`
 * command, or by the user editing the property again (which simply
 * refreshes the lock's timestamp).
 *
 * Locks never block the user themselves — only commands whose
 * `source === 'claude'`.
 */
import type { Command, CommandSource, Lock, LockableProperty, Scene } from '../scene/schema.ts'
import type { CommandAction, CommandPayloadMap } from './types.ts'

export function isLockedForClaude(
  scene: Scene,
  source: CommandSource,
  objectId: string,
  property: LockableProperty,
): boolean {
  if (source !== 'claude') return false
  return scene.locks.some((l) => l.objectId === objectId && l.property === property)
}

function upsertLock(locks: Lock[], objectId: string, property: LockableProperty, at: number): Lock[] {
  const without = locks.filter((l) => !(l.objectId === objectId && l.property === property))
  return [...without, { objectId, property, by: 'user', at }]
}

/**
 * Given a just-applied command, returns the lock mutations it implies.
 * - A `user` command that edits a property creates/refreshes a lock on it.
 * - A `release_lock` command (from either source, though it only makes
 *   sense from the user or an approved Claude override) removes a lock.
 * - Any other command (including Claude edits) leaves locks untouched.
 */
export function locksAfterCommand(scene: Scene, command: Command): Lock[] {
  const { action, payload, source, timestamp } = command

  if (action === 'release_lock') {
    const p = payload as unknown as CommandPayloadMap['release_lock']
    return scene.locks.filter((l) => !(l.objectId === p.objectId && l.property === p.property))
  }

  if (source !== 'user') return scene.locks

  switch (action as CommandAction) {
    case 'move_object': {
      const p = payload as unknown as CommandPayloadMap['move_object']
      return upsertLock(scene.locks, p.objectId, 'position', timestamp)
    }
    case 'rotate_object': {
      const p = payload as unknown as CommandPayloadMap['rotate_object']
      return upsertLock(scene.locks, p.objectId, 'rotation', timestamp)
    }
    case 'scale_object': {
      const p = payload as unknown as CommandPayloadMap['scale_object']
      return upsertLock(scene.locks, p.objectId, 'scale', timestamp)
    }
    case 'set_property': {
      const p = payload as unknown as CommandPayloadMap['set_property']
      return upsertLock(scene.locks, p.objectId, 'material', timestamp)
    }
    case 'set_keyframe': {
      const p = payload as unknown as CommandPayloadMap['set_keyframe']
      return upsertLock(scene.locks, p.objectId, `keyframe:${p.frame}`, timestamp)
    }
    case 'set_animation': {
      const p = payload as unknown as CommandPayloadMap['set_animation']
      return upsertLock(scene.locks, p.objectId, 'animation', timestamp)
    }
    default:
      return scene.locks
  }
}

/** Store pipeline hook: applies locksAfterCommand to the post-interpret scene. */
export function applyLocks(scene: Scene, command: Command): Scene {
  return { ...scene, locks: locksAfterCommand(scene, command) }
}
