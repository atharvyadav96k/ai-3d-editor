/**
 * Command vocabulary. Every mutation to the scene — whether triggered by a
 * user drag or by Claude — is expressed as one of these actions and goes
 * through the same interpreter + validator + lock pipeline.
 */
import type {
  BonePose,
  CameraPath,
  InterpolationMode,
  KeyframeProperties,
  Light,
  LightType,
  LockableProperty,
  Material,
  PrimitiveType,
  Vector3,
} from '../scene/schema.ts'

export interface AddObjectPayload {
  id?: string
  name: string
  type: PrimitiveType
  assetRef?: string
  position?: Vector3
  rotation?: Vector3
  scale?: Vector3
  material?: Partial<Material>
  parent?: string
}

export interface RemoveObjectPayload {
  objectId: string
}

export interface MoveObjectPayload {
  objectId: string
  position: Vector3
}

export interface RotateObjectPayload {
  objectId: string
  rotation: Vector3
}

export interface ScaleObjectPayload {
  objectId: string
  scale: Vector3
}

export interface SetPropertyPayload {
  objectId: string
  property: 'color' | 'metalness' | 'roughness' | 'opacity' | 'emissive' | 'map' | 'name'
  value: string | number
}

export interface SetKeyframePayload {
  objectId: string
  frame: number
  properties: KeyframeProperties
  interpolation?: InterpolationMode
}

export interface DeleteKeyframePayload {
  objectId: string
  frame: number
}

export interface MoveCameraPayload {
  position?: Vector3
  target?: Vector3
  lens?: number
}

export interface SetCameraKeyframePayload {
  frame: number
  position?: Vector3
  target?: Vector3
  lens?: number
  interpolation?: InterpolationMode
}

export interface DeleteCameraKeyframePayload {
  frame: number
}

export type SetCameraPathPayload = Omit<CameraPath, 'id'> & { id?: string }

export interface ClearCameraPathPayload {
  pathId: string
}

export interface AddLightPayload {
  id?: string
  name: string
  type: LightType
  color?: string
  intensity?: number
  position?: Vector3
  target?: Vector3
  castShadow?: boolean
}

export interface RemoveLightPayload {
  lightId: string
}

export interface SetLightingPayload {
  lightId: string
  color?: string
  intensity?: number
  position?: Vector3
  target?: Vector3
  castShadow?: boolean
}

export interface SetBackdropPayload {
  color?: string
  environment?: string
}

export interface AddAnimationPresetPayload {
  objectId: string
  preset: string
  startFrame: number
  endFrame: number
  params?: Record<string, unknown>
}

export interface SetSceneSettingsPayload {
  fps?: number
  totalFrames?: number
  resolution?: { width: number; height: number }
  bounds?: Vector3
}

export interface ReleaseLockPayload {
  objectId: string
  property: LockableProperty
}

export interface SetAudioPayload {
  /** Omit to add a new track; pass an existing track's id to update it in place. */
  id?: string
  name: string
  /** Data URL (or session object URL) for the decoded audio file. */
  src: string
  startFrame?: number
  durationFrames: number
  volume?: number
  muted?: boolean
  assetRef?: string
}

export interface RemoveAudioPayload {
  audioId: string
}

export interface SetAnimationPayload {
  objectId: string
  /** Asset id the clip comes from. Omit to use the object's own assetRef. */
  clipAssetRef?: string
  clipName: string
  startFrame?: number
  speed?: number
  loop?: boolean
}

export interface ClearAnimationPayload {
  objectId: string
}

export interface SetBonePosePayload {
  objectId: string
  /** Multiple frames in one call — lets Claude stage an entire pose sequence (e.g. a walk cycle) in one command instead of one round trip per frame. */
  poses: BonePose[]
}

export interface ClearBonePosePayload {
  objectId: string
  /** Omit to clear every staged pose on this object. */
  frames?: number[]
}

export interface BakeAnimationClipPayload {
  objectId: string
  clipName: string
  startFrame: number
  endFrame: number
  /** Default 1 — sample every frame; raise to sample more sparsely. */
  frameStep?: number
}

export interface PaintRegionPayload {
  objectId: string
  /** Must be one of the names the environment scan lists for this object's type (src/paint/uvAtlas.ts's PAINT_REGIONS) — never invented. */
  region: string
  color: string
  /** 'fill' (default): solid flat color. 'speckle': scattered seeded dabs within the region (e.g. moss patches). */
  mode?: 'fill' | 'speckle'
  /** Only used for mode:'speckle' — omit to let the store assign one, resolved to a concrete value so the result is reproducible. */
  seed?: number
  /** Resolved internally by scene/store.ts before this command reaches the interpreter — never set this. */
  mapAssetId?: string
}

export interface GenerateProceduralAssetPayload {
  /** Omit to auto-generate; set to reuse/overwrite a specific asset library entry. */
  assetId?: string
  assetName: string
  generator: 'rock' | 'tree' | 'water'
  /** Omit to let the store assign one — a concrete seed is always stored, never left undefined, so saved projects regenerate identically. */
  seed?: number
  params?: Record<string, number>
  objectId?: string
  objectName: string
  position?: Vector3
  rotation?: Vector3
  scale?: Vector3
  parent?: string
}

export interface CommandPayloadMap {
  add_object: AddObjectPayload
  remove_object: RemoveObjectPayload
  move_object: MoveObjectPayload
  rotate_object: RotateObjectPayload
  scale_object: ScaleObjectPayload
  set_property: SetPropertyPayload
  set_keyframe: SetKeyframePayload
  delete_keyframe: DeleteKeyframePayload
  move_camera: MoveCameraPayload
  set_camera_keyframe: SetCameraKeyframePayload
  delete_camera_keyframe: DeleteCameraKeyframePayload
  set_camera_path: SetCameraPathPayload
  clear_camera_path: ClearCameraPathPayload
  add_light: AddLightPayload
  remove_light: RemoveLightPayload
  set_lighting: SetLightingPayload
  set_backdrop: SetBackdropPayload
  add_animation_preset: AddAnimationPresetPayload
  set_scene_settings: SetSceneSettingsPayload
  release_lock: ReleaseLockPayload
  set_audio: SetAudioPayload
  remove_audio: RemoveAudioPayload
  set_animation: SetAnimationPayload
  clear_animation: ClearAnimationPayload
  generate_procedural_asset: GenerateProceduralAssetPayload
  paint_region: PaintRegionPayload
  set_bone_pose: SetBonePosePayload
  clear_bone_pose: ClearBonePosePayload
  bake_animation_clip: BakeAnimationClipPayload
}

export type CommandAction = keyof CommandPayloadMap

export const COMMAND_ACTIONS: CommandAction[] = [
  'add_object',
  'remove_object',
  'move_object',
  'rotate_object',
  'scale_object',
  'set_property',
  'set_keyframe',
  'delete_keyframe',
  'move_camera',
  'set_camera_keyframe',
  'delete_camera_keyframe',
  'set_camera_path',
  'clear_camera_path',
  'add_light',
  'remove_light',
  'set_lighting',
  'set_backdrop',
  'add_animation_preset',
  'set_scene_settings',
  'release_lock',
  'set_audio',
  'remove_audio',
  'set_animation',
  'clear_animation',
  'generate_procedural_asset',
  'paint_region',
  'set_bone_pose',
  'clear_bone_pose',
  'bake_animation_clip',
]

/** A typed command the interpreter can apply, before it's stamped with id/timestamp/source. */
export type CommandInput<A extends CommandAction = CommandAction> = {
  action: A
  payload: CommandPayloadMap[A]
}

export type { Light }
