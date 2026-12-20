import type {
  CalibrationSample,
  PersonalizedInputKind,
  RemoteCalibration,
  RemotePoseSupport,
} from "./remote-eye-tracking.types"

/** Held-out empirical motion learning, not a physical 3D calibration or accuracy certificate. */
export type RemoteMotionFit = {
  version: "joint-motion-v1"
  baselineMotionRms: number
  motionRms: number
  spatialRms: number
  observedAxes: number[]
  sampleCount: number
  durationMs: number
  movingReadout?: RemoteMapping & RemotePoseSupport
}

export type RemoteMapping = Pick<
  RemoteCalibration,
  "featureMean" | "featureScale" | "coefficients"
>
export type MotionFitScore = {
  model: RemoteCalibration
  loss: number
  standardError: number
}

export type MotionEvidence = Pick<
  RemoteMotionFit,
  | "version"
  | "baselineMotionRms"
  | "observedAxes"
  | "sampleCount"
  | "durationMs"
>

export type MotionFitReadings = {
  baseline: RemoteCalibration
  grid: CalibrationSample[]
  motion: CalibrationSample[]
  kind: PersonalizedInputKind | null
  baselineLocations: Map<string, number>
  baselineBlocks: number[]
  evidence: MotionEvidence
  sourceVersion: string
}
