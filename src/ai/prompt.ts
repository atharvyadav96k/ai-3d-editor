/**
 * System prompt + command vocabulary description shared between the backend
 * (`server/ai.ts`, which composes the full prompt sent to the `claude` CLI)
 * and the frontend (future chat/retry-loop phases that want to reference the
 * same vocabulary text without duplicating it).
 *
 * This module is intentionally dependency-free (no React/DOM, no Node APIs)
 * so it can be imported from both `src/` (bundled by Vite, type-checked by
 * tsconfig.app.json) and `server/` (run directly by `tsx`).
 */
import { COMMAND_ACTIONS } from '../commands/types.ts'
import type { ValidationError } from '../commands/validator.ts'

/** Coordinate system + units documentation, mirrors src/scene/schema.ts. */
export const COORDINATE_SYSTEM_DOC = `Coordinate system:
- Units: 1 unit = 1 meter.
- +Y is up, right-handed (three.js convention): +X right, +Y up, +Z toward the viewer.
- Rotation is stored as Euler angles in radians, applied in XYZ order.
- Frames are integers in [0, scene.settings.totalFrames], at scene.settings.fps frames/sec.`

/** Human-readable description of the Scene JSON shape Claude reads/writes. */
export const SCENE_SCHEMA_DOC = `Scene JSON shape:
{
  meta: { id, name, createdAt, updatedAt },
  settings: { fps, totalFrames, resolution: {width,height}, bounds: {x,y,z} }, // bounds = half-extents centered at origin
  objects: [ { id, name, type: 'box'|'sphere'|'cylinder'|'plane'|'asset', assetRef?,
               transform: { position:{x,y,z}, rotation:{x,y,z}, scale:{x,y,z} },
               material: { color, metalness, roughness, opacity, emissive, map? },
               keyframes: [ { frame, properties: {position?,rotation?,scale?,color?,opacity?,metalness?,roughness?,emissive?}, interpolation: 'linear'|'easeIn'|'easeOut'|'easeInOut'|'bezier', handles? } ],
               inferredRole: 'floor'|'wall'|'prop'|'character'|'group'|'unknown',
               parent? } ],
  lights: [ { id, name, type: 'ambient'|'directional'|'point'|'spot', color, intensity, position, target?, castShadow } ],
  camera: { position, target, lens, near, far },
  cameraPaths: [ { id, shape: 'line'|'circle'|'arc'|'rectangle', params, frames:[start,end], lookAt?, orientationMode } ],
  audio: [ { id, name, assetRef, startFrame, durationFrames, volume } ],
  commandLog: [ { id, source: 'user'|'claude', timestamp, action, payload } ],
  locks: [ { objectId, property, by: 'user', at } ]
}`

/** Payload shape for each command, written by hand since TS types erase at runtime. */
export const COMMAND_VOCABULARY_DOC = `Command vocabulary — every scene mutation MUST be one of these actions, with a payload matching the shape shown. Never invent a new action name.

- add_object        { id?, name, type: 'box'|'sphere'|'cylinder'|'plane'|'asset', assetRef?, position?, rotation?, scale?, material?: Partial<Material>, parent? }
- remove_object      { objectId }
- move_object        { objectId, position: {x,y,z} }
- rotate_object      { objectId, rotation: {x,y,z} }
- scale_object       { objectId, scale: {x,y,z} }
- set_property       { objectId, property: 'color'|'metalness'|'roughness'|'opacity'|'emissive'|'map'|'name', value }
- set_keyframe       { objectId, frame, properties: Partial<{position,rotation,scale,color,opacity,metalness,roughness,emissive}>, interpolation? }
- delete_keyframe    { objectId, frame }
- move_camera        { position?, target?, lens? }
- set_camera_keyframe{ frame, position?, target?, lens?, interpolation? }
- set_camera_path    { id?, shape: 'line'|'circle'|'arc'|'rectangle', params, frames:[start,end], lookAt?, orientationMode: 'path-aligned'|'look-at'|'fixed'|'free' }
- clear_camera_path  { pathId }
- add_light          { id?, name, type: 'ambient'|'directional'|'point'|'spot', color?, intensity?, position?, target?, castShadow? }
- remove_light       { lightId }
- set_lighting       { lightId, color?, intensity?, position?, target?, castShadow? }
- set_backdrop       { color?, environment? }
- add_animation_preset{ objectId, preset, startFrame, endFrame, params? }
- set_scene_settings { fps?, totalFrames?, resolution?, bounds? }
- release_lock       { objectId, property }

Valid action names: ${COMMAND_ACTIONS.join(', ')}.`

export const RESPONSE_FORMAT_DOC = `Response format — you MUST respond with ONLY a single JSON object, no markdown fences, no prose outside the JSON, and never raw code:
{
  "commands": [ { "action": "<one of the valid action names>", "payload": { ... } } ],
  "reasoning": "<brief natural-language explanation of what you're doing and the expected visual result>"
}
If a request needs no scene changes, return an empty "commands" array and explain why in "reasoning".
Every command will be run through a validator (reference/range/collision/bounds/physics/user-lock checks) before being applied — if a command is rejected you may be asked to retry with the error details.`

/** Full system prompt sent to the `claude` CLI via --append-system-prompt. */
export function buildSystemPrompt(): string {
  return [
    'You are the AI layer of a 3D scene editor. You control the scene ONLY by emitting structured commands from a fixed vocabulary — never by writing code.',
    COORDINATE_SYSTEM_DOC,
    SCENE_SCHEMA_DOC,
    COMMAND_VOCABULARY_DOC,
    RESPONSE_FORMAT_DOC,
  ].join('\n\n')
}

/** Instruction used for the single JSON-repair retry when the inner response fails to parse. */
export function buildRepairInstruction(badText: string, parseError: string): string {
  return [
    'Your previous response could not be parsed as valid JSON matching the required schema.',
    `Parse error: ${parseError}`,
    'Your previous response was:',
    '---',
    badText,
    '---',
    'Respond again with ONLY a single valid JSON object of the exact shape { "commands": [...], "reasoning": "..." }. No markdown fences, no commentary, no text before or after the JSON.',
  ].join('\n\n')
}

/**
 * Instruction used by the retry loop (src/ai/retryLoop.ts) when one or more
 * commands in a batch failed validation. The whole batch was rolled back
 * (atomic apply), so the scene state Claude sees next is unchanged from
 * before the attempt — Claude should propose a corrected command set for
 * the *original* request, not just patch the failing command in isolation.
 */
export function buildValidationRetryInstruction(
  originalPrompt: string,
  previousReasoning: string,
  errors: ValidationError[],
  attempt: number,
  maxAttempts: number,
): string {
  const errorList = errors
    .map(
      (e, i) =>
        `${i + 1}. [${e.error_type}] ${e.message} Suggestion: ${e.suggestion}${
          e.current !== undefined ? ` (current: ${JSON.stringify(e.current)})` : ''
        }`,
    )
    .join('\n')

  return [
    `Retry ${attempt} of ${maxAttempts}: your previous command batch for this request was rejected by the scene validator and NONE of it was applied (atomic rollback) — the scene is unchanged from before your last attempt.`,
    `Original user request:\n${originalPrompt}`,
    `Your previous reasoning was:\n${previousReasoning || '(none given)'}`,
    `Validation errors:\n${errorList}`,
    'Propose a corrected, complete command batch that fulfills the original request while resolving every error above (e.g. choose a non-colliding position, stay within bounds, respect locks, or ask to release a lock via release_lock). Respond with ONLY the JSON object { "commands": [...], "reasoning": "..." } as instructed in the system prompt.',
  ].join('\n\n')
}
