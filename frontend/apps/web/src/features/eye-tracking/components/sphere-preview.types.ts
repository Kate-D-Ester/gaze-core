import type { TrackingFrame } from "../eye-tracking.types"
import type { RigidTransform3D } from "../geometry.types"

export type SpherePreviewProps = {
  eye?: string
  frame: TrackingFrame | null
  pose?: RigidTransform3D
  eyeReflected?: boolean
  sceneReflected?: boolean
}
