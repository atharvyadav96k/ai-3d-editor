import { useCallback, useMemo } from 'react'
import * as THREE from 'three'
import { useSceneStore } from '../scene/store.ts'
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
      // Asset geometry loading lands in the assets phase; show a stand-in.
      return <boxGeometry args={[1, 1, 1]} />
  }
}

interface SceneObjectMeshProps {
  object: SceneObject
  onRef: (id: string, mesh: THREE.Object3D | null) => void
}

function SceneObjectMesh({ object, onRef }: SceneObjectMeshProps) {
  const selectedObjectId = useSceneStore((s) => s.selectedObjectId)
  const select = useSceneStore((s) => s.select)
  const isSelected = selectedObjectId === object.id

  const position: [number, number, number] = useMemo(
    () => [object.transform.position.x, object.transform.position.y, object.transform.position.z],
    [object.transform.position],
  )
  const rotation: [number, number, number] = useMemo(
    () => [object.transform.rotation.x, object.transform.rotation.y, object.transform.rotation.z],
    [object.transform.rotation],
  )
  const scale: [number, number, number] = useMemo(
    () => [object.transform.scale.x, object.transform.scale.y, object.transform.scale.z],
    [object.transform.scale],
  )

  // Ref callback identity must stay stable across renders — an inline
  // arrow function here would be re-created every render, which makes
  // React call it with null then the mesh again on every commit and
  // loop forever via onRef's setState.
  const refCallback = useCallback(
    (mesh: THREE.Object3D | null) => onRef(object.id, mesh),
    [object.id, onRef],
  )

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
        color={object.material.color}
        metalness={object.material.metalness}
        roughness={object.material.roughness}
        opacity={object.material.opacity}
        transparent={object.material.opacity < 1}
        emissive={object.material.emissive}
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
