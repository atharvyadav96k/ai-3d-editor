/**
 * Scene schema — the stable JSON shape Claude (and the UI) read/write.
 *
 * Units: 1 unit = 1 meter. Y is up. Right-handed coordinate system
 * (same convention as three.js): +X right, +Y up, +Z toward the viewer.
 * Rotation is stored as Euler angles in radians, applied in XYZ order.
 */

export interface Vector3 {
  x: number
  y: number
  z: number
}

export const vec3 = (x = 0, y = 0, z = 0): Vector3 => ({ x, y, z })

export interface Transform {
  position: Vector3
  rotation: Vector3
  scale: Vector3
}

export const defaultTransform = (): Transform => ({
  position: vec3(0, 0, 0),
  rotation: vec3(0, 0, 0),
  scale: vec3(1, 1, 1),
})

export interface Material {
  color: string
  metalness: number
  roughness: number
  opacity: number
  emissive: string
  /** Optional texture map reference into the asset library. */
  map?: string
}

export const defaultMaterial = (overrides: Partial<Material> = {}): Material => ({
  color: '#8888ff',
  metalness: 0.1,
  roughness: 0.7,
  opacity: 1,
  emissive: '#000000',
  ...overrides,
})

export type InterpolationMode = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'bezier'

/** Properties a keyframe can override — a sparse subset of transform + material. */
export type KeyframeProperties = Partial<{
  position: Vector3
  rotation: Vector3
  scale: Vector3
  color: string
  opacity: number
  metalness: number
  roughness: number
  emissive: string
}>

export interface BezierHandles {
  in: { dx: number; dy: number }
  out: { dx: number; dy: number }
}

export interface Keyframe {
  frame: number
  properties: KeyframeProperties
  interpolation: InterpolationMode
  handles?: BezierHandles
}

export type PrimitiveType = 'box' | 'sphere' | 'cylinder' | 'plane' | 'asset'

export type InferredRole =
  | 'floor'
  | 'wall'
  | 'prop'
  | 'character'
  | 'group'
  | 'unknown'

/**
 * Plays a rigged/skinned animation clip on this object (Blender/game-engine
 * style character animation, as opposed to the position/rotation/scale
 * Keyframe system above). `clipAssetRef` lets the clip come from a
 * different asset than the object's own model — e.g. a Mixamo character
 * model imported once, and several separately-downloaded Mixamo animation
 * (skeleton-only) files applied to it, since they share bone names and so
 * retarget onto the same skeleton without any remapping. When omitted, the
 * clip is looked up on the object's own `assetRef` asset instead.
 */
export interface ObjectAnimation {
  clipAssetRef?: string
  clipName: string
  /** Timeline frame at which the clip starts playing. */
  startFrame: number
  /** Playback speed multiplier; 1 = the clip's authored speed. */
  speed: number
  loop: boolean
}

/**
 * A staged, per-bone rotation override at one timeline frame — forward-
 * kinematics posing on top of whatever a baked AnimationClip (ObjectAnimation
 * above) is already playing, or on a bind pose if there's no clip. Sparse:
 * only bones actually touched at this frame are listed. Staged by
 * `set_bone_pose`, cleared by `clear_bone_pose`, and compiled into a real
 * AnimationClip by `bake_animation_clip` — see src/viewport/useRigAnimation.ts
 * for how a staged pose is applied live, and src/studio/ for the manual
 * posing UI.
 */
export interface BonePose {
  frame: number
  /** Bone name -> local rotation override (Euler, radians). */
  bones: Record<string, Vector3>
}

export interface SceneObject {
  id: string
  name: string
  type: PrimitiveType
  /** Set when type === 'asset'; references an imported asset by id. */
  assetRef?: string
  transform: Transform
  material: Material
  keyframes: Keyframe[]
  inferredRole: InferredRole
  /** Parent object id, for simple hierarchical grouping. */
  parent?: string
  /** Rigged animation clip currently assigned to this object, if any. */
  animation?: ObjectAnimation
  /** Staged bone-pose overrides (Animation Studio), if any — see BonePose. */
  poseOverrides?: BonePose[]
}

export type LightType = 'ambient' | 'directional' | 'point' | 'spot'

export interface Light {
  id: string
  name: string
  type: LightType
  color: string
  intensity: number
  position: Vector3
  target?: Vector3
  castShadow: boolean
}

/** A discrete camera stop — like an object Keyframe, but for position/target/lens. */
export interface CameraKeyframe {
  frame: number
  position?: Vector3
  target?: Vector3
  lens?: number
  interpolation: InterpolationMode
  handles?: BezierHandles
}

export interface Camera {
  position: Vector3
  target: Vector3
  /** Vertical field of view in degrees. */
  lens: number
  near: number
  far: number
  /** Discrete, freeform animation stops — separate from `cameraPaths`' shape-driven
   *  continuous curves. Empty when the camera is static or only path-driven. */
  keyframes: CameraKeyframe[]
}

export const defaultCamera = (): Camera => ({
  position: vec3(6, 4, 8),
  target: vec3(0, 0, 0),
  lens: 50,
  near: 0.1,
  far: 1000,
  keyframes: [],
})

export type CameraPathShape = 'line' | 'circle' | 'arc' | 'rectangle'

export type OrientationMode = 'path-aligned' | 'look-at' | 'fixed' | 'free'

export interface CameraPathParams {
  /** Line: start/end points. */
  start?: Vector3
  end?: Vector3
  /** Circle/arc: center, radius, plane normal ('y' = horizontal orbit). */
  center?: Vector3
  radius?: number
  axis?: 'x' | 'y' | 'z'
  startAngle?: number
  endAngle?: number
  /** Rectangle: center, width/depth. */
  width?: number
  depth?: number
}

export interface CameraPath {
  id: string
  shape: CameraPathShape
  params: CameraPathParams
  frames: [start: number, end: number]
  lookAt?: Vector3 | string // Vector3 literal, or an object id to track
  orientationMode: OrientationMode
}

export interface AudioTrack {
  id: string
  name: string
  /** Reference into an asset library entry, once one exists (future phase). */
  assetRef?: string
  /** Playable audio source for the imported file — a data URL (persists with
   * the project JSON) or an object URL for the current session. */
  src: string
  /** Frame at which the track starts playing (frame 0 of the timeline by default). */
  startFrame: number
  durationFrames: number
  /** Linear gain, 0–1. */
  volume: number
  muted: boolean
}

export type CommandSource = 'user' | 'claude'

export interface Command {
  id: string
  source: CommandSource
  timestamp: number
  action: string
  payload: Record<string, unknown>
}

export type LockableProperty =
  | 'position'
  | 'rotation'
  | 'scale'
  | 'material'
  | 'keyframes'
  | `keyframe:${number}`
  | 'animation'

export interface Lock {
  objectId: string
  property: LockableProperty
  by: 'user'
  at: number
}

export interface SceneSettings {
  fps: number
  totalFrames: number
  resolution: { width: number; height: number }
  /** Half-extent of the allowed scene bounds on each axis, centered at origin. */
  bounds: Vector3
}

export interface SceneMeta {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

export interface Scene {
  meta: SceneMeta
  settings: SceneSettings
  objects: SceneObject[]
  lights: Light[]
  camera: Camera
  cameraPaths: CameraPath[]
  audio: AudioTrack[]
  commandLog: Command[]
  locks: Lock[]
}
