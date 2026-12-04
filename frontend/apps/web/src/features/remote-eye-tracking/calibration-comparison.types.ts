import type {
  CalibrationSample,
  RemoteCalibration,
} from "./remote-eye-tracking.types"

export type CalibrationComparisonScore = {
  rms: number
  targets: { key: string; rms: number; jitter: number }[]
}

export type CalibrationComparisonOptions = {
  /** Refit with the same RGB spatial columns as the model under comparison. */
  compactRgb?: boolean
  /** Compare boundary loss and recovery with the same fit; include between-state jitter. */
  landmarkFallbackEyes?: (0 | 1)[]
}

export type IrPostureRefinementResult = {
  model: RemoteCalibration
  samples: CalibrationSample[]
  accepted: boolean
  baselineScore: CalibrationComparisonScore | null
  candidateScore: CalibrationComparisonScore | null
}
