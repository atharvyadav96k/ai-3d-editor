/**
 * Pseudo object-id used to "select" the scene camera in the Outliner/
 * Properties panel. The camera isn't a `SceneObject` (it's the singleton
 * `scene.camera`), and with a single viewport there's no way to render a
 * visible in-scene marker for your own eye without it filling the frame
 * (tried that — see git history — it sits exactly at the render camera's
 * position, so you end up staring at the inside of it). Selecting it this
 * way just routes the Properties panel to camera fields instead.
 */
export const CAMERA_PSEUDO_ID = '__camera__'
