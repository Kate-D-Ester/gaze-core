import type { CameraTransform } from "../eye-tracking/camera-transform"
import type { Point, Vector3 } from "../eye-tracking/eye-tracking.types"
import type { BinocularMapping } from "../eye-tracking/calibration-mapping.types"
import type {
  BinocularRays,
  RigidTransform3D,
} from "../eye-tracking/geometry.types"

export type BinocularSceneGeometry = {
  first: RigidTransform3D
  second: RigidTransform3D
  horizontalFov: number
  reflections?: SceneCameraReflections
  /** Automatic fits use an assumed eye spacing; this is not a measured distance. */
  assumedEyeSpacingMm?: number
  /** Eye-to-target distance for the first steady fingertip, in model units. */
  referenceDistance?: number
}
export type BinocularSceneRig = {
  horizontalFov: number
  firstEye: Vector3
  secondEye: Vector3
}

export type CameraOrientation = {
  eye: CameraTransform
  secondEye?: CameraTransform
  scene: CameraTransform
}
export type SceneCameraReflections = {
  first: boolean
  second: boolean
  scene: boolean
}

export type Landmark = { x: number; y: number; z: number }
export type CalibrationMethod = "hand" | "marker" | "one-point"
export type EyeObservation = {
  id: number
  timestamp: number
  feature: Point | null
  secondEye?: Point
  measuredEyeTimes?: [number, number]
  measuredRays?: BinocularRays
  rays?: BinocularRays
  confidence: number
  valid: boolean
  /** Explains unusable eye evidence without mislabelling every failure as pupil loss. */
  reason?: string
}
export type SceneObservation = {
  id: number
  timestamp: number
  width: number
  height: number
  generation: number
}
export type ReferenceObservation = {
  scene: SceneObservation
  position: Point | null
  kind: "hand" | "marker"
  reason?: string
}
export type HandObservation = {
  scene: SceneObservation
  landmarks: Landmark[][]
  worldLandmarks: Landmark[][]
  handedness: string[]
  reason?: string
}
export type CalibrationPair = {
  eyeId: number
  sceneId: number
  eyeTimestamp: number
  sceneTimestamp: number
  feature: Point
  secondEye?: Point
  rays?: BinocularRays
  target: Point
  handedness: string
  width: number
  height: number
}
export type CalibrationHold = {
  region: number
  feature: Point
  secondEye?: Point
  target: Point
  pairs: CalibrationPair[]
}
export type Collector = {
  mode: "calibration" | "validation"
  holds: CalibrationHold[]
  pending: { pair: CalibrationPair; observedMs: number }[]
  settling: CalibrationPair[]
  anchor: CalibrationPair | null
  candidate: CalibrationPair | null
  lastEyeId: number
  lastSceneId: number
  lastTimestamp: number
  lastReferenceTimestamp?: number
  armed: boolean
  paused: boolean
  pauseStartedAt?: number
  pausedAt?: number
  heldDurationMs: number
  recoveryLimitMs: number
  targetOverride: Point | null
  targets?: readonly Point[]
  automatic?: boolean
  freeTarget?: boolean
  regionTarget?: boolean
  binocular?: boolean
  allowEarlyLock?: boolean
  movementSince?: number | null
}
export type CollectionResult = {
  complete: boolean
  progress: number
  hint: string
  holds: CalibrationHold[]
  armed: boolean
  canLock: boolean
  status: "waiting" | "settling" | "capturing" | "paused" | "saved"
  samples: number
  target: Point | null
  targetIsRegion?: boolean
}
export type SceneCalibration = {
  model: "affine" | "quadratic" | "projective"
  coefficients: [number[], number[]]
  binocular?: BinocularMapping
  geometry?: BinocularSceneGeometry
  /** Shared projective denominator 1 + dx*x + dy*y in standardized features. */
  denominator?: Point
  mean: Point
  scale: Point
  crossValidationRms: number | null
  maxValidationError: number | null
  trainingRms?: number
  maxTrainingError?: number
  method?: CalibrationMethod
  onePoint?: {
    basis: "previous" | "projection"
    gain: Point
    orientation?: CameraOrientation
  }
  bounds: { min: Point; max: Point }
  holds: CalibrationHold[]
}
export type ValidationPoint = {
  index: number
  target: Point
  position: Point
  delta: Point
  pixelDelta: Point
  normalizedError: number
  pixelError: number
}
export type ValidationResult = {
  /** Approximate scene-camera ray error using the user-supplied horizontal FOV. */
  angularRmsDegrees?: number
  maxAngularDegrees?: number
  normalizedRms: number
  pixelRms: number
  maxNormalizedError: number
  maxPixelError: number
  passed: boolean
  holds: number
  pairs: number
  offset?: Point
  points?: ValidationPoint[]
  suggestedOffset?: Point | null
  retryIndex?: number | null
}
export type GazeMeasurement = {
  timestamp: number
  eyeId: number | null
  sceneId: number | null
  eyeTimestamp: number | null
  sceneTimestamp: number | null
  confidence: number
  position: Point | null
  pixels: Point | null
  valid: boolean
  /** Fresh tracking from a one-point, reused or offset-adjusted mapping without a current accuracy check. */
  estimated?: boolean
  /** A fresh, in-frame prediction for diagnosis only; never valid recording data. */
  preview?: boolean
  reason: string
  extrapolated: boolean
  /** Estimated from the configured rig; the five-point check does not validate depth. */
  geometry3D?: {
    /** Position in right-handed scene optical axes (right, down, forward), in mm. */
    pointMm?: Vector3
    distanceMm: number
    vergenceDegrees: number
    separationMm: number
    relativeDistance?: number
  }
}
