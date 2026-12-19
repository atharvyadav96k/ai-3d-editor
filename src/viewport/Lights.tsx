import { useSceneStore } from '../scene/store.ts'
import type { Light } from '../scene/schema.ts'

function LightNode({ light }: { light: Light }) {
  const pos: [number, number, number] = [light.position.x, light.position.y, light.position.z]

  switch (light.type) {
    case 'ambient':
      return <ambientLight color={light.color} intensity={light.intensity} />
    case 'directional':
      return (
        <directionalLight
          color={light.color}
          intensity={light.intensity}
          position={pos}
          castShadow={light.castShadow}
        />
      )
    case 'point':
      return (
        <pointLight
          color={light.color}
          intensity={light.intensity}
          position={pos}
          castShadow={light.castShadow}
        />
      )
    case 'spot':
      return (
        <spotLight
          color={light.color}
          intensity={light.intensity}
          position={pos}
          castShadow={light.castShadow}
        />
      )
    default:
      return null
  }
}

export function Lights() {
  const lights = useSceneStore((s) => s.scene.lights)
  return (
    <>
      {lights.map((light) => (
        <LightNode key={light.id} light={light} />
      ))}
    </>
  )
}
