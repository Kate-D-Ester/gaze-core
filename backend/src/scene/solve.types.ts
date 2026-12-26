import type { Point } from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"
import type {
  RigLens,
  RigPose,
} from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision.types"
import type {
  Cameras,
  EyeSide,
  SceneMode,
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"

export type Hardware = {
  mode: SceneMode
  lenses: Cameras<RigLens>
  poses: Partial<Record<EyeSide, RigPose>>
  rmsPx: number
}

/** Visual minus optical yaw and elevation, in scene coordinates. */
export type Correction = {
  offsetDegrees: Point
  affine?: { centerDegrees: Point; yaw: Point; elevation: Point }
}

export type SceneModel = {
  depth: boolean
  planeMm?: number
  corrections: Partial<Record<EyeSide, Correction>>
}

/** All accuracy metrics refer only to frames from the final, unused target. */
export type Wearer = SceneModel & {
  samples: number
  rmsDegrees: number
  worstDegrees: number
  rmsPx: number
  worstPx: number
  eyeWorstDegrees: Partial<Record<EyeSide, number>>
  depthRelativeRms: number | null
  depthRelativeWorst: number | null
  /** Older saved fits only have the two per-eye error bounds. */
  vergenceWorstDegrees?: number
}
