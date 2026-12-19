import { useCallback, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { SkeletonUtils } from 'three-stdlib'
import { useSceneStore } from '../scene/store.ts'
import { getObjectStateAtFrame, isObjectLocked } from '../scene/selectors.ts'
import { useAssetStore } from '../assets/import.ts'
import type { Material, SceneObject } from '../scene/schema.ts'
import { usePaintHandlers } from './usePaintHandlers.ts'
import { useRigAnimation } from './useRigAnimation.ts'

function geometryFor(obj: SceneObject) {
  switch (obj.type) {
    case 'box':
      return <boxGeometry args={[1, 1, 1]} />
    case 'sphere':
      return <sphereGeometry args={[0.5, 32, 32]} />
    case 'cylinder':
      return <cylinderGeometry args={[0.5, 0.5, 1, 32]} />
    case 'plane':
      return <planeGeometry args={[1, 1]} />
    case 'asset':
    default:
      // Handled separately by AssetObject — never reached for type 'asset'.
      return <boxGeometry args={[1, 1, 1]} />
  }
}

interface AssetObjectProps {
  object: SceneObject
  position: [number, number, number]
  rotation: [number, number, number]
  scale: [number, number, number]
  isSelected: boolean
  onRef: (id: string, mesh: THREE.Object3D | null) => void
  onSelect: () => void
}

/**
 * Renders a `type: 'asset'` SceneObject by cloning the loaded GLTF/OBJ scene
 * graph from the asset registry (`src/assets/import.ts`). Each instance gets
 * its own clone (via three-stdlib's SkeletonUtils, which also handles
 * skinned/rigged meshes correctly) so multiple placements of the same asset
 * don't share a transform.
 */
/**
 * Imported models (especially plain .obj without a usable texture — see the
 * import pipeline's .mtl handling) often have no color of their own, or one
 * the user wants to change. The Properties panel's Material section already
 * edits `object.material` for every object type, but asset meshes used to
 * ignore it entirely (only primitives built their geometry+material FROM
 * those fields) — editing color there was a silent no-op.
 *
 * Applying it unconditionally would be worse: it'd override every imported
 * model's own authored materials/textures with the schema's material
 * defaults the moment it's placed. Instead, only apply once the user has
 * actually touched Material in Properties for this object — using the
 * existing lock system as that signal, since any `set_property` edit
 * already locks `'material'` (Phase 3) regardless of object type.
 */
function applyMaterialOverride(root: THREE.Object3D, material: Material, mapTexture: THREE.Texture | undefined) {
  // Model importers produce whatever material class fits the source format —
  // MTLLoader (.obj/.mtl) builds MeshPhongMaterial, not the MeshStandardMaterial
  // every primitive in this app uses. Rather than mutate-and-hope across N
  // material class shapes (an earlier version only handled Standard/Physical
  // and silently no-opped on Phong — exactly what .mtl imports produce),
  // replace outright with a fresh MeshStandardMaterial built from the same
  // fields primitives use, so the override behaves identically everywhere.
  const standard = new THREE.MeshStandardMaterial({
    // A map and a base color multiply together in three.js — if a texture is
    // applied, the schema's `color` (defaulting to a blue tint, #8888ff, for
    // untextured primitives) would otherwise tint the texture itself, which
    // is never what "apply this image as the texture" means. Only use the
    // schema color as a flat tint when there's no texture to show as-is.
    color: mapTexture ? '#ffffff' : material.color,
    emissive: material.emissive,
    metalness: material.metalness,
    roughness: material.roughness,
    opacity: material.opacity,
    transparent: material.opacity < 1,
    map: mapTexture ?? null,
  })
  root.traverse((node) => {
    const mesh = node as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(() => standard.clone()) : standard.clone()
  })
}

function AssetObject({ object, position, rotation, scale, isSelected, onRef, onSelect }: AssetObjectProps) {
  const record = useAssetStore((s) => (object.assetRef ? s.assets[object.assetRef] : undefined))
  const materialOverridden = useSceneStore((s) => isObjectLocked(s.scene, object.id, 'material'))
  const paintHandlers = usePaintHandlers(object)
  // Same asset-library id convention primitives use for material.map (see SceneObjectMesh below).
  const mapTexture = useAssetStore((s) => (object.material.map ? s.assets[object.material.map]?.texture : undefined))

  const cloned = useMemo(() => {
    if (!record?.object3d) return null
    const clone = SkeletonUtils.clone(record.object3d) as THREE.Object3D
    if (materialOverridden) applyMaterialOverride(clone, object.material, mapTexture)
    return clone
    // eslint-disable-next-line react-hooks/exhaustive-deps -- object.material is a plain object; its fields are the real deps
  }, [
    record,
    materialOverridden,
    mapTexture,
    object.material.color,
    object.material.metalness,
    object.material.roughness,
    object.material.opacity,
    object.material.emissive,
  ])

  const refCallback = useCallback(
    (group: THREE.Object3D | null) => onRef(object.id, group),
    [object.id, onRef],
  )

  // Rigged animation (Blender/game-engine style bone animation — distinct
  // from the position/rotation/scale Keyframe system). The clip's source
  // asset defaults to this object's own model (a character exported
  // already-animated) but can be a different asset entirely — a separately
  // imported Mixamo animation-only file retargeted onto this object's
  // skeleton via matching bone names (see ObjectAnimation in schema.ts).
  const animation = object.animation
  const clipSourceAsset = useAssetStore((s) =>
    animation?.clipAssetRef ? s.assets[animation.clipAssetRef] : record,
  )
  const clip = useMemo(
    () => clipSourceAsset?.animations?.find((c) => c.name === animation?.clipName),
    [clipSourceAsset, animation?.clipName],
  )
  useRigAnimation(cloned, animation, clip)

  if (!cloned) {
    // Asset missing from this session's in-memory registry (e.g. after a
    // page reload — assets aren't persisted yet) — render a placeholder box
    // so the object is still visible/selectable rather than silently gone.
    return (
      <mesh
        ref={refCallback}
        position={position}
        rotation={rotation}
        scale={scale}
        onClick={(e) => {
          e.stopPropagation()
          onSelect()
        }}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ff4d6d" wireframe />
        {isSelected && (
          <lineSegments raycast={() => null}>
            <edgesGeometry args={[new THREE.BoxGeometry(1.02, 1.02, 1.02)]} />
            <lineBasicMaterial color="#ffb703" />
          </lineSegments>
        )}
      </mesh>
    )
  }

  return (
    <group
      ref={refCallback}
      position={position}
      rotation={rotation}
      scale={scale}
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
      onPointerDown={paintHandlers.onPointerDown}
      onPointerMove={paintHandlers.onPointerMove}
      onPointerUp={paintHandlers.onPointerUp}
    >
      <primitive object={cloned} />
      {isSelected && (
        <lineSegments raycast={() => null}>
          <edgesGeometry args={[new THREE.BoxGeometry(1.02, 1.02, 1.02)]} />
          <lineBasicMaterial color="#ffb703" />
        </lineSegments>
      )}
    </group>
  )
}

interface SceneObjectMeshProps {
  object: SceneObject
  onRef: (id: string, mesh: THREE.Object3D | null) => void
}

function SceneObjectMesh({ object, onRef }: SceneObjectMeshProps) {
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const select = useSceneStore((s) => s.select)
  const isSelected = selectedObjectId === object.id

  // Resolve the object's transform/material at the current playhead frame
  // (interpolated between keyframes); objects with no keyframes just get
  // their base transform back.
  const scene = useSceneStore((s) => s.scene)
  const currentFrame = useSceneStore((s) => s.currentFrame)
  const resolved = useMemo(
    () =>
      getObjectStateAtFrame(scene, object.id, currentFrame) ?? {
        transform: object.transform,
        color: object.material.color,
        opacity: object.material.opacity,
      },
    [scene, object.id, currentFrame, object.transform, object.material.color, object.material.opacity],
  )

  const position: [number, number, number] = useMemo(
    () => [resolved.transform.position.x, resolved.transform.position.y, resolved.transform.position.z],
    [resolved.transform.position],
  )
  const rotation: [number, number, number] = useMemo(
    () => [resolved.transform.rotation.x, resolved.transform.rotation.y, resolved.transform.rotation.z],
    [resolved.transform.rotation],
  )
  const scale: [number, number, number] = useMemo(
    () => [resolved.transform.scale.x, resolved.transform.scale.y, resolved.transform.scale.z],
    [resolved.transform.scale],
  )

  // Ref callback identity must stay stable across renders — an inline
  // arrow function here would be re-created every render, which makes
  // React call it with null then the mesh again on every commit and
  // loop forever via onRef's setState.
  const refCallback = useCallback(
    (mesh: THREE.Object3D | null) => onRef(object.id, mesh),
    [object.id, onRef],
  )

  // material.map is an asset-library id (see src/assets/import.ts); resolve
  // it to the loaded THREE.Texture, if present in this session's registry.
  const mapTexture = useAssetStore((s) => (object.material.map ? s.assets[object.material.map]?.texture : undefined))
  const paintHandlers = usePaintHandlers(object)
  const materialRef = useRef<THREE.MeshStandardMaterial>(null)

  // Primitives reuse one long-lived material instance across renders (unlike
  // AssetObject's override, which rebuilds a fresh MeshStandardMaterial every
  // time — see applyMaterialOverride above). three.js compiles a material's
  // shader program lazily and CACHES it; toggling `.map` from
  // undefined/null to an actual texture after that first compile (e.g. the
  // asset library entry didn't exist yet on first render, or "Use as map"/
  // painting assigns one later) updates the value but the already-compiled
  // shader keeps running without texture sampling — silently invisible
  // rather than erroring. `needsUpdate` forces a recompile.
  useEffect(() => {
    if (materialRef.current) materialRef.current.needsUpdate = true
  }, [mapTexture])

  if (object.type === 'asset') {
    return (
      <AssetObject
        object={object}
        position={position}
        rotation={rotation}
        scale={scale}
        isSelected={isSelected}
        onRef={onRef}
        onSelect={() => select(object.id)}
      />
    )
  }

  return (
    <mesh
      ref={refCallback}
      position={position}
      rotation={rotation}
      scale={scale}
      castShadow
      receiveShadow
      onClick={(e) => {
        e.stopPropagation()
        select(object.id)
      }}
      onPointerDown={paintHandlers.onPointerDown}
      onPointerMove={paintHandlers.onPointerMove}
      onPointerUp={paintHandlers.onPointerUp}
    >
      {geometryFor(object)}
      <meshStandardMaterial
        ref={materialRef}
        color={resolved.color}
        metalness={object.material.metalness}
        roughness={object.material.roughness}
        opacity={resolved.opacity}
        transparent={resolved.opacity < 1}
        emissive={object.material.emissive}
        map={mapTexture ?? null}
      />
      {isSelected && (
        <lineSegments raycast={() => null}>
          <edgesGeometry args={[new THREE.BoxGeometry(1.02, 1.02, 1.02)]} />
          <lineBasicMaterial color="#ffb703" />
        </lineSegments>
      )}
    </mesh>
  )
}

interface SceneObjectsProps {
  onRef: (id: string, mesh: THREE.Object3D | null) => void
}

export function SceneObjects({ onRef }: SceneObjectsProps) {
  const objects = useSceneStore((s) => s.scene.objects)
  return (
    <>
      {objects.map((object) => (
        <SceneObjectMesh key={object.id} object={object} onRef={onRef} />
      ))}
    </>
  )
}
