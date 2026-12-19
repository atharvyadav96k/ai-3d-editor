import { useCallback, useMemo } from 'react'
import * as THREE from 'three'
import { SkeletonUtils } from 'three-stdlib'
import { useSceneStore } from '../scene/store.ts'
import { getObjectStateAtFrame } from '../scene/selectors.ts'
import { useAssetStore } from '../assets/import.ts'
import type { SceneObject } from '../scene/schema.ts'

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
function AssetObject({ object, position, rotation, scale, isSelected, onRef, onSelect }: AssetObjectProps) {
  const record = useAssetStore((s) => (object.assetRef ? s.assets[object.assetRef] : undefined))

  const cloned = useMemo(() => {
    if (!record?.object3d) return null
    return SkeletonUtils.clone(record.object3d) as THREE.Object3D
  }, [record])

  const refCallback = useCallback(
    (group: THREE.Object3D | null) => onRef(object.id, group),
    [object.id, onRef],
  )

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
          <lineSegments>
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
    >
      <primitive object={cloned} />
      {isSelected && (
        <lineSegments>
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
    >
      {geometryFor(object)}
      <meshStandardMaterial
        color={resolved.color}
        metalness={object.material.metalness}
        roughness={object.material.roughness}
        opacity={resolved.opacity}
        transparent={resolved.opacity < 1}
        emissive={object.material.emissive}
        map={mapTexture ?? null}
      />
      {isSelected && (
        <lineSegments>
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
